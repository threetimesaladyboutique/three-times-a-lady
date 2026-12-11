import { fail } from '@sveltejs/kit';
import { blastProgress, emailLook, people } from '$lib/emailBlast';
import { readUploads } from '$lib/server/admin/purseForm';
import { publicOrigin } from '$lib/server/mcp/env';
import { addBlastPhoto, deleteDraft, getBlast, listBlasts, removeBlastPhoto, saveDraft, sendDue, sendTest, startSending, type SendReport } from '$lib/server/owner/blasts';
import { OwnerProblem } from '$lib/server/owner/purses';
import { ownerOnly } from '$lib/server/owner/sessions';
import { listSubscribers, ownerAdd, ownerPutBack, ownerRemove, subscriberCount } from '$lib/server/owner/subscribers';
import { dailyCap, NOT_CONNECTED, sendingOff } from '$lib/server/resend';
import type { Actions, PageServerLoad } from './$types';

const SHOWN = 50;

export const load: PageServerLoad = async ({ locals, url, platform }) => {
  const env = platform!.env;
  const origin = publicOrigin(env);
  const q = (url.searchParams.get('q') ?? '').trim().slice(0, 60);
  const cap = dailyCap(env);
  const [count, subscribers, blasts, purses] = await Promise.all([
    subscriberCount(locals.db),
    listSubscribers(locals.db, q, SHOWN),
    listBlasts(locals.db, 60),
    locals.db.prepare("SELECT name, slug FROM products WHERE status = 'live' ORDER BY position, id LIMIT 200").all<{ name: string; slug: string }>(),
  ]);
  const drafts = blasts.filter((b) => b.status === 'draft');
  const asked = Number(url.searchParams.get('draft'));
  const draft = drafts.find((b) => b.id === asked) ?? drafts[0] ?? null;
  return {
    q,
    count,
    shown: SHOWN,
    subscribers: subscribers.map(({ id, email, name, created_at, source }) => ({ id, email, name, created_at, source })),
    connected: sendingOff(env, locals.settings) === null,
    notConnected: NOT_CONNECTED,
    cap,
    origin,
    look: emailLook(locals.settings, origin),
    testTo: locals.settings.store.notify_emails[0] ?? '',
    draft,
    otherDrafts: drafts.filter((b) => b.id !== draft?.id).map((b) => ({ id: b.id, subject: b.subject, made_by: b.made_by, updated_at: b.updated_at })),
    past: blasts.filter((b) => b.status !== 'draft').map((b) => ({ id: b.id, subject: b.subject, status: b.status, started_at: b.started_at, sent_at: b.sent_at, paused: b.status === 'sending' && b.last_error !== '', left: b.left_count, progress: blastProgress(b, cap) })),
    purses: purses.results.map((p) => ({ name: p.name, link: `${origin}/p/${p.slug}` })),
  };
};

function said(report: SendReport, total: number, cap: number): string {
  if (report.left === 0) return `Sent to ${people(report.sent)}.${report.failed ? ` ${report.failed} couldn’t be delivered.` : ''}`;
  if (report.stopped) return `Sent ${report.sent} of ${total} so far. Sending is paused, and the store tries again by itself every half hour.`;
  return blastProgress({ status: 'sending', total_count: total, sent_count: total - report.left - report.failed, failed_count: report.failed, left_count: report.left, last_error: '' }, cap);
}

const problem = (e: unknown, extra: Record<string, unknown> = {}) => {
  if (e instanceof OwnerProblem) return fail(422, { problem: e.message, ...extra });
  throw e;
};

