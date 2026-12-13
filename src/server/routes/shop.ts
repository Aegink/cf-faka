import { Hono, type Context } from "hono";
import type { AppEnv } from "../platform";
import { DRIVERS } from "../payments";
import { orderToken, timingSafeEqual } from "../services/auth";
import { markPaid } from "../services/order";
import { describeProduct, loadOptions, resolveSelection, stockIndex } from "../services/catalog";
import { getSettings, PUBLIC_KEYS } from "../services/settings";
import { turnstileEnabled, verifyTurnstile } from "../services/turnstile";
import { getPlugin, pluginContext } from "../upstream";
import { hashQueryPassword, hit, keyOf, lockedFor, lockMessage, reset, rules, verifyQueryPassword } from "../services/ratelimit";
import { fulfillParts } from "../services/fulfill";
import { watchPayments } from "../services/paywatch";
import { genOrderNo, isEmail, now, parseWholesale, toInt } from "../services/util";

export function clientIp(c: Context<any>) {
  return (c.get("platform") as AppEnv["Variables"]["platform"]).clientIp(c);
}

export function requestOrigin(c: Context) {
  const url = new URL(c.req.url);
  const proto = c.req.header("x-forwarded-proto") || url.protocol.replace(":", "");
  const host = c.req.header("x-forwarded-host") || c.req.header("host") || url.host;
  return `${proto}://${host}`;
}

async function siteBase(c: Context<AppEnv>) {
  const s = await getSettings(c.get("platform").db);
  return (s.site_url || requestOrigin(c)).replace(/\/+$/, "");
}

export const shop = new Hono<AppEnv>();

function tooMany(c: Context, seconds: number) {
  c.header("Retry-After", String(seconds));
  return c.json({ error: lockMessage(seconds), code: "rate_limited", retry_after: seconds }, 429);
}

shop.get("/site", async (c) => {
  const db = c.get("platform").db;
  const s = await getSettings(db);
  const site: Record<string, string> = {};
  for (const k of PUBLIC_KEYS) site[k] = s[k];
  site.turnstile_enabled = turnstileEnabled(s) ? "1" : "0";
  const channels = await db.all(`SELECT id, name, driver FROM payment_channels WHERE enabled=1 ORDER BY sort DESC, id`);
  return c.json({ site, channels });
});

shop.get("/catalog", async (c) => {
  const db = c.get("platform").db;
  const [categories, products, stockOf, options] = await Promise.all([
    db.all(`SELECT id, name, icon FROM categories WHERE enabled=1 ORDER BY sort DESC, id`),
    db.all<any>(
      `SELECT id, category_id, name, summary, cover, price, original_price, delivery_type, manual_stock, sales, wholesale
       FROM products WHERE enabled=1 ORDER BY sort DESC, id`,
    ),
    stockIndex(db),
    loadOptions(db),
  ]);
  return c.json({
    categories,
    products: products.map(({ manual_stock, wholesale, ...p }) => {
      const d = describeProduct({ ...p, manual_stock }, options.get(p.id) || [], stockOf);
      return {
        ...p,
        delivery_type: p.delivery_type === "manual" ? "manual" : "auto",
        has_wholesale: !!wholesale,
        has_options: d.singles.length + d.addons.length > 0,
        price: d.price_from,
        price_to: d.price_to,
        stock: d.stock,
      };
    }),
  });
});

