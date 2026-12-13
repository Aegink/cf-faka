import { Hono } from "hono";
import type { AppEnv } from "../platform";
import { buildInserts } from "../db";
import { driverMeta, DRIVERS } from "../payments";
import { hashPassword, issueAdminToken, verifyAdminToken, verifyPassword } from "../services/auth";
import { smtpFromSettings } from "../services/mail";
import { deliverOrder, manualDeliver } from "../services/order";
import { DEFAULT_SETTINGS, getSettings, randomString, saveSettings } from "../services/settings";
import { now, toInt } from "../services/util";
import { insertRecords, migrationStep, migrationTest, wipeForMigration, type MigrateRequest } from "../migrate";
import { clientIp, requestOrigin } from "./shop";
import { hit, keyOf, lockedFor, lockMessage, reset, rules } from "../services/ratelimit";
import { changeBalance, newApiKey, supplyPrice } from "../services/supply";
import { CHANNEL_TYPES, NOTIFY_EVENTS, sendToChannel } from "../services/notify";
import { describeProduct, loadOptions, stockIndex } from "../services/catalog";
import { importItems, markupPrice, syncSource, testSource, type SourceRow } from "../services/upstream";
import { adapterFor, cleanConfig, getPlugin, pluginList } from "../upstream";

export const admin = new Hono<AppEnv>();

/* ---------------- 初始化 & 登录 ---------------- */

admin.get("/setup-status", async (c) => {
  const r = await c.get("platform").db.first<{ n: number }>(`SELECT COUNT(*) AS n FROM admins`);
  return c.json({ needSetup: (r?.n ?? 0) === 0 });
});

admin.post("/setup", async (c) => {
  const db = c.get("platform").db;
  const { username, password } = await c.req.json<{ username: string; password: string }>();
  if (!username || !password || password.length < 6) return c.json({ error: "用户名不能为空，密码至少 6 位" }, 400);
  const hash = await hashPassword(password);
  // 只有在没有管理员时才能创建
  const r = await db.run(
    `INSERT INTO admins (username, password_hash, created_at) SELECT ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM admins)`,
    [username.trim(), hash, now()],
  );
  if (r.changes !== 1) return c.json({ error: "已完成初始化" }, 400);
  const s = await getSettings(db);
  return c.json({ token: await issueAdminToken(r.lastId, s.jwt_secret) });
});

admin.post("/login", async (c) => {
  const db = c.get("platform").db;
  const s = await getSettings(db);
  const { username, password } = await c.req.json<{ username: string; password: string }>();
  const name = String(username || "").trim();
  const ipKey = `lg:ip:${clientIp(c)}`;
  const userKey = await keyOf("lg:u", name);
  // 最近 30 天在此 IP 成功登录过的，不受「按用户名锁定」影响，避免管理员被他人恶意锁死（按 IP 的失败限制仍然有效）
  const trustKey = await keyOf("lg:trust", `${clientIp(c)}|${name}`);
  const trusted = !!(await db.first(`SELECT 1 FROM rate_limits WHERE key=? AND locked_until > ?`, [trustKey, Date.now()]));
  const wait = await lockedFor(db, trusted ? [ipKey] : [ipKey, userKey]);
  if (wait) {
    c.header("Retry-After", String(wait));
    return c.json({ error: lockMessage(wait), code: "rate_limited" }, 429);
  }
  const user = await db.first<any>(`SELECT * FROM admins WHERE username=?`, [name]);
  if (!user || !(await verifyPassword(String(password || ""), user.password_hash))) {
    const rule = rules(s).loginFails;
    await hit(db, ipKey, rule);
    // 按用户名的阈值放宽到 3 倍：既能挡住分布式爆破，又不容易被他人恶意锁死管理员
    await hit(db, userKey, { ...rule, max: rule.max * 3 });
    return c.json({ error: "用户名或密码错误" }, 401);
  }
  await reset(db, userKey);
  await db.run(
    `INSERT INTO rate_limits (key, count, window_start, locked_until) VALUES (?, 0, ?, ?) ON CONFLICT(key) DO UPDATE SET window_start=excluded.window_start, locked_until=excluded.locked_until`,
    [trustKey, Date.now(), Date.now() + 30 * 24 * 3600_000],
  );
  return c.json({ token: await issueAdminToken(user.id, s.jwt_secret) });
});

/* ---------------- 鉴权 ---------------- */

admin.use("*", async (c, next) => {
  const p = c.req.path;
  if (p.endsWith("/setup-status") || p.endsWith("/setup") || p.endsWith("/login")) return next();
  const auth = c.req.header("authorization") || "";
  const token = auth.replace(/^Bearer\s+/i, "");
  const s = await getSettings(c.get("platform").db);
  const id = token ? await verifyAdminToken(token, s.jwt_secret) : null;
  if (!id) return c.json({ error: "未登录" }, 401);
  c.set("adminId", id);
  return next();
});

admin.get("/me", async (c) => {
  const u = await c.get("platform").db.first(`SELECT id, username FROM admins WHERE id=?`, [c.get("adminId")]);
  return c.json(u);
});

admin.post("/password", async (c) => {
  const db = c.get("platform").db;
  const { old_password, new_password, username } = await c.req.json<any>();
  const user = await db.first<any>(`SELECT * FROM admins WHERE id=?`, [c.get("adminId")]);
  if (!user || !(await verifyPassword(String(old_password || ""), user.password_hash))) return c.json({ error: "原密码错误" }, 400);
  if (!new_password || String(new_password).length < 6) return c.json({ error: "新密码至少 6 位" }, 400);
  await db.run(`UPDATE admins SET password_hash=?, username=? WHERE id=?`, [
    await hashPassword(String(new_password)),
    String(username || user.username).trim(),
    user.id,
  ]);
  return c.json({ ok: true });
});

/* ---------------- 仪表盘 ---------------- */

