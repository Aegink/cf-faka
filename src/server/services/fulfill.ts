import type { Platform } from "../platform";
import { adapterFor } from "../upstream";
import type { PurchaseResult } from "../upstream/types";
import { mailDelivery } from "./mail";
import { notify, orderLines } from "./notify";
import { orderLink } from "./order";
import { getSettings } from "./settings";
import { now } from "./util";

/**
 * 复杂订单的履约：带规格/附加项，或使用上游货源的商品。
 * 订单拆成若干「部分」（主商品或规格 + 每个附加项），每部分按自己的发货方式独立完成，全部完成后订单才算发货。
 */

const BACKOFF = [30, 60, 120, 300, 600, 1800, 3600].map((s) => s * 1000);
const MAX_RETRY = 8;

interface Part {
  id: number; order_id: number; label: string; option_id: number; delivery_type: string; quantity: number; status: string;
  content: string; binding_id: number | null; remote: string; error: string; tried: string; attempts: number; next_at: number; cost: number;
}

async function createParts(platform: Platform, order: any, product: any) {
  const db = platform.db;
  const snap = order.options ? JSON.parse(order.options) : { single: null, addons: [] };
  const optIds = [snap.single?.id, ...(snap.addons || []).map((a: any) => a.id)].filter(Boolean);
  const opts = optIds.length ? await db.all<any>(`SELECT * FROM product_options WHERE id IN (${optIds.map(() => "?").join(",")})`, optIds) : [];
  const byId = new Map(opts.map((o) => [o.id, o]));
  const ts = now();
  const rows: [string, number, string][] = [];
  const main = snap.single ? byId.get(snap.single.id) : null;
  // 主部分名称不含附加项（附加项各自单独一个部分）
  const mainLabel = String(order.product_name).split(" + ")[0];
  rows.push([mainLabel, main?.id ?? 0, main?.delivery_type ?? product?.delivery_type ?? "manual"]);
  for (const a of snap.addons || []) {
    const o = byId.get(a.id);
    rows.push([a.name, a.id, o?.delivery_type ?? "manual"]);
  }
  await db.batch(rows.map(([label, optionId, dt]) => ({
    sql: `INSERT INTO order_parts (order_id, label, option_id, delivery_type, quantity, updated_at) VALUES (?,?,?,?,?,?)`,
    params: [order.id, label, optionId, dt, order.quantity, ts],
  })));
}

const loadParts = (platform: Platform, orderId: number) => platform.db.all<Part>(`SELECT * FROM order_parts WHERE order_id=? ORDER BY id`, [orderId]);

async function savePart(platform: Platform, id: number, patch: Partial<Part>) {
  const keys = Object.keys(patch);
  await platform.db.run(`UPDATE order_parts SET ${keys.map((k) => `${k}=?`).join(",")}, updated_at=? WHERE id=?`, [...Object.values(patch) as any[], now(), id]);
}

/* ------------------------------ 卡密 / 人工 ------------------------------ */

async function fulfillAuto(platform: Platform, order: any, part: Part) {
  const db = platform.db;
  const loop = await db.first<{ content: string }>(
    `SELECT content FROM cards WHERE product_id=? AND option_id=? AND status=0 AND is_loop=1 ORDER BY id LIMIT 1`,
    [order.product_id, part.option_id],
  );
  if (loop) return savePart(platform, part.id, { status: "delivered", content: Array(part.quantity).fill(loop.content).join("\n"), error: "" });
  await db.run(
    `UPDATE cards SET status=1, order_id=?, sold_at=? WHERE id IN (
       SELECT id FROM cards WHERE product_id=? AND option_id=? AND status=0 AND is_loop=0 ORDER BY id LIMIT ?
     ) AND status=0`,
    [order.id, now(), order.product_id, part.option_id, part.quantity],
  );
  const got = await db.all<{ content: string }>(`SELECT content FROM cards WHERE order_id=? AND product_id=? AND option_id=? ORDER BY id`, [order.id, order.product_id, part.option_id]);
  if (got.length < part.quantity) {
    await db.run(`UPDATE cards SET status=0, order_id=NULL, sold_at=NULL WHERE order_id=? AND product_id=? AND option_id=?`, [order.id, order.product_id, part.option_id]);
    return savePart(platform, part.id, { error: "库存不足，补货后点「尝试自动发货」" });
  }
  await savePart(platform, part.id, { status: "delivered", content: got.map((c) => c.content).join("\n"), error: "" });
}

