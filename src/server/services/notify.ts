import type { Platform } from "../platform";
import { smtpFromSettings } from "./mail";
import { getSettings } from "./settings";
import { escapeHtml, fromCents } from "./util";

/* ------------------------------ 事件定义 ------------------------------ */

export const NOTIFY_EVENTS = {
  order_paid: "新订单（支付成功）",
  manual_pending: "待人工发货",
  stock_insufficient: "库存不足，订单挂起",
  low_stock: "库存预警",
  supply_order: "供货客户下单",
  upstream_failed: "上游采购失败",
} as const;
export type NotifyEvent = keyof typeof NOTIFY_EVENTS;

/** 与商品无关的事件不受商品范围限制 */
const PRODUCT_EVENTS: NotifyEvent[] = ["order_paid", "manual_pending", "stock_insufficient", "low_stock", "supply_order", "upstream_failed"];

export interface NotifyPayload {
  product_id?: number;
  /** 库存预警时的剩余库存 */
  stock?: number;
  title: string;
  lines: [string, string][];
  /** 后台链接路径，如 /admin/orders?keyword=xxx */
  link?: string;
}

/* ------------------------------ 渠道 ------------------------------ */

export const CHANNEL_TYPES = {
  telegram: {
    name: "Telegram",
    fields: [
      { key: "bot_token", label: "Bot Token", help: "在 @BotFather 创建机器人获取", required: true, secret: true },
      { key: "chat_id", label: "Chat ID", help: "个人、群组或频道 ID；可先给机器人发消息，再访问 getUpdates 查看", required: true },
      { key: "api_base", label: "API 地址（可选）", help: "默认 https://api.telegram.org，国内服务器可填反代地址" },
    ],
  },
  bark: {
    name: "Bark",
    fields: [
      { key: "device_key", label: "Device Key", help: "Bark App 中复制的推送 Key", required: true, secret: true },
      { key: "server", label: "服务器（可选）", help: "默认 https://api.day.app，自建服务器填自己的地址" },
      { key: "group", label: "分组（可选）", help: "通知在 Bark 中的分组名" },
      { key: "sound", label: "铃声（可选）", help: "如 minuet、bell" },
    ],
  },
  email: {
    name: "邮件",
    fields: [{ key: "to", label: "收件邮箱", help: "多个用逗号分隔；使用「系统设置」中的 SMTP 发送", required: true }],
  },
} as const;
export type ChannelType = keyof typeof CHANNEL_TYPES;

interface Message {
  title: string;
  lines: [string, string][];
  url?: string;
}

