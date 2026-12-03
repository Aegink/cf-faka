import type { Settings } from "./settings";

/** 是否启用了下单验证（开关打开且两个密钥都已填写） */
export function turnstileEnabled(s: Settings) {
  return s.turnstile_enabled === "1" && !!s.turnstile_site_key && !!s.turnstile_secret_key;
}

/** 调用 Cloudflare siteverify 校验 token（token 一次性有效） */
export async function verifyTurnstile(secret: string, token: string, ip?: string): Promise<{ ok: boolean; codes: string[] }> {
  if (!token) return { ok: false, codes: ["missing-input-response"] };
  const body = new URLSearchParams({ secret, response: token });
  if (ip) body.set("remoteip", ip);
  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body,
      signal: AbortSignal.timeout(10_000),
    });
    const data = (await res.json()) as { success: boolean; "error-codes"?: string[] };
    return { ok: !!data.success, codes: data["error-codes"] || [] };
  } catch (e) {
    console.error("turnstile verify failed", e);
    return { ok: false, codes: ["internal-error"] };
  }
}