shop.get("/products/:id", async (c) => {
  const db = c.get("platform").db;
  const p = await db.first<any>(`SELECT * FROM products WHERE id=? AND enabled=1`, [toInt(c.req.param("id"))]);
  if (!p) return c.json({ error: "商品不存在或已下架" }, 404);
  const [stockOf, options] = await Promise.all([stockIndex(db), loadOptions(db, [p.id])]);
  const d = describeProduct(p, options.get(p.id) || [], stockOf);
  const { manual_stock, enabled, created_at, updated_at, upstream_id, upstream_ref, upstream_cost, upstream_stock, upstream_meta, ...rest } = p;
  return c.json({
    ...rest,
    // 对买家隐藏货源细节：上游发货显示为自动发货
    delivery_type: p.delivery_type === "manual" ? "manual" : "auto",
    stock: d.stock,
    wholesale: parseWholesale(p.wholesale),
    options: d.singles.map((o) => ({ ...o, delivery_type: o.delivery_type === "manual" ? "manual" : "auto" })),
    addons: d.addons.map((o) => ({ ...o, delivery_type: o.delivery_type === "manual" ? "manual" : "auto" })),
  });
});

shop.post("/coupons/check", async (c) => {
  const db = c.get("platform").db;
  const { code, product_id } = await c.req.json<{ code: string; product_id: number }>();
  const ipKey = `cp:ip:${clientIp(c)}`;
  const wait = await lockedFor(db, [ipKey]);
  if (wait) return tooMany(c, wait);
  const coupon = await findCoupon(db, code, product_id);
  if (!coupon) {
    await hit(db, ipKey, rules(await getSettings(db)).couponFails);
    return c.json({ error: "优惠码无效或已用完" }, 400);
  }
  return c.json({ type: coupon.type, value: coupon.value });
});

async function findCoupon(db: AppEnv["Variables"]["platform"]["db"], code: string, productId: number) {
  if (!code) return null;
  const coupon = await db.first<any>(`SELECT * FROM coupons WHERE code=? AND enabled=1`, [code.trim()]);
  if (!coupon) return null;
  if (coupon.remaining === 0) return null;
  if (coupon.expires_at && coupon.expires_at < now()) return null;
  if (coupon.product_ids) {
    const ids = String(coupon.product_ids).split(",").map((x) => toInt(x));
    if (!ids.includes(productId)) return null;
  }
  return coupon;
}

