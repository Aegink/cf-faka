import { createHash } from "node:crypto";
import type { DB } from "../platform";
import { now } from "../services/util";
import type { PaymentDriver, WatchContext } from "./types";

/**
 * TRON 链上收款（USDT-TRC20 / TRX），无需第三方收款服务。
 *
 * - 金额尾数混淆：订单金额换算成币价后，在小数第 3~4 位加上随机尾数（0.0001 ~ 0.0999），
 *   保证同一收款地址同一币种下每笔待支付金额唯一，到账时按「地址 + 精确金额 + 时间窗口」匹配订单。
 * - 本地监听：系统自己通过 TronGrid API 查询收款地址的入账记录（只认已固化的区块），不依赖回调。
 */

const NETWORK = "tron";
const DECIMALS = 1_000_000; // USDT-TRC20 与 TRX 都是 6 位小数
const DEFAULT_API = "https://api.trongrid.io";
const USDT_MAINNET = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";
/** 订单过期后仍保留金额占用的时间：链上确认有延迟，买家在最后一刻转账也能到账 */
const GRACE_MS = 10 * 60_000;
/** 监听时回看的范围：过期不久的占用仍然参与匹配 */
const LOOKBACK_MS = 30 * 60_000;
/** 区块时间与服务器时间的容差 */
const SKEW_MS = 60_000;
/** 尾数范围：1 ~ 999（× 0.0001），优先使用 1 ~ 99 */
const TAIL_MAX = 999;
const TAIL_PREFERRED = 99;

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const sha256 = (b: Uint8Array) => new Uint8Array(createHash("sha256").update(b).digest());

/** TRON Base58Check 地址 -> 21 字节十六进制（41 开头）；地址无效时返回 null */
export function tronAddressHex(addr: string): string | null {
  let n = 0n;
  for (const ch of addr) {
    const i = B58.indexOf(ch);
    if (i < 0) return null;
    n = n * 58n + BigInt(i);
  }
  let hex = n.toString(16);
  if (hex.length % 2) hex = "0" + hex;
  const bytes = new Uint8Array(hex.match(/../g)!.map((h) => parseInt(h, 16)));
  if (bytes.length !== 25 || bytes[0] !== 0x41) return null;
  const body = bytes.slice(0, 21);
  const sum = sha256(sha256(body));
  for (let i = 0; i < 4; i++) if (sum[i] !== bytes[21 + i]) return null;
  return hex.slice(0, 42).toLowerCase();
}

interface Conf {
  address: string;
  currency: "USDT" | "TRX";
  rate: number;
  apiKey: string;
  api: string;
  contract: string;
}

function parseConfig(cfg: Record<string, string>): Conf {
  const address = String(cfg.address || "").trim();
  if (!tronAddressHex(address)) throw new Error("收款地址不是有效的 TRON 地址");
  const currency = String(cfg.currency || "USDT").toUpperCase() === "TRX" ? "TRX" : "USDT";
  const rate = parseFloat(String(cfg.rate || ""));
  if (!isFinite(rate) || rate <= 0) throw new Error("请在支付通道中填写正确的汇率");
  return {
    address,
    currency,
    rate,
    apiKey: String(cfg.api_key || "").trim(),
    api: (String(cfg.api_url || "").trim() || DEFAULT_API).replace(/\/+$/, ""),
    contract: String(cfg.contract || "").trim() || USDT_MAINNET,
  };
}

/** 链上最小单位 -> 展示金额（保留 4 位小数，尾数在第 3~4 位） */
const display = (micro: number) => (micro / DECIMALS).toFixed(4);