async function fulfillManual(platform: Platform, order: any, part: Part) {
  if (part.attempts > 0) return; // 只扣一次库存
  const db = platform.db;
  if (part.option_id) await db.run(`UPDATE product_options SET manual_stock = MAX(manual_stock - ?, 0) WHERE id=?`, [part.quantity, part.option_id]);
  else await db.run(`UPDATE products SET manual_stock = MAX(manual_stock - ?, 0) WHERE id=?`, [part.quantity, order.product_id]);
  await savePart(platform, part.id, { attempts: 1, error: "等待人工发货" });
}

/* ------------------------------ 上游货源 ------------------------------ */

async function fulfillUpstream(platform: Platform, order: any, part: Part) {
  const db = platform.db;
  const s = await getSettings(db);
  const tried = new Set(part.tried.split(",").filter(Boolean).map(Number));
  let p = { ...part };

  for (let guard = 0; guard < 6; guard++) {
    const bindings = await db.all<any>(
      `SELECT b.*, s.name AS source_name, s.type, s.base_url, s.credentials, s.enabled AS source_enabled
       FROM upstream_bindings b JOIN upstream_sources s ON s.id = b.source_id
       WHERE b.product_id=? AND b.option_id=? AND b.enabled=1 ORDER BY b.priority, b.cost, b.id`,
      [order.product_id, p.option_id],
    );
    const current = (p.binding_id && !tried.has(p.binding_id) && bindings.find((b) => b.id === p.binding_id)) ||
      bindings.find((b) => !tried.has(b.id) && b.source_enabled && b.available && b.stock !== 0);
    if (!current) {
      const reason = bindings.length ? p.error || "所有货源都无法完成采购" : "没有绑定可用的货源";
      await savePart(platform, p.id, { status: "failed", error: reason, binding_id: null, remote: "", tried: [...tried].join(",") });
      return;
    }

    // 每个(部分, 货源)使用独立的幂等号，异次元要求 ≤32 位字母数字
    const key = `${order.order_no}${p.id.toString(36)}${current.id.toString(36)}`.slice(0, 32);
    const input = {
      orderNo: key,
      item: { ref: current.ref, meta: JSON.parse(current.meta || "{}") },
      quantity: p.quantity,
      buyerInput: order.buyer_input || "",
      callbackUrl: /^https:\/\//.test(s.site_url) ? `${s.site_url.replace(/\/+$/, "")}/api/upstream/callback/${current.source_id}` : undefined,
    };
    const adapter = adapterFor(current);
    let r: PurchaseResult;
    try {
      r = p.binding_id === current.id && (p.remote || p.attempts > 0) ? await adapter.query({ ...input, remote: p.remote }) : await adapter.purchase(input);
    } catch (e: any) {
      r = { state: "retry", error: String(e?.message || e) };
    }
    const tag = `[${current.source_name}] `;

    if (r.state === "delivered") {
      await savePart(platform, p.id, { status: "delivered", content: r.content, binding_id: current.id, remote: r.remote, error: "", cost: r.cost ?? current.cost * p.quantity });
      return;
    }
    if (r.state === "pending") {
      await savePart(platform, p.id, {
        binding_id: current.id, remote: r.remote, error: `${tag}上游已接单，等待发货`, attempts: p.attempts + 1,
        next_at: now() + BACKOFF[Math.min(p.attempts, BACKOFF.length - 1)], cost: r.cost ?? current.cost * p.quantity,
      });
      return;
    }
    if (r.state === "retry" && p.attempts < MAX_RETRY) {
      await savePart(platform, p.id, {
        binding_id: current.id, remote: r.remote ?? p.remote, error: tag + r.error, attempts: p.attempts + 1,
        next_at: now() + BACKOFF[Math.min(p.attempts, BACKOFF.length - 1)],
      });
      return;
    }
    // 明确失败（或多次重试仍失败）：换下一个货源
    if (/stock|库存/i.test(r.error)) await db.run(`UPDATE upstream_bindings SET stock=0 WHERE id=?`, [current.id]);
    tried.add(current.id);
    p = { ...p, binding_id: null, remote: "", attempts: 0, error: tag + r.error };
    await savePart(platform, p.id, { binding_id: null, remote: "", attempts: 0, error: p.error, tried: [...tried].join(",") });
  }
}

