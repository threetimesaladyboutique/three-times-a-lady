import { describe, expect, it } from 'vitest';
import { load } from '../src/routes/p/[slug]/+page.server';
import { db, makePurse } from './helpers';

const visit = async (slug: string, search = '') => {
  const url = new URL(`https://shop.example/p/${slug}${search}`);
  return (load as unknown as (e: unknown) => Promise<unknown>)({ locals: { db }, params: { slug }, url });
};

describe('old purse addresses', () => {
  it('send a shared link to the purse’s new address', async () => {
    const id = await makePurse({ name: 'Renamed Crossbody' });
    const { slug } = (await db.prepare('SELECT slug FROM products WHERE id = ?').bind(id).first<{ slug: string }>())!;
    await db.prepare('INSERT INTO old_slugs (slug, product_id) VALUES (?, ?)').bind('old-name-here', id).run();
    await expect(visit('old-name-here', '?pick=color')).rejects.toMatchObject({ status: 301, location: `/p/${slug}?pick=color` });
    await expect(visit('never-was-a-purse')).rejects.toMatchObject({ status: 404 });
  });
});
