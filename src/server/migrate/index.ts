import type { Platform } from "../platform";
import * as acgfaka from "./acgfaka";
import { connectMysql, safePrefix, type Ctx, type MigrateRequest } from "./common";
import * as dujiaoka from "./dujiaoka";
import { dujiaoNextStep, dujiaoNextTest } from "./dujiaonext";
import { wipeForMigration } from "./normalized";

export { insertRecords, wipeForMigration } from "./normalized";

export type { MigrateRequest } from "./common";

const SOURCES = { dujiaoka, acgfaka };

function source(req: MigrateRequest) {
  const s = SOURCES[req.source as keyof typeof SOURCES];
  if (!s) throw new Error("不支持的数据源");
  return s;
}

async function withCtx<T>(platform: Platform | null, req: MigrateRequest, fn: (ctx: Ctx) => Promise<T>) {
  const src = source(req);
  if (!req.conn?.host || !req.conn?.user || !req.conn?.database) throw new Error("请填写完整的数据库连接信息");
  const mysql = await connectMysql(req.conn);
  try {
    return await fn({
      platform: platform as Platform,
      mysql,
      prefix: safePrefix(req.conn.prefix, src.DEFAULT_PREFIX),
      options: req.options || {},
      columns: new Map(),
    });
  } finally {
    await mysql.end().catch(() => {});
  }
}

export async function migrationTest(req: MigrateRequest) {
  if (req.source === "dujiaonext") return dujiaoNextTest(req);
  return withCtx(null, req, async (ctx) => {
    const tables = await source(req).preview(ctx);
    if (tables.every((t) => t.count === null)) throw new Error(`未找到数据表，请检查表前缀（当前：“${ctx.prefix}”）`);
    return { ok: true, tables };
  });
}

/**
 * 执行一步迁移。为适配 Workers 的单次请求限制，迁移被拆为许多小步，由前端循环调用直到 done=true。
 * step: "prepare" -> 各数据步骤 -> done
 */
export async function migrationStep(platform: Platform, req: MigrateRequest) {
  if (req.source === "dujiaonext") return dujiaoNextStep(platform, req);
  const steps = source(req).steps;
  const db = platform.db;
  const step = req.step || "prepare";

  if (step === "prepare") {
    // 迁移会覆盖现有商品数据（保留原 ID 以维持关联）
    await wipeForMigration(db, !!req.options?.orders);
    return { done: false, next: { step: steps[0].key, cursor: 0 }, message: "已清空现有商品数据", written: 0 };
  }

  const idx = steps.findIndex((s) => s.key === step);
  if (idx < 0) throw new Error("未知步骤");
  return withCtx(platform, req, async (ctx) => {
    const def = steps[idx];
    const nextStep = () => {
      for (let i = idx + 1; i < steps.length; i++) {
        const s = steps[i];
        if (!s.enabled || s.enabled(ctx)) return { step: s.key, cursor: 0 };
      }
      return null;
    };
    if (def.enabled && !def.enabled(ctx)) {
      const n = nextStep();
      return { done: !n, next: n, message: `跳过${def.label}`, written: 0 };
    }
    const limit = def.batch(ctx);
    const r = await def.run(ctx, req.cursor || 0, limit);
    const finished = r.read < limit;
    const n = finished ? nextStep() : { step: def.key, cursor: r.lastId };
    return {
      done: !n,
      next: n,
      label: def.label,
      message: `${def.label}：已处理到 #${r.lastId}，本批写入 ${r.written} 条`,
      written: r.written,
    };
  });
}
