import type { DB } from "../platform";

export type PayAction =
  | { type: "redirect"; url: string }
  | { type: "qrcode"; content: string; url?: string }
  | {
      /** 链上转账：买家需向 address 转入精确的 amount */
      type: "crypto";
      network: string;
      currency: string;
      address: string;
      amount: string;
      expires_at: number;
    }
  | { type: "paid" };

export interface CreateContext {
  orderNo: string;
  amount: number; // 分
  subject: string;
  notifyUrl: string;
  returnUrl: string;
  ip: string;
  siteName: string;
  db: DB;
  channelId: number;
  /** 订单过期时间（毫秒时间戳） */
  expiresAt: number;
}

/** 链上收到的一笔转账，系统据此匹配订单 */
export interface WatchContext {
  db: DB;
  channelId: number;
  /** 确认到账：将订单置为已支付并发货 */
  paid(orderNo: string, tradeNo: string): Promise<void>;
}

export interface NotifyResult {
  ok: boolean;
  orderNo?: string;
  tradeNo?: string;
  amount?: number; // 分
  /** 返回给支付平台的响应体 */
  reply: string;
}

export interface ConfigField {
  key: string;
  label: string;
  type?: "text" | "textarea" | "password" | "select";
  options?: { value: string; label: string }[];
  placeholder?: string;
  help?: string;
  required?: boolean;
}

export interface PaymentDriver {
  id: string;
  name: string;
  fields: ConfigField[];
  create(config: Record<string, string>, ctx: CreateContext): Promise<PayAction>;
  /** 保存通道配置前校验，有问题时抛出错误（错误信息展示给管理员） */
  validate?(config: Record<string, string>): void;
  /** 异步通知型通道：处理支付平台回调 */
  notify?(config: Record<string, string>, req: Request): Promise<NotifyResult>;
  /**
   * 本地监听型通道（如链上收款）：系统主动查询到账情况，返回本次确认的订单数。
   * 由定时任务、买家查看订单页时（节流）触发，也可以请求回调地址触发。
   */
  watch?(config: Record<string, string>, ctx: WatchContext): Promise<number>;
}

export async function readParams(req: Request): Promise<Record<string, string>> {
  const url = new URL(req.url);
  const params: Record<string, string> = {};
  url.searchParams.forEach((v, k) => (params[k] = v));
  if (req.method === "POST") {
    const ct = req.headers.get("content-type") || "";
    if (ct.includes("application/json")) {
      const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
      for (const [k, v] of Object.entries(body)) params[k] = v == null ? "" : String(v);
    } else {
      const text = await req.text();
      new URLSearchParams(text).forEach((v, k) => (params[k] = v));
    }
  }
  return params;
}