admin.get("/stats", async (c) => {
  const db = c.get("platform").db;
  const dayStart = (() => {
    const d = new Date(Date.now() + 8 * 3600_000);
    d.setUTCHours(0, 0, 0, 0);
    return d.getTime() - 8 * 3600_000;
  })();
  const paid = `status IN ('paid','delivered')`;
  const [today, all, pending, products, cards, daily] = await Promise.all([
    db.first<any>(`SELECT COUNT(*) AS n, COALESCE(SUM(total),0) AS amount FROM orders WHERE ${paid} AND paid_at >= ?`, [dayStart]),
    db.first<any>(`SELECT COUNT(*) AS n, COALESCE(SUM(total),0) AS amount FROM orders WHERE ${paid}`),
    db.first<any>(`SELECT COUNT(*) AS n FROM orders WHERE status='paid'`),
    db.first<any>(`SELECT COUNT(*) AS n FROM products`),
    db.first<any>(`SELECT COUNT(*) AS n FROM cards WHERE status=0`),
    db.all<any>(
      `SELECT CAST((paid_at - ?) / 86400000 AS INTEGER) AS day, COUNT(*) AS n, SUM(total) AS amount
       FROM orders WHERE ${paid} AND paid_at >= ? GROUP BY day ORDER BY day`,
      [dayStart - 13 * 86400_000, dayStart - 13 * 86400_000],
    ),
  ]);
  const series = Array.from({ length: 14 }, (_, i) => {
    const d = daily.find((x) => x.day === i);
    const date = new Date(dayStart - (13 - i) * 86400_000 + 8 * 3600_000).toISOString().slice(5, 10);
    return { date, orders: d?.n ?? 0, amount: d?.amount ?? 0 };
  });
  return c.json({
    today_orders: today?.n ?? 0,
    today_amount: today?.amount ?? 0,
    total_orders: all?.n ?? 0,
    total_amount: all?.amount ?? 0,
    pending_delivery: pending?.n ?? 0,
    products: products?.n ?? 0,
    cards: cards?.n ?? 0,
    series,
  });
});

/* ---------------- 分类 ---------------- */

admin.get("/categories", async (c) => {
  const rows = await c.get("platform").db.all(
    `SELECT c.*, (SELECT COUNT(*) FROM products p WHERE p.category_id=c.id) AS product_count FROM categories c ORDER BY sort DESC, id`,
  );
  return c.json(rows);
});

admin.post("/categories", async (c) => {
  const b = await c.req.json<any>();
  const db = c.get("platform").db;
  if (!b.name) return c.json({ error: "名称不能为空" }, 400);
  if (b.id) {
    await db.run(`UPDATE categories SET name=?, icon=?, sort=?, enabled=? WHERE id=?`, [b.name, b.icon || "", toInt(b.sort), b.enabled ? 1 : 0, b.id]);
  } else {
    await db.run(`INSERT INTO categories (name, icon, sort, enabled, created_at) VALUES (?,?,?,?,?)`, [b.name, b.icon || "", toInt(b.sort), b.enabled === false ? 0 : 1, now()]);
  }
  return c.json({ ok: true });
});

admin.delete("/categories/:id", async (c) => {
  const db = c.get("platform").db;
  const id = toInt(c.req.param("id"));
  const r = await db.first<any>(`SELECT COUNT(*) AS n FROM products WHERE category_id=?`, [id]);
  if (r?.n) return c.json({ error: "该分类下还有商品，无法删除" }, 400);
  await db.run(`DELETE FROM categories WHERE id=?`, [id]);
  return c.json({ ok: true });
});

/* ---------------- 商品 ---------------- */

admin.get("/products", async (c) => {
  const db = c.get("platform").db;
  const [rows, stockOf, options, binds] = await Promise.all([
    db.all<any>(`SELECT p.*, c.name AS category_name FROM products p LEFT JOIN categories c ON c.id=p.category_id ORDER BY p.sort DESC, p.id`),
    stockIndex(db),
    loadOptions(db),
    db.all<{ product_id: number; n: number }>(`SELECT product_id, COUNT(*) AS n FROM upstream_bindings GROUP BY product_id`),
  ]);
  const bindCount = new Map(binds.map((b) => [b.product_id, b.n]));
  return c.json(rows.map((p) => {
    const opts = options.get(p.id) || [];
    const d = describeProduct(p, opts, stockOf);
    return { ...p, stock: d.stock, price_from: d.price_from, price_to: d.price_to, option_count: d.singles.length, addon_count: d.addons.length, binding_count: bindCount.get(p.id) ?? 0 };
  }));
});

admin.get("/products/:id", async (c) => {
  const p = await c.get("platform").db.first(`SELECT * FROM products WHERE id=?`, [toInt(c.req.param("id"))]);
  return p ? c.json(p) : c.json({ error: "不存在" }, 404);
});

admin.post("/products", async (c) => {
  const b = await c.req.json<any>();
  const db = c.get("platform").db;
  if (!b.name) return c.json({ error: "名称不能为空" }, 400);
  if (!b.category_id) return c.json({ error: "请选择分类" }, 400);
  const fields = {
    category_id: toInt(b.category_id),
    name: String(b.name),
    summary: String(b.summary || ""),
    description: String(b.description || ""),
    cover: String(b.cover || ""),
    price: toInt(b.price),
    original_price: toInt(b.original_price),
    delivery_type: ["manual", "upstream"].includes(b.delivery_type) ? b.delivery_type : "auto",
    manual_stock: toInt(b.manual_stock),
    min_qty: Math.max(1, toInt(b.min_qty, 1)),
    max_qty: Math.max(0, toInt(b.max_qty)),
    buy_prompt: String(b.buy_prompt || ""),
    wholesale: String(b.wholesale || ""),
    input_label: String(b.input_label || ""),
    sort: toInt(b.sort),
    enabled: b.enabled === false || b.enabled === 0 ? 0 : 1,
    updated_at: now(),
  };
  const keys = Object.keys(fields);
  const values = Object.values(fields);
  if (b.id) {
    await db.run(`UPDATE products SET ${keys.map((k) => `${k}=?`).join(",")} WHERE id=?`, [...values, toInt(b.id)]);
    return c.json({ id: toInt(b.id) });
  }
  const r = await db.run(
    `INSERT INTO products (${keys.join(",")}, created_at) VALUES (${keys.map(() => "?").join(",")}, ?)`,
    [...values, now()],
  );
  return c.json({ id: r.lastId });
});

