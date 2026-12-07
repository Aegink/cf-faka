import { absUrl, HttpError, isTransient, type PurchaseResult, type UpstreamAdapter, type UpstreamItem, type UpstreamPlugin } from "../types";

/** 对接另一个 CF-Faka 站点的供货 API（/api/supply/v1） */
export function cfFakaAdapter(baseUrl: string, cred: Record<string, string>): UpstreamAdapter {
  const base = baseUrl.replace(/\/+$/, "");

  async function req(method: string, path: string, body?: unknown) {
    let res: Response;
    try {
      res = await fetch(`${base}/api/supply/v1${path}`, {
        method,
        headers: { authorization: `Bearer ${cred.api_key}`, ...(body ? { "content-type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(20_000),
      });
    } catch (e: any) {
      throw new HttpError(0, "network_error", `无法连接上游：${e?.message || e}`);
    }
    const j = (await res.json().catch(() => null)) as any;
    if (!j) throw new HttpError(res.status >= 500 ? res.status : 0, "bad_response", `上游返回了非 JSON 响应（HTTP ${res.status}）`);
    if (!j.ok) throw new HttpError(res.status, j.error?.code || "error", j.error?.message || `HTTP ${res.status}`);
    return j.data;
  }

  const fromOrder = (o: any): PurchaseResult => {
    if (o.status === "delivered") return { state: "delivered", content: (o.cards || []).join("\n"), remote: o.order_no, cost: o.total };
    if (o.status === "failed" || o.status === "expired") return { state: "failed", error: o.remark || "上游订单失败", remote: o.order_no };
    return { state: "pending", remote: o.order_no, cost: o.total };
  };

  return {
    async test() {
      const d = await req("GET", "/balance");
      return { name: String(d.name || ""), balance: `¥${(d.balance / 100).toFixed(2)}` };
    },
    async catalog() {
      const list = (await req("GET", "/products")) as any[];
      const items: UpstreamItem[] = [];
      for (const p of list) {
        const base = {
          category: p.category || "",
          delivery: (p.delivery_type === "manual" ? "manual" : "auto") as "auto" | "manual",
          cover: absUrl(baseUrl, p.cover || ""),
          summary: p.summary || "",
          description: "",
          input_label: p.buyer_input_label || "",
          min_qty: p.min_qty || 1,
          max_qty: 0,
          available: true,
        };
        const stock = (n: number) => (n >= 999999 ? -1 : n);
        // 有单选规格的商品：每个规格是一个可采购条目
        if (p.options?.length) {
          for (const o of p.options) items.push({ ...base, ref: `${p.id}:${o.id}`, name: `${p.name} - ${o.name}`, cost: o.price, stock: stock(o.stock), meta: { product_id: p.id, option_id: o.id } });
        } else {
          items.push({ ...base, ref: String(p.id), name: p.name, cost: p.price, stock: stock(p.stock), meta: { product_id: p.id } });
        }
      }
      return items;
    },
    async purchase({ orderNo, item, quantity, buyerInput }) {
      try {
        return fromOrder(await req("POST", "/orders", { product_id: Number(item.meta.product_id || item.ref), option_id: item.meta.option_id || undefined, quantity, out_trade_no: orderNo, buyer_input: buyerInput || undefined }));
      } catch (e: any) {
        return isTransient(e) ? { state: "retry", error: e.message } : { state: "failed", error: `${e.message}（${e.code}）` };
      }
    },
    async query({ orderNo, ...rest }) {
      try {
        return fromOrder(await req("GET", `/orders?out_trade_no=${encodeURIComponent(orderNo)}`));
      } catch (e: any) {
        if (e instanceof HttpError && e.code === "order_not_found") return this.purchase({ orderNo, ...rest });
        return isTransient(e) ? { state: "retry", error: e.message } : { state: "failed", error: e.message };
      }
    },
  };
}

export const cfFakaPlugin: UpstreamPlugin = {
  id: "cffaka",
  name: "CF-Faka",
  version: "1.0.0",
  description: "对接另一个 CF-Faka 站点的供货 API（/api/supply/v1），支持规格商品",
  help: "上游 CF-Faka 站点在「供货管理」中为你创建客户后提供的 API Key。采购从你在上游的预存余额扣款。",
  baseUrlPlaceholder: "https://upstream.example.com",
  fields: [{ key: "api_key", label: "API Key", type: "password", required: true }],
  create: ({ baseUrl, config }) => cfFakaAdapter(baseUrl, config),
};
