import type { Settings } from './settings';

export const MAX_BLAST_PHOTOS = 4;
export const MAX_SUBJECT = 120;
export const MAX_BODY = 5000;
export const MAX_BUTTON_TEXT = 40;
export const PREVIEW_UNSUBSCRIBE = 'preview';

export type EmailLook = { storeName: string; origin: string; site: string; hot: string; ink: string; gold: string; blush: string; cream: string };
export type BlastContent = { subject: string; body: string; images: string[]; button_text: string; button_url: string };

const HEX = /^#[0-9a-fA-F]{6}$/;

export function emailLook(s: Settings, origin: string): EmailLook {
  const color = (value: unknown, fallback: string) => (typeof value === 'string' && HEX.test(value) ? value : fallback);
  const t = s.theme as Record<string, unknown>;
  return {
    storeName: s.store.name,
    origin,
    site: origin.replace(/^https?:\/\//, ''),
    hot: color(t.hot, '#e0177c'),
    ink: color(t.ink, '#0e0b0d'),
    gold: color(t.gold, '#c39a43'),
    blush: color(t.blush, '#fde6f1'),
    cream: color(t.cream, '#fffafc'),
  };
}

export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function paragraphs(body: string): string[] {
  return body
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
}

export function photoUrl(origin: string, key: string): string {
  return `${origin}/photos/${key.split('/').map(encodeURIComponent).join('/')}`;
}

export function buttonLink(raw: string, origin: string): string | null {
  const typed = raw.trim();
  if (!typed) return '';
  const full = typed.startsWith('/') ? `${origin}${typed}` : /^https?:\/\//i.test(typed) ? typed : `https://${typed}`;
  try {
    const url = new URL(full);
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.hostname.includes('.') || url.origin === origin ? url.href : null;
  } catch {
    return null;
  }
}

export function unsubscribeUrl(origin: string, token: string): string {
  return `${origin}/unsubscribe?t=${token}`;
}

export function emailShell(look: EmailLook, title: string, inner: string, footer: string): string {
  const font = "font-family:Georgia,'Times New Roman',serif";
  const sans = 'font-family:Helvetica,Arial,sans-serif';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
</head>
<body style="margin:0;padding:0;background:${look.blush};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${look.blush};">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:#ffffff;border-radius:14px;overflow:hidden;">
<tr><td align="center" style="background:${look.ink};padding:22px 20px 18px;border-bottom:4px solid ${look.gold};">
<a href="${escapeHtml(look.origin)}" style="${font};font-size:24px;line-height:1.25;color:#ffffff;text-decoration:none;letter-spacing:.02em;">${escapeHtml(look.storeName)}</a>
</td></tr>
<tr><td style="padding:28px 28px 24px;${sans};font-size:17px;line-height:1.6;color:${look.ink};">
${inner}
</td></tr>
<tr><td align="center" style="background:${look.cream};border-top:1px solid ${look.blush};padding:18px 24px 22px;${sans};font-size:13px;line-height:1.6;color:#6b5a62;">
${footer}
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}

export function emailButton(look: EmailLook, text: string, href: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:8px auto 6px;"><tr><td align="center" bgcolor="${look.hot}" style="background:${look.hot};border-radius:999px;"><a href="${escapeHtml(href)}" style="display:inline-block;padding:14px 30px;font-family:Helvetica,Arial,sans-serif;font-size:17px;font-weight:bold;color:#ffffff;text-decoration:none;">${escapeHtml(text)}</a></td></tr></table>`;
}

export function blastHtml(look: EmailLook, c: BlastContent, unsubscribe: string): string {
  const serif = "font-family:Georgia,'Times New Roman',serif";
  const parts = [`<h1 style="margin:0 0 16px;${serif};font-size:27px;line-height:1.25;font-weight:normal;color:${look.ink};">${escapeHtml(c.subject)}</h1>`];
  for (const p of paragraphs(c.body)) parts.push(`<p style="margin:0 0 16px;">${escapeHtml(p).replace(/\n/g, '<br>')}</p>`);
  for (const src of c.images) parts.push(`<p style="margin:0 0 16px;"><img src="${escapeHtml(src)}" width="544" alt="" style="display:block;width:100%;max-width:544px;height:auto;border:0;border-radius:10px;"></p>`);
  if (c.button_text && c.button_url) parts.push(emailButton(look, c.button_text, c.button_url));
  const footer = `<b style="color:${look.ink};">${escapeHtml(look.storeName)}</b><br>You signed up at <a href="${escapeHtml(look.origin)}" style="color:#6b5a62;">${escapeHtml(look.site)}</a>.<br><a href="${escapeHtml(unsubscribe)}" style="color:#6b5a62;">Unsubscribe</a>`;
  return emailShell(look, c.subject, parts.join('\n'), footer);
}

export function blastText(look: EmailLook, c: BlastContent, unsubscribe: string): string {
  const lines = [c.subject, '', ...paragraphs(c.body).flatMap((p) => [p, ''])];
  if (c.button_text && c.button_url) lines.push(`${c.button_text}: ${c.button_url}`, '');
  lines.push('--', look.storeName, `You signed up at ${look.site}.`, `Unsubscribe: ${unsubscribe}`);
  return lines.join('\n');
}

export type BlastCounts = { status: 'draft' | 'sending' | 'sent'; total_count: number; sent_count: number; failed_count: number; left_count: number; last_error: string };

export function people(n: number): string {
  return n === 1 ? '1 person' : `${n} people`;
}

export function blastProgress(b: BlastCounts, cap: number): string {
  if (b.status === 'draft') return 'Not sent yet.';
  const failed = b.failed_count > 0 ? ` ${b.failed_count} couldn’t be delivered.` : '';
  if (b.status === 'sent') return `Sent to ${people(b.sent_count)}.${failed}`;
  const head = `Sent ${b.sent_count} of ${b.total_count}.${failed}`;
  if (b.left_count === 0) return head;
  if (b.last_error) return `${head} Sending is paused, and the store tries again by itself every half hour.`;
  if (b.sent_count === 0) return `${head} Sending starts in the next half hour.`;
  const days = Math.ceil(b.left_count / Math.max(cap, 1));
  const when = days <= 1 ? 'tomorrow' : `over the next ${days} days`;
  return `${head} The rest go out ${when} (${cap <= 100 ? 'your free plan sends up to 100 a day' : `the store sends up to ${cap} a day`}).`;
}
