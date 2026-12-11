import { blastHtml, blastText, buttonLink, emailLook, MAX_BLAST_PHOTOS, MAX_BODY, MAX_BUTTON_TEXT, MAX_SUBJECT, photoUrl, PREVIEW_UNSUBSCRIBE, unsubscribeUrl, type BlastContent } from '$lib/emailBlast';
import type { Settings } from '$lib/settings';
import { dailyCap, NOT_CONNECTED, sendBatch, sendingOff, sendOne, type OutMail, type ResendEnv } from '../resend';
import type { Picture } from './images';
import { OwnerProblem } from './purses';
import { randomToken } from './secrets';
import { cleanEmail, ONE_CLICK_PATH, subscriberCount } from './subscribers';

export type Blast = {
  id: number;
  subject: string;
  body: string;
  images: string[];
  button_text: string;
  button_url: string;
  status: 'draft' | 'sending' | 'sent';
  made_by: string;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  sent_at: string | null;
  total_count: number;
  sent_count: number;
  failed_count: number;
  left_count: number;
  last_error: string;
};

type BlastRow = Omit<Blast, 'images'> & { images: string };
export type DraftFields = { subject?: unknown; body?: unknown; button_text?: unknown; button_url?: unknown };
export type SendReport = { sent: number; failed: number; left: number; stopped: string };

export const BATCH_SIZE = 25;
export const MAX_PER_RUN = 200;
const STALE_CLAIM_MINUTES = 15;
const PAUSE_MS = 550;
const LEFT = "(SELECT COUNT(*) FROM blast_sends WHERE blast_id = blasts.id AND status IN ('queued', 'sending')) AS left_count";

function read(row: BlastRow): Blast {
  let images: unknown = [];
  try {
    images = JSON.parse(row.images);
  } catch {
    images = [];
  }
  return { ...row, images: Array.isArray(images) ? images.filter((k): k is string => typeof k === 'string') : [] };
}

export async function getBlast(db: D1Database, id: number): Promise<Blast> {
  const row = await db.prepare(`SELECT *, ${LEFT} FROM blasts WHERE id = ?`).bind(id).first<BlastRow>();
  if (!row) throw new OwnerProblem('That email could not be found.');
  return read(row);
}

export async function listBlasts(db: D1Database, limit = 50): Promise<Blast[]> {
  const { results } = await db.prepare(`SELECT *, ${LEFT} FROM blasts ORDER BY id DESC LIMIT ?`).bind(Math.min(Math.max(limit, 1), 200)).all<BlastRow>();
  return results.map(read);
}

function cleanFields(fields: DraftFields, origin: string): Partial<Pick<Blast, 'subject' | 'body' | 'button_text' | 'button_url'>> {
  const out: Partial<Pick<Blast, 'subject' | 'body' | 'button_text' | 'button_url'>> = {};
  if (fields.subject !== undefined) {
    out.subject = String(fields.subject).replace(/\s+/g, ' ').trim();
    if (out.subject.length > MAX_SUBJECT) throw new OwnerProblem(`The subject is too long. Keep it under ${MAX_SUBJECT} letters.`);
  }
  if (fields.body !== undefined) {
    out.body = String(fields.body).replace(/\r\n?/g, '\n').trim();
    if (out.body.length > MAX_BODY) throw new OwnerProblem(`The message is too long. Keep it under ${MAX_BODY} letters.`);
  }
  if (fields.button_text !== undefined) {
    out.button_text = String(fields.button_text).replace(/\s+/g, ' ').trim();
    if (out.button_text.length > MAX_BUTTON_TEXT) throw new OwnerProblem(`The button words are too long. Keep them under ${MAX_BUTTON_TEXT} letters.`);
  }
  if (fields.button_url !== undefined) {
    const link = buttonLink(String(fields.button_url), origin);
    if (link === null) throw new OwnerProblem('The button link doesn’t look like a web address. Paste the link to a page, like one of your purses.');
    out.button_url = link;
  }
  return out;
}