admin.delete("/products/:id", async (c) => {
  const id = toInt(c.req.param("id"));
  await c.get("platform").db.batch([
    { sql: `DELETE FROM cards WHERE product_id=? AND status=0`, params: [id] },
    { sql: `DELETE FROM products WHERE id=?`, params: [id] },
  ]);
  return c.json({ ok: true });
});

/* ---------------- 卡密 ---------------- */

admin.get("/cards", async (c) => {
  const db = c.get("platform").db;
  const productId = toInt(c.req.query("product_id"));
  const status = c.req.query("status");
  const kw = c.req.query("keyword") || "";
  const page = Math.max(1, toInt(c.req.query("page"), 1));
  const size = Math.min(200, Math.max(10, toInt(c.req.query("size"), 50)));
  const where: string[] = [];
  const params: any[] = [];
  if (productId) (where.push("c.product_id=?"), params.push(productId));
  const optionQ = c.req.query("option_id");
  if (optionQ !== undefined && optionQ !== "" && optionQ !== "all") (where.push("c.option_id=?"), params.push(toInt(optionQ)));
  if (status !== undefined && status !== "" && status !== "all") (where.push("c.status=?"), params.push(toInt(status)));
  if (kw) (where.push("c.content LIKE ?"), params.push(`%${kw}%`));
  const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const [rows, total] = await Promise.all([
    db.all(
      `SELECT c.*, p.name AS product_name, po.name AS option_name, o.order_no FROM cards c LEFT JOIN products p ON p.id=c.product_id
       LEFT JOIN product_options po ON po.id=c.option_id
       LEFT JOIN orders o ON o.id=c.order_id ${w} ORDER BY c.id DESC LIMIT ? OFFSET ?`,
      [...params, size, (page - 1) * size],
    ),
    db.first<any>(`SELECT COUNT(*) AS n FROM cards c ${w}`, params),
  ]);
  return c.json({ rows, total: total?.n ?? 0 });
});

