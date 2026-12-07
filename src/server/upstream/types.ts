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

/* ------------------------------ 插件 ------------------------------ */

export interface PluginField {
  key: string;
  label: string;
  /** 默认 text */
  type?: "text" | "password" | "textarea" | "select" | "number";
  required?: boolean;
  placeholder?: string;
  help?: string;
  default?: string;
  options?: { value: string; label: string }[];
}

export interface PluginContext {
  /** 上游站点地址（已去掉末尾的 /） */
  baseUrl: string;
  /** 按插件 fields 填写的配置 */
  config: Record<string, string>;
}

export interface CallbackRequest {
  header(name: string): string | undefined;
  /** 原始请求体 */
  body: string;
}

/**
 * 货源插件：描述一种上游协议。
 * 新增插件：在 plugins/ 下新建文件导出一个 UpstreamPlugin，并在 upstream/index.ts 的 PLUGINS 中登记。
 */
export interface UpstreamPlugin {
  /** 唯一标识，保存在货源记录中，发布后不要修改 */
  id: string;
  name: string;
  version: string;
  /** 一句话介绍 */
  description: string;
  /** 配置说明：在上游哪里获取凭证、扣款方式等 */
  help?: string;
  author?: string;
  homepage?: string;
  baseUrlPlaceholder?: string;
  fields: PluginField[];
  features?: {
    /** 上游会回调通知发货（需要站点地址为 https） */
    callback?: boolean;
    /** 上游异步发货（下单后需要轮询） */
    asyncDelivery?: boolean;
  };
  create(ctx: PluginContext): UpstreamAdapter;
  /**
   * 处理上游回调：校验签名并返回对应的上游订单号（系统会再向上游查询订单后发货，不直接信任回调内容）。
   * 签名无效返回 null。reply 为返回给上游的 JSON，默认 {"ok":true}。
   */
  callback?(ctx: PluginContext, req: CallbackRequest): Promise<{ remote: string; reply?: unknown } | null>;
}