/** 为订单分配一个唯一金额（已有未过期的占用则复用） */
async function allocate(db: DB, channelId: number, orderNo: string, cents: number, expiresAt: number, c: Conf) {
  const ts = now();
  const existing = await db.first<any>(
    `SELECT * FROM chain_payments WHERE order_no=? AND channel_id=? AND network=? AND currency=? AND address=? AND status='pending' AND expires_at > ?`,
    [orderNo, channelId, NETWORK, c.currency, c.address, ts],
  );
  if (existing) return existing as { amount: number; expires_at: number };

  // 先释放已过期的占用，空出金额
  await db.run(`UPDATE chain_payments SET status='expired' WHERE status='pending' AND expires_at < ?`, [ts]);

  // 基础金额：向上取整到 0.01
  const base = Math.ceil(cents / c.rate - 1e-9) * 10_000;
  if (base <= 0) throw new Error("订单金额过小");
  const step = 100; // 0.0001
  const used = new Set(
    (
      await db.all<{ amount: number }>(
        `SELECT amount FROM chain_payments WHERE network=? AND currency=? AND address=? AND status='pending' AND amount > ? AND amount <= ?`,
        [NETWORK, c.currency, c.address, base, base + TAIL_MAX * step],
      )
    ).map((r) => r.amount),
  );
  const free = (from: number, to: number) => {
    const out: number[] = [];
    for (let k = from; k <= to; k++) if (!used.has(base + k * step)) out.push(base + k * step);
    return out;
  };
  let candidates = free(1, TAIL_PREFERRED);
  if (!candidates.length) candidates = free(TAIL_PREFERRED + 1, TAIL_MAX);
  if (!candidates.length) throw new Error("当前待支付订单过多，请稍后再试");

  const exp = expiresAt + GRACE_MS;
  // 随机选取尾数；并发下可能撞上唯一索引，换一个再试
  for (let attempt = 0; attempt < 5 && candidates.length; attempt++) {
    const idx = crypto.getRandomValues(new Uint32Array(1))[0] % candidates.length;
    const amount = candidates.splice(idx, 1)[0];
    try {
      await db.run(
        `INSERT INTO chain_payments (order_no, channel_id, network, currency, address, amount, status, created_at, expires_at)
         VALUES (?,?,?,?,?,?, 'pending', ?, ?)`,
        [orderNo, channelId, NETWORK, c.currency, c.address, amount, ts, exp],
      );
      return { amount, expires_at: exp };
    } catch (e: any) {
      if (!/UNIQUE/i.test(String(e?.message))) throw e;
    }
  }
  throw new Error("分配支付金额失败，请重试");
}

interface Transfer {
  txId: string;
  amount: number;
  timestamp: number;
}

async function tronGet(c: Conf, path: string, params: Record<string, string>) {
  const url = `${c.api}${path}?${new URLSearchParams(params)}`;
  const headers: Record<string, string> = { accept: "application/json" };
  if (c.apiKey) headers["TRON-PRO-API-KEY"] = c.apiKey;
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(10_000) });
  const data = (await res.json().catch(() => null)) as any;
  if (!res.ok || !data || data.success === false) {
    throw new Error(`TronGrid 请求失败（${res.status}）：${data?.error || data?.message || "无响应"}`);
  }
  return data as { data: any[]; meta?: { fingerprint?: string } };
}

/** 查询地址自 since 起的入账（仅已固化），自动翻页 */
async function incoming(c: Conf, since: number): Promise<Transfer[]> {
  const hex = tronAddressHex(c.address)!;
  const out: Transfer[] = [];
  let fingerprint = "";
  for (let page = 0; page < 10; page++) {
    const params: Record<string, string> = {
      only_to: "true",
      only_confirmed: "true",
      limit: "200",
      min_timestamp: String(since),
      order_by: "block_timestamp,asc",
    };
    if (fingerprint) params.fingerprint = fingerprint;
    let res;
    if (c.currency === "USDT") {
      params.contract_address = c.contract;
      res = await tronGet(c, `/v1/accounts/${c.address}/transactions/trc20`, params);
      for (const t of res.data || []) {
        if (t.type !== "Transfer" || t.to !== c.address || t.token_info?.address !== c.contract) continue;
        out.push({ txId: String(t.transaction_id), amount: Number(t.value), timestamp: Number(t.block_timestamp) });
      }
    } else {
      res = await tronGet(c, `/v1/accounts/${c.address}/transactions`, params);
      for (const t of res.data || []) {
        const ct = t.raw_data?.contract?.[0];
        if (ct?.type !== "TransferContract" || t.ret?.[0]?.contractRet !== "SUCCESS") continue;
        const v = ct.parameter?.value;
        if (String(v?.to_address || "").toLowerCase() !== hex) continue;
        out.push({ txId: String(t.txID), amount: Number(v.amount), timestamp: Number(t.block_timestamp) });
      }
    }
    fingerprint = res.meta?.fingerprint || "";
    if (!fingerprint || (res.data || []).length < 200) break;
  }
  return out;
}

