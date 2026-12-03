import { md5, sortedQuery } from "./crypto";
import { readParams, type PaymentDriver } from "./types";
import { fromCents, toCents } from "../services/util";
import { timingSafeEqual } from "../services/auth";

/** 彩虹易支付 / 码支付等兼容 epay 协议的平台 */
export const epay: PaymentDriver = {
  id: "epay",
  name: "易支付（epay 协议）",
  fields: [
    { key: "gateway", label: "接口地址", placeholder: "https://pay.example.com/", required: true },
    { key: "pid", label: "商户ID (pid)", required: true },
    { key: "key", label: "商户密钥 (key)", type: "password", required: true },
    {
      key: "type",
      label: "支付方式",
      type: "select",
      options: [
        { value: "", label: "收银台（由用户选择）" },
        { value: "alipay", label: "支付宝 alipay" },
        { value: "wxpay", label: "微信 wxpay" },
        { value: "qqpay", label: "QQ钱包 qqpay" },
        { value: "usdt", label: "USDT" },
      ],
    },
  ],
  async create(cfg, ctx) {
    const params: Record<string, string> = {
      pid: cfg.pid,
      type: cfg.type || "",
      out_trade_no: ctx.orderNo,
      notify_url: ctx.notifyUrl,
      return_url: ctx.returnUrl,
      name: ctx.subject.slice(0, 120),
      money: fromCents(ctx.amount),
      sitename: ctx.siteName,
    };
    const sign = md5(sortedQuery(params) + cfg.key);
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v) q.set(k, v);
    q.set("sign", sign);
    q.set("sign_type", "MD5");
    const base = cfg.gateway.replace(/\/+$/, "").replace(/\/submit\.php$/, "");
    return { type: "redirect", url: `${base}/submit.php?${q.toString()}` };
  },
  async notify(cfg, req) {
    const p = await readParams(req);
    const expect = md5(sortedQuery(p, ["sign", "sign_type"]) + cfg.key);
    if (!p.sign || !timingSafeEqual(expect, p.sign.toLowerCase())) return { ok: false, reply: "sign error" };
    if (p.trade_status !== "TRADE_SUCCESS") return { ok: false, reply: "success" };
    return { ok: true, orderNo: p.out_trade_no, tradeNo: p.trade_no, amount: toCents(p.money), reply: "success" };
  },
};