shop.post("/orders", async (c) => {
  const platform = c.get("platform");
  const db = platform.db;
  const s = await getSettings(db);
  const body = await c.req.json<any>();
  const productId = toInt(body.product_id);
  const quantity = toInt(body.quantity, 1);
  const contact = String(body.contact || "").trim();
  const queryPassword = String(body.query_password || "").trim();
  const buyerInput = String(body.buyer_input || "").trim().slice(0, 1000);
  const channelId = toInt(body.channel_id);

  if (turnstileEnabled(s)) {
    const v = await verifyTurnstile(s.turnstile_secret_key, String(body.turnstile_token || ""), clientIp(c));
    if (!v.ok) return c.json({ error: "人机验证失败，请重新验证", code: "turnstile_failed" }, 400);
  }

  const p = await db.first<any>(`SELECT * FROM products WHERE id=? AND enabled=1`, [productId]);
  if (!p) return c.json({ error: "商品不存在或已下架" }, 400);
  if (!contact) return c.json({ error: "请填写联系方式" }, 400);
  if (s.contact_type === "email" && !isEmail(contact)) return c.json({ error: "请填写正确的邮箱地址" }, 400);
  if (contact.length > 120) return c.json({ error: "联系方式过长" }, 400);
  if (p.input_label && !buyerInput) return c.json({ error: `请填写${p.input_label}` }, 400);
  if (quantity < Math.max(1, p.min_qty)) return c.json({ error: `最少购买 ${Math.max(1, p.min_qty)} 件` }, 400);
  if (p.max_qty > 0 && quantity > p.max_qty) return c.json({ error: `最多购买 ${p.max_qty} 件` }, 400);
  const sel = await resolveSelection(db, p, body.option_id, body.addon_ids, quantity);
  if ("error" in sel) return c.json({ error: sel.error }, 400);

  const unit = sel.unit;
  const subtotal = unit * quantity;
  let discount = 0;
  let couponId: number | null = null;
  let couponCode = "";
  if (body.coupon) {
    const ipKey = `cp:ip:${clientIp(c)}`;
    const wait = await lockedFor(db, [ipKey]);
    if (wait) return tooMany(c, wait);
    const coupon = await findCoupon(db, String(body.coupon), productId);
    if (!coupon) {
      await hit(db, ipKey, rules(s).couponFails);
      return c.json({ error: "优惠码无效或已用完" }, 400);
    }
    discount = coupon.type === "percent" ? Math.floor((subtotal * coupon.value) / 100) : coupon.value;
    discount = Math.min(discount, subtotal);
    if (coupon.remaining > 0) {
      const r = await db.run(`UPDATE coupons SET remaining = remaining - 1 WHERE id=? AND remaining > 0`, [coupon.id]);
      if (r.changes !== 1) return c.json({ error: "优惠码已用完" }, 400);
    }
    couponId = coupon.id;
    couponCode = coupon.code;
  }
  const total = subtotal - discount;

  let channel: any = null;
  if (total > 0) {
    channel = await db.first<any>(`SELECT id, name FROM payment_channels WHERE id=? AND enabled=1`, [channelId]);
    if (!channel) return c.json({ error: "请选择支付方式" }, 400);
  }

  const orderNo = genOrderNo();
  const expireMin = Math.max(1, toInt(s.order_expire_minutes, 15));
  await db.run(
    `INSERT INTO orders (order_no, product_id, product_name, quantity, unit_price, discount, total, coupon_id, coupon_code,
      contact, query_password, buyer_input, channel_id, channel_name, status, ip, created_at, expires_at, options)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'pending', ?, ?, ?, ?)`,
    [
      orderNo, p.id, sel.label, quantity, unit, discount, total, couponId, couponCode,
      contact, await hashQueryPassword(queryPassword, s.jwt_secret), buyerInput, channel?.id ?? null, channel?.name ?? "",
      clientIp(c), now(), now() + expireMin * 60_000, sel.snapshot,
    ],
  );
  if (total === 0) await markPaid(platform, orderNo, "FREE", requestOrigin(c));
  return c.json({ order_no: orderNo, token: await orderToken(orderNo, s.jwt_secret) });
});

async function publicOrder(c: Context<AppEnv>, order: any, withSecret: boolean) {
  const s = await getSettings(c.get("platform").db);
  return {
    order_no: order.order_no,
    product_id: order.product_id,
    product_name: order.product_name,
    quantity: order.quantity,
    unit_price: order.unit_price,
    discount: order.discount,
    total: order.total,
    contact: withSecret ? order.contact : maskContact(order.contact),
    channel_id: order.channel_id,
    channel_name: order.channel_name,
    status: order.status,
    created_at: order.created_at,
    paid_at: order.paid_at,
    expires_at: order.expires_at,
    delivery: withSecret ? order.delivery : "",
    buyer_input: withSecret ? order.buyer_input : "",
    options: order.options ? JSON.parse(order.options) : null,
    token: withSecret ? await orderToken(order.order_no, s.jwt_secret) : undefined,
  };
}

shop.get("/orders/:no", async (c) => {
  const db = c.get("platform").db;
  const s = await getSettings(db);
  let order = await db.first<any>(`SELECT * FROM orders WHERE order_no=?`, [c.req.param("no")]);
  if (!order) return c.json({ error: "订单不存在" }, 404);
  // 链上收款等本地监听型通道：买家停留在订单页轮询时顺带查询到账（按通道节流）
  if (order.status === "pending" && order.channel_id) {
    const ch = await db.first<any>(`SELECT driver FROM payment_channels WHERE id=?`, [order.channel_id]);
    if (ch && DRIVERS[ch.driver]?.watch) {
      const n = await watchPayments(c.get("platform"), requestOrigin(c), { channelId: order.channel_id }).catch(() => 0);
      if (n) order = (await db.first<any>(`SELECT * FROM orders WHERE id=?`, [order.id])) ?? order;
    }
  }
  const token = c.req.query("token") || "";
  const ok = token && timingSafeEqual(token, await orderToken(order.order_no, s.jwt_secret));
  return c.json(await publicOrder(c, order, !!ok));
});