async function sendTelegram(cfg: Record<string, string>, m: Message) {
  const text = [`<b>${escapeHtml(m.title)}</b>`, ...m.lines.map(([k, v]) => `${escapeHtml(k)}：${escapeHtml(v)}`), m.url ? `\n<a href="${escapeHtml(m.url)}">在后台查看</a>` : ""]
    .filter(Boolean)
    .join("\n");
  const base = (cfg.api_base || "https://api.telegram.org").replace(/\/+$/, "");
  const res = await fetch(`${base}/bot${cfg.bot_token}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: cfg.chat_id, text, parse_mode: "HTML", disable_web_page_preview: true }),
    signal: AbortSignal.timeout(10_000),
  });
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; description?: string };
  if (!data.ok) throw new Error(data.description || `HTTP ${res.status}`);
}

async function sendBark(cfg: Record<string, string>, m: Message) {
  const base = (cfg.server || "https://api.day.app").replace(/\/+$/, "");
  const body: Record<string, string> = {
    device_key: cfg.device_key,
    title: m.title,
    body: m.lines.map(([k, v]) => `${k}：${v}`).join("\n"),
  };
  if (cfg.group) body.group = cfg.group;
  if (cfg.sound) body.sound = cfg.sound;
  if (m.url) body.url = m.url;
  const res = await fetch(`${base}/push`, {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  const data = (await res.json().catch(() => ({}))) as { code?: number; message?: string };
  if (data.code !== 200) throw new Error(data.message || `HTTP ${res.status}`);
}

async function sendEmail(platform: Platform, cfg: Record<string, string>, m: Message) {
  const smtp = await smtpFromSettings(platform);
  if (!smtp) throw new Error("未配置 SMTP（系统设置 → 邮件通知）");
  const rows = m.lines.map(([k, v]) => `<tr><td style="color:#666;padding:4px 16px 4px 0;white-space:nowrap">${escapeHtml(k)}</td><td style="padding:4px 0">${escapeHtml(v)}</td></tr>`).join("");
  const html = `<div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#111;max-width:560px">
    <h3 style="margin:0 0 12px">${escapeHtml(m.title)}</h3><table style="font-size:14px;border-collapse:collapse">${rows}</table>
    ${m.url ? `<p style="margin-top:16px"><a href="${escapeHtml(m.url)}">在后台查看</a></p>` : ""}</div>`;
  const to = String(cfg.to || "").split(/[,，;\s]+/).filter(Boolean);
  if (!to.length) throw new Error("未填写收件邮箱");
  for (const addr of to) await platform.sendMail(smtp.smtp, { to: addr, subject: `【${smtp.settings.site_name}】${m.title}`, html });
}

export async function sendToChannel(platform: Platform, ch: { type: string; config: string | Record<string, string> }, m: Message) {
  const cfg = typeof ch.config === "string" ? (JSON.parse(ch.config || "{}") as Record<string, string>) : ch.config;
  if (ch.type === "telegram") return sendTelegram(cfg, m);
  if (ch.type === "bark") return sendBark(cfg, m);
  if (ch.type === "email") return sendEmail(platform, cfg, m);
  throw new Error("未知的推送类型");
}

/* ------------------------------ 分发 ------------------------------ */

function matches(ch: any, event: NotifyEvent, p: NotifyPayload) {
  let events: string[] = [];
  try {
    events = JSON.parse(ch.events || "[]");
  } catch {}
  if (!events.includes(event)) return false;
  if (PRODUCT_EVENTS.includes(event) && ch.product_ids && p.product_id) {
    const ids = String(ch.product_ids).split(",").map((x) => parseInt(x, 10));
    if (!ids.includes(p.product_id)) return false;
  }
  if (event === "low_stock") {
    const cfg = JSON.parse(ch.config || "{}");
    const threshold = parseInt(cfg.low_stock_threshold ?? "5", 10);
    if ((p.stock ?? Infinity) > threshold) return false;
  }
  return true;
}

/** 触发推送：在后台异步发送，失败只记日志，不影响主流程 */
export function notify(platform: Platform, event: NotifyEvent, payload: NotifyPayload) {
  platform.waitUntil(
    (async () => {
      const db = platform.db;
      const channels = await db.all<any>(`SELECT * FROM notify_channels WHERE enabled = 1`);
      const targets = channels.filter((ch) => matches(ch, event, payload));
      if (!targets.length) return;
      const s = await getSettings(db);
      const base = (s.site_url || "").replace(/\/+$/, "");
      const msg: Message = { title: payload.title, lines: payload.lines, url: base && payload.link ? base + payload.link : undefined };
      await Promise.all(
        targets.map(async (ch) => {
          let err = "";
          try {
            await sendToChannel(platform, ch, msg);
          } catch (e: any) {
            err = String(e?.message || e).slice(0, 500);
          }
          await db.run(`INSERT INTO notify_logs (channel_id, event, title, ok, error, created_at) VALUES (?,?,?,?,?,?)`, [ch.id, event, payload.title, err ? 0 : 1, err, Date.now()]);
        }),
      );
      // 只保留最近 1000 条
      await db.run(`DELETE FROM notify_logs WHERE id <= (SELECT MAX(id) FROM notify_logs) - 1000`);
    })().catch((e) => console.error("notify failed", e)),
  );
}

/* ------------------------------ 订单消息 ------------------------------ */

export function orderLines(o: any): [string, string][] {
  const lines: [string, string][] = [
    ["订单号", o.order_no],
    ["商品", `${o.product_name} × ${o.quantity}`],
    ["金额", `¥${fromCents(o.total)}`],
  ];
  if (o.channel_name) lines.push(["支付方式", o.channel_name]);
  if (o.contact) lines.push(["联系方式", o.contact]);
  if (o.buyer_input) lines.push(["附加信息", o.buyer_input]);
  return lines;
}
