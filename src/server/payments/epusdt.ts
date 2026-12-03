import { md5, sortedQuery } from "./crypto";
import { readParams, type PaymentDriver } from "./types";
import { toCents } from "../services/util";
import { timingSafeEqual } from "../services/auth";

/** Epusdt（USDT-TRC20 收款） */
export const epusdt: PaymentDriver = {
  id: "epusdt",
  name: "Epusdt（USDT）",
  fields: [
    { key: "api_url", label: "Epusdt 地址", placeholder: "https://epusdt.example.com", required: true },
    { key: "token", label: "API Token", type: "password", required: true },
  ],
  async create(cfg, ctx) {
    const body: Record<string, string | number> = {
      order_id: ctx.orderNo,
      amount: Number((ctx.amount / 100).toFixed(2)),
      notify_url: ctx.notifyUrl,
      redirect_url: ctx.returnUrl,
    };
    body.signature = md5(sortedQuery(body) + cfg.token);
    const base = cfg.api_url.replace(/\/+$/, "").replace(/\/api\/v1\/order\/create-transaction$/, "");
    const res = await fetch(`${base}/api/v1/order/create-transaction`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = (await res.json()) as any;
    if (data.status_code !== 200 || !data.data?.payment_url) throw new Error(`Epusdt 下单失败：${data.message || res.status}`);
    return { type: "redirect", url: data.data.payment_url };
  },
  async notify(cfg, req) {
    const p = await readParams(req);
    const expect = md5(sortedQuery(p, ["signature"]) + cfg.token);
    if (!p.signature || !timingSafeEqual(expect, p.signature)) return { ok: false, reply: "fail" };
    if (String(p.status) !== "2") return { ok: false, reply: "ok" };
    return { ok: true, orderNo: p.order_id, tradeNo: p.trade_id, amount: toCents(p.amount), reply: "ok" };
  },
};
