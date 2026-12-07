import { createHash, createHmac } from "node:crypto";
import { marked } from "marked";
import { pick, specLabel } from "../../../shared/dujiaonext";
import { timingSafeEqual } from "../../services/auth";
import { absUrl, HttpError, isTransient, yuanToCents, type PurchaseResult, type UpstreamAdapter, type UpstreamItem, type UpstreamPlugin } from "../types";

/**
 * Dujiao-Next 上游对接协议（/api/v1/upstream）
 * 签名：hex(HMAC-SHA256(api_secret, "METHOD\nPATH\nTIMESTAMP\nmd5(body)"))，时间戳误差 ±60 秒
 * 付款：从你在上游的钱包余额扣除；发货为异步，通过回调或轮询获取卡密
 */
export const CALLBACK_SIGN_PATH = "/api/v1/upstream/callback";

export function dnSign(secret: string, method: string, path: string, ts: string, body: string) {
  const md5 = createHash("md5").update(body).digest("hex");
  return createHmac("sha256", secret).update(`${method.toUpperCase()}\n${path}\n${ts}\n${md5}`).digest("hex");
}

export function dujiaoNextAdapter(baseUrl: string, cred: Record<string, string>): UpstreamAdapter {
  const base = baseUrl.replace(/\/+$/, "");

  async function req(method: string, path: string, body?: unknown) {
    const raw = body === undefined ? "" : JSON.stringify(body);
    const ts = String(Math.floor(Date.now() / 1000));
    const headers: Record<string, string> = {
      "Dujiao-Next-Api-Key": cred.api_key,
      "Dujiao-Next-Timestamp": ts,
      "Dujiao-Next-Signature": dnSign(cred.api_secret, method, path.split("?")[0], ts, raw),
    };
    if (raw) headers["content-type"] = "application/json";
    let res: Response;
    try {
      res = await fetch(base + path, { method, headers, body: raw || undefined, signal: AbortSignal.timeout(20_000) });
    } catch (e: any) {
      throw new HttpError(0, "network_error", `无法连接上游：${e?.message || e}`);
    }
    const data = (await res.json().catch(() => null)) as any;
    if (res.status === 429) throw new HttpError(429, "rate_limited", "上游限流，请稍后再试");
    if (!data) throw new HttpError(res.status || 0, "bad_response", `上游返回了非 JSON 响应（HTTP ${res.status}）`);
    if (!res.ok || data.ok === false) {
      throw new HttpError(res.status, data.error_code || "error", data.error_message || data.msg || `HTTP ${res.status}`);
    }
    return data;
  }

  function stockOf(sku: any) {
    if (sku.stock_status === "unlimited" || Number(sku.stock_quantity) === -1) return -1;
    if (sku.stock_status === "out_of_stock") return 0;
    return Math.max(0, parseInt(sku.stock_quantity ?? "0", 10) || 0);
  }

  const result = (o: any, remote: string): PurchaseResult => {
    const st = String(o.status || "");
    if (o.fulfillment?.payload && ["delivered", "completed", "fulfilled"].includes(o.fulfillment.status || st)) {
      return { state: "delivered", content: String(o.fulfillment.payload), remote, cost: yuanToCents(o.amount) };
    }
    if (o.fulfillment?.payload) return { state: "delivered", content: String(o.fulfillment.payload), remote, cost: yuanToCents(o.amount) };
    if (["canceled", "cancelled", "refunded"].includes(st)) return { state: "failed", error: `上游订单已${st === "refunded" ? "退款" : "取消"}`, remote };
    return { state: "pending", remote, cost: yuanToCents(o.amount) };
  };

  return {
    async test() {
      const d = await req("POST", "/api/v1/upstream/ping", {});
      return { name: String(d.site_name || ""), balance: `${d.balance ?? "?"} ${d.currency || ""}`.trim() };
    },

    async catalog() {
      const items: UpstreamItem[] = [];
      const catNames = new Map<number, string>();
      const cats = await req("GET", "/api/v1/upstream/categories").catch(() => ({ categories: [] }));
      for (const c of cats.categories || []) catNames.set(Number(c.id), pick(c.name));
      for (let page = 1; page <= 50; page++) {
        const d = await req("GET", `/api/v1/upstream/products?page=${page}&page_size=100`);
        for (const p of d.items || []) {
          const title = pick(p.title) || String(p.slug || p.id);
          const schema = p.manual_form_schema || {};
          const field = Array.isArray(schema.fields) ? schema.fields[0] : null;
          const skus = (p.skus || []).filter((s: any) => s.is_active !== false);
          for (const s of skus) {
            const spec = specLabel({ spec_values_json: s.spec_values, sku_code: s.sku_code });
            items.push({
              ref: String(s.id),
              name: spec && skus.length > 1 ? `${title} - ${spec}` : title,
              category: catNames.get(Number(p.category_id)) || "",
              cost: yuanToCents(s.price_amount),
              stock: stockOf(s),
              delivery: p.fulfillment_type === "auto" ? "auto" : "manual",
              cover: absUrl(base, String((p.images || [])[0] || "")),
              summary: pick(p.description).slice(0, 200),
              description: (() => {
                const md = pick(p.content);
                return md ? (marked.parse(md, { async: false, gfm: true, breaks: true }) as string) : "";
              })(),
              input_label: field ? pick(field.label) || String(field.key || "") : "",
              min_qty: 1,
              max_qty: 0,
              available: p.is_active !== false,
              meta: { sku_id: Number(s.id), form_key: field?.key || "" },
            });
          }
        }
        if (!d.items?.length || page * 100 >= Number(d.total || 0)) break;
      }
      return items;
    },

    async purchase({ orderNo, item, quantity, buyerInput, callbackUrl }) {
      const body: Record<string, unknown> = { sku_id: Number(item.meta.sku_id || item.ref), quantity, downstream_order_no: orderNo };
      if (callbackUrl) body.callback_url = callbackUrl;
      if (buyerInput && item.meta.form_key) body.manual_form_data = { [String(item.meta.form_key)]: buyerInput };
      try {
        const d = await req("POST", "/api/v1/upstream/orders", body);
        const remote = String(d.order_id);
        // 下单后立即查询一次，自动发货通常很快完成
        try {
          return result(await req("GET", `/api/v1/upstream/orders/${remote}`), remote);
        } catch {
          return { state: "pending", remote, cost: yuanToCents(d.amount) };
        }
      } catch (e: any) {
        if (e instanceof HttpError && e.code === "order_in_progress") return { state: "retry", error: "上游正在处理同一订单" };
        return isTransient(e) ? { state: "retry", error: e.message } : { state: "failed", error: `${e.message}（${e.code}）` };
      }
    },

    async query({ remote, ...input }) {
      if (!remote) return this.purchase(input);
      try {
        return result(await req("GET", `/api/v1/upstream/orders/${remote}`), remote);
      } catch (e: any) {
        return isTransient(e) ? { state: "retry", error: e.message, remote } : { state: "failed", error: e.message, remote };
      }
    },
  };
}

