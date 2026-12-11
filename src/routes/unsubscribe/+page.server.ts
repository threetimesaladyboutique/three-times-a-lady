import { PREVIEW_UNSUBSCRIBE } from '$lib/emailBlast';
import { resubscribe, subscriberByToken, unsubscribe } from '$lib/server/owner/subscribers';
import type { Actions, PageServerLoad } from './$types';

function hide(email: string): string {
  const [name, domain] = email.split('@');
  return `${name.slice(0, 2)}${'•'.repeat(Math.max(name.length - 2, 3))}@${domain}`;
}

export const load: PageServerLoad = async ({ locals, url, setHeaders }) => {
  setHeaders({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' });
  const t = url.searchParams.get('t') ?? '';
  if (t === PREVIEW_UNSUBSCRIBE) return { t, state: 'preview' as const, email: '' };
  const sub = await subscriberByToken(locals.db, t);
  if (!sub) return { t, state: 'unknown' as const, email: '' };
  return { t, state: sub.status === 'subscribed' ? ('ask' as const) : ('stopped' as const), email: hide(sub.email) };
};

export const actions: Actions = {
  stop: async ({ locals, url }) => ({ did: (await unsubscribe(locals.db, url.searchParams.get('t') ?? '')) ? ('stopped' as const) : ('unknown' as const) }),
  back: async ({ locals, url }) => ({ did: (await resubscribe(locals.db, url.searchParams.get('t') ?? '')) ? ('back' as const) : ('unknown' as const) }),
};
