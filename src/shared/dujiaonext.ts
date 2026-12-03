/**
 * Dujiao-Next（Go + GORM，SQLite / PostgreSQL）数据映射
 *
 * 该模块不依赖运行环境：浏览器里用 sql.js 读取上传的 SQLite 文件，服务端用 pg 读取 PostgreSQL，
 * 都通过同一个 Reader 接口调用这里的映射逻辑，产出统一的“标准记录”，再由服务端写入本系统数据库。
 *
 * 与本系统的差异及处理方式：
 * - 金额为 decimal(元)            -> 转为分
 * - 名称/描述为多语言 JSON         -> 优先 zh-CN，其次 zh-TW、en-US
 * - 商品详情为 Markdown            -> 转为 HTML
 * - 商品有 SKU（多规格）           -> 每个 SKU 拆成一个商品；第一个 SKU 沿用原商品 ID，其余为 1000000 + sku_id
 * - 订单为父子结构（子订单=商品行）-> 每个子订单对应本系统一个订单
 * - 查询密码为单向 HMAC            -> 无法迁移，留空
 * - 时间为 UTC
 */
import { marked } from "marked";

export interface Reader {
  /** 使用 ? 作为占位符 */
  all(sql: string, params?: unknown[]): Promise<Record<string, any>[]>;
  hasTable(name: string): Promise<boolean>;
}

/* ------------------------------ 标准记录 ------------------------------ */

export interface CategoryRec { id: number; name: string; icon: string; sort: number; enabled: number; created_at: number }
export interface ProductRec {
  id: number; category_id: number; name: string; summary: string; description: string; cover: string; price: number;
  original_price: number; delivery_type: "auto" | "manual"; manual_stock: number; min_qty: number; max_qty: number;
  buy_prompt: string; wholesale: string; input_label: string; sales: number; sort: number; enabled: number; created_at: number; updated_at: number;
}
export interface CardRec { product_id: number; content: string; status: number; created_at: number }
export interface CouponRec { code: string; type: "fixed" | "percent"; value: number; product_ids: string; remaining: number; enabled: number; expires_at: number; created_at: number }
export interface OrderRec {
  order_no: string; product_id: number; product_name: string; quantity: number; unit_price: number; discount: number; total: number;
  coupon_code: string; contact: string; query_password: string; buyer_input: string; channel_name: string; trade_no: string;
  status: string; delivery: string; ip: string; created_at: number; paid_at: number | null; expires_at: number;
}
export interface ChannelRec { name: string; driver: string; config: Record<string, string> }

export type StepKey = "categories" | "products" | "cards" | "coupons" | "orders" | "payments";
export type StepRecords = CategoryRec[] | ProductRec[] | CardRec[] | CouponRec[] | OrderRec[] | ChannelRec[];

export interface MapOptions {
  imageBase?: string;
  soldCards?: boolean;
}

export interface StepResult {
  records: StepRecords;
  /** 本批读取的源数据行数（小于 limit 表示该步骤结束） */
  read: number;
  lastId: number;
}

/* -------------------------------- 工具 -------------------------------- */

const SKU_ID_OFFSET = 1_000_000;
const LOCALES = ["zh-CN", "zh-TW", "en-US"];

function json<T = any>(v: unknown, def: T): T {
  if (v === null || v === undefined || v === "") return def;
  if (typeof v === "object") return v as T;
  try {
    return JSON.parse(String(v)) as T;
  } catch {
    return def;
  }
}

/** 从多语言对象中取一个值 */
export function pick(v: unknown): string {
  const o = json<Record<string, string> | string>(v, "");
  if (typeof o === "string") return o;
  for (const l of LOCALES) if (o?.[l]) return String(o[l]);
  const first = Object.values(o || {}).find(Boolean);
  return first ? String(first) : "";
}

const cents = (v: unknown) => {
  const n = parseFloat(String(v ?? "0"));
  return isFinite(n) ? Math.round(n * 100) : 0;
};
const int = (v: unknown, d = 0) => {
  const n = parseInt(String(v ?? ""), 10);
  return isFinite(n) ? n : d;
};
const bool = (v: unknown) => v === true || v === 1 || v === "1" || v === "t" || v === "true";
const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));