admin.post("/cards/import", async (c) => {
  const db = c.get("platform").db;
  const b = await c.req.json<{ product_id: number; option_id?: number; content: string; is_loop?: boolean; dedupe?: boolean; separator?: string }>();
  const productId = toInt(b.product_id);
  const optionId = toInt(b.option_id);
  if (!productId) return c.json({ error: "请选择商品" }, 400);
  let lines: string[];
  if (b.is_loop) lines = [String(b.content || "").trim()].filter(Boolean);
  else
    lines = String(b.content || "")
      .split(b.separator === "blank" ? /\r?\n\s*\r?\n/ : /\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
  if (b.dedupe) {
    lines = [...new Set(lines)];
    const existing = new Set<string>();
    for (let i = 0; i < lines.length; i += 90) {
      const chunk = lines.slice(i, i + 90);
      const rows = await db.all<{ content: string }>(
        `SELECT content FROM cards WHERE product_id=? AND option_id=? AND content IN (${chunk.map(() => "?").join(",")})`,
        [productId, optionId, ...chunk],
      );
      rows.forEach((r) => existing.add(r.content));
    }
    lines = lines.filter((l) => !existing.has(l));
  }
  if (!lines.length) return c.json({ imported: 0 });
  const ts = now();
  const rows = lines.map((l) => [productId, optionId, l, 0, b.is_loop ? 1 : 0, ts]);
  const stmts = buildInserts("cards", ["product_id", "option_id", "content", "status", "is_loop", "created_at"], rows);
  for (let i = 0; i < stmts.length; i += 40) await db.batch(stmts.slice(i, i + 40));
  return c.json({ imported: lines.length });
});

admin.post("/cards/delete", async (c) => {
  const db = c.get("platform").db;
  const b = await c.req.json<{ ids?: number[]; product_id?: number; scope?: "sold" | "unsold" }>();
  if (b.ids?.length) {
    const ids = b.ids.map((x) => toInt(x)).slice(0, 500);
    await db.run(`DELETE FROM cards WHERE id IN (${ids.map(() => "?").join(",")})`, ids);
  } else if (b.product_id && b.scope) {
    await db.run(`DELETE FROM cards WHERE product_id=? AND status=?`, [toInt(b.product_id), b.scope === "sold" ? 1 : 0]);
  }
  return c.json({ ok: true });
});

admin.get("/cards/export", async (c) => {
  const db = c.get("platform").db;
  const rows = await db.all<{ content: string }>(`SELECT content FROM cards WHERE product_id=? AND option_id=? AND status=0 ORDER BY id`, [toInt(c.req.query("product_id")), toInt(c.req.query("option_id"))]);
  return c.text(rows.map((r) => r.content).join("\n"));
});

/* ---------------- 订单 ---------------- */

admin.get("/orders", async (c) => {
  const db = c.get("platform").db;
  const status = c.req.query("status") || "";
  const kw = (c.req.query("keyword") || "").trim();
  const page = Math.max(1, toInt(c.req.query("page"), 1));
  const size = Math.min(100, Math.max(10, toInt(c.req.query("size"), 20)));
  const where: string[] = [];
  const params: any[] = [];
  if (status && status !== "all") (where.push("status=?"), params.push(status));
  if (kw) (where.push("(order_no LIKE ? OR contact LIKE ? OR trade_no LIKE ? OR product_name LIKE ? OR channel_name LIKE ?)"), params.push(`%${kw}%`, `%${kw}%`, `%${kw}%`, `%${kw}%`, `%${kw}%`));
  const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const [rows, total] = await Promise.all([
    db.all(`SELECT * FROM orders ${w} ORDER BY id DESC LIMIT ? OFFSET ?`, [...params, size, (page - 1) * size]),
    db.first<any>(`SELECT COUNT(*) AS n FROM orders ${w}`, params),
  ]);
  return c.json({ rows, total: total?.n ?? 0 });
});

admin.post("/orders/:id/mark-paid", async (c) => {
  const platform = c.get("platform");
  const id = toInt(c.req.param("id"));
  const o = await platform.db.first<any>(`SELECT * FROM orders WHERE id=?`, [id]);
  if (!o) return c.json({ error: "订单不存在" }, 404);
  if (o.status === "pending" || o.status === "expired") {
    await platform.db.run(`UPDATE orders SET status='paid', paid_at=?, trade_no=CASE WHEN trade_no='' THEN 'MANUAL' ELSE trade_no END WHERE id=?`, [now(), id]);
  }
  const r = await deliverOrder(platform, o.order_no, requestOrigin(c));
  return c.json(r);
});

admin.post("/orders/:id/deliver", async (c) => {
  const { content } = await c.req.json<{ content: string }>();
  if (!content?.trim()) return c.json({ error: "发货内容不能为空" }, 400);
  await manualDeliver(c.get("platform"), toInt(c.req.param("id")), content.trim(), requestOrigin(c));
  return c.json({ ok: true });
});

admin.delete("/orders/:id", async (c) => {
  await c.get("platform").db.run(`DELETE FROM orders WHERE id=?`, [toInt(c.req.param("id"))]);
  return c.json({ ok: true });
});

/* ---------------- 优惠券 ---------------- */

admin.get("/coupons", async (c) => c.json(await c.get("platform").db.all(`SELECT * FROM coupons ORDER BY id DESC`)));

admin.post("/coupons", async (c) => {
  const db = c.get("platform").db;
  const b = await c.req.json<any>();
  const type = b.type === "percent" ? "percent" : "fixed";
  const value = type === "percent" ? Math.min(100, Math.max(1, toInt(b.value))) : toInt(b.value);
  const fields = [type, value, String(b.product_ids || ""), toInt(b.remaining, 1), b.enabled === false ? 0 : 1, toInt(b.expires_at)];
  if (b.id) {
    await db.run(`UPDATE coupons SET code=?, type=?, value=?, product_ids=?, remaining=?, enabled=?, expires_at=? WHERE id=?`, [String(b.code).trim(), ...fields, toInt(b.id)]);
    return c.json({ ok: true });
  }
  const count = Math.min(500, Math.max(1, toInt(b.count, 1)));
  const codes = count === 1 && b.code ? [String(b.code).trim()] : Array.from({ length: count }, () => (b.prefix || "") + randomString(12));
  const stmts = buildInserts(
    "coupons",
    ["code", "type", "value", "product_ids", "remaining", "enabled", "expires_at", "created_at"],
    codes.map((code) => [code, ...fields, now()]),
    "INSERT OR IGNORE",
  );
  await db.batch(stmts);
  return c.json({ codes });
});

admin.delete("/coupons/:id", async (c) => {
  await c.get("platform").db.run(`DELETE FROM coupons WHERE id=?`, [toInt(c.req.param("id"))]);
  return c.json({ ok: true });
});

/* ---------------- 支付通道 ---------------- */

admin.get("/payment-drivers", (c) => c.json(driverMeta()));

admin.get("/channels", async (c) => {
  const rows = await c.get("platform").db.all<any>(`SELECT * FROM payment_channels ORDER BY sort DESC, id`);
  return c.json(rows.map((r) => ({ ...r, config: JSON.parse(r.config || "{}") })));
});

admin.post("/channels", async (c) => {
  const db = c.get("platform").db;
  const b = await c.req.json<any>();
  if (!b.name) return c.json({ error: "名称不能为空" }, 400);
  if (!DRIVERS[b.driver]) return c.json({ error: "未知支付驱动" }, 400);
  try {
    DRIVERS[b.driver].validate?.(b.config || {});
  } catch (e: any) {
    return c.json({ error: e?.message || "配置有误" }, 400);
  }
  const config = JSON.stringify(b.config || {});
  if (b.id) {
    await db.run(`UPDATE payment_channels SET name=?, driver=?, config=?, enabled=?, sort=? WHERE id=?`, [b.name, b.driver, config, b.enabled ? 1 : 0, toInt(b.sort), toInt(b.id)]);
  } else {
    await db.run(`INSERT INTO payment_channels (name, driver, config, enabled, sort, created_at) VALUES (?,?,?,?,?,?)`, [b.name, b.driver, config, b.enabled === false ? 0 : 1, toInt(b.sort), now()]);
  }
  return c.json({ ok: true });
});

admin.delete("/channels/:id", async (c) => {
  await c.get("platform").db.run(`DELETE FROM payment_channels WHERE id=?`, [toInt(c.req.param("id"))]);
  return c.json({ ok: true });
});

/* ---------------- 设置 ---------------- */

admin.get("/settings", async (c) => {
  const s = await getSettings(c.get("platform").db);
  const out: Record<string, string> = {};
  for (const k of Object.keys(DEFAULT_SETTINGS)) out[k] = (s as any)[k];
  return c.json(out);
});

admin.post("/settings", async (c) => {
  await saveSettings(c.get("platform").db, await c.req.json());
  return c.json({ ok: true });
});

admin.post("/mail/test", async (c) => {
  const platform = c.get("platform");
  const { to } = await c.req.json<{ to: string }>();
  const cfg = await smtpFromSettings(platform);
  if (!cfg) return c.json({ error: "请先填写并保存 SMTP 配置" }, 400);
  try {
    await platform.sendMail(cfg.smtp, { to, subject: `【${cfg.settings.site_name}】测试邮件`, html: "<p>如果您收到这封邮件，说明 SMTP 配置正确。</p>" });
    return c.json({ ok: true });
  } catch (e: any) {
    return c.json({ error: `发送失败：${e?.message || e}` }, 500);
  }
});

/* ---------------- 上传 ---------------- */

admin.post("/upload", async (c) => {
  const form = await c.req.formData();
  const file = form.get("file");
  if (!file || typeof file === "string") return c.json({ error: "未选择文件" }, 400);
  if (!file.type.startsWith("image/")) return c.json({ error: "仅支持图片" }, 400);
  if (file.size > 5 * 1024 * 1024) return c.json({ error: "图片不能超过 5MB" }, 400);
  const ext = (file.name.split(".").pop() || "png").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5);
  const key = `${new Date().toISOString().slice(0, 7)}/${randomString(16)}.${ext}`;
  await c.get("platform").storage.put(key, await file.arrayBuffer(), file.type);
  return c.json({ url: `/uploads/${key}` });
});

