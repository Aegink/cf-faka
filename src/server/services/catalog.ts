import type { DB } from "../platform";
import { unitPriceFor } from "./util";

export const UNLIMITED = 999999;

export interface OptionRow {
  id: number; product_id: number; kind: "single" | "multi"; name: string; price: number; delivery_type: string;
  manual_stock: number; sort: number; enabled: number;
}

/**
 * 一次性加载库存索引：卡密按 (商品, 规格) 统计，货源按 (商品, 规格) 汇总
 */
export async function stockIndex(db: DB) {
  const [cards, binds] = await Promise.all([
    db.all<{ product_id: number; option_id: number; n: number; loop: number }>(
      `SELECT product_id, option_id, SUM(CASE WHEN is_loop=0 THEN 1 ELSE 0 END) AS n, SUM(is_loop) AS loop FROM cards WHERE status=0 GROUP BY product_id, option_id`,
    ),
    db.all<{ product_id: number; option_id: number; unlimited: number; n: number }>(
      `SELECT b.product_id, b.option_id, MAX(CASE WHEN b.stock < 0 THEN 1 ELSE 0 END) AS unlimited, SUM(CASE WHEN b.stock > 0 THEN b.stock ELSE 0 END) AS n
       FROM upstream_bindings b JOIN upstream_sources s ON s.id = b.source_id
       WHERE b.enabled = 1 AND b.available = 1 AND s.enabled = 1 GROUP BY b.product_id, b.option_id`,
    ),
  ]);
  const key = (p: number, o: number) => `${p}:${o}`;
  const cardMap = new Map(cards.map((r) => [key(r.product_id, r.option_id), r.loop > 0 ? UNLIMITED : r.n]));
  const bindMap = new Map(binds.map((r) => [key(r.product_id, r.option_id), r.unlimited ? UNLIMITED : Math.min(UNLIMITED, r.n)]));
  /** 某个履约目标（商品本身或某个规格）的可售库存 */
  return (productId: number, optionId: number, deliveryType: string, manualStock: number) => {
    if (deliveryType === "manual") return manualStock;
    if (deliveryType === "upstream") return bindMap.get(key(productId, optionId)) ?? 0;
    return cardMap.get(key(productId, optionId)) ?? 0;
  };
}

export async function loadOptions(db: DB, productIds?: number[]) {
  if (productIds && !productIds.length) return new Map<number, OptionRow[]>();
  const rows = await db.all<OptionRow>(
    productIds
      ? `SELECT * FROM product_options WHERE enabled = 1 AND product_id IN (${productIds.map(() => "?").join(",")}) ORDER BY sort DESC, id`
      : `SELECT * FROM product_options WHERE enabled = 1 ORDER BY sort DESC, id`,
    productIds,
  );
  const map = new Map<number, OptionRow[]>();
  for (const r of rows) map.set(r.product_id, [...(map.get(r.product_id) || []), r]);
  return map;
}

type StockFn = Awaited<ReturnType<typeof stockIndex>>;

/** 商品展示信息：价格区间、库存、规格（含各自库存） */
export function describeProduct(p: any, options: OptionRow[], stockOf: StockFn) {
  const singles = options.filter((o) => o.kind === "single");
  const addons = options.filter((o) => o.kind === "multi");
  const mapOpt = (o: OptionRow) => ({ id: o.id, name: o.name, price: o.price, delivery_type: o.delivery_type, stock: stockOf(p.id, o.id, o.delivery_type, o.manual_stock) });
  const singleList = singles.map(mapOpt);
  const stock = singleList.length ? Math.min(UNLIMITED, singleList.reduce((a, o) => a + o.stock, 0)) : stockOf(p.id, 0, p.delivery_type, p.manual_stock);
  const prices = singleList.map((o) => o.price);
  return {
    stock,
    price_from: prices.length ? Math.min(...prices) : p.price,
    price_to: prices.length ? Math.max(...prices) : p.price,
    singles: singleList,
    addons: addons.map(mapOpt),
  };
}

export interface Selection {
  single: OptionRow | null;
  addons: OptionRow[];
  unit: number;
  /** 写入订单的规格快照 */
  snapshot: string;
  label: string;
}

/**
 * 校验买家选择的规格与附加项，并计算单价与库存
 */
export async function resolveSelection(db: DB, product: any, optionId: unknown, addonIds: unknown, qty: number): Promise<Selection | { error: string }> {
  const opts = (await loadOptions(db, [product.id])).get(product.id) || [];
  const singles = opts.filter((o) => o.kind === "single");
  const multis = opts.filter((o) => o.kind === "multi");
  let single: OptionRow | null = null;
  if (singles.length) {
    single = singles.find((o) => o.id === Number(optionId)) || null;
    if (!single) return { error: "请选择规格" };
  }
  const ids = Array.isArray(addonIds) ? addonIds.map(Number) : [];
  const addons = multis.filter((o) => ids.includes(o.id));
  if (addons.length !== new Set(ids).size) return { error: "附加项无效" };

  const stockOf = await stockIndex(db);
  const mainStock = single ? stockOf(product.id, single.id, single.delivery_type, single.manual_stock) : stockOf(product.id, 0, product.delivery_type, product.manual_stock);
  if (mainStock < qty) return { error: single ? `「${single.name}」库存不足` : "库存不足" };
  for (const a of addons) if (stockOf(product.id, a.id, a.delivery_type, a.manual_stock) < qty) return { error: `附加项「${a.name}」库存不足` };

  const base = single ? single.price : unitPriceFor(product.price, product.wholesale, qty);
  const unit = base + addons.reduce((s, a) => s + a.price, 0);
  const snapshot = single || addons.length
    ? JSON.stringify({ single: single && { id: single.id, name: single.name, price: single.price }, addons: addons.map((a) => ({ id: a.id, name: a.name, price: a.price })) })
    : "";
  const label = [product.name, single?.name].filter(Boolean).join(" - ") + (addons.length ? ` + ${addons.map((a) => a.name).join(" + ")}` : "");
  return { single, addons, unit, snapshot, label };
}
