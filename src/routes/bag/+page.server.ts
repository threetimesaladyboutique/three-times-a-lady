import { redirect, type Cookies } from '@sveltejs/kit';
import { BAG_COOKIE, bagKey, bagLines, fitsCookie, serializeBag, setQuantity, subtotal, type Bag } from '$lib/server/bag';
import { byIds } from '$lib/server/catalog';
import { settleBag } from '../bagOrder.server';
import type { Actions, PageServerLoad } from './$types';

function saveBag(cookies: Cookies, bag: Bag): void {
  cookies.set(BAG_COOKIE, serializeBag(bag), { path: '/', httpOnly: true, sameSite: 'lax', maxAge: 60 * 60 * 24 * 30 });
}

export const load: PageServerLoad = async ({ locals, cookies, url }) => {
  await settleBag(locals, cookies);
  const { lines, notes, bag } = await bagLines(locals.db, locals.bag, locals.settings);
  if (serializeBag(bag) !== serializeBag(locals.bag)) saveBag(cookies, bag);
  const full = url.searchParams.has('full') ? ['Your bag is full, so we couldn’t add that one. Check out with what’s here first, or take something out to make room.'] : [];
  return { lines, notes: [...full, ...notes], subtotal: subtotal(lines) };
};

export const actions: Actions = {
  add: async ({ request, locals, cookies }) => {
    const form = await request.formData();
    const id = Number(form.get('product_id'));
    if (!Number.isInteger(id) || id <= 0) redirect(303, '/bag');
    const [product] = await byIds(locals.db, [id]);
    const asked = String(form.get('color') ?? '').trim().toLowerCase();
    const color = product?.colors.find((c) => c.toLowerCase() === asked) ?? '';
    if (product && product.status === 'live' && !product.sold_out && product.colors.length > 0 && !color) redirect(303, `/p/${product.slug}?pick=color`);
    const key = bagKey(id, color);
    const next = setQuantity(locals.bag, key, (locals.bag.get(key) ?? 0) + 1, locals.settings);
    if (!fitsCookie(next)) redirect(303, '/bag?full=1');
    saveBag(cookies, next);
    redirect(303, '/bag');
  },
  update: async ({ request, locals, cookies }) => {
    const form = await request.formData();
    const key = String(form.get('key') ?? '');
    const qty = Number(form.get('qty'));
    if (locals.bag.has(key) && Number.isFinite(qty)) {
      saveBag(cookies, setQuantity(locals.bag, key, qty, locals.settings));
    }
    redirect(303, '/bag');
  },
};
