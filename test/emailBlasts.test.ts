import { beforeEach, describe, expect, it } from 'vitest';
import { blastHtml, blastProgress, blastText, buttonLink, emailLook, paragraphs } from '$lib/emailBlast';
import { addBlastPhoto, BATCH_SIZE, deleteDraft, getBlast, listBlasts, removeBlastPhoto, saveDraft, sendDue, sendTest, sentInLastDay, startSending } from '$lib/server/owner/blasts';
import { readPicture } from '$lib/server/owner/images';
import { ownerToolCall } from '$lib/server/mcp/webmcp';
import { CHANGE_GUIDE } from '$lib/server/mcp/tools';
import { subscriberByEmail, unsubscribe } from '$lib/server/owner/subscribers';
import { dailyCap, fromLine, NOT_CONNECTED, sendingOff, type ResendEnv } from '$lib/server/resend';
import { db, jpeg, settings, store } from './helpers';

const origin = 'https://shop.example';
const s = (() => {
  const base = settings();
  return { ...base, store: { ...base.store, name: 'Three Times a Lady Boutique', email_from_name: 'Three Times a Lady', order_email_from: 'hello@shop.example', notify_emails: ['pam@example.com'] } };
})();
const env = (cap = '80'): ResendEnv => ({ RESEND_API_KEY: 're_test_key', NEWS_DAILY_CAP: cap, PUBLIC_URL: origin });

type Sent = { from: string; to: string[]; subject: string; html: string; text: string; reply_to?: string; headers?: Record<string, string> };
type Call = { path: string; key: string | null; auth: string | null; mails: Sent[] };

function resend(answer: (call: Call) => Response | null = () => null) {
  const calls: Call[] = [];
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.origin !== 'https://api.resend.com') throw new Error(`a test tried to reach ${url.origin}`);
    const body = JSON.parse(String(init!.body));
    const headers = new Headers(init!.headers);
    const call = { path: url.pathname, key: headers.get('Idempotency-Key'), auth: headers.get('Authorization'), mails: Array.isArray(body) ? body : [body] };
    calls.push(call);
    return answer(call) ?? Response.json(Array.isArray(body) ? { data: body.map((_: unknown, i: number) => ({ id: `m${i}` })) } : { id: 'm1' });
  }) as typeof fetch;
  const delivered = () => calls.flatMap((c) => c.mails.map((m) => m.to[0]));
  return { calls, fetcher, delivered };
}

async function people(n: number, prefix = 'p') {
  await db.batch(Array.from({ length: n }, (_, i) => db.prepare("INSERT INTO subscribers (email, token, source, created_at) VALUES (?, ?, 'website', datetime('now', '-1 hour'))").bind(`${prefix}${i}@example.com`, crypto.randomUUID().replace(/-/g, '').padEnd(48, 'a'))));
}

async function draft(subject = 'New fall purses are here') {
  return saveDraft(db, origin, null, { subject, body: 'Hi friends,\n\nWe just got in the prettiest totes.\nCome see!\n\n\nPam', button_text: 'Shop new arrivals', button_url: '/p/camel-tote' });
}

