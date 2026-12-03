import type { DB } from "./platform";
import { MIGRATIONS } from "./schema";

const migratedFor = new WeakSet<object>();

/** 确保数据库结构为最新（每个 DB 实例只检查一次） */
export async function ensureSchema(db: DB, key: object): Promise<void> {
  if (migratedFor.has(key)) return;
  await db.run(`CREATE TABLE IF NOT EXISTS _migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)`);
  const row = await db.first<{ v: number | null }>(`SELECT MAX(version) AS v FROM _migrations`);
  const current = row?.v ?? 0;
  for (let i = current; i < MIGRATIONS.length; i++) {
    await db.batch([
      ...MIGRATIONS[i].map((sql) => ({ sql })),
      { sql: `INSERT OR IGNORE INTO _migrations (version, applied_at) VALUES (?, ?)`, params: [i + 1, Date.now()] },
    ]);
  }
  migratedFor.add(key);
}

/** 多行插入，自动按参数上限分块（D1 单语句最多 100 个绑定参数） */
export function buildInserts(
  table: string,
  cols: string[],
  rows: unknown[][],
  verb = "INSERT",
): { sql: string; params: any[] }[] {
  const per = Math.max(1, Math.floor(100 / cols.length));
  const out: { sql: string; params: any[] }[] = [];
  for (let i = 0; i < rows.length; i += per) {
    const chunk = rows.slice(i, i + per);
    const ph = `(${cols.map(() => "?").join(",")})`;
    out.push({
      sql: `${verb} INTO ${table} (${cols.join(",")}) VALUES ${chunk.map(() => ph).join(",")}`,
      params: chunk.flat(),
    });
  }
  return out;
}

export function normalizeParam(v: unknown): any {
  if (v === undefined) return null;
  if (typeof v === "boolean") return v ? 1 : 0;
  return v;
}
