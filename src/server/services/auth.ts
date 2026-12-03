import { sign, verify } from "hono/jwt";

const ITERATIONS = 100_000; // Workers 的 PBKDF2 上限为 100000

function toHex(buf: ArrayBuffer | Uint8Array) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function fromHex(hex: string) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

async function pbkdf2(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  return crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
}

export async function hashPassword(password: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2(password, salt, ITERATIONS);
  return `pbkdf2$${ITERATIONS}$${toHex(salt)}$${toHex(hash)}`;
}

export async function verifyPassword(password: string, stored: string) {
  const [algo, iter, salt, hash] = stored.split("$");
  if (algo !== "pbkdf2") return false;
  const computed = toHex(await pbkdf2(password, fromHex(salt), Number(iter)));
  return timingSafeEqual(computed, hash);
}

export function timingSafeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

export async function issueAdminToken(adminId: number, secret: string) {
  const exp = Math.floor(Date.now() / 1000) + 7 * 24 * 3600;
  return sign({ sub: adminId, role: "admin", exp }, secret, "HS256");
}

export async function verifyAdminToken(token: string, secret: string): Promise<number | null> {
  try {
    const payload = await verify(token, secret, "HS256");
    if (payload.role !== "admin") return null;
    return Number(payload.sub);
  } catch {
    return null;
  }
}

/** 订单访问令牌：HMAC(订单号)，持有者可查看卡密 */
export async function orderToken(orderNo: string, secret: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`order:${orderNo}`));
  return toHex(sig).slice(0, 32);
}