export async function saveDraft(db: D1Database, origin: string, id: number | null, fields: DraftFields, madeBy: 'owner' | 'muse' = 'owner'): Promise<Blast> {
  const clean = cleanFields(fields, origin);
  if (id === null) {
    const made = await db
      .prepare('INSERT INTO blasts (subject, body, button_text, button_url, made_by) VALUES (?, ?, ?, ?, ?) RETURNING id')
      .bind(clean.subject ?? '', clean.body ?? '', clean.button_text ?? '', clean.button_url ?? '', madeBy)
      .first<{ id: number }>();
    return getBlast(db, made!.id);
  }
  const now = await getBlast(db, id);
  if (now.status !== 'draft') throw new OwnerProblem('That email was already sent, so it can’t be changed.');
  const next = { ...now, ...clean };
  await db
    .prepare("UPDATE blasts SET subject = ?, body = ?, button_text = ?, button_url = ?, updated_at = datetime('now') WHERE id = ? AND status = 'draft'")
    .bind(next.subject, next.body, next.button_text, next.button_url, id)
    .run();
  return getBlast(db, id);
}

export async function addBlastPhoto(db: D1Database, bucket: R2Bucket, id: number, picture: Picture): Promise<Blast> {
  const now = await getBlast(db, id);
  if (now.status !== 'draft') throw new OwnerProblem('That email was already sent, so it can’t be changed.');
  if (now.images.length >= MAX_BLAST_PHOTOS) throw new OwnerProblem(`An email can have up to ${MAX_BLAST_PHOTOS} photos. Remove one first.`);
  const key = `emails/${id}/${crypto.randomUUID()}.${picture.ext}`;
  await bucket.put(key, picture.bytes, { httpMetadata: { contentType: picture.mime, cacheControl: 'public, max-age=31536000, immutable' } });
  await db.prepare("UPDATE blasts SET images = ?, updated_at = datetime('now') WHERE id = ? AND status = 'draft'").bind(JSON.stringify([...now.images, key]), id).run();
  return getBlast(db, id);
}

export async function removeBlastPhoto(db: D1Database, bucket: R2Bucket, id: number, key: string): Promise<Blast> {
  const now = await getBlast(db, id);
  if (now.status !== 'draft') throw new OwnerProblem('That email was already sent, so it can’t be changed.');
  if (!now.images.includes(key)) return now;
  await db.prepare("UPDATE blasts SET images = ?, updated_at = datetime('now') WHERE id = ? AND status = 'draft'").bind(JSON.stringify(now.images.filter((k) => k !== key)), id).run();
  await bucket.delete(key);
  return getBlast(db, id);
}

export async function deleteDraft(db: D1Database, bucket: R2Bucket, id: number): Promise<void> {
  const now = await getBlast(db, id);
  if (now.status !== 'draft') throw new OwnerProblem('That email was already sent, so it stays in your list.');
  await db.prepare("DELETE FROM blasts WHERE id = ? AND status = 'draft'").bind(id).run();
  if (now.images.length) await bucket.delete(now.images);
}

export function notReady(b: Pick<Blast, 'subject' | 'body' | 'button_text' | 'button_url'>): string | null {
  if (!b.subject) return 'Give the email a subject first.';
  if (!b.body) return 'Write a message first.';
  if (b.button_text && !b.button_url) return 'The button needs a link. Paste one, or clear the button words.';
  if (b.button_url && !b.button_text) return 'The button needs words, like “Shop new arrivals”. Or clear the link.';
  return null;
}

export function blastContent(b: Blast, origin: string): BlastContent {
  return { subject: b.subject, body: b.body, images: b.images.map((k) => photoUrl(origin, k)), button_text: b.button_text, button_url: b.button_url };
}

