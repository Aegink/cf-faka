export type PayAction =
  | { type: "redirect"; url: string }
  | { type: "qrcode"; content: string; url?: string }
  | { type: "paid" };

export interface CreateContext {
  orderNo: string;
  amount: number; // 分
  subject: string;
  notifyUrl: string;
  returnUrl: string;
  ip: string;
  siteName: string;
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
  notify(config: Record<string, string>, req: Request): Promise<NotifyResult>;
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