/** GORM 时间为 UTC；SQLite 中为 "YYYY-MM-DD HH:MM:SS[.fff][+00:00]" 文本，PostgreSQL 为 Date */
function time(v: unknown): number {
  if (v === null || v === undefined || v === "") return 0;
  if (v instanceof Date) return v.getTime();
  if (typeof v === "number") return v < 1e12 ? v * 1000 : v;
  let s = String(v).trim().replace(" ", "T");
  // 截断纳秒精度，Date.parse 只认毫秒
  s = s.replace(/(\.\d{3})\d+/, "$1");
  if (!/[zZ]|[+-]\d\d:?\d\d$/.test(s)) s += "Z";
  const t = Date.parse(s);
  return isNaN(t) ? 0 : t;
}

function absUrl(base: string | undefined, path: string) {
  if (!path) return "";
  if (/^(https?:)?\/\//i.test(path) || path.startsWith("data:")) return path;
  const b = (base || "").replace(/\/+$/, "");
  return b ? `${b}${path.startsWith("/") ? "" : "/"}${path}` : path;
}

function markdown(md: string) {
  if (!md.trim()) return "";
  return marked.parse(md, { async: false, gfm: true, breaks: true }) as string;
}

const placeholders = (n: number) => Array.from({ length: n }, () => "?").join(",");
const live = (r: Record<string, any>) => r.deleted_at === null || r.deleted_at === undefined || r.deleted_at === "";

async function page(r: Reader, table: string, cursor: number, limit: number, where = "") {
  return r.all(`SELECT * FROM ${table} WHERE id > ? ${where} ORDER BY id ASC LIMIT ?`, [cursor, limit]);
}

/** SKU 规格名：可能是 {规格名: 值} 或多语言对象 */
export function specLabel(sku: Record<string, any>) {
  const o = json<Record<string, any>>(sku.spec_values_json, {});
  const keys = Object.keys(o);
  if (keys.length && keys.every((k) => LOCALES.includes(k))) return pick(o);
  const vals = keys.map((k) => (typeof o[k] === "object" ? pick(o[k]) : str(o[k]))).filter(Boolean);
  return vals.join(" / ") || (sku.sku_code !== "DEFAULT" ? str(sku.sku_code) : "");
}

interface SkuInfo {
  /** 按 sort_order DESC, id ASC 排序后的有效 SKU */
  skus: Record<string, any>[];
}

async function loadSkus(r: Reader, productIds: number[]): Promise<Map<number, SkuInfo>> {
  const map = new Map<number, SkuInfo>();
  if (!productIds.length || !(await r.hasTable("product_skus"))) return map;
  const rows = (await r.all(`SELECT * FROM product_skus WHERE product_id IN (${placeholders(productIds.length)})`, productIds)).filter(live);
  rows.sort((a, b) => int(b.sort_order) - int(a.sort_order) || int(a.id) - int(b.id));
  for (const s of rows) {
    const pid = int(s.product_id);
    if (!map.has(pid)) map.set(pid, { skus: [] });
    map.get(pid)!.skus.push(s);
  }
  return map;
}

/** 原 (商品, SKU) 在本系统中对应的商品 ID */
function targetProductId(skus: Map<number, SkuInfo>, productId: number, skuId: number) {
  const info = skus.get(productId);
  if (!info || info.skus.length <= 1 || !skuId || int(info.skus[0].id) === skuId) return productId;
  return SKU_ID_OFFSET + skuId;
}

/** 本系统中，原商品拆分出的全部商品 ID（用于优惠券适用范围） */
function allTargetIds(skus: Map<number, SkuInfo>, productId: number) {
  const info = skus.get(productId);
  if (!info || info.skus.length <= 1) return [productId];
  return info.skus.map((s, i) => (i === 0 ? productId : SKU_ID_OFFSET + int(s.id)));
}

/* ------------------------------- 预览统计 ------------------------------- */

export const COUNT_TABLES = [
  { name: "categories", label: "商品分类" },
  { name: "products", label: "商品" },
  { name: "card_secrets", label: "卡密" },
  { name: "coupons", label: "优惠券" },
  { name: "orders", label: "订单" },
  { name: "payment_channels", label: "支付通道" },
];

export async function preview(r: Reader) {
  const out: { label: string; count: number | null }[] = [];
  for (const t of COUNT_TABLES) {
    if (!(await r.hasTable(t.name))) {
      out.push({ label: t.label, count: null });
      continue;
    }
    const where = t.name === "orders" ? "WHERE deleted_at IS NULL AND parent_id IS NOT NULL" : "WHERE deleted_at IS NULL";
    const [row] = await r.all(`SELECT COUNT(*) AS n FROM ${t.name} ${where}`);
    out.push({ label: t.label, count: int(row?.n) });
  }
  return out;
}

/* -------------------------------- 各步骤 -------------------------------- */

export const STEPS: { key: StepKey; label: string; batch: number }[] = [
  { key: "categories", label: "商品分类", batch: 200 },
  { key: "products", label: "商品", batch: 50 },
  { key: "cards", label: "卡密", batch: 800 },
  { key: "coupons", label: "优惠券", batch: 200 },
  { key: "orders", label: "订单", batch: 100 },
  { key: "payments", label: "支付通道", batch: 100 },
];

export async function runStep(r: Reader, step: StepKey, cursor: number, limit: number, opt: MapOptions): Promise<StepResult> {
  switch (step) {
    case "categories": return categories(r, cursor, limit);
    case "products": return products(r, cursor, limit, opt);
    case "cards": return cards(r, cursor, limit, opt);
    case "coupons": return coupons(r, cursor, limit);
    case "orders": return orders(r, cursor, limit);
    case "payments": return payments(r, cursor, limit);
  }
}

const lastIdOf = (rows: Record<string, any>[], cursor: number) => (rows.length ? int(rows[rows.length - 1].id) : cursor);

async function categories(r: Reader, cursor: number, limit: number): Promise<StepResult> {
  const rows = await page(r, "categories", cursor, limit);
  // 本系统不支持多级分类：子分类名称前加上父分类
  const parentIds = [...new Set(rows.map((x) => int(x.parent_id)).filter(Boolean))];
  const parents = new Map<number, string>();
  if (parentIds.length) {
    for (const p of await r.all(`SELECT id, name_json FROM categories WHERE id IN (${placeholders(parentIds.length)})`, parentIds)) parents.set(int(p.id), pick(p.name_json));
  }
  const records: CategoryRec[] = rows.filter(live).map((x) => {
    const name = pick(x.name_json) || str(x.slug);
    const parent = parents.get(int(x.parent_id));
    return {
      id: int(x.id),
      name: parent ? `${parent} / ${name}` : name,
      icon: str(x.icon),
      sort: int(x.sort_order),
      enabled: bool(x.is_active) ? 1 : 0,
      created_at: time(x.created_at) || Date.now(),
    };
  });
  return { records, read: rows.length, lastId: lastIdOf(rows, cursor) };
}

function wholesaleFor(product: Record<string, any>, sku: Record<string, any> | null) {
  const tiers = json<{ sku_id?: number; sku_code?: string; min_quantity: number; unit_price: string | number }[]>(product.wholesale_prices, []);
  return tiers
    .filter((t) => (!t.sku_id && !t.sku_code) || (sku && (int(t.sku_id) === int(sku.id) || (t.sku_code && t.sku_code === sku.sku_code))))
    .map((t) => ({ qty: int(t.min_quantity), price: cents(t.unit_price) }))
    .filter((t) => t.qty > 0 && t.price > 0)
    .sort((a, b) => a.qty - b.qty)
    .map((t) => `${t.qty}=${(t.price / 100).toFixed(2)}`)
    .join("\n");
}

function inputLabel(product: Record<string, any>) {
  const schema = json<{ fields?: { label?: unknown; key?: string; required?: boolean }[] }>(product.manual_form_schema_json, {});
  const f = schema.fields?.[0];
  return f ? pick(f.label) || str(f.key) : "";
}

const stock = (v: unknown) => {
  const n = int(v);
  return n < 0 ? 999999 : n; // -1 表示不限
};

async function products(r: Reader, cursor: number, limit: number, opt: MapOptions): Promise<StepResult> {
  const rows = await page(r, "products", cursor, limit);
  const valid = rows.filter(live);
  const skus = await loadSkus(r, valid.map((p) => int(p.id)));
  const records: ProductRec[] = [];
  for (const p of valid) {
    const title = pick(p.title_json) || str(p.slug);
    const images = json<string[]>(p.images, []);
    const base = {
      category_id: int(p.category_id),
      summary: pick(p.description_json).slice(0, 200),
      description: markdown(pick(p.content_json)),
      cover: absUrl(opt.imageBase, str(images[0])),
      original_price: 0,
      delivery_type: (str(p.fulfillment_type) === "auto" ? "auto" : "manual") as "auto" | "manual",
      min_qty: Math.max(1, int(p.min_purchase_quantity, 1)),
      max_qty: Math.max(0, int(p.max_purchase_quantity)),
      buy_prompt: "",
      input_label: inputLabel(p),
      sort: int(p.sort_order),
      created_at: time(p.created_at) || Date.now(),
      updated_at: time(p.updated_at) || Date.now(),
    };
    const list = skus.get(int(p.id))?.skus ?? [];
    if (list.length <= 1) {
      const s = list[0] ?? null;
      records.push({
        ...base,
        id: int(p.id),
        name: title,
        price: cents(s ? s.price_amount : p.price_amount),
        manual_stock: stock(s ? s.manual_stock_total : p.manual_stock_total),
        wholesale: wholesaleFor(p, s),
        sales: int(s ? s.manual_stock_sold : p.manual_stock_sold),
        enabled: bool(p.is_active) && (!s || bool(s.is_active)) ? 1 : 0,
      });
      continue;
    }
    list.forEach((s, i) => {
      const spec = specLabel(s);
      records.push({
        ...base,
        id: i === 0 ? int(p.id) : SKU_ID_OFFSET + int(s.id),
        name: spec ? `${title} - ${spec}` : title,
        price: cents(s.price_amount),
        manual_stock: stock(s.manual_stock_total),
        wholesale: wholesaleFor(p, s),
        sales: int(s.manual_stock_sold),
        sort: int(p.sort_order),
        enabled: bool(p.is_active) && bool(s.is_active) ? 1 : 0,
      });
    });
  }
  return { records, read: rows.length, lastId: lastIdOf(rows, cursor) };
}

async function cards(r: Reader, cursor: number, limit: number, opt: MapOptions): Promise<StepResult> {
  const rows = await page(r, "card_secrets", cursor, limit);
  // reserved（被未支付订单占用）的卡密视为未售出
  const valid = rows.filter(live).filter((c) => opt.soldCards || str(c.status) !== "used");
  const skus = await loadSkus(r, [...new Set(valid.map((c) => int(c.product_id)))]);
  const records: CardRec[] = valid.map((c) => ({
    product_id: targetProductId(skus, int(c.product_id), int(c.sku_id)),
    content: str(c.secret),
    status: str(c.status) === "used" ? 1 : 0,
    created_at: time(c.created_at) || Date.now(),
  }));
  return { records, read: rows.length, lastId: lastIdOf(rows, cursor) };
}

async function coupons(r: Reader, cursor: number, limit: number): Promise<StepResult> {
  const rows = (await page(r, "coupons", cursor, limit));
  const valid = rows.filter(live);
  const refs = valid.map((c) => json<number[]>(c.scope_ref_ids, []).map((x) => int(x)));
  const skus = await loadSkus(r, [...new Set(refs.flat())]);
  const records: CouponRec[] = valid.map((c, i) => {
    const limitN = int(c.usage_limit);
    const ids = refs[i].flatMap((pid) => allTargetIds(skus, pid));
    const percent = str(c.type) === "percent";
    return {
      code: str(c.code),
      type: percent ? "percent" : "fixed",
      value: percent ? Math.round(parseFloat(str(c.value)) || 0) : cents(c.value),
      product_ids: ids.join(","),
      remaining: limitN === 0 ? -1 : Math.max(0, limitN - int(c.used_count)),
      enabled: bool(c.is_active) ? 1 : 0,
      expires_at: time(c.ends_at),
      created_at: time(c.created_at) || Date.now(),
    };
  });
  return { records, read: rows.length, lastId: lastIdOf(rows, cursor) };
}

const ORDER_STATUS: Record<string, string> = {
  pending_payment: "expired",
  paid: "paid",
  fulfilling: "paid",
  partially_delivered: "delivered",
  delivered: "delivered",
  completed: "delivered",
  canceled: "expired",
  refunded: "failed",
  partially_refunded: "failed",
};

async function orders(r: Reader, cursor: number, limit: number): Promise<StepResult> {
  // 按父订单分页
  const parentRows = await page(r, "orders", cursor, limit, "AND parent_id IS NULL");
  const parents = parentRows.filter(live);
  if (!parents.length) return { records: [], read: parentRows.length, lastId: lastIdOf(parentRows, cursor) };
  const parentIds = parents.map((p) => int(p.id));

  const children = (await r.all(`SELECT * FROM orders WHERE parent_id IN (${placeholders(parentIds.length)})`, parentIds)).filter(live);
  const childrenOf = new Map<number, Record<string, any>[]>();
  for (const c of children) {
    const k = int(c.parent_id);
    childrenOf.set(k, [...(childrenOf.get(k) || []), c]);
  }
  // 子订单 + 没有子订单的旧数据（父订单自身带商品行）
  const lineOrders = parents.flatMap((p) => childrenOf.get(int(p.id))?.sort((a, b) => int(a.id) - int(b.id)) ?? [p]);
  const lineIds = lineOrders.map((o) => int(o.id));

  const items = await r.all(`SELECT * FROM order_items WHERE order_id IN (${placeholders(lineIds.length)})`, lineIds);
  const itemOf = new Map<number, Record<string, any>>();
  for (const it of items.filter(live)) if (!itemOf.has(int(it.order_id))) itemOf.set(int(it.order_id), it);

  const fulfill = new Map<number, string>();
  if (await r.hasTable("fulfillments")) {
    for (const f of (await r.all(`SELECT order_id, payload, status FROM fulfillments WHERE order_id IN (${placeholders(lineIds.length)})`, lineIds)))
      if (str(f.status) === "delivered") fulfill.set(int(f.order_id), str(f.payload));
  }

  const pay = new Map<number, { channel: string; trade: string }>();
  if (await r.hasTable("payments")) {
    const ps = await r.all(`SELECT order_id, channel_id, provider_ref, status FROM payments WHERE order_id IN (${placeholders(parentIds.length)})`, parentIds);
    const chIds = [...new Set(ps.map((p) => int(p.channel_id)).filter(Boolean))];
    const chName = new Map<number, string>();
    if (chIds.length) for (const c of await r.all(`SELECT id, name FROM payment_channels WHERE id IN (${placeholders(chIds.length)})`, chIds)) chName.set(int(c.id), str(c.name));
    for (const p of ps) if (str(p.status) === "success") pay.set(int(p.order_id), { channel: chName.get(int(p.channel_id)) || "", trade: str(p.provider_ref) });
  }

  const userIds = [...new Set(parents.map((p) => int(p.user_id)).filter(Boolean))];
  const emails = new Map<number, string>();
  if (userIds.length && (await r.hasTable("users"))) for (const u of await r.all(`SELECT id, email FROM users WHERE id IN (${placeholders(userIds.length)})`, userIds)) emails.set(int(u.id), str(u.email));

  const skus = await loadSkus(r, [...new Set(items.map((it) => int(it.product_id)))]);
  const parentById = new Map(parents.map((p) => [int(p.id), p]));

  const records: OrderRec[] = [];
  for (const o of lineOrders) {
    const parent = parentById.get(int(o.parent_id)) || o;
    const it = itemOf.get(int(o.id));
    if (!it) continue;
    const siblings = childrenOf.get(int(parent.id))?.length ?? 0;
    const qty = Math.max(1, int(it.quantity, 1));
    const total = cents(o.total_amount);
    const original = cents(o.original_amount) || cents(it.original_total_price) || total;
    const status = ORDER_STATUS[str(o.status)] || "expired";
    const snap = json<{ sku_code?: string; spec_values?: unknown }>(it.sku_snapshot_json, {});
    const spec = snap.spec_values ? specLabel({ spec_values_json: snap.spec_values, sku_code: snap.sku_code }) : "";
    const title = pick(it.title_json);
    const form = json<Record<string, unknown>>(it.manual_form_submission_json, {});
    const p = pay.get(int(parent.id));
    const created = time(o.created_at) || time(parent.created_at) || Date.now();
    records.push({
      // 只有一个商品的订单沿用买家看到的父订单号
      order_no: siblings <= 1 ? str(parent.order_no) : str(o.order_no),
      product_id: targetProductId(skus, int(it.product_id), int(it.sku_id)),
      product_name: spec ? `${title} - ${spec}` : title,
      quantity: qty,
      unit_price: cents(it.unit_price),
      discount: Math.max(0, original - total),
      total,
      coupon_code: "",
      contact: str(parent.guest_email) || emails.get(int(parent.user_id)) || "",
      query_password: "",
      buyer_input: Object.entries(form).map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : str(v)}`).join("\n"),
      channel_name: p?.channel || "",
      trade_no: p?.trade || "",
      status,
      delivery: status === "delivered" ? fulfill.get(int(o.id)) || "" : "",
      ip: str(parent.client_ip),
      created_at: created,
      paid_at: time(o.paid_at) || time(parent.paid_at) || null,
      expires_at: created,
    });
  }
  return { records, read: parentRows.length, lastId: lastIdOf(parentRows, cursor) };
}

const EPAY_TYPE: Record<string, string> = { wechat: "wxpay", wxpay: "wxpay", alipay: "alipay", qqpay: "qqpay", usdt: "usdt" };

async function payments(r: Reader, cursor: number, limit: number): Promise<StepResult> {
  if (!(await r.hasTable("payment_channels"))) return { records: [], read: 0, lastId: cursor };
  const rows = await page(r, "payment_channels", cursor, limit);
  const records: ChannelRec[] = [];
  for (const c of rows.filter(live)) {
    const cfg = json<Record<string, any>>(c.config_json, {});
    const provider = str(c.provider_type);
    const type = str(c.channel_type);
    // epay v2 使用 RSA 签名，本系统暂不支持
    if (provider === "epay" && str(cfg.epay_version || "v1") === "v1" && cfg.merchant_key) {
      records.push({ name: str(c.name), driver: "epay", config: { gateway: str(cfg.gateway_url), pid: str(cfg.merchant_id), key: str(cfg.merchant_key), type: EPAY_TYPE[type] || "" } });
    } else if (provider === "official" && type === "alipay") {
      records.push({ name: str(c.name), driver: "alipay_f2f", config: { app_id: str(cfg.app_id), private_key: str(cfg.private_key), alipay_public_key: str(cfg.alipay_public_key), gateway: str(cfg.gateway_url) } });
    } else if (provider === "epusdt") {
      // Dujiao-Next 中 secret_key 为签名密钥（即 Epusdt 的 API Token），token 字段表示币种
      records.push({ name: str(c.name), driver: "epusdt", config: { api_url: str(cfg.gateway_url), token: str(cfg.secret_key) } });
    }
  }
  return { records, read: rows.length, lastId: lastIdOf(rows, cursor) };
}
