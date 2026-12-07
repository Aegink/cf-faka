import type { DB } from "../platform";
import type { Settings } from "./settings";
import { sha256Hex } from "./supply";

/**
 * 防爆破：基于数据库的失败计数与锁定（Cloudflare D1 与 Docker SQLite 通用，多节点一致）。
 * 计数在固定时间窗口内累加，达到上限后锁定一段时间；单条 UPSERT 语句原子执行，并发请求无法绕过。
 */

export interface Rule {
  /** 时间窗口内允许的最大次数 */
  max: number;
  windowMs: number;
  lockMs: number;
}

const clamp = (v: string | undefined, min: number, max: number, def: number) => {
  const n = parseInt(String(v ?? ""), 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};
const MIN = 60_000;

/** 读取后台设置的频率（最小值为 1，防爆破无法被关闭） */
export function rules(s: Settings) {
  return {
    // 请求频率「每分钟最多 N 次」：第 N+1 次才被限制（失败计数则是第 N 次失败即锁定）
    queryRequests: { max: clamp(s.rl_query_rpm, 1, 1000, 20) + 1, windowMs: MIN, lockMs: MIN } as Rule,
    queryFails: { max: clamp(s.rl_query_max_fails, 1, 100, 5), windowMs: clamp(s.rl_query_window, 1, 1440, 15) * MIN, lockMs: clamp(s.rl_query_lock, 1, 1440, 15) * MIN } as Rule,
    loginFails: { max: clamp(s.rl_login_max_fails, 1, 100, 5), windowMs: clamp(s.rl_login_window, 1, 1440, 15) * MIN, lockMs: clamp(s.rl_login_lock, 1, 1440, 30) * MIN } as Rule,
    couponFails: { max: clamp(s.rl_coupon_max_fails, 1, 1000, 10), windowMs: clamp(s.rl_coupon_window, 1, 1440, 15) * MIN, lockMs: clamp(s.rl_coupon_lock, 1, 1440, 15) * MIN } as Rule,
  };
}

/** 对可能含个人信息的值（邮箱、用户名）取哈希作为键 */
export async function keyOf(scope: string, value: string) {
  return `${scope}:${(await sha256Hex(value.trim().toLowerCase())).slice(0, 32)}`;
}

/** 返回仍需等待的秒数，0 表示未锁定 */
export async function lockedFor(db: DB, keys: string[]) {
  if (!keys.length) return 0;
  const row = await db.first<{ until: number | null }>(
    `SELECT MAX(locked_until) AS until FROM rate_limits WHERE key IN (${keys.map(() => "?").join(",")})`,
    keys,
  );
  const left = (row?.until ?? 0) - Date.now();
  return left > 0 ? Math.ceil(left / 1000) : 0;
}

/** 记一次（失败或请求），返回本次之后是否已被锁定 */
export async function hit(db: DB, key: string, rule: Rule) {
  const now = Date.now();
  const windowStart = now - rule.windowMs;
  const row = await db.first<{ count: number; locked_until: number }>(
    `INSERT INTO rate_limits (key, count, window_start, locked_until) VALUES (?, 1, ?, CASE WHEN 1 >= ? THEN ? ELSE 0 END)
     ON CONFLICT(key) DO UPDATE SET
       count = CASE WHEN rate_limits.window_start < ? THEN 1 ELSE rate_limits.count + 1 END,
       locked_until = CASE
         WHEN (CASE WHEN rate_limits.window_start < ? THEN 1 ELSE rate_limits.count + 1 END) >= ? THEN MAX(rate_limits.locked_until, ?)
         ELSE rate_limits.locked_until END,
       window_start = CASE WHEN rate_limits.window_start < ? THEN ? ELSE rate_limits.window_start END
     RETURNING count, locked_until`,
    [key, now, rule.max, now + rule.lockMs, windowStart, windowStart, rule.max, now + rule.lockMs, windowStart, now],
  );
  return (row?.locked_until ?? 0) > now;
}

export async function reset(db: DB, key: string) {
  await db.run(`DELETE FROM rate_limits WHERE key = ?`, [key]);
}

/** 定时清理过期记录 */
export async function cleanupRateLimits(db: DB) {
  const now = Date.now();
  await db.run(`DELETE FROM rate_limits WHERE locked_until < ? AND window_start < ?`, [now, now - 24 * 3600_000]);
}

export function lockMessage(seconds: number) {
  const m = Math.ceil(seconds / 60);
  return seconds >= 60 ? `尝试次数过多，请 ${m} 分钟后再试` : `操作太频繁，请 ${seconds} 秒后再试`;
}

/* ------------------------------ 查询密码 ------------------------------ */

const HASH_PREFIX = "h1:";

/** 查询密码只保存 HMAC 哈希 */
export async function hashQueryPassword(password: string, secret: string) {
  if (!password) return "";
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`query-password:${password}`));
  return HASH_PREFIX + [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** 校验查询密码：兼容旧订单与迁移数据中的明文密码，均为常量时间比较 */
export async function verifyQueryPassword(stored: string, input: string, secret: string) {
  if (!stored) return true;
  if (!input) return false;
  const expect = stored.startsWith(HASH_PREFIX) ? stored : input;
  const actual = stored.startsWith(HASH_PREFIX) ? await hashQueryPassword(input, secret) : stored;
  if (expect.length !== actual.length) return false;
  let r = 0;
  for (let i = 0; i < expect.length; i++) r |= expect.charCodeAt(i) ^ actual.charCodeAt(i);
  return r === 0;
}
