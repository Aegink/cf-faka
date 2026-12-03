import { rsaSign, rsaVerify, sortedQuery } from "./crypto";
import { readParams, type PaymentDriver } from "./types";
import { fromCents, toCents } from "../services/util";

function beijingTime() {
  const d = new Date(Date.now() + 8 * 3600_000);
  return d.toISOString().slice(0, 19).replace("T", " ");
}

/** 支付宝当面付（扫码支付 alipay.trade.precreate） */
export const alipayF2F: PaymentDriver = {
  id: "alipay_f2f",
  name: "支付宝当面付",
  fields: [
    { key: "app_id", label: "应用 APPID", required: true },
    { key: "private_key", label: "应用私钥（RSA2）", type: "textarea", required: true, help: "支持 PKCS1 / PKCS8 格式" },
    { key: "alipay_public_key", label: "支付宝公钥", type: "textarea", required: true, help: "注意是「支付宝公钥」，不是应用公钥" },
    { key: "gateway", label: "网关（可选）", placeholder: "https://openapi.alipay.com/gateway.do" },
  ],
  async create(cfg, ctx) {
    const params: Record<string, string> = {
      app_id: cfg.app_id,
      method: "alipay.trade.precreate",
      format: "JSON",
      charset: "utf-8",
      sign_type: "RSA2",
      timestamp: beijingTime(),
      version: "1.0",
      notify_url: ctx.notifyUrl,
      biz_content: JSON.stringify({
        out_trade_no: ctx.orderNo,
        total_amount: fromCents(ctx.amount),
        subject: ctx.subject.slice(0, 120),
        timeout_express: "30m",
      }),
    };
    params.sign = await rsaSign(cfg.private_key, sortedQuery(params));
    const res = await fetch(cfg.gateway || "https://openapi.alipay.com/gateway.do", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded;charset=utf-8" },
      body: new URLSearchParams(params).toString(),
    });
    const data = (await res.json()) as any;
    const r = data.alipay_trade_precreate_response;
    if (!r || r.code !== "10000") throw new Error(`支付宝下单失败：${r?.sub_msg || r?.msg || "未知错误"}`);
    return { type: "qrcode", content: r.qr_code, url: r.qr_code };
  },
  async notify(cfg, req) {
    const p = await readParams(req);
    const ok = await rsaVerify(cfg.alipay_public_key, sortedQuery(p, ["sign", "sign_type"]), p.sign || "");
    if (!ok) return { ok: false, reply: "fail" };
    if (p.app_id && p.app_id !== cfg.app_id) return { ok: false, reply: "fail" };
    if (p.trade_status !== "TRADE_SUCCESS" && p.trade_status !== "TRADE_FINISHED") return { ok: false, reply: "success" };
    return { ok: true, orderNo: p.out_trade_no, tradeNo: p.trade_no, amount: toCents(p.total_amount), reply: "success" };
  },
};