export const dujiaoNextPlugin: UpstreamPlugin = {
  id: "dujiaonext",
  name: "Dujiao-Next",
  version: "1.0.0",
  description: "对接 Dujiao-Next（独角数卡 Next）站点的上游开放 API，协议版本 1.0",
  help: "在上游用户中心「API」申请对接权限，上游审核通过后生成密钥（Secret 只显示一次）。采购从你在上游的钱包余额扣款；上游异步发货，系统会自动轮询，站点地址为 https 时还会接收上游回调。",
  homepage: "https://github.com/dujiao-next/dujiao-next",
  baseUrlPlaceholder: "https://upstream.example.com",
  fields: [
    { key: "api_key", label: "API Key", required: true },
    { key: "api_secret", label: "API Secret", type: "password", required: true },
  ],
  features: { callback: true, asyncDelivery: true },
  create: ({ baseUrl, config }) => dujiaoNextAdapter(baseUrl, config),
  async callback({ config }, req) {
    const ts = req.header("dujiao-next-timestamp") || "";
    const sig = req.header("dujiao-next-signature") || "";
    if (req.header("dujiao-next-api-key") !== config.api_key) return null;
    if (!ts || Math.abs(Date.now() / 1000 - Number(ts)) > 300) return null;
    if (!timingSafeEqual(sig, dnSign(config.api_secret, "POST", CALLBACK_SIGN_PATH, ts, req.body))) return null;
    const body = JSON.parse(req.body || "{}");
    return { remote: String(body.order_id ?? ""), reply: { ok: true } };
  },
};
