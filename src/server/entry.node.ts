import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { mkdirSync, existsSync, readFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import nodemailer from "nodemailer";
import { createApp } from "./app";
import { ensureSchema, normalizeParam } from "./db";
import type { DB, Platform } from "./platform";
import { expireOrders } from "./services/order";
import { cleanupRateLimits } from "./services/ratelimit";
import { processUpstreamQueue } from "./services/fulfill";
import { syncDueSources } from "./services/upstream";
import { watchPayments } from "./services/paywatch";

const DATA_DIR = path.resolve(process.env.DATA_DIR || "./data");
const STATIC_DIR = path.resolve(process.env.STATIC_DIR || "./dist/client");
const PORT = Number(process.env.PORT || 3000);
/** 部署在 Nginx / Caddy 等反向代理之后时设为 1，才信任 X-Forwarded-For / X-Real-IP */
const TRUST_PROXY = ["1", "true", "yes"].includes(String(process.env.TRUST_PROXY || "").toLowerCase());
const UPLOAD_DIR = path.join(DATA_DIR, "uploads");
mkdirSync(UPLOAD_DIR, { recursive: true });

const sqlite = new DatabaseSync(path.join(DATA_DIR, "faka.db"));
sqlite.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = OFF;");

const norm = (params: unknown[] = []) => params.map((p) => normalizeParam(p));

const db: DB = {
  async all(sql, params) {
    return sqlite.prepare(sql).all(...norm(params)) as any[];
  },
  async first(sql, params) {
    return (sqlite.prepare(sql).get(...norm(params)) as any) ?? null;
  },
  async run(sql, params) {
    const r = sqlite.prepare(sql).run(...norm(params));
    return { changes: Number(r.changes), lastId: Number(r.lastInsertRowid) };
  },
  async batch(stmts) {
    sqlite.exec("BEGIN IMMEDIATE");
    try {
      for (const s of stmts) sqlite.prepare(s.sql).run(...norm(s.params));
      sqlite.exec("COMMIT");
    } catch (e) {
      sqlite.exec("ROLLBACK");
      throw e;
    }
  },
};

const MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", avif: "image/avif" };

const platform: Platform = {
  name: "node",
  db,
  storage: {
    async put(key, data) {
      const file = path.join(UPLOAD_DIR, key);
      if (!file.startsWith(UPLOAD_DIR)) throw new Error("invalid key");
      mkdirSync(path.dirname(file), { recursive: true });
      await writeFile(file, Buffer.from(data));
    },
    async get(key) {
      const file = path.join(UPLOAD_DIR, key);
      if (!file.startsWith(UPLOAD_DIR) || !existsSync(file)) return null;
      const ext = key.split(".").pop()?.toLowerCase() || "";
      return { body: new Uint8Array(await readFile(file)), contentType: MIME[ext] || "application/octet-stream" };
    },
  },
  async sendMail(smtp, msg) {
    const t = nodemailer.createTransport({
      host: smtp.host,
      port: smtp.port,
      secure: smtp.secure,
      auth: { user: smtp.user, pass: smtp.pass },
    });
    await t.sendMail({ from: smtp.from, to: msg.to, subject: msg.subject, html: msg.html });
  },
  waitUntil: (p) => void p.catch((e) => console.error(e)),
  clientIp: (c) => {
    if (TRUST_PROXY) {
      const fwd = c.req.header("x-forwarded-for")?.split(",")[0].trim() || c.req.header("x-real-ip");
      if (fwd) return fwd;
    }
    const addr: string = c.env?.incoming?.socket?.remoteAddress || "";
    return addr.replace(/^::ffff:/, "");
  },
};

const schemaKey = {};
const app = createApp(() => platform, () => schemaKey);

// 前端静态文件 + SPA 回退
const indexFile = path.join(STATIC_DIR, "index.html");
const indexHtml = () => (existsSync(indexFile) ? readFileSync(indexFile, "utf8") : "<h1>前端未构建，请先运行 npm run build</h1>");
app.use("/*", serveStatic({ root: path.relative(process.cwd(), STATIC_DIR) || "." }));
app.get("*", (c) => c.html(indexHtml()));

await ensureSchema(db, schemaKey);
setInterval(() => {
  expireOrders(db).catch((e) => console.error(e));
  cleanupRateLimits(db).catch((e) => console.error(e));
  processUpstreamQueue(platform).catch((e) => console.error(e));
  syncDueSources(platform).catch((e) => console.error(e));
}, 60_000);
// 链上收款监听（只在有待支付订单时才会请求 TronGrid）
setInterval(() => watchPayments(platform).catch((e) => console.error(e)), 15_000);

serve({ fetch: app.fetch, port: PORT }, (info) => {
  console.log(`发卡系统已启动：http://localhost:${info.port}`);
});