export const actions: Actions = {
  add: async ({ locals, request }) => {
    ownerOnly(locals);
    const form = await request.formData();
    try {
      const { subscriber, already } = await ownerAdd(locals.db, form.get('email'), form.get('name'));
      return { done: already ? `${subscriber.email} is already on your list.` : `Added ${subscriber.email} to your list.`, added: !already };
    } catch (e) {
      return problem(e);
    }
  },
  remove: async ({ locals, request }) => {
    ownerOnly(locals);
    const form = await request.formData();
    try {
      const gone = await ownerRemove(locals.db, Number(form.get('id')));
      return { done: `Took ${gone.email} off your list.`, undo: { action: '?/putBack', fields: { id: String(gone.id) } } };
    } catch (e) {
      return problem(e);
    }
  },
  putBack: async ({ locals, request }) => {
    ownerOnly(locals);
    const form = await request.formData();
    try {
      const back = await ownerPutBack(locals.db, Number(form.get('id')));
      return { done: `${back.email} is back on your list.` };
    } catch (e) {
      return problem(e);
    }
  },
  fresh: async ({ locals, platform }) => {
    ownerOnly(locals);
    const draft = await saveDraft(locals.db, publicOrigin(platform!.env), null, {});
    return { done: 'Started a new email.', draft: draft.id };
  },
  discard: async ({ locals, request, platform }) => {
    ownerOnly(locals);
    const form = await request.formData();
    try {
      await deleteDraft(locals.db, platform!.env.PHOTOS, Number(form.get('id')));
      return { done: 'Draft thrown away.' };
    } catch (e) {
      return problem(e);
    }
  },
  keepSending: async ({ locals, platform }) => {
    ownerOnly(locals);
    const env = platform!.env;
    if (sendingOff(env, locals.settings)) return fail(422, { problem: NOT_CONNECTED });
    const report = await sendDue(env, locals.db, locals.settings);
    if (report.sent === 0 && report.left > 0 && !report.stopped) return { done: `Today’s emails have all gone out (up to ${dailyCap(env)} a day). The rest go out by themselves.` };
    if (report.sent === 0 && report.stopped) return fail(503, { problem: 'The emails couldn’t go out just now. The store tries again by itself every half hour.' });
    return { done: report.left === 0 ? `Sent ${report.sent} more. Everyone has it now.` : `Sent ${report.sent} more. ${report.left} still to go.` };
  },
  write: async ({ locals, request, platform }) => {
    ownerOnly(locals);
    const env = platform!.env;
    const origin = publicOrigin(env);
    const form = await request.formData();
    const then = String(form.get('then') ?? 'save');
    const typedId = Number(form.get('id'));
    let id = Number.isInteger(typedId) && typedId > 0 ? typedId : null;
    try {
      const uploads = await readUploads(form);
      const draft = await saveDraft(locals.db, origin, id, { subject: form.get('subject') ?? '', body: form.get('body') ?? '', button_text: form.get('button_text') ?? '', button_url: form.get('button_url') ?? '' });
      id = draft.id;
      if (uploads.problems.length) return fail(422, { problems: uploads.problems, draft: id });
      for (const picture of uploads.pictures) await addBlastPhoto(locals.db, env.PHOTOS, id, picture);
      const removeKey = String(form.get('remove_photo') ?? '');
      if (removeKey) {
        await removeBlastPhoto(locals.db, env.PHOTOS, id, removeKey);
        return { done: 'Photo removed.', draft: id };
      }
      if (then === 'test') {
        const to = await sendTest(env, locals.db, locals.settings, id, form.get('test_to'));
        return { done: `Test sent to ${to}. Check your inbox (and your spam folder).`, draft: id };
      }
      if (then === 'send') {
        if (sendingOff(env, locals.settings)) return fail(422, { problem: NOT_CONNECTED, draft: id });
        const started = await startSending(locals.db, id);
        const report = await sendDue(env, locals.db, locals.settings);
        const now = await getBlast(locals.db, id);
        return { done: said({ ...report, sent: now.sent_count, failed: now.failed_count, left: now.left_count }, started.total_count, dailyCap(env)), sentBlast: id };
      }
      const n = uploads.pictures.length;
      return { done: n ? (n === 1 ? 'Photo added.' : `${n} photos added.`) : 'Draft saved.', draft: id };
    } catch (e) {
      return problem(e, { draft: id });
    }
  },
};
