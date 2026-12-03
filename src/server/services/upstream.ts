import type { Platform } from "../platform";
import { adapterFor } from "../upstream";
import type { UpstreamItem } from "../upstream/types";
import { now } from "./util";

export interface SourceRow {
  id: number; name: string; type: string; base_url: string; credentials: string; markup_type: string; markup_value: number;
  enabled: number; balance: string; last_sync_at: number | null; last_error: string; created_at: number;
}

/** 按货源的加价规则计算售价：percent = 进价 ×(1+x%)，fixed = 进价 + x 分 */
export function markupPrice(src: Pick<SourceRow, "markup_type" | "markup_value">, cost: number) {
  return src.markup_type === "fixed" ? cost + src.markup_value : Math.round((cost * (100 + src.markup_value)) / 100);
}

export async function testSource(platform: Platform, src: SourceRow) {
  const r = await adapterFor(src).test();
  await platform.db.run(`UPDATE upstream_sources SET balance=?, last_error='' WHERE id=?`, [r.balance, src.id]);
  return r;
}

/**
 * 同步：刷新该货源下所有绑定的进价、库存、可用状态；开启「跟随进价」的绑定会按加价规则更新售价
 */
export async function syncSource(platform: Platform, src: SourceRow) {
  const db = platform.db;
  let items: UpstreamItem[];
  try {
    items = await adapterFor(src).catalog();
  } catch (e: any) {
    await db.run(`UPDATE upstream_sources SET last_error=?, last_sync_at=? WHERE id=?`, [String(e?.message || e).slice(0, 300), now(), src.id]);
    throw e;
  }
  const byRef = new Map(items.map((i) => [i.ref, i]));
  const binds = await db.all<any>(`SELECT * FROM upstream_bindings WHERE source_id=?`, [src.id]);
  const stmts: { sql: string; params: any[] }[] = [];
  let missing = 0;
  for (const b of binds) {
    const it = byRef.get(b.ref);
    if (!it) {
      missing++;
      stmts.push({ sql: `UPDATE upstream_bindings SET available=0, stock=0, updated_at=? WHERE id=?`, params: [now(), b.id] });
      continue;
    }
    stmts.push({
      sql: `UPDATE upstream_bindings SET name=?, cost=?, stock=?, available=?, meta=?, updated_at=? WHERE id=?`,
      params: [it.name, it.cost, it.stock, it.available ? 1 : 0, JSON.stringify(it.meta), now(), b.id],
    });
    if (b.auto_price && it.cost > 0) {
      const price = markupPrice(src, it.cost);
      stmts.push(
        b.option_id
          ? { sql: `UPDATE product_options SET price=? WHERE id=?`, params: [price, b.option_id] }
          : { sql: `UPDATE products SET price=?, updated_at=? WHERE id=?`, params: [price, now(), b.product_id] },
      );
    }
  }
  for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50));
  let balance = src.balance;
  try {
    balance = (await adapterFor(src).test()).balance;
  } catch {}
  await db.run(`UPDATE upstream_sources SET last_sync_at=?, last_error='', balance=? WHERE id=?`, [now(), balance, src.id]);
  return { items: items.length, bindings: binds.length, missing };
}

/** 定时任务：每次同步一个最久未同步的货源（避免单次请求太多外部调用） */
export async function syncDueSources(platform: Platform, intervalMs = 10 * 60_000) {
  const src = await platform.db.first<SourceRow>(
    `SELECT * FROM upstream_sources WHERE enabled=1 AND (last_sync_at IS NULL OR last_sync_at < ?) ORDER BY COALESCE(last_sync_at, 0) LIMIT 1`,
    [now() - intervalMs],
  );
  if (src) await syncSource(platform, src).catch((e) => console.error("sync source failed", src.name, e?.message));
}

/**
 * 一键导入：为选中的上游条目创建本地商品并绑定（售价按加价规则，之后跟随进价）
 */
export async function importItems(platform: Platform, src: SourceRow, refs: string[], categoryId: number) {
  const db = platform.db;
  const items = await adapterFor(src).catalog();
  const byRef = new Map(items.map((i) => [i.ref, i]));
  const exists = new Set(
    (await db.all<{ ref: string }>(`SELECT ref FROM upstream_bindings WHERE source_id=? AND option_id=0`, [src.id])).map((r) => r.ref),
  );
  let created = 0;
  const skipped: string[] = [];
  for (const ref of refs) {
    const it = byRef.get(ref);
    if (!it) {
      skipped.push(`${ref}（上游不存在）`);
      continue;
    }
    if (exists.has(ref)) {
      skipped.push(`${it.name}（已导入）`);
      continue;
    }
    const ts = now();
    const r = await db.run(
      `INSERT INTO products (category_id, name, summary, description, cover, price, original_price, delivery_type, min_qty, max_qty, input_label, sort, enabled, created_at, updated_at)
       VALUES (?,?,?,?,?,?,0,'upstream',?,?,?,0,1,?,?)`,
      [categoryId, it.name, it.summary, it.description, it.cover, markupPrice(src, it.cost), it.min_qty, it.max_qty, it.input_label, ts, ts],
    );
    await db.run(
      `INSERT INTO upstream_bindings (product_id, option_id, source_id, ref, name, meta, cost, stock, priority, auto_price, enabled, available, updated_at)
       VALUES (?,0,?,?,?,?,?,?,0,1,1,?,?)`,
      [r.lastId, src.id, it.ref, it.name, JSON.stringify(it.meta), it.cost, it.stock, it.available ? 1 : 0, ts],
    );
    created++;
  }
  return { created, skipped };
}
