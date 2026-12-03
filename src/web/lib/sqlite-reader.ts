import type { Reader } from "../../shared/dujiaonext";

/**
 * 在浏览器中打开 SQLite 数据库文件（sql.js / WASM），数据不经过网络。
 * 仅在迁移页面按需加载。
 */
export async function openSqliteFile(file: File): Promise<{ reader: Reader; close: () => void }> {
  const [{ default: initSqlJs }, { default: wasmUrl }] = await Promise.all([import("sql.js"), import("sql.js/dist/sql-wasm.wasm?url")]);
  const SQL = await initSqlJs({ locateFile: () => wasmUrl });
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (new TextDecoder().decode(bytes.slice(0, 15)) !== "SQLite format 3") throw new Error("不是有效的 SQLite 数据库文件");
  // WAL 模式的数据库：sql.js 不支持 WAL，改写文件头中的读写版本为传统日志模式（仅影响内存中的副本）
  if (bytes[18] === 2) bytes[18] = 1;
  if (bytes[19] === 2) bytes[19] = 1;
  const db = new SQL.Database(bytes);
  const all = async (sql: string, params: unknown[] = []) => {
    const stmt = db.prepare(sql);
    try {
      stmt.bind(params as any[]);
      const rows: Record<string, any>[] = [];
      while (stmt.step()) rows.push(stmt.getAsObject());
      return rows;
    } finally {
      stmt.free();
    }
  };
  return {
    reader: {
      all,
      hasTable: async (name) => (await all(`SELECT 1 FROM sqlite_master WHERE type='table' AND name=?`, [name])).length > 0,
    },
    close: () => db.close(),
  };
}