/* ------------------------------ 汇总 ------------------------------ */

export async function fulfillParts(platform: Platform, order: any, product: any, origin: string, force = false): Promise<{ ok: boolean; message: string }> {
  const db = platform.db;
  let parts = await loadParts(platform, order.id);
  const fresh = !parts.length;
  if (fresh) {
    await createParts(platform, order, product);
    parts = await loadParts(platform, order.id);
  }

  for (const part of parts) {
    if (part.status === "delivered") continue;
    if (part.status === "failed" && !force) continue;
    if (part.delivery_type === "auto") await fulfillAuto(platform, order, part);
    else if (part.delivery_type === "manual") await fulfillManual(platform, order, part);
    else if (part.delivery_type === "upstream" && (force || fresh || part.next_at <= now())) await fulfillUpstream(platform, order, part);
  }

  parts = await loadParts(platform, order.id);
  if (parts.every((x) => x.status === "delivered")) {
    const delivery = parts.length === 1 ? parts[0].content : parts.map((x) => `【${x.label}】\n${x.content}`).join("\n\n");
    const r = await db.run(`UPDATE orders SET status='delivered', delivery=?, remark='' WHERE id=? AND status='paid'`, [delivery, order.id]);
    if (r.changes === 1) {
      await db.run(`UPDATE products SET sales = sales + ? WHERE id=?`, [order.quantity, order.product_id]);
      const link = await orderLink(platform, origin, order.order_no);
      platform.waitUntil(mailDelivery(platform, { ...order, delivery }, link));
    }
    return { ok: true, message: "发货成功" };
  }

  const pending = parts.filter((x) => x.status !== "delivered");
  const remark = pending.map((x) => `${x.label}：${x.status === "failed" ? "失败 - " : ""}${x.error || "处理中"}`).join("；").slice(0, 500);
  await db.run(`UPDATE orders SET remark=? WHERE id=?`, [remark, order.id]);

  const failed = parts.filter((x) => x.status === "failed");
  if (failed.length) {
    notify(platform, "upstream_failed", {
      product_id: order.product_id,
      title: "货源采购失败，订单需要处理",
      lines: [...orderLines(order), ...failed.map((x) => [x.label, x.error] as [string, string])],
      link: `/admin/orders?keyword=${order.order_no}`,
    });
  }
  if (fresh && parts.some((x) => x.delivery_type === "manual")) {
    notify(platform, "manual_pending", { product_id: order.product_id, title: "待人工发货", lines: orderLines(order), link: `/admin/orders?keyword=${order.order_no}` });
  }
  // 上游已接单但还没发货：短时间内再查几次（自动发货的上游通常几秒内完成）
  if (fresh && parts.some((x) => x.delivery_type === "upstream" && x.status === "pending" && x.remote)) {
    platform.waitUntil(quickPoll(platform, order.id, origin));
  }
  return { ok: false, message: failed.length ? "部分货源采购失败" : remark || "处理中" };
}

async function quickPoll(platform: Platform, orderId: number, origin: string) {
  for (const delay of [3000, 6000, 12000]) {
    await new Promise((r) => setTimeout(r, delay));
    const order = await platform.db.first<any>(`SELECT * FROM orders WHERE id=?`, [orderId]);
    if (!order || order.status !== "paid") return;
    await platform.db.run(`UPDATE order_parts SET next_at=0 WHERE order_id=? AND status='pending' AND delivery_type='upstream'`, [orderId]);
    const r = await fulfillParts(platform, order, null, origin);
    if (r.ok) return;
  }
}

/** 定时任务：处理到期的上游采购（查询发货结果或重试） */
export async function processUpstreamQueue(platform: Platform, origin = "") {
  const rows = await platform.db.all<{ order_id: number }>(
    `SELECT DISTINCT p.order_id FROM order_parts p JOIN orders o ON o.id = p.order_id
     WHERE p.status='pending' AND p.delivery_type='upstream' AND p.next_at <= ? AND o.status='paid' LIMIT 20`,
    [now()],
  );
  for (const { order_id } of rows) {
    const order = await platform.db.first<any>(`SELECT * FROM orders WHERE id=?`, [order_id]);
    if (order) await fulfillParts(platform, order, null, origin).catch((e) => console.error("upstream queue", e));
  }
  return rows.length;
}
