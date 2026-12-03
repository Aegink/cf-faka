import type { DB, Platform } from "../platform";
import { orderToken } from "./auth";
import { mailAdminNotice, mailDelivery } from "./mail";
import { notify, orderLines } from "./notify";
import { fulfillParts } from "./fulfill";
import { getSettings } from "./settings";
import { now } from "./util";

export type OrderStatus = "pending" | "paid" | "delivered" | "expired" | "failed";

/** 可售库存：自动发货=未售卡密数（含循环卡密视为无限），手动发货=手动库存 */
export async function productStock(db: DB, product: { id: number; delivery_type: string; manual_stock: number }) {
  if (product.delivery_type === "manual") return product.manual_stock;
  if (product.delivery_type === "upstream") {
    const r = await db.first<{ unlimited: number; n: number }>(
      `SELECT MAX(CASE WHEN b.stock < 0 THEN 1 ELSE 0 END) AS unlimited, SUM(CASE WHEN b.stock > 0 THEN b.stock ELSE 0 END) AS n
       FROM upstream_bindings b JOIN upstream_sources s ON s.id = b.source_id
       WHERE b.product_id=? AND b.option_id=0 AND b.enabled=1 AND b.available=1 AND s.enabled=1`,
      [product.id],
    );
    return r?.unlimited ? 999999 : Math.min(999999, r?.n ?? 0);
  }
  const r = await db.first<{ n: number; loop: number }>(
    `SELECT SUM(CASE WHEN is_loop=0 THEN 1 ELSE 0 END) AS n, SUM(is_loop) AS loop FROM cards WHERE product_id=? AND option_id=0 AND status=0`,
    [product.id],
  );
  if ((r?.loop ?? 0) > 0) return 999999;
  return r?.n ?? 0;
}

export async function stockMap(db: DB): Promise<Map<number, number>> {
  const rows = await db.all<{ product_id: number; n: number; loop: number }>(
    `SELECT product_id, SUM(CASE WHEN is_loop=0 THEN 1 ELSE 0 END) AS n, SUM(is_loop) AS loop FROM cards WHERE status=0 AND option_id=0 GROUP BY product_id`,
  );
  return new Map(rows.map((r) => [r.product_id, r.loop > 0 ? 999999 : r.n]));
}

export async function orderLink(platform: Platform, origin: string, orderNo: string) {
  const s = await getSettings(platform.db);
  const base = (s.site_url || origin).replace(/\/+$/, "");
  return `${base}/order/${orderNo}?token=${await orderToken(orderNo, s.jwt_secret)}`;
}

/**
 * 支付成功：将订单置为已支付（幂等），然后尝试发货
 */
export async function markPaid(platform: Platform, orderNo: string, tradeNo: string, origin: string) {
  const db = platform.db;
  const r = await db.run(
    `UPDATE orders SET status='paid', trade_no=?, paid_at=? WHERE order_no=? AND status IN ('pending','expired')`,
    [tradeNo || "", now(), orderNo],
  );
  if (r.changes !== 1) return false;
  const result = await deliverOrder(platform, orderNo, origin);
  const order = await db.first<any>(`SELECT * FROM orders WHERE order_no=?`, [orderNo]);
  if (order) {
    notify(platform, "order_paid", {
      product_id: order.product_id,
      title: `新订单 ¥${(order.total / 100).toFixed(2)}`,
      lines: [...orderLines(order), ["发货", order.status === "delivered" ? "已自动发货" : result.message]],
      link: `/admin/orders?keyword=${order.order_no}`,
    });
  }
  return true;
}