/* ---------------- 商品规格与货源绑定 ---------------- */

admin.get("/products/:id/setup", async (c) => {
  const db = c.get("platform").db;
  const id = toInt(c.req.param("id"));
  const product = await db.first<any>(`SELECT id, name, price, delivery_type, manual_stock FROM products WHERE id=?`, [id]);
  if (!product) return c.json({ error: "商品不存在" }, 404);
  const [options, bindings, stockOf] = await Promise.all([
    db.all<any>(`SELECT * FROM product_options WHERE product_id=? ORDER BY sort DESC, id`, [id]),
    db.all<any>(
      `SELECT b.*, s.name AS source_name, s.type AS source_type, s.enabled AS source_enabled FROM upstream_bindings b
       LEFT JOIN upstream_sources s ON s.id=b.source_id WHERE b.product_id=? ORDER BY b.option_id, b.priority, b.cost, b.id`,
      [id],
    ),
    stockIndex(db),
  ]);
  return c.json({
    product: { ...product, stock: stockOf(id, 0, product.delivery_type, product.manual_stock) },
    options: options.map((o) => ({ ...o, stock: stockOf(id, o.id, o.delivery_type, o.manual_stock) })),
    bindings: bindings.map((b) => ({ ...b, meta: JSON.parse(b.meta || "{}") })),
  });
});

admin.put("/products/:id/options", async (c) => {
  const db = c.get("platform").db;
  const pid = toInt(c.req.param("id"));
  const { items } = await c.req.json<{ items: any[] }>();
  if (!Array.isArray(items) || items.length > 200) return c.json({ error: "参数错误" }, 400);
  const existing = await db.all<{ id: number }>(`SELECT id FROM product_options WHERE product_id=?`, [pid]);
  const keep = new Set<number>();
  const ts = now();
  for (const [i, o] of items.entries()) {
    const name = String(o.name || "").trim().slice(0, 100);
    if (!name) return c.json({ error: "规格名称不能为空" }, 400);
    const vals = [
      o.kind === "multi" ? "multi" : "single", name, Math.max(0, toInt(o.price)),
      ["manual", "upstream"].includes(o.delivery_type) ? o.delivery_type : "auto", Math.max(0, toInt(o.manual_stock)),
      items.length - i, o.enabled === false || o.enabled === 0 ? 0 : 1,
    ];
    if (o.id && existing.some((e) => e.id === toInt(o.id))) {
      await db.run(`UPDATE product_options SET kind=?, name=?, price=?, delivery_type=?, manual_stock=?, sort=?, enabled=? WHERE id=? AND product_id=?`, [...vals, toInt(o.id), pid]);
      keep.add(toInt(o.id));
    } else {
      const r = await db.run(`INSERT INTO product_options (kind, name, price, delivery_type, manual_stock, sort, enabled, product_id, created_at) VALUES (?,?,?,?,?,?,?,?,?)`, [...vals, pid, ts]);
      keep.add(r.lastId);
    }
  }
  const removed = existing.filter((e) => !keep.has(e.id)).map((e) => e.id);
  for (const oid of removed) {
    await db.batch([
      { sql: `DELETE FROM product_options WHERE id=?`, params: [oid] },
      { sql: `DELETE FROM upstream_bindings WHERE option_id=?`, params: [oid] },
      { sql: `DELETE FROM cards WHERE option_id=? AND status=0`, params: [oid] },
    ]);
  }
  return c.json({ ok: true, removed: removed.length });
});

