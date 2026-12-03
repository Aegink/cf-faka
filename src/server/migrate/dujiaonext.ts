import type { Platform } from "../platform";
import { preview, runStep, STEPS, type Reader, type StepKey } from "../../shared/dujiaonext";
import type { MigrateConn, MigrateRequest } from "./common";
import { insertRecords, wipeForMigration } from "./normalized";

const isWorkers = typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers";

/** PostgreSQL 版 Dujiao-Next：服务端直连读取 */
async function connectPg(conn: MigrateConn): Promise<{ reader: Reader; close: () => Promise<void> }> {
  const { default: pg } = await import("pg");
  const client = new pg.Client({
    host: conn.host,
    port: Number(conn.port) || 5432,
    user: conn.user,
    password: conn.password,
    database: conn.database,
    connectionTimeoutMillis: 15_000,
    ssl: conn.ssl ? (isWorkers ? true : { rejectUnauthorized: false }) : undefined,
  });
  await client.connect();
  const toPg = (sql: string) => {
    let i = 0;
    return sql.replace(/\?/g, () => `$${++i}`);
  };
  return {
    reader: {
      all: async (sql, params = []) => (await client.query(toPg(sql), params as unknown[])).rows,
      hasTable: async (name) =>
        ((await client.query(`SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = $1`, [name])).rowCount ?? 0) > 0,
    },
    close: () => client.end(),
  };
}

export async function dujiaoNextTest(req: MigrateRequest) {
  const { reader, close } = await connectPg(req.conn);
  try {
    const tables = await preview(reader);
    if (tables.every((t) => t.count === null)) throw new Error("未找到 Dujiao-Next 数据表，请确认数据库名与 schema");
    return { ok: true, tables };
  } finally {
    await close().catch(() => {});
  }
}

export function enabledSteps(options: MigrateRequest["options"] = {}) {
  return STEPS.filter((s) => (s.key !== "orders" || options.orders) && (s.key !== "payments" || options.payments));
}

export async function dujiaoNextStep(platform: Platform, req: MigrateRequest) {
  const steps = enabledSteps(req.options);
  const step = req.step || "prepare";
  if (step === "prepare") {
    await wipeForMigration(platform.db, !!req.options?.orders);
    return { done: false, next: { step: steps[0].key, cursor: 0 }, message: "已清空现有商品数据", written: 0 };
  }
  const idx = steps.findIndex((s) => s.key === step);
  if (idx < 0) throw new Error("未知步骤");
  const def = steps[idx];
  const { reader, close } = await connectPg(req.conn);
  try {
    const r = await runStep(reader, def.key as StepKey, req.cursor || 0, def.batch, { imageBase: req.options?.imageBase, soldCards: req.options?.soldCards });
    const written = await insertRecords(platform, def.key, r.records, req.options || {});
    const finished = r.read < def.batch;
    const next = finished ? (steps[idx + 1] ? { step: steps[idx + 1].key, cursor: 0 } : null) : { step: def.key, cursor: r.lastId };
    return { done: !next, next, label: def.label, message: `${def.label}：已处理到 #${r.lastId}，本批写入 ${written} 条`, written };
  } finally {
    await close().catch(() => {});
  }
}