shop.post("/orders/:no/pay", async (c) => {
  const platform = c.get("platform");
  const db = platform.db;
  const s = await getSettings(db);
  const order = await db.first<any>(`SELECT * FROM orders WHERE order_no=?`, [c.req.param("no")]);
  if (!order) return c.json({ error: "订单不存在" }, 404);
  if (order.status !== "pending") return c.json({ action: { type: "paid" } });
  if (order.expires_at && order.expires_at < now()) return c.json({ error: "订单已过期，请重新下单" }, 400);
  const body = await c.req.json<any>().catch(() => ({}));
  if (body.channel_id && toInt(body.channel_id) !== order.channel_id) {
    const ch = await db.first<any>(`SELECT id, name FROM payment_channels WHERE id=? AND enabled=1`, [toInt(body.channel_id)]);
    if (ch) {
      await db.run(`UPDATE orders SET channel_id=?, channel_name=? WHERE id=?`, [ch.id, ch.name, order.id]);
      order.channel_id = ch.id;
    }
  }
  const channel = await db.first<any>(`SELECT * FROM payment_channels WHERE id=? AND enabled=1`, [order.channel_id]);
  if (!channel) return c.json({ error: "支付方式不可用" }, 400);
  const driver = DRIVERS[channel.driver];
  if (!driver) return c.json({ error: "不支持的支付方式" }, 400);
  const base = await siteBase(c);
  const token = await orderToken(order.order_no, s.jwt_secret);
  try {
    const action = await driver.create(JSON.parse(channel.config || "{}"), {
      orderNo: order.order_no,
      amount: order.total,
      subject: `${order.product_name} x${order.quantity}`,
      notifyUrl: `${base}/api/pay/notify/${channel.id}`,
      returnUrl: `${base}/order/${order.order_no}?token=${token}`,
      ip: clientIp(c),
      siteName: s.site_name,
      db,
      channelId: channel.id,
      expiresAt: order.expires_at,
    });
    return c.json({ action });
  } catch (e: any) {
    console.error("create payment failed", e);
    return c.json({ error: e?.message || "创建支付失败" }, 500);
  }
});

shop.post("/orders/query", async (c) => {
  const db = c.get("platform").db;
  const s = await getSettings(db);
  const r = rules(s);
  const { keyword, password } = await c.req.json<{ keyword: string; password?: string }>();
  const kw = String(keyword || "").trim().slice(0, 200);
  if (!kw) return c.json({ error: "请输入订单号或联系方式" }, 400);
  const ip = clientIp(c);
  const ipKey = `qf:ip:${ip}`;
  const kwKey = await keyOf("qf:kw", kw);

  // ① 请求频率（无论成功失败都计数）
  if (await hit(db, `qr:ip:${ip}`, r.queryRequests)) return tooMany(c, await lockedFor(db, [`qr:ip:${ip}`]));
  // ② 失败锁定：按 IP，以及按查询的订单号/联系方式（防止分布式爆破同一个订单）
  const wait = await lockedFor(db, [ipKey, kwKey]);
  if (wait) return tooMany(c, wait);

  const rows = await db.all<any>(`SELECT * FROM orders WHERE order_no=? OR contact=? ORDER BY id DESC LIMIT 20`, [kw, kw]);
  const pwd = String(password || "");
  const authorized: any[] = [];
  let needPassword = 0;
  let wrongPassword = false;
  for (const o of rows) {
    if (o.query_password) {
      if (await verifyQueryPassword(o.query_password, pwd, s.jwt_secret)) authorized.push(o);
      else {
        needPassword++;
        if (pwd) wrongPassword = true;
      }
    } else {
      authorized.push(o);
    }
  }

  // 没找到、全部未通过、或密码错误都算一次失败（即使同一联系方式下有无需密码的订单，猜密码也会被计数）
  const failed = rows.length === 0 || authorized.length === 0 || wrongPassword;
  if (failed) {
    const lockedIp = await hit(db, ipKey, r.queryFails);
    const lockedKw = await hit(db, kwKey, r.queryFails);
    if ((lockedIp || lockedKw) && !authorized.length) return tooMany(c, await lockedFor(db, [ipKey, kwKey]));
  } else {
    await reset(db, kwKey);
  }

  const result = [];
  for (const o of authorized) result.push(await publicOrder(c, o, true));
  // 未通过验证的订单不返回任何详情，只告诉买家有几个订单需要密码
  return c.json({ orders: result, need_password: needPassword });
});