admin.post("/bindings", async (c) => {
  const db = c.get("platform").db;
  const b = await c.req.json<any>();
  const fields = { priority: toInt(b.priority), auto_price: b.auto_price ? 1 : 0, enabled: b.enabled === false || b.enabled === 0 ? 0 : 1 };
  if (b.id) {
    await db.run(`UPDATE upstream_bindings SET priority=?, auto_price=?, enabled=?, updated_at=? WHERE id=?`, [fields.priority, fields.auto_price, fields.enabled, now(), toInt(b.id)]);
    return c.json({ ok: true });
  }
  const src = await db.first<SourceRow>(`SELECT * FROM upstream_sources WHERE id=?`, [toInt(b.source_id)]);
  if (!src) return c.json({ error: "货源不存在" }, 400);
  const product = await db.first<any>(`SELECT id FROM products WHERE id=?`, [toInt(b.product_id)]);
  if (!product) return c.json({ error: "商品不存在" }, 400);
  // 以上游实时数据为准，避免前端传入错误的进价
  const items = await adapterFor(src).catalog();
  const it = items.find((x) => x.ref === String(b.ref));
  if (!it) return c.json({ error: "上游中找不到该商品" }, 400);
  await db.run(
    `INSERT INTO upstream_bindings (product_id, option_id, source_id, ref, name, meta, cost, stock, priority, auto_price, enabled, available, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [product.id, toInt(b.option_id), src.id, it.ref, it.name, JSON.stringify(it.meta), it.cost, it.stock, fields.priority, fields.auto_price, fields.enabled, it.available ? 1 : 0, now()],
  );
  if (fields.auto_price && it.cost > 0) {
    const price = markupPrice(src, it.cost);
    if (toInt(b.option_id)) await db.run(`UPDATE product_options SET price=? WHERE id=? AND product_id=?`, [price, toInt(b.option_id), product.id]);
    else await db.run(`UPDATE products SET price=? WHERE id=?`, [price, product.id]);
  }
  return c.json({ ok: true, cost: it.cost });
});

admin.delete("/bindings/:id", async (c) => {
  await c.get("platform").db.run(`DELETE FROM upstream_bindings WHERE id=?`, [toInt(c.req.param("id"))]);
  return c.json({ ok: true });
});

admin.get("/orders/:id/parts", async (c) => {
  const rows = await c.get("platform").db.all(
    `SELECT p.*, b.name AS binding_name, s.name AS source_name FROM order_parts p
     LEFT JOIN upstream_bindings b ON b.id=p.binding_id LEFT JOIN upstream_sources s ON s.id=b.source_id WHERE p.order_id=? ORDER BY p.id`,
    [toInt(c.req.param("id"))],
  );
  return c.json(rows);
});

/** 重新履约：失败的部分清空已尝试的货源，重新按优先级采购 */
admin.post("/orders/:id/retry", async (c) => {
  const platform = c.get("platform");
  const id = toInt(c.req.param("id"));
  const o = await platform.db.first<any>(`SELECT * FROM orders WHERE id=?`, [id]);
  if (!o) return c.json({ error: "订单不存在" }, 404);
  if (o.status !== "paid") return c.json({ error: "只有待发货的订单可以重试" }, 400);
  await platform.db.run(
    `UPDATE order_parts SET status='pending', tried='', error='', attempts=0, binding_id=NULL, remote='', next_at=0 WHERE order_id=? AND status='failed'`,
    [id],
  );
  await platform.db.run(`UPDATE order_parts SET next_at=0 WHERE order_id=? AND status='pending'`, [id]);
  return c.json(await deliverOrder(platform, o.order_no, requestOrigin(c)));
});

/* ---------------- 货源管理 ---------------- */

admin.get("/upstream/plugins", (c) => c.json(pluginList()));

admin.get("/upstream/sources", async (c) => {
  const rows = await c.get("platform").db.all<any>(
    `SELECT s.*, (SELECT COUNT(*) FROM upstream_bindings b WHERE b.source_id=s.id) AS binding_count FROM upstream_sources s ORDER BY s.id DESC`,
  );
  return c.json(rows.map((r) => ({ ...r, credentials: JSON.parse(r.credentials || "{}") })));
});

admin.post("/upstream/sources", async (c) => {
  const db = c.get("platform").db;
  const b = await c.req.json<any>();
  const plugin = getPlugin(String(b.type || ""));
  if (!plugin) return c.json({ error: "请选择货源插件" }, 400);
  const baseUrl = String(b.base_url || "").trim().replace(/\/+$/, "");
  if (!/^https?:\/\/[^\s]+$/.test(baseUrl)) return c.json({ error: "请填写正确的上游地址（http:// 或 https:// 开头）" }, 400);
  let cred: Record<string, string>;
  try {
    cred = cleanConfig(plugin, b.credentials);
  } catch (e: any) {
    return c.json({ error: e.message }, 400);
  }
  const type = plugin.id;
  const vals = [
    String(b.name || plugin.name).trim().slice(0, 100), type, baseUrl, JSON.stringify(cred),
    b.markup_type === "fixed" ? "fixed" : "percent", Math.max(0, toInt(b.markup_value)), b.enabled === false || b.enabled === 0 ? 0 : 1,
  ];
  if (b.id) await db.run(`UPDATE upstream_sources SET name=?, type=?, base_url=?, credentials=?, markup_type=?, markup_value=?, enabled=? WHERE id=?`, [...vals, toInt(b.id)]);
  else await db.run(`INSERT INTO upstream_sources (name, type, base_url, credentials, markup_type, markup_value, enabled, created_at) VALUES (?,?,?,?,?,?,?,?)`, [...vals, now()]);
  return c.json({ ok: true });
});

admin.delete("/upstream/sources/:id", async (c) => {
  const id = toInt(c.req.param("id"));
  await c.get("platform").db.batch([
    { sql: `DELETE FROM upstream_bindings WHERE source_id=?`, params: [id] },
    { sql: `DELETE FROM upstream_sources WHERE id=?`, params: [id] },
  ]);
  return c.json({ ok: true });
});

const sourceOr404 = (c: any) => c.get("platform").db.first(`SELECT * FROM upstream_sources WHERE id=?`, [toInt(c.req.param("id"))]) as Promise<SourceRow | null>;

admin.post("/upstream/sources/:id/test", async (c) => {
  const src = await sourceOr404(c);
  if (!src) return c.json({ error: "货源不存在" }, 404);
  try {
    return c.json(await testSource(c.get("platform"), src));
  } catch (e: any) {
    return c.json({ error: `连接失败：${e?.message || e}` }, 400);
  }
});

admin.post("/upstream/sources/:id/sync", async (c) => {
  const src = await sourceOr404(c);
  if (!src) return c.json({ error: "货源不存在" }, 404);
  try {
    return c.json(await syncSource(c.get("platform"), src));
  } catch (e: any) {
    return c.json({ error: `同步失败：${e?.message || e}` }, 400);
  }
});

admin.get("/upstream/sources/:id/catalog", async (c) => {
  const src = await sourceOr404(c);
  if (!src) return c.json({ error: "货源不存在" }, 404);
  try {
    const items = await adapterFor(src).catalog();
    const imported = new Set(
      (await c.get("platform").db.all<{ ref: string }>(`SELECT ref FROM upstream_bindings WHERE source_id=?`, [src.id])).map((r) => r.ref),
    );
    return c.json({ items: items.map((i) => ({ ...i, description: undefined, bound: imported.has(i.ref), suggested_price: markupPrice(src, i.cost) })) });
  } catch (e: any) {
    return c.json({ error: `获取上游商品失败：${e?.message || e}` }, 400);
  }
});

admin.post("/upstream/sources/:id/import", async (c) => {
  const src = await sourceOr404(c);
  if (!src) return c.json({ error: "货源不存在" }, 404);
  const { refs, category_id } = await c.req.json<{ refs: string[]; category_id: number }>();
  if (!Array.isArray(refs) || !refs.length) return c.json({ error: "请选择要导入的商品" }, 400);
  if (!toInt(category_id)) return c.json({ error: "请选择分类" }, 400);
  try {
    return c.json(await importItems(c.get("platform"), src, refs.map(String).slice(0, 500), toInt(category_id)));
  } catch (e: any) {
    return c.json({ error: `导入失败：${e?.message || e}` }, 400);
  }
});

/* ---------------- 推送 ---------------- */

admin.get("/notify/meta", (c) =>
  c.json({
    events: Object.entries(NOTIFY_EVENTS).map(([value, label]) => ({ value, label })),
    types: Object.entries(CHANNEL_TYPES).map(([value, t]) => ({ value, name: t.name, fields: t.fields })),
  }),
);

admin.get("/notify/channels", async (c) => {
  const rows = await c.get("platform").db.all<any>(`SELECT * FROM notify_channels ORDER BY id DESC`);
  return c.json(rows.map((r) => ({ ...r, config: JSON.parse(r.config || "{}"), events: JSON.parse(r.events || "[]") })));
});

function cleanChannel(b: any) {
  const type = String(b.type || "");
  if (!(type in CHANNEL_TYPES)) throw new Error("未知的推送类型");
  const def = CHANNEL_TYPES[type as keyof typeof CHANNEL_TYPES];
  const config: Record<string, string> = {};
  for (const f of def.fields) {
    const v = String(b.config?.[f.key] ?? "").trim();
    if ("required" in f && f.required && !v) throw new Error(`请填写${f.label}`);
    config[f.key] = v.slice(0, 2000);
  }
  config.low_stock_threshold = String(Math.max(0, toInt(b.config?.low_stock_threshold, 5)));
  const events = (Array.isArray(b.events) ? b.events : []).filter((e: string) => e in NOTIFY_EVENTS);
  const productIds = (Array.isArray(b.product_ids) ? b.product_ids : String(b.product_ids || "").split(","))
    .map((x: unknown) => toInt(x))
    .filter((x: number) => x > 0);
  return { name: String(b.name || def.name).trim().slice(0, 100), type, config, events, product_ids: [...new Set(productIds)].join(",") };
}

admin.post("/notify/channels", async (c) => {
  const db = c.get("platform").db;
  const b = await c.req.json<any>();
  let ch;
  try {
    ch = cleanChannel(b);
  } catch (e: any) {
    return c.json({ error: e.message }, 400);
  }
  const vals = [ch.name, ch.type, JSON.stringify(ch.config), JSON.stringify(ch.events), ch.product_ids, b.enabled === false || b.enabled === 0 ? 0 : 1];
  if (b.id) await db.run(`UPDATE notify_channels SET name=?, type=?, config=?, events=?, product_ids=?, enabled=? WHERE id=?`, [...vals, toInt(b.id)]);
  else await db.run(`INSERT INTO notify_channels (name, type, config, events, product_ids, enabled, created_at) VALUES (?,?,?,?,?,?,?)`, [...vals, now()]);
  return c.json({ ok: true });
});

/** 用当前表单配置发送测试消息（无需先保存） */
admin.post("/notify/test", async (c) => {
  const b = await c.req.json<any>();
  try {
    const ch = cleanChannel({ ...b, events: [] });
    const s = await getSettings(c.get("platform").db);
    await sendToChannel(c.get("platform"), { type: ch.type, config: ch.config }, {
      title: "推送测试",
      lines: [["站点", s.site_name], ["渠道", ch.name], ["时间", new Date().toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })]],
    });
    return c.json({ ok: true });
  } catch (e: any) {
    return c.json({ error: `发送失败：${e?.message || e}` }, 400);
  }
});

admin.delete("/notify/channels/:id", async (c) => {
  await c.get("platform").db.run(`DELETE FROM notify_channels WHERE id=?`, [toInt(c.req.param("id"))]);
  return c.json({ ok: true });
});

admin.get("/notify/logs", async (c) => {
  const db = c.get("platform").db;
  const page = Math.max(1, toInt(c.req.query("page"), 1));
  const [rows, total] = await Promise.all([
    db.all(`SELECT l.*, ch.name AS channel_name, ch.type AS channel_type FROM notify_logs l LEFT JOIN notify_channels ch ON ch.id = l.channel_id ORDER BY l.id DESC LIMIT 30 OFFSET ?`, [(page - 1) * 30]),
    db.first<any>(`SELECT COUNT(*) AS n FROM notify_logs`),
  ]);
  return c.json({ rows, total: total?.n ?? 0 });
});

/* ---------------- 供货 ---------------- */

const CLIENT_COLS = `id, name, contact, remark, balance, discount, all_products, ip_whitelist, api_key_hint, enabled, last_used_at, created_at`;

admin.get("/supply/clients", async (c) => {
  const db = c.get("platform").db;
  const rows = await db.all<any>(
    `SELECT ${CLIENT_COLS},
       (SELECT COUNT(*) FROM supply_products sp WHERE sp.client_id = supply_clients.id) AS product_count,
       (SELECT COUNT(*) FROM orders o WHERE o.supply_client_id = supply_clients.id AND o.status IN ('paid','delivered')) AS order_count,
       (SELECT COALESCE(SUM(total),0) FROM orders o WHERE o.supply_client_id = supply_clients.id AND o.status IN ('paid','delivered')) AS order_amount
     FROM supply_clients ORDER BY id DESC`,
  );
  return c.json(rows);
});

admin.post("/supply/clients", async (c) => {
  const db = c.get("platform").db;
  const b = await c.req.json<any>();
  const name = String(b.name || "").trim().slice(0, 100);
  if (!name) return c.json({ error: "名称不能为空" }, 400);
  const fields = [
    name, String(b.contact || "").slice(0, 200), String(b.remark || "").slice(0, 500),
    Math.min(100, Math.max(1, toInt(b.discount, 100))), b.all_products ? 1 : 0, String(b.ip_whitelist || "").slice(0, 1000),
    b.enabled === false || b.enabled === 0 ? 0 : 1,
  ];
  if (b.id) {
    await db.run(`UPDATE supply_clients SET name=?, contact=?, remark=?, discount=?, all_products=?, ip_whitelist=?, enabled=? WHERE id=?`, [...fields, toInt(b.id)]);
    return c.json({ ok: true });
  }
  const k = await newApiKey();
  const r = await db.run(
    `INSERT INTO supply_clients (name, contact, remark, discount, all_products, ip_whitelist, enabled, api_key_hash, api_key_hint, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)`,
    [...fields, k.hash, k.hint, now()],
  );
  // 明文密钥只在这里返回一次
  return c.json({ id: r.lastId, api_key: k.key });
});

admin.post("/supply/clients/:id/reset-key", async (c) => {
  const k = await newApiKey();
  const r = await c.get("platform").db.run(`UPDATE supply_clients SET api_key_hash=?, api_key_hint=? WHERE id=?`, [k.hash, k.hint, toInt(c.req.param("id"))]);
  if (r.changes !== 1) return c.json({ error: "客户不存在" }, 404);
  return c.json({ api_key: k.key });
});

admin.post("/supply/clients/:id/balance", async (c) => {
  const { amount, remark } = await c.req.json<{ amount: number; remark?: string }>();
  const amt = Math.trunc(Number(amount) || 0);
  if (!amt) return c.json({ error: "金额不能为 0" }, 400);
  const balance = await changeBalance(c.get("platform").db, toInt(c.req.param("id")), amt, amt > 0 ? "recharge" : "deduct", "", String(remark || ""));
  if (balance === null) return c.json({ error: "余额不足，无法扣除" }, 400);
  return c.json({ balance });
});

admin.get("/supply/clients/:id/products", async (c) => {
  const db = c.get("platform").db;
  const id = toInt(c.req.param("id"));
  const client = await db.first<any>(`SELECT discount, all_products FROM supply_clients WHERE id=?`, [id]);
  if (!client) return c.json({ error: "客户不存在" }, 404);
  const rows = await db.all<any>(
    `SELECT p.id, p.name, p.price, p.enabled, p.delivery_type, c.name AS category_name, sp.price AS override_price, sp.product_id IS NOT NULL AS allowed
     FROM products p LEFT JOIN categories c ON c.id = p.category_id
     LEFT JOIN supply_products sp ON sp.product_id = p.id AND sp.client_id = ?
     ORDER BY p.sort DESC, p.id`,
    [id],
  );
  return c.json({
    discount: client.discount,
    all_products: client.all_products,
    items: rows.map((r) => ({ ...r, allowed: !!r.allowed, override_price: r.override_price || 0, supply_price: supplyPrice(r.price, client.discount, r.override_price || 0) })),
  });
});

admin.put("/supply/clients/:id/products", async (c) => {
  const db = c.get("platform").db;
  const id = toInt(c.req.param("id"));
  const { items } = await c.req.json<{ items: { product_id: number; price?: number }[] }>();
  if (!Array.isArray(items) || items.length > 5000) return c.json({ error: "参数错误" }, 400);
  const rows = items.map((x) => [id, toInt(x.product_id), Math.max(0, toInt(x.price))]);
  await db.batch([
    { sql: `DELETE FROM supply_products WHERE client_id = ?`, params: [id] },
    ...buildInserts("supply_products", ["client_id", "product_id", "price"], rows),
  ]);
  return c.json({ ok: true, count: rows.length });
});

admin.get("/supply/clients/:id/ledger", async (c) => {
  const db = c.get("platform").db;
  const id = toInt(c.req.param("id"));
  const page = Math.max(1, toInt(c.req.query("page"), 1));
  const size = 20;
  const [rows, total] = await Promise.all([
    db.all(`SELECT * FROM supply_ledger WHERE client_id=? ORDER BY id DESC LIMIT ? OFFSET ?`, [id, size, (page - 1) * size]),
    db.first<any>(`SELECT COUNT(*) AS n FROM supply_ledger WHERE client_id=?`, [id]),
  ]);
  return c.json({ rows, total: total?.n ?? 0 });
});

admin.delete("/supply/clients/:id", async (c) => {
  const id = toInt(c.req.param("id"));
  await c.get("platform").db.batch([
    { sql: `DELETE FROM supply_products WHERE client_id=?`, params: [id] },
    { sql: `DELETE FROM supply_clients WHERE id=?`, params: [id] },
  ]);
  return c.json({ ok: true });
});

/* ---------------- 数据迁移 ---------------- */

admin.post("/migrate/test", async (c) => {
  try {
    return c.json(await migrationTest(await c.req.json<MigrateRequest>()));
  } catch (e: any) {
    return c.json({ error: `连接失败：${e?.message || e}` }, 400);
  }
});

/** 浏览器端解析数据（如 Dujiao-Next 的 SQLite 文件）后，分批提交标准记录 */
admin.post("/migrate/import", async (c) => {
  const b = await c.req.json<{ step: string; records?: unknown[]; options?: MigrateRequest["options"] }>();
  const platform = c.get("platform");
  try {
    if (b.step === "prepare") {
      await wipeForMigration(platform.db, !!b.options?.orders);
      return c.json({ written: 0 });
    }
    const steps = ["categories", "products", "cards", "coupons", "orders", "payments"] as const;
    const step = steps.find((x) => x === b.step);
    if (!step) return c.json({ error: "未知步骤" }, 400);
    return c.json({ written: await insertRecords(platform, step, b.records || [], b.options || {}) });
  } catch (e: any) {
    console.error("import failed", e);
    return c.json({ error: `导入失败：${e?.message || e}` }, 400);
  }
});

admin.post("/migrate/run", async (c) => {
  try {
    return c.json(await migrationStep(c.get("platform"), await c.req.json<MigrateRequest>()));
  } catch (e: any) {
    console.error("migrate failed", e);
    return c.json({ error: `迁移失败：${e?.message || e}` }, 400);
  }
});

