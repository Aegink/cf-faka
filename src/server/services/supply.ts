import type { DB, Platform } from "../platform";
import { deliverOrder } from "./order";
import { resolveSelection } from "./catalog";
import { notify, orderLines } from "./notify";
import { randomString } from "./settings";
import { genOrderNo, now } from "./util";

/* ------------------------------ API 密钥 ------------------------------ */

export async function sha256Hex(s: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** 生成新密钥：明文只返回一次，数据库只存哈希 */
export async function newApiKey() {
  const key = `fk_${randomString(40)}`;
  return { key, hash: await sha256Hex(key), hint: `${key.slice(0, 7)}…${key.slice(-4)}` };
}

/* ------------------------------ 价格与商品 ------------------------------ */

export interface SupplyClient {
  id: number; name: string; contact: string; remark: string; balance: number; discount: number; all_products: number;
  ip_whitelist: string; api_key_hint: string; enabled: number; last_used_at: number | null; created_at: number;
}

/** 供货价：单独设置的价格优先，否则按客户折扣（百分比）计算 */
export function supplyPrice(retail: number, discount: number, override: number) {
  if (override > 0) return override;
  return Math.max(0, Math.round((retail * Math.min(100, Math.max(1, discount))) / 100));
}

/** 客户可采购的商品（含供货价） */
export async function clientProducts(db: DB, client: SupplyClient, productId?: number) {
  const where = productId ? "AND p.id = ?" : "";
  const params: unknown[] = [client.id];
  if (productId) params.push(productId);
  const rows = await db.all<any>(
    client.all_products
      ? `SELECT p.*, c.name AS category_name, COALESCE(sp.price, 0) AS override_price FROM products p
         LEFT JOIN categories c ON c.id = p.category_id
         LEFT JOIN supply_products sp ON sp.product_id = p.id AND sp.client_id = ?
         WHERE p.enabled = 1 ${where} ORDER BY p.sort DESC, p.id`
      : `SELECT p.*, c.name AS category_name, sp.price AS override_price FROM supply_products sp
         JOIN products p ON p.id = sp.product_id
         LEFT JOIN categories c ON c.id = p.category_id
         WHERE sp.client_id = ? AND p.enabled = 1 ${where} ORDER BY p.sort DESC, p.id`,
    params as any[],
  );
  return rows.map((p) => ({ ...p, supply_price: supplyPrice(p.price, client.discount, p.override_price || 0) }));
}

/* ------------------------------ 余额 ------------------------------ */

/**
 * 调整余额并记流水。amount 为负数时扣款，余额不足返回 null。
 * 先原子更新余额，再根据更新后的值写流水，避免并发时出现负余额。
 */
export async function changeBalance(db: DB, clientId: number, amount: number, type: string, orderNo = "", remark = "") {
  const r = amount < 0
    ? await db.run(`UPDATE supply_clients SET balance = balance + ? WHERE id = ? AND balance >= ?`, [amount, clientId, -amount])
    : await db.run(`UPDATE supply_clients SET balance = balance + ? WHERE id = ?`, [amount, clientId]);
  if (r.changes !== 1) return null;
  const row = await db.first<{ balance: number }>(`SELECT balance FROM supply_clients WHERE id = ?`, [clientId]);
  const balance = row?.balance ?? 0;
  await db.run(
    `INSERT INTO supply_ledger (client_id, type, amount, balance_after, order_no, remark, created_at) VALUES (?,?,?,?,?,?,?)`,
    [clientId, type, amount, balance, orderNo, remark.slice(0, 200), now()],
  );
  return balance;
}

/* ------------------------------ 下单 ------------------------------ */

export class SupplyError extends Error {
  constructor(public code: string, message: string, public status = 400) {
    super(message);
  }
}

export function supplyOrderView(o: any) {
  return {
    order_no: o.order_no,
    out_trade_no: o.supply_ref ?? null,
    product_id: o.product_id,
    product_name: o.product_name,
    quantity: o.quantity,
    unit_price: o.unit_price,
    total: o.total,
    status: o.status,
    // 多部分订单的发货内容带有【名称】分段标题，API 只返回卡密本身
    cards: o.status === "delivered" && o.delivery ? String(o.delivery).split("\n").filter((l) => l.trim() && !(o.options && /^【.+】$/.test(l))) : [],
    buyer_input: o.buyer_input,
    remark: o.remark === "stock_deducted" ? "" : o.remark,
    options: o.options ? JSON.parse(o.options) : null,
    created_at: o.created_at,
    paid_at: o.paid_at,
  };
}

export async function createSupplyOrder(
  platform: Platform,
  client: SupplyClient,
  input: { product_id: number; quantity: number; out_trade_no?: string; buyer_input?: string; contact?: string; option_id?: number; addon_ids?: number[] },
  ctx: { ip: string; origin: string },
) {
  const db = platform.db;
  const ref = input.out_trade_no ? String(input.out_trade_no).trim().slice(0, 64) : null;

  // 幂等：同一 out_trade_no 直接返回已有订单
  if (ref) {
    const exist = await db.first<any>(`SELECT * FROM orders WHERE supply_client_id = ? AND supply_ref = ?`, [client.id, ref]);
    if (exist) return { order: exist, duplicated: true };
  }

  const qty = Math.trunc(Number(input.quantity) || 0);
  if (qty < 1 || qty > 500) throw new SupplyError("invalid_quantity", "数量需在 1-500 之间");
  const [p] = await clientProducts(db, client, Math.trunc(Number(input.product_id) || 0));
  if (!p) throw new SupplyError("product_unavailable", "商品不存在、已下架或未对你开放", 404);
  if (qty < Math.max(1, p.min_qty)) throw new SupplyError("invalid_quantity", `该商品最少购买 ${p.min_qty} 件`);
  const buyerInput = String(input.buyer_input || "").trim().slice(0, 1000);
  if (p.input_label && !buyerInput) throw new SupplyError("missing_buyer_input", `该商品需要填写 buyer_input（${p.input_label}）`);
  const sel = await resolveSelection(db, p, input.option_id, input.addon_ids, qty);
  if ("error" in sel) throw new SupplyError(/库存/.test(sel.error) ? "out_of_stock" : "invalid_option", sel.error, /库存/.test(sel.error) ? 409 : 400);
  // 没有规格时沿用单独设置的供货价；选了规格/附加项则按折扣计算
  const unitPrice = sel.snapshot ? supplyPrice(sel.unit, client.discount, 0) : p.supply_price;
  const total = unitPrice * qty;
  const orderNo = genOrderNo();
  const balance = await changeBalance(db, client.id, -total, "order", orderNo, `${p.name} × ${qty}`);
  if (balance === null) throw new SupplyError("insufficient_balance", "余额不足", 402);

  const ts = now();
  try {
    await db.run(
      `INSERT INTO orders (order_no, product_id, product_name, quantity, unit_price, discount, total, contact, buyer_input,
        channel_name, trade_no, status, ip, created_at, paid_at, expires_at, supply_client_id, supply_ref, options)
       VALUES (?,?,?,?,?,?,?,?,?,?,?, 'paid', ?,?,?,?,?,?,?)`,
      [
        orderNo, p.id, sel.label, qty, unitPrice, Math.max(0, (sel.unit - unitPrice) * qty), total,
        String(input.contact || "").trim().slice(0, 120), buyerInput, `供货余额 · ${client.name}`, "SUPPLY",
        ctx.ip, ts, ts, ts, client.id, ref, sel.snapshot,
      ],
    );
  } catch (e) {
    // 并发重复的 out_trade_no：退回刚扣的余额并返回已有订单
    await changeBalance(db, client.id, total, "refund", orderNo, "重复的 out_trade_no，退回");
    const exist = ref ? await db.first<any>(`SELECT * FROM orders WHERE supply_client_id = ? AND supply_ref = ?`, [client.id, ref]) : null;
    if (exist) return { order: exist, duplicated: true };
    throw e;
  }

  const r = await deliverOrder(platform, orderNo, ctx.origin);
  if (!r.ok && p.delivery_type === "auto" && !sel.snapshot) {
    // 下单瞬间库存被抢光：订单置为失败并退款
    await db.run(`UPDATE orders SET status='failed', remark='库存不足，已退回余额' WHERE order_no=? AND status='paid'`, [orderNo]);
    await changeBalance(db, client.id, total, "refund", orderNo, "库存不足，自动退款");
  }
  const order = await db.first<any>(`SELECT * FROM orders WHERE order_no = ?`, [orderNo]);
  notify(platform, "supply_order", {
    product_id: p.id,
    title: `供货订单 · ${client.name}`,
    lines: [...orderLines(order), ["客户余额", `¥${((balance ?? 0) / 100).toFixed(2)}`], ["状态", order.status]],
    link: `/admin/orders?keyword=${orderNo}`,
  });
  return { order, duplicated: false };
}
