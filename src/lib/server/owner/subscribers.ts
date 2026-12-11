import { OwnerProblem } from './purses';
import { randomToken } from './secrets';

export type Subscriber = { id: number; email: string; name: string; status: 'subscribed' | 'unsubscribed'; token: string; source: string; created_at: string; unsubscribed_at: string | null; unsubscribed_by: string };

export const EMAIL_SHAPE = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[a-z]{2,}$/i;
export const SIGNUP_BURST = 40;
export const SIGNUP_THANKS = 'You’re on the list. Thank you!';
const SOURCES = /^[a-z0-9_-]{1,30}$/;

export class SignupProblem extends Error {}

export function cleanEmail(raw: unknown): string | null {
  const email = String(raw ?? '').trim().toLowerCase();
  if (email.length > 254 || !EMAIL_SHAPE.test(email) || email.includes('..')) return null;
  return email;
}

export function cleanName(raw: unknown): string {
  const name = String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
  return /https?:|www\.|[<>@/\\]|\.[a-z]{2,}\b/i.test(name) ? '' : name;
}

function cleanSource(raw: unknown, fallback: string): string {
  const source = String(raw ?? '').trim().toLowerCase();
  return SOURCES.test(source) ? source : fallback;
}

export async function subscriberByEmail(db: D1Database, email: string): Promise<Subscriber | null> {
  return db.prepare('SELECT * FROM subscribers WHERE email = ?').bind(email).first<Subscriber>();
}

export async function subscriberByToken(db: D1Database, token: string): Promise<Subscriber | null> {
  if (!/^[0-9a-f]{48}$/.test(token)) return null;
  return db.prepare('SELECT * FROM subscribers WHERE token = ?').bind(token).first<Subscriber>();
}

async function join(db: D1Database, email: string, name: string, source: string): Promise<Subscriber> {
  await db
    .prepare(
      `INSERT INTO subscribers (email, name, token, source) VALUES (?, ?, ?, ?)
       ON CONFLICT (email) DO UPDATE SET status = 'subscribed', unsubscribed_at = NULL, unsubscribed_by = '', name = CASE WHEN excluded.name != '' THEN excluded.name ELSE subscribers.name END`,
    )
    .bind(email, name, randomToken(), source)
    .run();
  return (await subscriberByEmail(db, email))!;
}

export type SignupForm = { email?: unknown; name?: unknown; source?: unknown; website?: unknown };

export async function signUp(db: D1Database, form: SignupForm): Promise<{ joined: boolean }> {
  if (String(form.website ?? '').trim() !== '') return { joined: false };
  const email = cleanEmail(form.email);
  if (!email) throw new SignupProblem('Please enter an email address like name@example.com.');
  const recent = await db.prepare("SELECT COUNT(*) AS n FROM subscribers WHERE created_at > datetime('now', '-10 minutes') AND source != 'owner'").first<{ n: number }>();
  if ((recent?.n ?? 0) >= SIGNUP_BURST && !(await subscriberByEmail(db, email))) throw new SignupProblem('We’re getting a lot of sign-ups right now. Please try again in a few minutes.');
  await join(db, email, cleanName(form.name), publicOnly(cleanSource(form.source, 'website')));
  return { joined: true };
}

export async function unsubscribe(db: D1Database, token: string, by: 'shopper' | 'owner' = 'shopper'): Promise<Subscriber | null> {
  const sub = await subscriberByToken(db, token);
  if (!sub) return null;
  if (sub.status === 'subscribed') {
    await db.prepare("UPDATE subscribers SET status = 'unsubscribed', unsubscribed_at = datetime('now'), unsubscribed_by = ? WHERE id = ? AND status = 'subscribed'").bind(by, sub.id).run();
  }
  return (await subscriberByToken(db, token))!;
}

export async function resubscribe(db: D1Database, token: string): Promise<Subscriber | null> {
  const sub = await subscriberByToken(db, token);
  if (!sub) return null;
  return join(db, sub.email, '', sub.source);
}

export async function ownerAdd(db: D1Database, rawEmail: unknown, rawName: unknown): Promise<{ subscriber: Subscriber; already: boolean }> {
  const email = cleanEmail(rawEmail);
  if (!email) throw new OwnerProblem('Type an email address like name@example.com.');
  const before = await subscriberByEmail(db, email);
  if (before?.status === 'subscribed') return { subscriber: before, already: true };
  if (before?.unsubscribed_by === 'shopper') throw new OwnerProblem(`${email} asked to stop getting emails, so you can’t add them back. They can sign up again on your website.`);
  return { subscriber: await join(db, email, cleanName(rawName), before?.source || 'owner'), already: false };
}

export async function ownerRemove(db: D1Database, id: number): Promise<Subscriber> {
  const sub = await db.prepare('SELECT * FROM subscribers WHERE id = ?').bind(id).first<Subscriber>();
  if (!sub) throw new OwnerProblem('That person is not on your list.');
  return (await unsubscribe(db, sub.token, 'owner'))!;
}

export async function ownerPutBack(db: D1Database, id: number): Promise<Subscriber> {
  const sub = await db.prepare('SELECT * FROM subscribers WHERE id = ?').bind(id).first<Subscriber>();
  if (!sub) throw new OwnerProblem('That person is not on your list.');
  if (sub.status === 'subscribed') return sub;
  if (sub.unsubscribed_by !== 'owner') throw new OwnerProblem(`${sub.email} asked to stop getting emails, so you can’t add them back.`);
  return join(db, sub.email, '', sub.source);
}

export async function subscriberCount(db: D1Database): Promise<number> {
  return (await db.prepare("SELECT COUNT(*) AS n FROM subscribers WHERE status = 'subscribed'").first<{ n: number }>())?.n ?? 0;
}

export async function listSubscribers(db: D1Database, search = '', limit = 200): Promise<Subscriber[]> {
  const q = search.trim().toLowerCase().slice(0, 60);
  const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const { results } = await db
    .prepare(`SELECT * FROM subscribers WHERE status = 'subscribed'${q ? " AND (email LIKE ? ESCAPE '\\' OR lower(name) LIKE ? ESCAPE '\\')" : ''} ORDER BY id DESC LIMIT ?`)
    .bind(...(q ? [like, like] : []), Math.min(Math.max(limit, 1), 1000))
    .all<Subscriber>();
  return results;
}

function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export async function subscribersCsv(db: D1Database): Promise<string> {
  const { results } = await db.prepare("SELECT email, name, created_at, source FROM subscribers WHERE status = 'subscribed' ORDER BY id").all<Pick<Subscriber, 'email' | 'name' | 'created_at' | 'source'>>();
  const rows = results.map((r) => [r.email, r.name, r.created_at.slice(0, 10), r.source].map(csvCell).join(','));
  return ['Email,First name,Signed up,Where', ...rows].join('\r\n') + '\r\n';
}

export const ONE_CLICK_PATH = '/unsubscribe/one-click';

export async function oneClickUnsubscribe(db: D1Database, url: URL): Promise<Response> {
  await unsubscribe(db, url.searchParams.get('t') ?? '');
  return new Response('You are unsubscribed.', { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
}

function publicOnly(source: string): string {
  return source === 'owner' ? 'website' : source;
}