/** 自动发货（手动发货商品会通知管理员） */
export async function deliverOrder(platform: Platform, orderNo: string, origin: string): Promise<{ ok: boolean; message: string }> {
  const db = platform.db;
  const order = await db.first<any>(`SELECT * FROM orders WHERE order_no=?`, [orderNo]);
  if (!order) return { ok: false, message: "订单不存在" };
  if (order.status !== "paid") return { ok: false, message: "订单状态不是待发货" };
  const product = await db.first<any>(`SELECT * FROM products WHERE id=?`, [order.product_id]);

  // 带规格/附加项、或使用上游货源的订单：按部分分别履约
  if (order.options || product?.delivery_type === "upstream") return fulfillParts(platform, order, product, origin, true);

  if (!product || product.delivery_type === "manual") {
    if (product && order.remark !== "stock_deducted") {
      await db.batch([
        { sql: `UPDATE products SET manual_stock = MAX(manual_stock - ?, 0), sales = sales + ? WHERE id=?`, params: [order.quantity, order.quantity, product.id] },
        { sql: `UPDATE orders SET remark='stock_deducted' WHERE id=?`, params: [order.id] },
      ]);
    }
    platform.waitUntil(mailAdminNotice(platform, order, "有新的待处理订单"));
    notify(platform, "manual_pending", { product_id: order.product_id, title: "待人工发货", lines: orderLines(order), link: `/admin/orders?keyword=${order.order_no}` });
    return { ok: true, message: "等待人工发货" };
  }

  const ts = now();
  let contents: string[] = [];
  const loopCard = await db.first<{ content: string }>(
    `SELECT content FROM cards WHERE product_id=? AND option_id=0 AND status=0 AND is_loop=1 ORDER BY id LIMIT 1`,
    [product.id],
  );
  if (loopCard) {
    contents = Array.from({ length: order.quantity }, () => loopCard.content);
  } else {
    // 单条 SQL 原子占用卡密，避免并发重复发货
    await db.run(
      `UPDATE cards SET status=1, order_id=?, sold_at=? WHERE id IN (
         SELECT id FROM cards WHERE product_id=? AND option_id=0 AND status=0 AND is_loop=0 ORDER BY id LIMIT ?
       ) AND status=0`,
      [order.id, ts, product.id, order.quantity],
    );
    const got = await db.all<{ content: string }>(`SELECT content FROM cards WHERE order_id=? ORDER BY id`, [order.id]);
    if (got.length < order.quantity) {
      await db.run(`UPDATE cards SET status=0, order_id=NULL, sold_at=NULL WHERE order_id=?`, [order.id]);
      await db.run(`UPDATE orders SET remark='库存不足，等待补货后发货' WHERE id=?`, [order.id]);
      platform.waitUntil(mailAdminNotice(platform, order, "订单库存不足"));
      notify(platform, "stock_insufficient", {
        product_id: order.product_id,
        title: "库存不足，订单已挂起",
        lines: [...orderLines(order), ["处理", "补充卡密后，在订单详情点「尝试自动发货」"]],
        link: `/admin/orders?keyword=${order.order_no}`,
      });
      return { ok: false, message: "库存不足" };
    }
    contents = got.map((c) => c.content);
  }

  const delivery = contents.join("\n");
  const r = await db.run(`UPDATE orders SET status='delivered', delivery=?, remark='' WHERE id=? AND status='paid'`, [delivery, order.id]);
  if (r.changes === 1) {
    await db.run(`UPDATE products SET sales = sales + ? WHERE id=?`, [order.quantity, product.id]);
    if (!loopCard) {
      const left = await productStock(db, product);
      notify(platform, "low_stock", {
        product_id: product.id,
        stock: left,
        title: left === 0 ? `「${product.name}」已售罄` : `「${product.name}」库存仅剩 ${left}`,
        lines: [["商品", product.name], ["剩余库存", String(left)]],
        link: `/admin/cards?product_id=${product.id}`,
      });
    }
    const link = await orderLink(platform, origin, order.order_no);
    platform.waitUntil(mailDelivery(platform, { ...order, delivery }, link));
  }
  return { ok: true, message: "发货成功" };
}

/** 后台手动发货 */
export async function manualDeliver(platform: Platform, orderId: number, content: string, origin: string) {
  const db = platform.db;
  const order = await db.first<any>(`SELECT * FROM orders WHERE id=?`, [orderId]);
  if (!order) throw new Error("订单不存在");
  await db.run(`UPDATE orders SET status='delivered', delivery=?, paid_at=COALESCE(paid_at, ?), remark='' WHERE id=?`, [content, now(), orderId]);
  await db.run(`UPDATE order_parts SET status='delivered', error='' WHERE order_id=? AND status!='delivered'`, [orderId]);
  const link = await orderLink(platform, origin, order.order_no);
  platform.waitUntil(mailDelivery(platform, { ...order, delivery: content }, link));
}

/** 过期未支付订单，并退还优惠券次数 */
export async function expireOrders(db: DB) {
  const ts = now();
  const rows = await db.all<{ id: number; coupon_id: number | null }>(
    `SELECT id, coupon_id FROM orders WHERE status='pending' AND expires_at > 0 AND expires_at < ? LIMIT 200`,
    [ts],
  );
  if (!rows.length) return 0;
  const stmts = rows.flatMap((o) => {
    const s = [{ sql: `UPDATE orders SET status='expired' WHERE id=? AND status='pending'`, params: [o.id] as any[] }];
    if (o.coupon_id) s.push({ sql: `UPDATE coupons SET remaining = remaining + 1 WHERE id=? AND remaining >= 0`, params: [o.coupon_id] });
    return s;
  });
  await db.batch(stmts);
  return rows.length;
}
