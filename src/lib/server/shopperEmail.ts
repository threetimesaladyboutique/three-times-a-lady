import { emailButton, emailLook, emailShell, escapeHtml } from '$lib/emailBlast';
import { money } from '$lib/money';
import type { Settings } from '$lib/settings';
import { trackingInfo } from '$lib/tracking';
import type { Order } from './orders';
import { sendingOff, sendOne, type OutMail, type ResendEnv } from './resend';

export const SHIPPED_SENT = 'Shipped email sent';
export const SHIPPED_NOT_SENT = 'The shipped email couldn’t be sent';

export function shippedEmail(s: Settings, order: Order, origin: string): OutMail {
  const look = emailLook(s, origin);
  const tracking = trackingInfo(order.tracking);
  const page = `${origin}/order/${encodeURIComponent(order.number)}?key=${order.access_key}`;
  const first = order.customer_name.trim().split(/\s+/)[0] ?? '';
  const hello = first ? `Hi ${first},` : 'Hello,';
  const items = order.items.map((i) => ({ label: `${i.quantity} × ${i.name}`, total: money(i.line_total_cents) }));
  const carrier = tracking?.carrier ? `${tracking.carrier} tracking number` : 'Tracking number';
  const text = [
    hello,
    '',
    `Good news! Your order ${order.number} from ${s.store.name} has shipped.`,
    '',
    ...items.map((i) => `- ${i.label}: ${i.total}`),
    '',
    ...(order.ship_address ? ['Shipping to:', order.ship_address, ''] : []),
    ...(tracking ? [`${carrier}: ${tracking.number}`, ...(tracking.url ? [`Track your package: ${tracking.url}`] : []), ''] : []),
    `See your order: ${page}`,
    '',
    'Thank you for shopping with us!',
    s.store.name,
  ].join('\n');
  const serif = "font-family:Georgia,'Times New Roman',serif";
  const inner = [
    `<h1 style="margin:0 0 16px;${serif};font-size:27px;line-height:1.25;font-weight:normal;color:${look.ink};">Your order has shipped</h1>`,
    `<p style="margin:0 0 16px;">${escapeHtml(hello)}</p>`,
    `<p style="margin:0 0 16px;">Good news! Your order <b>${escapeHtml(order.number)}</b> is on its way to you.</p>`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px;border-top:1px solid ${look.blush};">${items
      .map((i) => `<tr><td style="padding:10px 0;border-bottom:1px solid ${look.blush};">${escapeHtml(i.label)}</td><td align="right" style="padding:10px 0;border-bottom:1px solid ${look.blush};white-space:nowrap;">${escapeHtml(i.total)}</td></tr>`)
      .join('')}</table>`,
    ...(order.ship_address ? [`<p style="margin:0 0 16px;"><b>Shipping to</b><br>${escapeHtml(order.ship_address).replace(/\n/g, '<br>')}</p>`] : []),
    ...(tracking ? [`<p style="margin:0 0 16px;"><b>${escapeHtml(carrier)}</b><br>${tracking.url ? `<a href="${escapeHtml(tracking.url)}" style="color:${look.hot};">${escapeHtml(tracking.number)}</a>` : escapeHtml(tracking.number)}</p>`] : []),
    emailButton(look, tracking?.url ? 'Track your package' : 'See your order', tracking?.url ?? page),
    ...(tracking?.url ? [`<p style="margin:14px 0 0;text-align:center;"><a href="${escapeHtml(page)}" style="color:${look.hot};">See your order</a></p>`] : []),
    `<p style="margin:20px 0 0;">Thank you for shopping with us!</p>`,
  ].join('\n');
  const footer = `<b style="color:${look.ink};">${escapeHtml(look.storeName)}</b><br>You’re getting this because you placed an order at <a href="${escapeHtml(origin)}" style="color:#6b5a62;">${escapeHtml(look.site)}</a>.`;
  return { to: order.email, subject: `${order.is_test ? 'TEST ' : ''}Your order ${order.number} has shipped`, html: emailShell(look, 'Your order has shipped', inner, footer), text };
}

export async function tellShopperItShipped(env: ResendEnv, s: Settings, db: D1Database, order: Order, fetcher: typeof fetch = fetch): Promise<string> {
  try {
    if (!order.ship || order.status !== 'picked_up' || order.kind === 'gift_card' || !order.email.trim()) return '';
    if (sendingOff(env, s)) return '';
    const first = await db.prepare("UPDATE orders SET shipped_email_at = datetime('now') WHERE id = ? AND shipped_email_at IS NULL").bind(order.id).run();
    if (first.meta.changes !== 1) return '';
    const result = await sendOne(env, s, shippedEmail(s, order, new URL(env.PUBLIC_URL).origin), `shipped-${order.id}-${order.tracking || 'none'}`, fetcher);
    if (result.ok) return `${SHIPPED_SENT} to ${order.email}.`;
    await db.prepare('UPDATE orders SET shipped_email_at = NULL WHERE id = ?').bind(order.id).run();
    console.error(`shipped email for ${order.number} failed`, result.error);
    return `${SHIPPED_NOT_SENT}. Let them know yourself.`;
  } catch (e) {
    console.error(`shipped email for ${order.number} failed`, e instanceof Error ? e.message : e);
    return `${SHIPPED_NOT_SENT}. Let them know yourself.`;
  }
}
