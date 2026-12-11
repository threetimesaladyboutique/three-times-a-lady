import type { Settings } from '$lib/settings';
import { senderAddress } from './orderEmail';

export const RESEND_API = 'https://api.resend.com';
export const NOT_CONNECTED = 'Sending isn’t connected yet. Your website helper connects it.';
export const DEFAULT_DAILY_CAP = 80;

export type ResendEnv = { RESEND_API_KEY?: string; RESEND_API_URL?: string; ORDER_EMAIL_FROM?: string; NEWS_DAILY_CAP?: string; PUBLIC_URL: string };
export type OutMail = { to: string; subject: string; html: string; text: string; headers?: Record<string, string> };
export type SendResult = { ok: true } | { ok: false; status: number; error: string; retry: boolean };

export function sendingOff(env: Pick<ResendEnv, 'RESEND_API_KEY' | 'ORDER_EMAIL_FROM'>, s: Settings): string | null {
  if (!env.RESEND_API_KEY?.trim()) return 'the store has no Resend key yet (the RESEND_API_KEY secret)';
  if (!senderAddress(env, s)) return 'no sending address is set yet (order_email_from, on the store’s own domain)';
  return null;
}

export function dailyCap(env: Pick<ResendEnv, 'NEWS_DAILY_CAP'>): number {
  const n = Math.floor(Number(env.NEWS_DAILY_CAP));
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_DAILY_CAP;
}

export function fromLine(env: Pick<ResendEnv, 'ORDER_EMAIL_FROM'>, s: Settings): string {
  const name = (s.store.email_from_name || s.store.name).replace(/[<>"\r\n]/g, '').trim();
  return name ? `${name} <${senderAddress(env, s)}>` : senderAddress(env, s)!;
}

function payload(env: ResendEnv, s: Settings, mail: OutMail) {
  const replyTo = s.store.notify_emails[0];
  return { from: fromLine(env, s), to: [mail.to], subject: mail.subject, html: mail.html, text: mail.text, ...(replyTo ? { reply_to: replyTo } : {}), ...(mail.headers ? { headers: mail.headers } : {}) };
}

async function post(env: ResendEnv, path: string, body: unknown, idempotencyKey: string, fetcher: typeof fetch): Promise<SendResult> {
  let res: Response;
  try {
    res = await fetcher(`${env.RESEND_API_URL?.trim() || RESEND_API}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY!.trim()}`, 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
  } catch (e) {
    return { ok: false, status: 0, error: `The email service could not be reached (${e instanceof Error ? e.message : String(e)}).`, retry: true };
  }
  if (res.ok) {
    await res.body?.cancel();
    return { ok: true };
  }
  const said = (await res.json().catch(() => null)) as { message?: string; name?: string } | null;
  const error = `${said?.message ?? said?.name ?? 'The email service refused it'} (${res.status})`.slice(0, 300);
  return { ok: false, status: res.status, error, retry: ![400, 409, 422].includes(res.status) };
}

export async function sendOne(env: ResendEnv, s: Settings, mail: OutMail, idempotencyKey: string, fetcher: typeof fetch = fetch): Promise<SendResult> {
  const off = sendingOff(env, s);
  if (off) return { ok: false, status: 0, error: off, retry: true };
  return post(env, '/emails', payload(env, s, mail), idempotencyKey, fetcher);
}

export async function sendBatch(env: ResendEnv, s: Settings, mails: OutMail[], idempotencyKey: string, fetcher: typeof fetch = fetch): Promise<SendResult> {
  const off = sendingOff(env, s);
  if (off) return { ok: false, status: 0, error: off, retry: true };
  return post(env, '/emails/batch', mails.map((m) => payload(env, s, m)), idempotencyKey, fetcher);
}
