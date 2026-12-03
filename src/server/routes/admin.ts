import { Hono } from "hono";
import type { AppEnv } from "../platform";
import { buildInserts } from "../db";
import { driverMeta, DRIVERS } from "../payments";
import { hashPassword, issueAdminToken, verifyAdminToken, verifyPassword } from "../services/auth";
import { smtpFromSettings } from "../services/mail";
import { deliverOrder, manualDeliver, stockMap } from "../services/order";
import { DEFAULT_SETTINGS, getSettings, randomString, saveSettings } from "../services/settings";
import { now, toInt } from "../services/util";
import { insertRecords, migrationStep, migrationTest, wipeForMigration, type MigrateRequest } from "../migrate";
import { requestOrigin } from "./shop";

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
  const { username, password } = await c.req.json<{ username: string; password: string }>();
  const user = await db.first<any>(`SELECT * FROM admins WHERE username=?`, [String(username || "").trim()]);
  if (!user || !(await verifyPassword(String(password || ""), user.password_hash))) {
    return c.json({ error: "用户名或密码错误" }, 401);
  }
  const s = await getSettings(db);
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
  const [rows, stocks] = await Promise.all([
    db.all<any>(`SELECT p.*, c.name AS category_name FROM products p LEFT JOIN categories c ON c.id=p.category_id ORDER BY p.sort DESC, p.id`),
    stockMap(db),
  ]);
  return c.json(rows.map((p) => ({ ...p, stock: p.delivery_type === "manual" ? p.manual_stock : (stocks.get(p.id) ?? 0) })));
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
    delivery_type: b.delivery_type === "manual" ? "manual" : "auto",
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
  if (status !== undefined && status !== "" && status !== "all") (where.push("c.status=?"), params.push(toInt(status)));
  if (kw) (where.push("c.content LIKE ?"), params.push(`%${kw}%`));
  const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const [rows, total] = await Promise.all([
    db.all(
      `SELECT c.*, p.name AS product_name, o.order_no FROM cards c LEFT JOIN products p ON p.id=c.product_id
       LEFT JOIN orders o ON o.id=c.order_id ${w} ORDER BY c.id DESC LIMIT ? OFFSET ?`,
      [...params, size, (page - 1) * size],
    ),
    db.first<any>(`SELECT COUNT(*) AS n FROM cards c ${w}`, params),
  ]);
  return c.json({ rows, total: total?.n ?? 0 });
});

admin.post("/cards/import", async (c) => {
  const db = c.get("platform").db;
  const b = await c.req.json<{ product_id: number; content: string; is_loop?: boolean; dedupe?: boolean; separator?: string }>();
  const productId = toInt(b.product_id);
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
        `SELECT content FROM cards WHERE product_id=? AND content IN (${chunk.map(() => "?").join(",")})`,
        [productId, ...chunk],
      );
      rows.forEach((r) => existing.add(r.content));
    }
    lines = lines.filter((l) => !existing.has(l));
  }
  if (!lines.length) return c.json({ imported: 0 });
  const ts = now();
  const rows = lines.map((l) => [productId, l, 0, b.is_loop ? 1 : 0, ts]);
  const stmts = buildInserts("cards", ["product_id", "content", "status", "is_loop", "created_at"], rows);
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
  const rows = await db.all<{ content: string }>(`SELECT content FROM cards WHERE product_id=? AND status=0 ORDER BY id`, [toInt(c.req.query("product_id"))]);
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
  if (kw) (where.push("(order_no LIKE ? OR contact LIKE ? OR trade_no LIKE ? OR product_name LIKE ?)"), params.push(`%${kw}%`, `%${kw}%`, `%${kw}%`, `%${kw}%`));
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