async function watch(cfg: Record<string, string>, ctx: WatchContext) {
  const { db, channelId } = ctx;
  const ts = now();
  const recs = await db.all<any>(
    `SELECT * FROM chain_payments WHERE channel_id=? AND network=? AND status IN ('pending','expired') AND expires_at > ? ORDER BY id DESC`,
    [channelId, NETWORK, ts - LOOKBACK_MS],
  );
  if (!recs.length) return 0;

  const base = parseConfig(cfg);
  // 按 地址 + 币种 分组（通道配置被修改过时，旧地址上的待支付订单仍然会被监听）
  const groups = new Map<string, any[]>();
  for (const r of recs) {
    const k = `${r.currency}|${r.address}`;
    groups.set(k, [...(groups.get(k) || []), r]);
  }

  let confirmed = 0;
  for (const list of groups.values()) {
    const c: Conf = { ...base, address: list[0].address, currency: list[0].currency };
    const since = Math.min(...list.map((r) => r.created_at)) - SKEW_MS;
    for (const tx of await incoming(c, since)) {
      // 同一金额可能先后分配给多个订单（前一个过期后），按时间窗口确定归属
      const rec = list.find(
        (r) => r.amount === tx.amount && tx.timestamp >= r.created_at - SKEW_MS && tx.timestamp <= r.expires_at && !r._done,
      );
      if (!rec) continue;
      try {
        const r = await db.run(
          `UPDATE chain_payments SET status='paid', tx_id=?, paid_at=? WHERE id=? AND status IN ('pending','expired')`,
          [tx.txId, now(), rec.id],
        );
        if (r.changes !== 1) continue;
      } catch (e: any) {
        if (/UNIQUE/i.test(String(e?.message))) continue; // 该交易已被其他订单使用
        throw e;
      }
      rec._done = true;
      // 同一订单的其它金额占用一并释放
      await db.run(`UPDATE chain_payments SET status='cancelled' WHERE order_no=? AND status='pending'`, [rec.order_no]);
      await ctx.paid(rec.order_no, tx.txId);
      confirmed++;
    }
  }
  return confirmed;
}

export const tron: PaymentDriver = {
  id: "tron",
  name: "USDT / TRX 收款（TRON 链上监听）",
  fields: [
    {
      key: "currency",
      label: "收款币种",
      type: "select",
      options: [
        { value: "USDT", label: "USDT（TRC20）" },
        { value: "TRX", label: "TRX" },
      ],
      required: true,
    },
    { key: "address", label: "收款地址", placeholder: "T 开头的 TRON 钱包地址", help: "请使用自己掌握私钥的钱包地址，不要填交易所充值地址", required: true },
    { key: "rate", label: "汇率（1 个币 = 多少元）", placeholder: "例如 USDT 填 7.2", help: "订单金额 ÷ 汇率 = 应付币数，币价波动时请及时调整", required: true },
    {
      key: "api_key",
      label: "TronGrid API Key",
      type: "password",
      required: true,
      help: "用于查询链上到账。请前往 https://www.trongrid.io 注册登录，在 Dashboard 中创建 API Key（免费额度每天 10 万次请求，足够使用）",
    },
    { key: "api_url", label: "TronGrid 地址（可选）", placeholder: DEFAULT_API, help: "留空即主网；测试可填 Nile 测试网 https://nile.trongrid.io" },
    { key: "contract", label: "USDT 合约地址（可选）", placeholder: USDT_MAINNET, help: "留空即主网 USDT 合约；Nile 测试网的 USDT 合约为 TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf" },
  ],
  async create(cfg, ctx) {
    const c = parseConfig(cfg);
    if (!c.apiKey) throw new Error("请在支付通道中填写 TronGrid API Key");
    const r = await allocate(ctx.db, ctx.channelId, ctx.orderNo, ctx.amount, ctx.expiresAt, c);
    return {
      type: "crypto",
      network: c.currency === "USDT" ? "TRC20" : "TRON",
      currency: c.currency,
      address: c.address,
      amount: display(r.amount),
      expires_at: r.expires_at,
    };
  },
  validate(cfg) {
    parseConfig(cfg);
  },
  watch,
};
