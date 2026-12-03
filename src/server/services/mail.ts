import type { Platform } from "../platform";
import { getSettings } from "./settings";
import { escapeHtml, fromCents, isEmail } from "./util";

export async function smtpFromSettings(platform: Platform) {
  const s = await getSettings(platform.db);
  if (!s.smtp_host || !s.smtp_user) return null;
  return {
    smtp: {
      host: s.smtp_host,
      port: Number(s.smtp_port) || 465,
      secure: s.smtp_secure === "1",
      user: s.smtp_user,
      pass: s.smtp_pass,
      from: s.smtp_from || s.smtp_user,
    },
    settings: s,
  };
}

export async function sendMailSafe(platform: Platform, to: string, subject: string, html: string) {
  if (!isEmail(to)) return;
  const cfg = await smtpFromSettings(platform);
  if (!cfg) return;
  try {
    await platform.sendMail(cfg.smtp, { to, subject, html });
  } catch (e) {
    console.error("send mail failed", e);
  }
}

function layout(siteName: string, title: string, body: string) {
  return `<div style="max-width:560px;margin:0 auto;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#111">
  <h2 style="margin:0 0 16px">${escapeHtml(siteName)}</h2>
  <h3 style="margin:0 0 12px">${escapeHtml(title)}</h3>${body}
  <p style="color:#888;font-size:12px;margin-top:24px">此邮件由系统自动发送，请勿回复。</p></div>`;
}

export async function mailDelivery(platform: Platform, order: any, link: string) {
  const s = await getSettings(platform.db);
  const html = layout(
    s.site_name,
    "您的订单已发货",
    `<p>订单号：${escapeHtml(order.order_no)}<br/>商品：${escapeHtml(order.product_name)} × ${order.quantity}<br/>金额：¥${fromCents(order.total)}</p>
     <pre style="background:#f5f5f5;padding:12px;border-radius:8px;white-space:pre-wrap;word-break:break-all">${escapeHtml(order.delivery)}</pre>
     <p><a href="${escapeHtml(link)}">查看订单</a></p>`,
  );
  await sendMailSafe(platform, order.contact, `【${s.site_name}】订单 ${order.order_no} 已发货`, html);
}

export async function mailAdminNotice(platform: Platform, order: any, reason: string) {
  const s = await getSettings(platform.db);
  if (!s.admin_email) return;
  const html = layout(
    s.site_name,
    reason,
    `<p>订单号：${escapeHtml(order.order_no)}<br/>商品：${escapeHtml(order.product_name)} × ${order.quantity}<br/>金额：¥${fromCents(order.total)}<br/>联系方式：${escapeHtml(order.contact)}<br/>附加信息：${escapeHtml(order.buyer_input || "-")}</p>`,
  );
  await sendMailSafe(platform, s.admin_email, `【${s.site_name}】${reason}：${order.order_no}`, html);
}
