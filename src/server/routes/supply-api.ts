import { Hono, type Context } from "hono";
import type { AppEnv } from "../platform";
import { getSettings } from "../services/settings";
import { clientProducts, createSupplyOrder, sha256Hex, SupplyError, supplyOrderView, supplyPrice, type SupplyClient } from "../services/supply";
import { describeProduct, loadOptions, stockIndex } from "../services/catalog";
import { toInt } from "../services/util";
import { clientIp, requestOrigin } from "./shop";

type SupplyEnv = AppEnv & { Variables: { client: SupplyClient } };

/**
 * 供货 API（给下游客户使用）
 * 认证：Authorization: Bearer <API Key>，或 X-Api-Key: <API Key>
 * 金额单位：分
 */
export const supplyApi = new Hono<SupplyEnv>();

const fail = (c: Context, status: number, code: string, message: string) => c.json({ ok: false, error: { code, message } }, status as any);

function ipAllowed(whitelist: string, ip: string) {
  const list = whitelist.split(/[\s,，]+/).map((x) => x.trim()).filter(Boolean);
  return !list.length || list.includes(ip);
}

supplyApi.use("*", async (c, next) => {
  const db = c.get("platform").db;
  const s = await getSettings(db);
  if (s.supply_api_enabled !== "1") return fail(c, 403, "api_disabled", "供货 API 未开启");
  const key = (c.req.header("authorization") || "").replace(/^Bearer\s+/i, "").trim() || (c.req.header("x-api-key") || "").trim();
  if (!key) return fail(c, 401, "unauthorized", "缺少 API Key");
  const client = await db.first<SupplyClient>(`SELECT * FROM supply_clients WHERE api_key_hash = ?`, [await sha256Hex(key)]);
  if (!client) return fail(c, 401, "unauthorized", "API Key 无效");
  if (!client.enabled) return fail(c, 403, "client_disabled", "账号已停用");
  const ip = clientIp(c);
  if (!ipAllowed(client.ip_whitelist, ip)) return fail(c, 403, "ip_not_allowed", `IP ${ip} 不在白名单中`);
  c.set("client", client);
  c.get("platform").waitUntil(db.run(`UPDATE supply_clients SET last_used_at = ? WHERE id = ?`, [Date.now(), client.id]));
  return next();
});

supplyApi.onError((err, c) => {
  if (err instanceof SupplyError) return fail(c, err.status, err.code, err.message);
  console.error("supply api error", err);
  return fail(c, 500, "internal_error", "服务器错误");
});

supplyApi.get("/balance", (c) => {
  const cl = c.get("client");
  return c.json({ ok: true, data: { name: cl.name, balance: cl.balance, discount: cl.discount } });
});

function productView(p: any, d: ReturnType<typeof describeProduct>, discount: number) {
  const opt = (o: (typeof d.singles)[number]) => ({ id: o.id, name: o.name, price: supplyPrice(o.price, discount, 0), retail_price: o.price, stock: o.stock });
  return {
    id: p.id,
    name: p.name,
    category: p.category_name || "",
    summary: p.summary,
    cover: p.cover,
    delivery_type: p.delivery_type === "manual" ? "manual" : "auto",
    retail_price: p.price,
    price: p.supply_price,
    min_qty: Math.max(1, p.min_qty),
    buyer_input_label: p.input_label || null,
    stock: d.stock,
    /** 单选规格：下单时必须传 option_id，单价为规格的 price */
    options: d.singles.map(opt),
    /** 多选附加项：下单时可传 addon_ids，单价加上附加项的 price */
    addons: d.addons.map(opt),
  };
}

async function views(db: any, client: SupplyClient, productId?: number) {
  const rows = await clientProducts(db, client, productId);
  const [stockOf, options] = await Promise.all([stockIndex(db), loadOptions(db, rows.map((r) => r.id))]);
  return rows.map((p) => ({ ...productView(p, describeProduct(p, options.get(p.id) || [], stockOf), client.discount), description: p.description }));
}

supplyApi.get("/products", async (c) => {
  const list = await views(c.get("platform").db, c.get("client"));
  return c.json({ ok: true, data: list.map(({ description, ...x }) => x) });
});

supplyApi.get("/products/:id", async (c) => {
  const [p] = await views(c.get("platform").db, c.get("client"), toInt(c.req.param("id")));
  if (!p) return fail(c, 404, "product_unavailable", "商品不存在、已下架或未对你开放");
  return c.json({ ok: true, data: p });
});

supplyApi.post("/orders", async (c) => {
  const body = await c.req.json<any>().catch(() => null);
  if (!body) return fail(c, 400, "invalid_body", "请求体必须是 JSON");
  const { order, duplicated } = await createSupplyOrder(c.get("platform"), c.get("client"), body, { ip: clientIp(c), origin: requestOrigin(c) });
  const fresh = await c.get("platform").db.first<{ balance: number }>(`SELECT balance FROM supply_clients WHERE id = ?`, [c.get("client").id]);
  return c.json({ ok: true, data: { ...supplyOrderView(order), duplicated, balance: fresh?.balance ?? 0 } }, duplicated ? 200 : 201);
});

supplyApi.get("/orders", async (c) => {
  const db = c.get("platform").db;
  const cl = c.get("client");
  const ref = c.req.query("out_trade_no");
  if (ref) {
    const o = await db.first<any>(`SELECT * FROM orders WHERE supply_client_id = ? AND supply_ref = ?`, [cl.id, ref]);
    return o ? c.json({ ok: true, data: supplyOrderView(o) }) : fail(c, 404, "order_not_found", "订单不存在");
  }
  const page = Math.max(1, toInt(c.req.query("page"), 1));
  const size = Math.min(100, Math.max(1, toInt(c.req.query("size"), 20)));
  const [rows, total] = await Promise.all([
    db.all<any>(`SELECT * FROM orders WHERE supply_client_id = ? ORDER BY id DESC LIMIT ? OFFSET ?`, [cl.id, size, (page - 1) * size]),
    db.first<{ n: number }>(`SELECT COUNT(*) AS n FROM orders WHERE supply_client_id = ?`, [cl.id]),
  ]);
  return c.json({ ok: true, data: { items: rows.map(supplyOrderView), total: total?.n ?? 0, page, size } });
});

supplyApi.get("/orders/:no", async (c) => {
  const o = await c.get("platform").db.first<any>(`SELECT * FROM orders WHERE supply_client_id = ? AND order_no = ?`, [c.get("client").id, c.req.param("no")]);
  return o ? c.json({ ok: true, data: supplyOrderView(o) }) : fail(c, 404, "order_not_found", "订单不存在");
});

supplyApi.all("*", (c) => fail(c, 404, "not_found", "接口不存在"));
