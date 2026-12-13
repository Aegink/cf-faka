import { DRIVERS } from "../payments";
import type { Platform } from "../platform";
import { markPaid } from "./order";
import { now } from "./util";

/** 抢占某个通道的查询权：距上次查询不足 interval 毫秒则跳过（多实例 / 并发请求下也只查一次） */
async function acquire(platform: Platform, channelId: number, interval: number) {
  const db = platform.db;
  const ts = now();
  await db.run(`INSERT OR IGNORE INTO chain_watch (channel_id, checked_at) VALUES (?, 0)`, [channelId]);
  const r = await db.run(`UPDATE chain_watch SET checked_at=? WHERE channel_id=? AND checked_at <= ?`, [ts, channelId, ts - interval]);
  return r.changes === 1;
}

/**
 * 本地监听型支付通道（链上收款）：主动查询到账并确认订单。
 * 只查询有待支付金额占用的通道；返回本次确认的订单数。
 */
export async function watchPayments(platform: Platform, origin = "", opts: { channelId?: number; interval?: number } = {}) {
  const db = platform.db;
  const channels = await db.all<any>(
    opts.channelId
      ? `SELECT * FROM payment_channels WHERE id=?`
      : `SELECT * FROM payment_channels WHERE id IN (SELECT DISTINCT channel_id FROM chain_payments WHERE status IN ('pending','expired') AND expires_at > ?)`,
    opts.channelId ? [opts.channelId] : [now() - 60 * 60_000],
  );
  let total = 0;
  for (const ch of channels) {
    const driver = DRIVERS[ch.driver];
    if (!driver?.watch) continue;
    if (!(await acquire(platform, ch.id, opts.interval ?? 8_000))) continue;
    try {
      total += await driver.watch(JSON.parse(ch.config || "{}"), {
        db,
        channelId: ch.id,
        paid: async (orderNo, tradeNo) => {
          await markPaid(platform, orderNo, tradeNo, origin);
        },
      });
    } catch (e) {
      console.error(`payment watch failed (channel ${ch.id})`, e);
    }
  }
  return total;
}
