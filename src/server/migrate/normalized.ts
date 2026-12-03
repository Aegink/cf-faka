import type { DB, Platform } from "../platform";
import type { CardRec, CategoryRec, ChannelRec, CouponRec, OrderRec, ProductRec, StepKey } from "../../shared/dujiaonext";
import { insertRows, localizeImage, ORDER_COLS, PRODUCT_COLS, type MigrateOptions } from "./common";

/** 清空将被覆盖的数据 */
export async function wipeForMigration(db: DB, withOrders: boolean) {
  const stmts = [{ sql: `DELETE FROM cards` }, { sql: `DELETE FROM products` }, { sql: `DELETE FROM categories` }, { sql: `DELETE FROM coupons` }];
  if (withOrders) stmts.push({ sql: `DELETE FROM orders` });
  await db.batch(stmts);
}

const MAX_RECORDS = 2000;
const n = (v: unknown, d = 0) => (typeof v === "number" && isFinite(v) ? Math.trunc(v) : d);
const s = (v: unknown, max = 100_000) => (v === null || v === undefined ? "" : String(v)).slice(0, max);

/**
 * 写入标准记录（来自浏览器端解析的 SQLite，或服务端读取的 PostgreSQL）。
 * 记录来自请求体，这里逐字段做类型校验，不信任传入结构。
 */
export async function insertRecords(platform: Platform, step: StepKey, records: unknown[], options: MigrateOptions) {
  if (!Array.isArray(records)) throw new Error("records 必须是数组");
  if (records.length > MAX_RECORDS) throw new Error(`单批最多 ${MAX_RECORDS} 条`);
  const ctx = { platform, options };
  const recs = records as any[];

  switch (step) {
    case "categories":
      return insertRows(ctx, "categories", ["id", "name", "icon", "sort", "enabled", "created_at"],
        (recs as CategoryRec[]).map((r) => [n(r.id), s(r.name, 200), s(r.icon, 500), n(r.sort), n(r.enabled) ? 1 : 0, n(r.created_at, Date.now())]));

    case "products": {
      const rows: unknown[][] = [];
      for (const r of recs as ProductRec[]) {
        const cover = r.cover ? await localizeImage(ctx, s(r.cover, 1000)) : "";
        rows.push([
          n(r.id), n(r.category_id), s(r.name, 300), s(r.summary, 500), s(r.description), cover, n(r.price), n(r.original_price),
          r.delivery_type === "auto" ? "auto" : "manual", n(r.manual_stock), Math.max(1, n(r.min_qty, 1)), Math.max(0, n(r.max_qty)),
          s(r.buy_prompt), s(r.wholesale, 2000), s(r.input_label, 100), n(r.sales), n(r.sort), n(r.enabled) ? 1 : 0,
          n(r.created_at, Date.now()), n(r.updated_at, Date.now()),
        ]);
      }
      return insertRows(ctx, "products", PRODUCT_COLS, rows);
    }

    case "cards":
      return insertRows(ctx, "cards", ["product_id", "content", "status", "is_loop", "created_at"],
        (recs as CardRec[]).filter((r) => s(r.content)).map((r) => [n(r.product_id), s(r.content, 10_000), n(r.status) === 1 ? 1 : 0, 0, n(r.created_at, Date.now())]), "INSERT");

    case "coupons":
      return insertRows(ctx, "coupons", ["code", "type", "value", "product_ids", "remaining", "enabled", "expires_at", "created_at"],
        (recs as CouponRec[]).filter((r) => s(r.code)).map((r) => [
          s(r.code, 150), r.type === "percent" ? "percent" : "fixed", n(r.value), s(r.product_ids, 2000), n(r.remaining, 1),
          n(r.enabled) ? 1 : 0, n(r.expires_at), n(r.created_at, Date.now()),
        ]));

    case "orders":
      return insertRows(ctx, "orders", ORDER_COLS,
        (recs as OrderRec[]).filter((r) => s(r.order_no)).map((r) => [
          s(r.order_no, 64), n(r.product_id), s(r.product_name, 300), Math.max(1, n(r.quantity, 1)), n(r.unit_price), n(r.discount), n(r.total),
          s(r.coupon_code, 150), s(r.contact, 200), s(r.query_password, 200), s(r.buyer_input, 2000), s(r.channel_name, 100), s(r.trade_no, 200),
          ["pending", "paid", "delivered", "expired", "failed"].includes(r.status) ? r.status : "expired", s(r.delivery), s(r.ip, 64),
          n(r.created_at, Date.now()), r.paid_at ? n(r.paid_at) : null, n(r.expires_at),
        ]), "INSERT OR IGNORE");

    case "payments": {
      const existing = new Set((await platform.db.all<{ name: string; driver: string }>(`SELECT name, driver FROM payment_channels`)).map((x) => `${x.driver}:${x.name}`));
      const rows = (recs as ChannelRec[])
        .filter((r) => ["epay", "alipay_f2f", "epusdt"].includes(r.driver) && !existing.has(`${r.driver}:${s(r.name)}`))
        .map((r) => {
          const cfg: Record<string, string> = {};
          for (const [k, v] of Object.entries(r.config || {})) cfg[s(k, 64)] = s(v, 10_000);
          // 迁移的支付通道默认禁用，请核对后启用
          return [s(r.name, 100), r.driver, JSON.stringify(cfg), 0, 0, Date.now()];
        });
      return insertRows(ctx, "payment_channels", ["name", "driver", "config", "enabled", "sort", "created_at"], rows, "INSERT");
    }
    default:
      throw new Error("未知步骤");
  }
}
