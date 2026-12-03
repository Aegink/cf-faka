import {
  absUrl, columns, fetchPage, hasTable, insertRows, int, localizeImage, ORDER_COLS, parseDate, PRODUCT_COLS, str, table, yuan,
  type Ctx, type StepDef,
} from "./common";

/** 独角数卡 v2.x（Laravel），默认表前缀为空 */
export const DEFAULT_PREFIX = "";

const notDeleted = (r: any) => !r.deleted_at;

export const COUNT_TABLES = [
  { name: "goods_group", label: "商品分类" },
  { name: "goods", label: "商品" },
  { name: "carmis", label: "卡密" },
  { name: "coupons", label: "优惠券" },
  { name: "orders", label: "订单" },
  { name: "pays", label: "支付通道" },
];

function otherInputLabel(cnf: string) {
  // 格式：字段名=显示名=是否必填，每行一个
  const line = str(cnf).split(/\r?\n/).map((l) => l.trim()).find(Boolean);
  if (!line) return "";
  const parts = line.split("=");
  return (parts[1] || parts[0] || "").trim();
}

const ORDER_STATUS: Record<number, string> = { [-1]: "expired", 1: "expired", 2: "paid", 3: "paid", 4: "delivered", 5: "failed", 6: "failed" };

export const steps: StepDef[] = [
  {
    key: "categories",
    label: "商品分类",
    batch: () => 200,
    async run(ctx, cursor, limit) {
      const rows = await fetchPage(ctx, "goods_group", cursor, limit);
      const data = rows.filter(notDeleted).map((r) => [
        int(r.id), str(r.gp_name || r.name), "", int(r.ord), int(r.is_open, 1) === 1 ? 1 : 0, parseDate(r.created_at),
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
      const rows = (await fetchPage(ctx, "goods", cursor, limit));
      const data: unknown[][] = [];
      for (const r of rows.filter(notDeleted)) {
        const pic = str(r.picture);
        const cover = pic ? await localizeImage(ctx, absUrl(ctx.options.imageBase, /^(https?:)?\/\//.test(pic) || pic.startsWith("/") ? pic : `uploads/${pic}`)) : "";
        data.push([
          int(r.id), int(r.group_id), str(r.gd_name), str(r.gd_description), str(r.description), cover,
          yuan(r.actual_price), yuan(r.retail_price), int(r.type, 1) === 2 ? "manual" : "auto",
          int(r.in_stock), 1, int(r.buy_limit_num), str(r.buy_prompt), str(r.wholesale_price_cnf).trim(),
          otherInputLabel(r.other_ipu_cnf), int(r.sales_volume), int(r.ord), int(r.is_open, 1) === 1 ? 1 : 0,
          parseDate(r.created_at), parseDate(r.updated_at),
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
      const rows = await fetchPage(ctx, "carmis", cursor, limit);
      const data = rows
        .filter(notDeleted)
        .filter((r) => ctx.options.soldCards || int(r.status, 1) === 1)
        .map((r) => [int(r.goods_id), str(r.carmi), int(r.status, 1) === 1 ? 0 : 1, int(r.is_loop) === 1 ? 1 : 0, parseDate(r.created_at)]);
      const written = await insertRows(ctx, "cards", ["product_id", "content", "status", "is_loop", "created_at"], data, "INSERT");
      return { read: rows.length, lastId: rows.length ? int(rows[rows.length - 1].id) : cursor, written };
    },
  },
  {
    key: "coupons",
    label: "优惠券",
    batch: () => 200,
    async run(ctx, cursor, limit) {
      const rows = (await fetchPage(ctx, "coupons", cursor, limit)).filter(notDeleted);
      const links = new Map<number, number[]>();
      if (rows.length && (await hasTable(ctx, "coupons_goods"))) {
        const ids = rows.map((r) => int(r.id));
        const [l] = await ctx.mysql.query(
          `SELECT coupons_id, goods_id FROM ${table(ctx, "coupons_goods")} WHERE coupons_id IN (${ids.map(() => "?").join(",")})`,
          ids,
        );
        for (const x of l as any[]) links.set(int(x.coupons_id), [...(links.get(int(x.coupons_id)) || []), int(x.goods_id)]);
      }
      const data = rows.map((r) => {
        const used = int(r.is_use, 1) === 2;
        const ret = int(r.ret, 1);
        return [
          str(r.coupon), "fixed", yuan(r.discount), (links.get(int(r.id)) || []).join(","),
          used ? 0 : Math.max(ret, 1), int(r.is_open, 1) === 1 ? 1 : 0, 0, parseDate(r.created_at),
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
      const rows = (await fetchPage(ctx, "orders", cursor, limit)).filter(notDeleted);
      const pays = new Map<number, string>();
      if (await hasTable(ctx, "pays")) {
        const [p] = await ctx.mysql.query(`SELECT id, pay_name FROM ${table(ctx, "pays")}`);
        for (const x of p as any[]) pays.set(int(x.id), str(x.pay_name));
      }
      const data = rows.map((r) => {
        const status = ORDER_STATUS[int(r.status, 1)] || "expired";
        const qty = Math.max(1, int(r.buy_amount, 1));
        const created = parseDate(r.created_at);
        return [
          str(r.order_sn), int(r.goods_id), str(r.title), qty, yuan(r.goods_price),
          yuan(r.coupon_discount_price) + yuan(r.wholesale_discount_price), yuan(r.actual_price), "",
          str(r.email), str(r.search_pwd), "", pays.get(int(r.pay_id)) || "", str(r.trade_no), status,
          status === "delivered" ? str(r.info) : "", str(r.buy_ip), created,
          status === "expired" ? null : parseDate(r.updated_at), created,
        ];
      });
      const written = await insertRows(ctx, "orders", ORDER_COLS, data, "INSERT OR IGNORE");
      return { read: rows.length, lastId: rows.length ? int(rows[rows.length - 1].id) : cursor, written };
    },
  },
  {
    key: "payments",
    label: "支付通道",
    enabled: (ctx) => !!ctx.options.payments,
    batch: () => 100,
    async run(ctx, cursor, limit) {
      if (!(await hasTable(ctx, "pays"))) return { read: 0, lastId: cursor, written: 0 };
      await columns(ctx, "pays");
      const rows = (await fetchPage(ctx, "pays", cursor, limit)).filter(notDeleted);
      const existing = new Set(
        (await ctx.platform.db.all<{ name: string; driver: string }>(`SELECT name, driver FROM payment_channels`)).map((x) => `${x.driver}:${x.name}`),
      );
      const data: unknown[][] = [];
      for (const r of rows) {
        const route = str(r.pay_handleroute).toLowerCase();
        let driver = "";
        let config: Record<string, string> = {};
        if (route.includes("yipay")) {
          driver = "epay";
          config = { gateway: str(r.merchant_pem), pid: str(r.merchant_id), key: str(r.merchant_key), type: str(r.pay_check) };
        } else if (route.includes("alipay")) {
          driver = "alipay_f2f";
          config = { app_id: str(r.merchant_id), alipay_public_key: str(r.merchant_key), private_key: str(r.merchant_pem) };
        } else if (route.includes("epusdt")) {
          driver = "epusdt";
          config = { token: str(r.merchant_id), api_url: str(r.merchant_pem) };
        }
        if (!driver || existing.has(`${driver}:${str(r.pay_name)}`)) continue;
        // 迁移的支付通道默认禁用，请在后台核对后启用
        data.push([str(r.pay_name), driver, JSON.stringify(config), 0, 0, Date.now()]);
      }
      const written = await insertRows(ctx, "payment_channels", ["name", "driver", "config", "enabled", "sort", "created_at"], data, "INSERT");
      return { read: rows.length, lastId: rows.length ? int(rows[rows.length - 1].id) : cursor, written };
    },
  },
];

export async function preview(ctx: Ctx) {
  const { countRows } = await import("./common");
  const out: { label: string; count: number | null }[] = [];
  for (const t of COUNT_TABLES) out.push({ label: t.label, count: await countRows(ctx, t.name) });
  return out;
}
