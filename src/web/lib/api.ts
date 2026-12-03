const ADMIN_TOKEN = "faka_admin_token";

export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

export function getAdminToken() {
  return localStorage.getItem(ADMIN_TOKEN) || "";
}
export function setAdminToken(t: string) {
  if (t) localStorage.setItem(ADMIN_TOKEN, t);
  else localStorage.removeItem(ADMIN_TOKEN);
}

export async function api<T = any>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.json !== undefined) {
    headers.set("content-type", "application/json");
    init.body = JSON.stringify(init.json);
    if (!init.method) init.method = "POST";
  }
  if (path.startsWith("/api/admin")) {
    const t = getAdminToken();
    if (t) headers.set("authorization", `Bearer ${t}`);
  }
  const res = await fetch(path, { ...init, headers });
  const ct = res.headers.get("content-type") || "";
  const data = ct.includes("application/json") ? await res.json() : await res.text();
  if (!res.ok) {
    if (res.status === 401 && path.startsWith("/api/admin") && !path.endsWith("/login")) {
      setAdminToken("");
      if (!location.pathname.startsWith("/admin/login")) location.href = "/admin/login";
    }
    throw new ApiError((data as any)?.error || `请求失败 (${res.status})`, res.status);
  }
  return data as T;
}

export const yuan = (cents: number) => `¥${((cents || 0) / 100).toFixed(2)}`;
export const toYuanInput = (cents: number) => ((cents || 0) / 100).toFixed(2);
export const toCents = (v: string | number) => Math.round(parseFloat(String(v || "0")) * 100) || 0;

export function fmtTime(ts?: number | null) {
  if (!ts) return "-";
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** 浏览器本地记录的订单（用于“我的订单”） */
const ORDERS_KEY = "faka_orders";
export function rememberOrder(orderNo: string, token: string) {
  const list = recentOrders().filter((o) => o.order_no !== orderNo);
  list.unshift({ order_no: orderNo, token, at: Date.now() });
  localStorage.setItem(ORDERS_KEY, JSON.stringify(list.slice(0, 30)));
}
export function recentOrders(): { order_no: string; token: string; at: number }[] {
  try {
    return JSON.parse(localStorage.getItem(ORDERS_KEY) || "[]");
  } catch {
    return [];
  }
}

export const ORDER_STATUS: Record<string, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  pending: { label: "待支付", variant: "outline" },
  paid: { label: "待发货", variant: "secondary" },
  delivered: { label: "已完成", variant: "default" },
  expired: { label: "已过期", variant: "outline" },
  failed: { label: "失败", variant: "destructive" },
};
