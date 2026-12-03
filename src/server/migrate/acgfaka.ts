import {
  absUrl, countRows, fetchPage, insertRows, int, localizeImage, ORDER_COLS, parseDate, PRODUCT_COLS, str, yuan,
  type Ctx, type StepDef,
} from "./common";

/** 异次元发卡 (acg-faka)，默认表前缀 acg_ */
export const DEFAULT_PREFIX = "acg_";

export const COUNT_TABLES = [
  { name: "category", label: "商品分类" },
  { name: "commodity", label: "商品" },
  { name: "card", label: "卡密" },
  { name: "coupon", label: "优惠券" },
  { name: "order", label: "订单" },
];

/** 只迁移主站数据（owner=0），分站数据忽略 */
const mainSite = (r: any) => r.owner === undefined || r.owner === null || int(r.owner) === 0;

function parseWholesaleFromConfig(config: string) {
  const m = str(config).match(/\[wholesale\]([\s\S]*?)(\n\[|$)/);
  if (!m) return "";
  return m[1]
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /^\d+\s*=\s*[\d.]+$/.test(l))
    .join("\n");
}

function widgetLabel(widget: string) {
  try {
    const arr = JSON.parse(str(widget) || "[]");
    if (Array.isArray(arr) && arr[0]) return str(arr[0].cn || arr[0].title || arr[0].name);
  } catch {}
  return "";
}

export const steps: StepDef[] = [
  {
    key: "categories",
    label: "商品分类",
    batch: () => 200,
    async run(ctx, cursor, limit) {
      const rows = await fetchPage(ctx, "category", cursor, limit);
      const data = rows.filter(mainSite).map((r) => [
        int(r.id), str(r.name), str(r.icon), -int(r.sort), int(r.status, 1) === 1 ? 1 : 0, parseDate(r.create_time),
      ]);
      const written = await insertRows(ctx, "categories", ["id", "name", "icon", "sort", "enabled", "created_at"], data);
      return { read: rows.length, lastId: rows.length ? int(rows[rows.length - 1].id) : cursor, written };
    },
  },
  {
    key: "products",
    label: "商品",
    batch: (ctx) => (ctx.options.downloadImages ? 25 : 100),
    async run(ctx, cursor, limit) {
      const rows = await fetchPage(ctx, "commodity", cursor, limit);
      const data: unknown[][] = [];
      for (const r of rows.filter(mainSite)) {
        const cover = r.cover ? await localizeImage(ctx, absUrl(ctx.options.imageBase, str(r.cover))) : "";
        const created = parseDate(r.create_time);
        data.push([
          int(r.id), int(r.category_id), str(r.name), "", str(r.description), cover,
          yuan(r.price), yuan(r.price), int(r.delivery_way) === 1 ? "manual" : "auto",
          int(r.stock), Math.max(1, int(r.minimum, 1)), int(r.maximum), "", parseWholesaleFromConfig(r.config),
          widgetLabel(r.widget), 0, -int(r.sort), int(r.status, 1) === 1 ? 1 : 0, created, created,
        ]);
      }
      const written = await insertRows(ctx, "products", PRODUCT_COLS, data);
      return { read: rows.length, lastId: rows.length ? int(rows[rows.length - 1].id) : cursor, written };
    },
  },
  {
    key: "cards",
    label: "卡密",
    batch: () => 800,
    async run(ctx, cursor, limit) {
      const rows = await fetchPage(ctx, "card", cursor, limit);
      const data = rows
        .filter(mainSite)
        .filter((r) => ctx.options.soldCards || int(r.status) !== 1)
        .map((r) => [int(r.commodity_id), str(r.secret), int(r.status) === 1 ? 1 : 0, 0, parseDate(r.create_time)]);
      const written = await insertRows(ctx, "cards", ["product_id", "content", "status", "is_loop", "created_at"], data, "INSERT");
      return { read: rows.length, lastId: rows.length ? int(rows[rows.length - 1].id) : cursor, written };
    },
  },
  {
    key: "coupons",
    label: "优惠券",
    batch: () => 300,
    async run(ctx, cursor, limit) {
      const rows = (await fetchPage(ctx, "coupon", cursor, limit)).filter(mainSite);
      const data = rows.map((r) => {
        const life = r.life === undefined ? null : int(r.life, 1);
        const remaining = life !== null ? Math.max(0, life - int(r.use_life)) : int(r.status) === 0 ? 1 : 0;
        const money = parseFloat(str(r.money) || "0");
        const percent = int(r.mode) === 1;
        const value = percent ? Math.round(money <= 1 ? (1 - money) * 100 : money) : yuan(money);
        const expire = r.expire_time ? parseDate(r.expire_time) : 0;
        return [
          str(r.code), percent ? "percent" : "fixed", value, int(r.commodity_id) > 0 ? String(int(r.commodity_id)) : "",
          remaining, int(r.status) === 2 ? 0 : 1, expire, parseDate(r.create_time),
        ];
      });
      const written = await insertRows(ctx, "coupons", ["code", "type", "value", "product_ids", "remaining", "enabled", "expires_at", "created_at"], data);
      return { read: rows.length, lastId: rows.length ? int(rows[rows.length - 1].id) : cursor, written };
    },
  },
  {
    key: "orders",
    label: "订单",
    enabled: (ctx) => !!ctx.options.orders,
    batch: () => 150,
    async run(ctx, cursor, limit) {
      const rows = await fetchPage(ctx, "order", cursor, limit);
      const names = new Map<number, string>();
      const ids = [...new Set(rows.map((r) => int(r.commodity_id)))];
      if (ids.length) {
        const ps = await ctx.platform.db.all<{ id: number; name: string }>(
          `SELECT id, name FROM products WHERE id IN (${ids.map(() => "?").join(",")})`,
          ids,
        );
        ps.forEach((p) => names.set(p.id, p.name));
      }
      const data = rows.map((r) => {
        const paid = int(r.status) === 1;
        const status = !paid ? "expired" : int(r.delivery_status) === 1 ? "delivered" : "paid";
        const qty = Math.max(1, int(r.card_num, 1));
        const total = yuan(r.amount);
        const created = parseDate(r.create_time);
        return [
          str(r.trade_no), int(r.commodity_id), names.get(int(r.commodity_id)) || `商品#${int(r.commodity_id)}`, qty,
          Math.round(total / qty), 0, total, "", str(r.contact), str(r.password), str(r.widget || ""), "",
          str(r.pay_trade_no || r.trade_no), status, status === "delivered" ? str(r.secret) : "", str(r.create_ip),
          created, paid ? parseDate(r.pay_time) : null, created,
        ];
      });
      const written = await insertRows(ctx, "orders", ORDER_COLS, data, "INSERT OR IGNORE");
      return { read: rows.length, lastId: rows.length ? int(rows[rows.length - 1].id) : cursor, written };
    },
  },
];

export async function preview(ctx: Ctx) {
  const out: { label: string; count: number | null }[] = [];
  for (const t of COUNT_TABLES) out.push({ label: t.label, count: await countRows(ctx, t.name) });
  return out;
}