export function blastMail(s: Settings, b: Blast, origin: string, to: string, token: string, test = false): OutMail {
  const look = emailLook(s, origin);
  const content = blastContent(b, origin);
  const unsubscribe = unsubscribeUrl(origin, token);
  return {
    to,
    subject: test ? `TEST: ${b.subject}` : b.subject,
    html: blastHtml(look, content, unsubscribe),
    text: blastText(look, content, unsubscribe),
    headers: test ? undefined : { 'List-Unsubscribe': `<${origin}${ONE_CLICK_PATH}?t=${token}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
  };
}

export async function sendTest(env: ResendEnv, db: D1Database, s: Settings, id: number, typed: unknown, fetcher: typeof fetch = fetch): Promise<string> {
  const off = sendingOff(env, s);
  if (off) throw new OwnerProblem(NOT_CONNECTED);
  const blast = await getBlast(db, id);
  const problem = notReady(blast);
  if (problem) throw new OwnerProblem(problem);
  const to = String(typed ?? '').trim() ? cleanEmail(typed) : (s.store.notify_emails[0] ?? null);
  if (!to) throw new OwnerProblem('Type the email address to send the test to.');
  const result = await sendOne(env, s, blastMail(s, blast, new URL(env.PUBLIC_URL).origin, to, PREVIEW_UNSUBSCRIBE, true), `test-${id}-${randomToken(8)}`, fetcher);
  if (!result.ok) throw new OwnerProblem(`The test couldn’t be sent: ${result.error}`);
  return to;
}

export async function startSending(db: D1Database, id: number): Promise<Blast> {
  const blast = await getBlast(db, id);
  if (blast.status !== 'draft') throw new OwnerProblem('That email was already sent.');
  const problem = notReady(blast);
  if (problem) throw new OwnerProblem(problem);
  if ((await subscriberCount(db)) === 0) throw new OwnerProblem('Nobody is on your email list yet.');
  const [claimed] = await db.batch([
    db.prepare("UPDATE blasts SET status = 'sending', started_at = datetime('now'), updated_at = datetime('now') WHERE id = ? AND status = 'draft'").bind(id),
    db
      .prepare("INSERT OR IGNORE INTO blast_sends (blast_id, subscriber_id) SELECT ?, id FROM subscribers WHERE status = 'subscribed' AND (SELECT total_count FROM blasts WHERE id = ?) = 0 AND NOT EXISTS (SELECT 1 FROM blast_sends WHERE blast_id = ?)")
      .bind(id, id, id),
    db.prepare('UPDATE blasts SET total_count = (SELECT COUNT(*) FROM blast_sends WHERE blast_id = ?) WHERE id = ? AND total_count = 0').bind(id, id),
  ]);
  if (claimed.meta.changes !== 1) throw new OwnerProblem('That email was already sent.');
  return getBlast(db, id);
}

async function settle(db: D1Database, id: number, stopped: string): Promise<Blast> {
  await db
    .prepare(
      `UPDATE blasts SET
         sent_count = (SELECT COUNT(*) FROM blast_sends WHERE blast_id = ?1 AND status = 'sent'),
         failed_count = (SELECT COUNT(*) FROM blast_sends WHERE blast_id = ?1 AND status = 'failed'),
         last_error = ?2,
         status = CASE WHEN EXISTS (SELECT 1 FROM blast_sends WHERE blast_id = ?1 AND status IN ('queued', 'sending')) THEN 'sending' ELSE 'sent' END,
         sent_at = CASE WHEN EXISTS (SELECT 1 FROM blast_sends WHERE blast_id = ?1 AND status IN ('queued', 'sending')) THEN NULL ELSE COALESCE(sent_at, datetime('now')) END
       WHERE id = ?1 AND status = 'sending'`,
    )
    .bind(id, stopped.slice(0, 300))
    .run();
  return getBlast(db, id);
}

type Claimed = { id: number; email: string; token: string };

async function claim(db: D1Database, blastId: number, most: number, cap: number): Promise<Claimed[]> {
  await db
    .prepare("UPDATE blast_sends SET status = 'skipped' WHERE blast_id = ? AND status = 'queued' AND subscriber_id IN (SELECT id FROM subscribers WHERE status != 'subscribed')")
    .bind(blastId)
    .run();
  const { results } = await db
    .prepare(
      `UPDATE blast_sends SET status = 'sending', claimed_at = datetime('now')
       WHERE blast_id = ?1 AND status = 'queued' AND subscriber_id IN (
         SELECT subscriber_id FROM blast_sends WHERE blast_id = ?1 AND status = 'queued' ORDER BY subscriber_id
         LIMIT MAX(0, MIN(?2, ?3 - (SELECT COUNT(*) FROM blast_sends WHERE status = 'sending' OR (status = 'sent' AND sent_at > datetime('now', '-1 day')))))
       )
       RETURNING subscriber_id`,
    )
    .bind(blastId, most, cap)
    .all<{ subscriber_id: number }>();
  if (results.length === 0) return [];
  const ids = results.map((r) => r.subscriber_id);
  const subs = await db.prepare(`SELECT id, email, token FROM subscribers WHERE id IN (${ids.map(() => '?').join(',')}) ORDER BY id`).bind(...ids).all<Claimed>();
  return subs.results;
}

async function mark(db: D1Database, blastId: number, ids: number[], status: 'sent' | 'failed' | 'queued', error = ''): Promise<void> {
  if (ids.length === 0) return;
  await db
    .prepare(`UPDATE blast_sends SET status = ?, error = ?, claimed_at = NULL, sent_at = ${status === 'sent' ? "datetime('now')" : 'NULL'} WHERE blast_id = ? AND status = 'sending' AND subscriber_id IN (${ids.map(() => '?').join(',')})`)
    .bind(status, error.slice(0, 300), blastId, ...ids)
    .run();
}

export async function sentInLastDay(db: D1Database): Promise<number> {
  return (await db.prepare("SELECT COUNT(*) AS n FROM blast_sends WHERE status = 'sent' AND sent_at > datetime('now', '-1 day')").first<{ n: number }>())?.n ?? 0;
}

export async function sendDue(env: ResendEnv, db: D1Database, s: Settings, fetcher: typeof fetch = fetch, pauseMs = PAUSE_MS): Promise<SendReport> {
  const report: SendReport = { sent: 0, failed: 0, left: 0, stopped: '' };
  const { results: due } = await db.prepare(`SELECT *, ${LEFT} FROM blasts WHERE status = 'sending' ORDER BY id`).all<BlastRow>();
  if (due.length === 0) return report;
  const off = sendingOff(env, s);
  if (off) return { ...report, left: due.reduce((n, b) => n + b.left_count, 0), stopped: off };
  await db.prepare(`UPDATE blast_sends SET status = 'queued', claimed_at = NULL WHERE status = 'sending' AND claimed_at < datetime('now', '-${STALE_CLAIM_MINUTES} minutes')`).run();
  const origin = new URL(env.PUBLIC_URL).origin;
  const cap = dailyCap(env);
  const pause = () => (pauseMs > 0 ? new Promise((done) => setTimeout(done, pauseMs)) : Promise.resolve());
  let room = MAX_PER_RUN;
  let first = true;
  for (const row of due) {
    const blast = read(row);
    while (room > 0 && !report.stopped) {
      const group = await claim(db, blast.id, Math.min(BATCH_SIZE, room), cap);
      if (group.length === 0) break;
      if (!first) await pause();
      first = false;
      const ids = group.map((g) => g.id);
      const whole = await sendBatch(env, s, group.map((g) => blastMail(s, blast, origin, g.email, g.token)), `blast-${blast.id}-${ids[0]}-${ids[ids.length - 1]}-${ids.length}`, fetcher);
      if (whole.ok) {
        await mark(db, blast.id, ids, 'sent');
        report.sent += ids.length;
        room -= ids.length;
        continue;
      }
      if (whole.retry) {
        await mark(db, blast.id, ids, 'queued');
        report.stopped = whole.error;
        break;
      }
      for (let i = 0; i < group.length; i++) {
        await pause();
        const one = await sendOne(env, s, blastMail(s, blast, origin, group[i].email, group[i].token), `blast-${blast.id}-${group[i].id}`, fetcher);
        if (one.ok) {
          await mark(db, blast.id, [group[i].id], 'sent');
          report.sent++;
          room--;
        } else if (one.retry) {
          await mark(db, blast.id, ids.slice(i), 'queued');
          report.stopped = one.error;
          break;
        } else {
          await mark(db, blast.id, [group[i].id], 'failed', one.error);
          report.failed++;
        }
      }
    }
    report.left += (await settle(db, blast.id, report.stopped)).left_count;
    if (report.stopped) break;
  }
  return report;
}