/**
 * 货源插件的上游回调：由插件校验签名并给出上游订单号；系统不直接信任回调内容，而是立即向上游查询订单再发货。
 */
shop.post("/upstream/callback/:sourceId", async (c) => {
  const platform = c.get("platform");
  const db = platform.db;
  const src = await db.first<any>(`SELECT * FROM upstream_sources WHERE id=?`, [toInt(c.req.param("sourceId"))]);
  const plugin = src && getPlugin(src.type);
  if (!src || !plugin?.callback) return c.json({ ok: false }, 404);
  const raw = await c.req.text();
  const r = await plugin.callback(pluginContext(src), { header: (n: string) => c.req.header(n), body: raw }).catch(() => null);
  if (!r) return c.json({ ok: false, error: "invalid signature" }, 401);
  const part = await db.first<any>(
    `SELECT p.* FROM order_parts p JOIN upstream_bindings b ON b.id = p.binding_id WHERE b.source_id=? AND p.remote=?`,
    [src.id, r.remote],
  );
  if (part && part.status === "pending") {
    await db.run(`UPDATE order_parts SET next_at=0 WHERE id=?`, [part.id]);
    const order = await db.first<any>(`SELECT * FROM orders WHERE id=?`, [part.order_id]);
    if (order?.status === "paid") platform.waitUntil(fulfillParts(platform, order, null, requestOrigin(c)));
  }
  return c.json(r.reply ?? { ok: true });
});

/** 支付回调（异步通知） */
shop.all("/pay/notify/:channelId", async (c) => {
  const platform = c.get("platform");
  const db = platform.db;
  const channel = await db.first<any>(`SELECT * FROM payment_channels WHERE id=?`, [toInt(c.req.param("channelId"))]);
  if (!channel) return c.text("channel not found", 404);
  const driver = DRIVERS[channel.driver];
  if (!driver) return c.text("driver not found", 404);
  // 本地监听型通道没有平台回调：请求回调地址只会触发一次到账查询（结果以链上数据为准，可用外部定时器调用）
  if (driver.watch) {
    const n = await watchPayments(platform, requestOrigin(c), { channelId: channel.id, interval: 5_000 });
    return c.json({ ok: true, confirmed: n });
  }
  if (!driver.notify) return c.text("notify not supported", 404);
  const result = await driver.notify(JSON.parse(channel.config || "{}"), c.req.raw);
  if (!result.ok || !result.orderNo) return c.text(result.reply);
  const order = await db.first<any>(`SELECT * FROM orders WHERE order_no=?`, [result.orderNo]);
  if (!order) return c.text("order not found", 404);
  if (result.amount !== undefined && result.amount + 1 < order.total) {
    console.error(`amount mismatch for ${order.order_no}: paid ${result.amount}, expect ${order.total}`);
    return c.text("amount mismatch", 400);
  }
  await markPaid(platform, order.order_no, result.tradeNo || "", requestOrigin(c));
  return c.text(result.reply);
});

function maskContact(s: string) {
  const [local, domain] = s.split("@");
  const head = local.slice(0, Math.min(3, Math.ceil(local.length / 3)));
  return `${head}***${domain ? "@" + domain : ""}`;
}
