import { error, redirect } from '@sveltejs/kit';
import { bySlug, moreLike } from '$lib/server/catalog';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, params, url }) => {
  const product = await bySlug(locals.db, params.slug);
  if (!product) {
    const moved = await locals.db.prepare('SELECT p.slug FROM old_slugs o JOIN products p ON p.id = o.product_id WHERE o.slug = ?').bind(params.slug).first<{ slug: string }>();
    if (moved && moved.slug !== params.slug) redirect(301, `/p/${encodeURIComponent(moved.slug)}${url.search}`);
  }
  if (!product || product.status !== 'live') error(404, 'That item isn’t here anymore.');
  return { product, more: await moreLike(locals.db, product), url: url.href, pickColor: url.searchParams.get('pick') === 'color' };
};
