/** 上游可采购的单个商品（多规格商品的每个规格是一个条目） */
export interface UpstreamItem {
  /** 在该上游中的唯一标识（用于下单） */
  ref: string;
  name: string;
  category: string;
  /** 参考进价（分） */
  cost: number;
  /** 库存，-1 表示不限 */
  stock: number;
  delivery: "auto" | "manual";
  cover: string;
  summary: string;
  description: string;
  input_label: string;
  min_qty: number;
  max_qty: number;
  available: boolean;
  /** 下单时需要的附加信息（如 SKU、规格、表单字段名） */
  meta: Record<string, unknown>;
}

export type PurchaseResult =
  /** 已拿到发货内容 */
  | { state: "delivered"; content: string; remote: string; cost?: number }
  /** 上游已接单，等待发货（之后查询） */
  | { state: "pending"; remote: string; cost?: number }
  /** 明确失败（余额不足、无库存、商品下架等），需要人工处理 */
  | { state: "failed"; error: string; remote?: string }
  /** 暂时性错误（网络、限流、上游繁忙），稍后自动重试 */
  | { state: "retry"; error: string; remote?: string };

export interface PurchaseInput {
  orderNo: string;
  item: { ref: string; meta: Record<string, any> };
  quantity: number;
  buyerInput: string;
  callbackUrl?: string;
}

export interface UpstreamAdapter {
  test(): Promise<{ name: string; balance: string }>;
  catalog(): Promise<UpstreamItem[]>;
  purchase(input: PurchaseInput): Promise<PurchaseResult>;
  /** remote 为下单时上游返回的订单标识 */
  query(input: PurchaseInput & { remote: string }): Promise<PurchaseResult>;
}

export class HttpError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

export const yuanToCents = (v: unknown) => {
  const n = parseFloat(String(v ?? "0"));
  return isFinite(n) ? Math.round(n * 100) : 0;
};

export function absUrl(base: string, path: string) {
  if (!path) return "";
  if (/^(https?:)?\/\//i.test(path) || path.startsWith("data:")) return path;
  return `${base.replace(/\/+$/, "")}${path.startsWith("/") ? "" : "/"}${path}`;
}

/** 网络错误、超时、5xx、429 视为可重试 */
export function isTransient(e: unknown) {
  if (e instanceof HttpError) return e.status >= 500 || e.status === 429 || e.status === 0;
  return true;
}