async function tool(name: string, args: Record<string, unknown> = {}, extra: Record<string, string> = {}) {
  const res = await ownerToolCall(
    new Request(`${origin}/admin/tools`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', origin },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    }),
    { ...store, ...extra },
    true,
  );
  const body = (await res.json()) as { result: { content: { text: string }[]; isError?: boolean } };
  const text = body.result.content[0].text;
  return body.result.isError ? { error: text } : JSON.parse(text);
}

beforeEach(async () => {
  await db.batch([db.prepare('DELETE FROM blast_sends'), db.prepare('DELETE FROM blasts'), db.prepare('DELETE FROM subscribers')]);
});

describe('writing an email', () => {
  it('saves a draft, tidies the button link and refuses what won’t fit', async () => {
    const d = await draft();
    expect(d).toMatchObject({ status: 'draft', made_by: 'owner', button_url: `${origin}/p/camel-tote`, images: [], total_count: 0 });
    expect((await saveDraft(db, origin, d.id, { subject: '  Big   sale  ' })).subject).toBe('Big sale');
    expect((await getBlast(db, d.id)).body).toContain('prettiest totes');
    await expect(saveDraft(db, origin, d.id, { button_url: 'not a link' })).rejects.toThrow('doesn’t look like a web address');
    await expect(saveDraft(db, origin, d.id, { subject: 'x'.repeat(121) })).rejects.toThrow('subject is too long');
    expect(buttonLink('threetimesalady.com/p/tote', origin)).toBe('https://threetimesalady.com/p/tote');
    expect(buttonLink('', origin)).toBe('');
    expect(buttonLink('javascript:alert(1)', origin)).toBeNull();
    expect(paragraphs('one\n\n\n two \nstill two\n\nthree')).toEqual(['one', 'two \nstill two', 'three']);
  });

  it('keeps up to four photos in the photo bucket and removes them', async () => {
    const d = await draft();
    for (let i = 0; i < 4; i++) await addBlastPhoto(db, store.PHOTOS, d.id, readPicture(jpeg(800, 600)));
    const full = await getBlast(db, d.id);
    expect(full.images).toHaveLength(4);
    expect(full.images[0]).toMatch(new RegExp(`^emails/${d.id}/[0-9a-f-]+\\.jpg$`));
    expect(await store.PHOTOS.head(full.images[0])).not.toBeNull();
    await expect(addBlastPhoto(db, store.PHOTOS, d.id, readPicture(jpeg(800, 600)))).rejects.toThrow('up to 4 photos');
    expect((await removeBlastPhoto(db, store.PHOTOS, d.id, full.images[0])).images).toHaveLength(3);
    expect(await store.PHOTOS.head(full.images[0])).toBeNull();
    await deleteDraft(db, store.PHOTOS, d.id);
    expect(await store.PHOTOS.head(full.images[1])).toBeNull();
    await expect(getBlast(db, d.id)).rejects.toThrow('could not be found');
  });

  it('builds a branded email with photos on the store’s address, a button and an unsubscribe link, never raw HTML from her words', () => {
    const look = emailLook(s, origin);
    const content = { subject: 'Sale <today>', body: 'Hi & welcome\nsecond line\n\n<script>alert(1)</script>', images: [`${origin}/photos/emails/1/a.jpg`], button_text: 'Shop now', button_url: `${origin}/p/tote` };
    const html = blastHtml(look, content, `${origin}/unsubscribe?t=abc`);
    expect(html).toContain('Sale &lt;today&gt;');
    expect(html).toContain('Hi &amp; welcome<br>second line');
    expect(html).not.toContain('<script>');
    expect(html).toContain(`src="${origin}/photos/emails/1/a.jpg"`);
    expect(html).toContain(`href="${origin}/p/tote"`);
    expect(html).toContain(look.hot);
    expect(html).toContain(look.gold);
    expect(html).toContain('You signed up at <a href="https://shop.example"');
    expect(html).toContain(`href="${origin}/unsubscribe?t=abc"`);
    const text = blastText(look, content, `${origin}/unsubscribe?t=abc`);
    expect(text).toContain(`Shop now: ${origin}/p/tote`);
    expect(text).toContain(`Unsubscribe: ${origin}/unsubscribe?t=abc`);
    expect(text).toContain('You signed up at shop.example.');
  });
});

describe('sending an email to the list', () => {
  it('says plainly when sending is not connected, and sends nothing', async () => {
    expect(sendingOff({}, s)).toContain('RESEND_API_KEY');
    expect(sendingOff({ RESEND_API_KEY: 'k' }, settings())).toContain('order_email_from');
    expect(sendingOff({ RESEND_API_KEY: 'k' }, s)).toBeNull();
    expect(fromLine({}, s)).toBe('Three Times a Lady <hello@shop.example>');
    expect(dailyCap({})).toBe(80);
    expect(dailyCap({ NEWS_DAILY_CAP: '500' })).toBe(500);
    expect(dailyCap({ NEWS_DAILY_CAP: 'lots' })).toBe(80);
    await people(3);
    const d = await draft();
    const api = resend();
    await expect(sendTest({ PUBLIC_URL: origin }, db, s, d.id, '', api.fetcher)).rejects.toThrow(NOT_CONNECTED);
    await startSending(db, d.id);
    const report = await sendDue({ PUBLIC_URL: origin }, db, s, api.fetcher, 0);
    expect(report).toMatchObject({ sent: 0, left: 3 });
    expect(report.stopped).toContain('RESEND_API_KEY');
    expect(api.calls).toHaveLength(0);
    expect((await getBlast(db, d.id)).status).toBe('sending');
  });

  it('sends a test to her own address, marked TEST, without touching the list', async () => {
    await people(2);
    const d = await draft();
    const api = resend();
    expect(await sendTest(env(), db, s, d.id, '', api.fetcher)).toBe('pam@example.com');
    expect(await sendTest(env(), db, s, d.id, ' Other@Example.com ', api.fetcher)).toBe('other@example.com');
    await expect(sendTest(env(), db, s, d.id, 'nope', api.fetcher)).rejects.toThrow('Type the email address');
    expect(api.calls.map((c) => c.path)).toEqual(['/emails', '/emails']);
    expect(api.calls[0].auth).toBe('Bearer re_test_key');
    expect(api.calls[0].mails[0]).toMatchObject({ from: 'Three Times a Lady <hello@shop.example>', to: ['pam@example.com'], subject: 'TEST: New fall purses are here', reply_to: 'pam@example.com' });
    expect(api.calls[0].mails[0].headers).toBeUndefined();
    expect((await getBlast(db, d.id)).status).toBe('draft');
    expect(await sentInLastDay(db)).toBe(0);
  });

  it('won’t send an unfinished email, an empty list or the same email twice', async () => {
    const empty = await saveDraft(db, origin, null, { subject: 'Only a subject' });
    await people(1);
    await expect(startSending(db, empty.id)).rejects.toThrow('Write a message first');
    const half = await saveDraft(db, origin, null, { subject: 'S', body: 'B', button_text: 'Shop' });
    await expect(startSending(db, half.id)).rejects.toThrow('button needs a link');
    await db.prepare('DELETE FROM subscribers').run();
    const d = await draft();
    await expect(startSending(db, d.id)).rejects.toThrow('Nobody is on your email list');
    await people(2);
    expect((await startSending(db, d.id)).total_count).toBe(2);
    await expect(startSending(db, d.id)).rejects.toThrow('already sent');
    await expect(saveDraft(db, origin, d.id, { subject: 'Changed' })).rejects.toThrow('already sent');
    await expect(deleteDraft(db, store.PHOTOS, d.id)).rejects.toThrow('already sent');
  });

  it('sends in chunks up to the daily cap, then the rest on later days, each person once', async () => {
    await people(60);
    const d = await draft();
    const started = await startSending(db, d.id);
    expect(started).toMatchObject({ status: 'sending', total_count: 60, sent_count: 0, left_count: 60 });
    const api = resend();

    const day1 = await sendDue(env('40'), db, s, api.fetcher, 0);
    expect(day1).toEqual({ sent: 40, failed: 0, left: 20, stopped: '' });
    expect(api.calls.map((c) => [c.path, c.mails.length])).toEqual([['/emails/batch', BATCH_SIZE], ['/emails/batch', 15]]);
    expect(new Set(api.calls.map((c) => c.key)).size).toBe(2);
    const first = api.calls[0].mails[0];
    const token = (await subscriberByEmail(db, first.to[0]))!.token;
    expect(first).toMatchObject({ from: 'Three Times a Lady <hello@shop.example>', subject: 'New fall purses are here', reply_to: 'pam@example.com' });
    expect(first.headers).toEqual({ 'List-Unsubscribe': `<${origin}/unsubscribe/one-click?t=${token}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });
    expect(first.html).toContain(`${origin}/unsubscribe?t=${token}`);
    expect(first.text).toContain(`${origin}/unsubscribe?t=${token}`);
    expect(first.html).toContain('We just got in the prettiest totes.<br>Come see!');

    const mid = await getBlast(db, d.id);
    expect(mid).toMatchObject({ status: 'sending', sent_count: 40, left_count: 20, sent_at: null });
    expect(blastProgress(mid, 40)).toBe('Sent 40 of 60. The rest go out tomorrow (your free plan sends up to 100 a day).');

    expect(await sendDue(env('40'), db, s, api.fetcher, 0)).toEqual({ sent: 0, failed: 0, left: 20, stopped: '' });
    expect(api.calls).toHaveLength(2);

    await db.prepare("UPDATE blast_sends SET sent_at = datetime('now', '-25 hours') WHERE status = 'sent'").run();
    const gone = api.delivered();
    const waiting = (await db.prepare("SELECT email, token FROM subscribers WHERE email NOT IN (SELECT email FROM subscribers WHERE id IN (SELECT subscriber_id FROM blast_sends WHERE status = 'sent')) LIMIT 1").first<{ email: string; token: string }>())!;
    await unsubscribe(db, waiting.token);

    const day2 = await sendDue(env('40'), db, s, api.fetcher, 0);
    expect(day2).toEqual({ sent: 19, failed: 0, left: 0, stopped: '' });
    const all = api.delivered();
    expect(all).toHaveLength(59);
    expect(new Set(all).size).toBe(59);
    expect(all).not.toContain(waiting.email);
    expect(gone).toHaveLength(40);
    const done = await getBlast(db, d.id);
    expect(done).toMatchObject({ status: 'sent', sent_count: 59, failed_count: 0, left_count: 0 });
    expect(done.sent_at).not.toBeNull();
    expect(blastProgress(done, 40)).toBe('Sent to 59 people.');
    expect(await sendDue(env('40'), db, s, api.fetcher, 0)).toEqual({ sent: 0, failed: 0, left: 0, stopped: '' });
    expect(api.calls).toHaveLength(3);
  });

  it('shares one day’s cap across two emails, oldest first', async () => {
    await people(30);
    const a = await draft('First');
    const b = await draft('Second');
    await startSending(db, a.id);
    await startSending(db, b.id);
    const api = resend();
    expect(await sendDue(env('45'), db, s, api.fetcher, 0)).toMatchObject({ sent: 45, left: 15 });
    expect(await getBlast(db, a.id)).toMatchObject({ status: 'sent', sent_count: 30 });
    expect(await getBlast(db, b.id)).toMatchObject({ status: 'sending', sent_count: 15, left_count: 15 });
    expect((await listBlasts(db)).map((x) => x.subject)).toEqual(['Second', 'First']);
  });

  it('pauses and keeps everyone queued when the email service says slow down, then finishes later', async () => {
    await people(30);
    const d = await draft();
    await startSending(db, d.id);
    let limited = true;
    const api = resend(() => (limited && api.calls.length > 1 ? Response.json({ name: 'daily_quota_exceeded', message: 'You have reached your daily email sending quota.' }, { status: 429 }) : null));
    const stopped = await sendDue(env(), db, s, api.fetcher, 0);
    expect(stopped).toMatchObject({ sent: 25, failed: 0, left: 5 });
    expect(stopped.stopped).toContain('daily email sending quota');
    const paused = await getBlast(db, d.id);
    expect(paused).toMatchObject({ status: 'sending', sent_count: 25, left_count: 5 });
    expect(blastProgress(paused, 80)).toContain('Sending is paused');
    expect((await db.prepare("SELECT COUNT(*) AS n FROM blast_sends WHERE status = 'sending'").first<{ n: number }>())!.n).toBe(0);
    limited = false;
    expect(await sendDue(env(), db, s, api.fetcher, 0)).toEqual({ sent: 5, failed: 0, left: 0, stopped: '' });
    expect(await getBlast(db, d.id)).toMatchObject({ status: 'sent', sent_count: 30, last_error: '' });
  });

  it('when one address is refused, sends the others one by one and counts the bad one', async () => {
    await people(4);
    const d = await draft();
    await startSending(db, d.id);
    const api = resend((call) => {
      if (call.path === '/emails/batch') return Response.json({ name: 'validation_error', message: 'Invalid `to` field.' }, { status: 422 });
      return call.mails[0].to[0] === 'p2@example.com' ? Response.json({ name: 'validation_error', message: 'Invalid `to` field.' }, { status: 422 }) : null;
    });
    expect(await sendDue(env(), db, s, api.fetcher, 0)).toEqual({ sent: 3, failed: 1, left: 0, stopped: '' });
    expect(api.calls.map((c) => c.path)).toEqual(['/emails/batch', '/emails', '/emails', '/emails', '/emails']);
    const done = await getBlast(db, d.id);
    expect(done).toMatchObject({ status: 'sent', sent_count: 3, failed_count: 1 });
    expect(blastProgress(done, 80)).toBe('Sent to 3 people. 1 couldn’t be delivered.');
    const bad = await db.prepare("SELECT error FROM blast_sends WHERE status = 'failed'").first<{ error: string }>();
    expect(bad!.error).toContain('Invalid');
  });

  it('picks a stuck chunk back up after a crash', async () => {
    await people(3);
    const d = await draft();
    await startSending(db, d.id);
    await db.prepare("UPDATE blast_sends SET status = 'sending', claimed_at = datetime('now', '-20 minutes')").run();
    const api = resend();
    expect(await sendDue(env(), db, s, api.fetcher, 0)).toEqual({ sent: 3, failed: 0, left: 0, stopped: '' });
  });
});

describe('Muse and the email list', () => {
  it('lists the newest sign-ups with the count and says whether sending is connected', async () => {
    await people(3, 'muse');
    const listed = await tool('list_subscribers', { limit: 2 });
    expect(listed.subscribed).toBe(3);
    expect(listed.newest).toHaveLength(2);
    expect(listed.newest[0]).toMatchObject({ email: 'muse2@example.com', first_name: null, where: 'website' });
    expect(listed.sending).toContain('Not connected yet');
    expect(listed.manage).toBe(`${origin}/admin/emails`);
    expect((await tool('list_subscribers', {}, { RESEND_API_KEY: 're_test_key', ORDER_EMAIL_FROM: 'hello@shop.example' })).sending).toBe('Connected. Up to 80 emails go out a day.');
  });

  it('drafts an email but never sends it', async () => {
    await people(2, 'muse');
    const made = await tool('draft_email_blast', { subject: 'Holiday sale', message: 'Hi friends,\n\n20% off all totes this week.', button_text: 'Shop the sale', button_link: '/' }, { RESEND_API_KEY: 're_test_key', ORDER_EMAIL_FROM: 'hello@shop.example' });
    expect(made).toMatchObject({ subject: 'Holiday sale', status: 'draft', would_go_to: 2, button: { text: 'Shop the sale', link: `${origin}/` } });
    expect(made.next).toContain(`/admin/emails?draft=${made.draft_id}`);
    expect(await getBlast(db, made.draft_id)).toMatchObject({ status: 'draft', made_by: 'muse', total_count: 0 });
    expect((await db.prepare('SELECT COUNT(*) AS n FROM blast_sends').first<{ n: number }>())!.n).toBe(0);
    const again = await tool('draft_email_blast', { subject: 'Holiday sale!', message: 'Shorter.', draft_id: made.draft_id });
    expect(again).toMatchObject({ draft_id: made.draft_id, subject: 'Holiday sale!', button: null });
    const hers = await draft();
    expect((await tool('draft_email_blast', { subject: 'Mine now', message: 'Nope.', draft_id: hers.id })).error).toContain('she wrote herself');
    expect((await tool('draft_email_blast', { subject: 'Half a button', message: 'Hi.', button_text: 'Shop' })).error).toContain('button needs a link');
    expect((await listBlasts(db)).filter((b) => b.status !== 'draft')).toEqual([]);
    expect(CHANGE_GUIDE.some((g) => g.do.startsWith('draft_email_blast'))).toBe(true);
    expect(CHANGE_GUIDE.some((g) => g.do.startsWith('list_subscribers'))).toBe(true);
  });
});
