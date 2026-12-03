import { createHash } from "node:crypto";

export const md5 = (s: string) => createHash("md5").update(s, "utf8").digest("hex");

/** 按键名排序拼接 k=v&k2=v2，跳过空值和指定键 */
export function sortedQuery(params: Record<string, unknown>, exclude: string[] = []) {
  return Object.keys(params)
    .filter((k) => !exclude.includes(k) && params[k] !== "" && params[k] !== undefined && params[k] !== null)
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join("&");
}

function b64ToBytes(b64: string) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function bytesToB64(bytes: Uint8Array) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
function stripPem(pem: string) {
  return pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
}
function derLen(n: number) {
  if (n < 0x80) return [n];
  const bytes: number[] = [];
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return [0x80 | bytes.length, ...bytes];
}
/** PKCS#1 RSA 私钥包装为 PKCS#8 */
function pkcs1ToPkcs8(pkcs1: Uint8Array) {
  const algId = [0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00];
  const octet = [0x04, ...derLen(pkcs1.length), ...pkcs1];
  const body = [0x02, 0x01, 0x00, ...algId, ...octet];
  return new Uint8Array([0x30, ...derLen(body.length), ...body]);
}
function isPkcs1(der: Uint8Array) {
  // SEQUENCE { INTEGER 0, INTEGER n ... } vs SEQUENCE { INTEGER 0, SEQUENCE algId ... }
  let i = 1;
  i += der[i] & 0x80 ? 1 + (der[i] & 0x7f) : 1;
  i += 3; // INTEGER 0
  return der[i] === 0x02;
}

export async function rsaSign(privateKey: string, data: string) {
  let der = b64ToBytes(stripPem(privateKey));
  if (isPkcs1(der)) der = pkcs1ToPkcs8(der);
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(data));
  return bytesToB64(new Uint8Array(sig));
}

export async function rsaVerify(publicKey: string, data: string, signature: string) {
  try {
    const key = await crypto.subtle.importKey(
      "spki",
      b64ToBytes(stripPem(publicKey)),
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
    return crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64ToBytes(signature), new TextEncoder().encode(data));
  } catch {
    return false;
  }
}
