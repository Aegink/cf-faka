import { md5 } from "../../payments/crypto";
import { absUrl, HttpError, isTransient, yuanToCents, type PurchaseResult, type UpstreamAdapter, type UpstreamItem, type UpstreamPlugin } from "../types";

/**
 * 异次元发卡 (acg-faka) 对接协议：POST 表单到 /shared/*
 * 签名：md5( 按键名排序、去掉空值的 k=v&k2=v2（原始值） + "&key=" + 商户密钥 )，与 Str::generateSignature 一致
 * 付款：从你在上游的账户余额扣除；卡密在 trade 响应中同步返回
 */
export function acgSign(data: Record<string, string>, key: string) {
  const s = Object.keys(data)
    .filter((k) => k !== "sign" && data[k] !== "" && data[k] !== undefined && data[k] !== null)
    .sort()
    .map((k) => `${k}=${data[k]}`)
    .join("&");
  return md5(`${s}&key=${key}`);
}

/** 解析 config 中的 INI 小节，如 [category] 种类名=价格 */
function iniSection(config: string, name: string) {
  const m = String(config || "").match(new RegExp(`\\[${name}\\]([\\s\\S]*?)(?:\\n\\s*\\[|$)`));
  if (!m) return [] as [string, string][];
  return m[1]
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith(";") && l.includes("="))
    .map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i).trim(), l.slice(i + 1).trim()] as [string, string];
    });
}

export function acgFakaAdapter(baseUrl: string, cred: Record<string, string>): UpstreamAdapter {
  const base = baseUrl.replace(/\/+$/, "");

  async function req(path: string, params: Record<string, string | number> = {}) {
    const data: Record<string, string> = { app_id: cred.app_id, app_key: cred.app_key };
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") data[k] = String(v);
    data.sign = acgSign(data, cred.app_key);
    let res: Response;
    try {
      res = await fetch(base + path, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(data).toString(),
        redirect: "manual",
        signal: AbortSignal.timeout(25_000),
      });
    } catch (e: any) {
      throw new HttpError(0, "network_error", `无法连接上游：${e?.message || e}`);
    }
    const j = (await res.json().catch(() => null)) as any;
    if (!j) throw new HttpError(res.status >= 500 ? res.status : 0, "bad_response", `上游返回了非 JSON 响应（HTTP ${res.status}），请检查地址是否正确`);
    if (Number(j.code) !== 200) throw new HttpError(400, "biz_error", String(j.msg || "上游返回错误"));
    return j.data;
  }

  const fromTrade = (d: any, remote: string): PurchaseResult => {
    const secret = d?.secret == null ? "" : String(d.secret);
    if (Number(d?.delivery_status) === 1 && secret) return { state: "delivered", content: secret, remote, cost: d.amount != null ? yuanToCents(d.amount) : undefined };
    return { state: "pending", remote, cost: d?.amount != null ? yuanToCents(d.amount) : undefined };
  };

  return {
    async test() {
      const d = await req("/shared/authentication/connect");
      return { name: String(d?.shopName || ""), balance: `${d?.balance ?? "?"}` };
    },

    async catalog() {
      const cats = (await req("/shared/commodity/items")) as any[];
      const items: UpstreamItem[] = [];
      const walk = (list: any[], catName: string) => {
        for (const c of list || []) {
          const name = c.name || catName;
          for (const it of c.children || []) {
            // children 中可能是子分类（有 children）或商品（有 code）
            if (!it.code && Array.isArray(it.children)) {
              walk([it], name);
              continue;
            }
            const races = iniSection(it.config, "category");
            const hasSku = iniSection(it.config, "sku").length > 0;
            let widget: any[] = [];
            try {
              widget = typeof it.widget === "string" ? JSON.parse(it.widget || "[]") : it.widget || [];
            } catch {}
            const w = Array.isArray(widget) ? widget[0] : null;
            const auto = Number(it.delivery_way) === 0;
            const baseItem = {
              category: name,
              stock: auto ? Math.max(0, Number(it.stock) || 0) : -1,
              delivery: (auto ? "auto" : "manual") as "auto" | "manual",
              cover: absUrl(base, String(it.cover || "")),
              summary: "",
              description: String(it.description || ""),
              input_label: w ? String(w.cn || w.name || "") : "",
              min_qty: Math.max(1, Number(it.minimum) || 1),
              max_qty: Math.max(0, Number(it.maximum) || 0),
              // 带 SKU 的商品需要额外参数，暂不支持
              available: Number(it.status) === 1 && !hasSku,
            };
            const cost = yuanToCents(Number(it.user_price) > 0 ? it.user_price : it.price);
            if (races.length) {
              for (const [race, price] of races) {
                items.push({ ...baseItem, ref: `${it.code}#${race}`, name: `${it.name} - ${race}`, cost: yuanToCents(price), meta: { code: it.code, race, widget: w?.name || "" } });
              }
            } else {
              items.push({ ...baseItem, ref: String(it.code), name: String(it.name), cost, meta: { code: it.code, widget: w?.name || "" } });
            }
          }
        }
      };
      walk(cats, "");
      return items;
    },

    async purchase({ orderNo, item, quantity, buyerInput }) {
      const params: Record<string, string | number> = {
        shared_code: String(item.meta.code || item.ref),
        contact: orderNo,
        num: quantity,
        card_id: 0,
        device: 0,
        request_no: orderNo,
      };
      if (item.meta.race) params.race = String(item.meta.race);
      if (item.meta.widget && buyerInput) params[String(item.meta.widget)] = buyerInput;
      try {
        const d = await req("/shared/commodity/trade", params);
        return fromTrade(d, String(d?.tradeNo || ""));
      } catch (e: any) {
        // 同一请求号已下过单（例如上次超时）：按请求号找回订单
        if (e instanceof HttpError && /request id already exists/i.test(e.message)) return this.query({ orderNo, item, quantity, buyerInput, remote: "" });
        return isTransient(e) ? { state: "retry", error: e.message } : { state: "failed", error: e.message };
      }
    },

    async query({ remote, orderNo, ...rest }) {
      try {
        if (remote) return fromTrade(await req("/shared/commodity/query", { tradeNo: remote }), remote);
        const d = await req("/shared/commodity/queryByRequest", { request_no: orderNo });
        if (!d?.found) return this.purchase({ orderNo, ...rest });
        return fromTrade(d, String(d.trade_no || ""));
      } catch (e: any) {
        return isTransient(e) ? { state: "retry", error: e.message, remote } : { state: "failed", error: e.message, remote };
      }
    },
  };
}

export const acgFakaPlugin: UpstreamPlugin = {
  id: "acgfaka",
  name: "异次元发卡",
  version: "1.0.0",
  description: "对接异次元发卡（acg-faka）的 /shared 对接接口，支持「种类」商品",
  help: "在上游注册账号，用户中心可以看到「商户 ID」和「商户密钥」。采购从你在上游的账户余额扣款，卡密同步返回。带 SKU 的商品暂不支持。",
  homepage: "https://github.com/lizhipay/acg-faka",
  baseUrlPlaceholder: "https://upstream.example.com",
  fields: [
    { key: "app_id", label: "商户 ID", required: true },
    { key: "app_key", label: "商户密钥", type: "password", required: true },
  ],
  create: ({ baseUrl, config }) => acgFakaAdapter(baseUrl, config),
};
