import { describe, expect, it } from 'vitest';
import { actions as purseActions } from '../src/routes/admin/purses/[id]/+page.server';
import { bagLines, parseBag } from '$lib/server/bag';
import { createOrder } from '$lib/server/orders';
import { changePurse, purse, setPhotoColor } from '$lib/server/owner/purses';
import { recentChanges, undoChange } from '$lib/server/owner/history';
import { photoForColor } from '$lib/photos';
import { db, makePurse, settings, store } from './helpers';

const shopper = { customer_name: 'Dana Smith', email: 'dana@example.com', phone: '870-555-0100', customer_note: '' };

let n = 0;
async function twoPhotoPurse() {
  n++;
  const id = await makePurse({ name: 'Two Tone Tote', colors: ['Black', 'Tan'], photo: `purses/x${n}/black.jpg` });
  const tan = await db.prepare('INSERT INTO photos (product_id, key, width, height, sort) VALUES (?, ?, 800, 1000, 99) RETURNING id').bind(id, `purses/x${n}/tan.jpg`).first<{ id: number }>();
  return { id, tan: tan!.id, n };
}

describe('a photo for each color', () => {
  it('falls back to the cover when no photo has the color', () => {
    const photos = [{ key: 'a', color: '' }, { key: 'b', color: 'Tan' }];
    expect(photoForColor(photos, 'tan')?.key).toBe('b');
    expect(photoForColor(photos, 'Black')?.key).toBe('a');
    expect(photoForColor(photos, '')?.key).toBe('a');
    expect(photoForColor([], 'Tan')).toBeUndefined();
  });

  it('shows an untagged photo, not another color’s, for a color with no photo of its own', () => {
    const photos = [{ key: 'tan', color: 'Tan' }, { key: 'plain', color: '' }, { key: 'red', color: 'Red' }];
    expect(photoForColor(photos, 'Black')?.key).toBe('plain');
    expect(photoForColor(photos, 'red')?.key).toBe('red');
    expect(photoForColor(photos, '')?.key).toBe('tan');
    expect(photoForColor([{ key: 'tan', color: 'Tan' }], 'Black')?.key).toBe('tan');
  });

  it('untags photos of a color that is removed or renamed, and keeps the rest', async () => {
    const { id, tan } = await twoPhotoPurse();
    const cover = (await purse(db, id)).photos[0].id;
    await setPhotoColor(db, cover, 'Black');
    await setPhotoColor(db, tan, 'Tan');
    await changePurse(db, id, { name: 'Two Tone Tote II' });
    expect((await purse(db, id)).photos.map((p) => p.color)).toEqual(['Black', 'Tan']);
    await changePurse(db, id, { colors: ['black', 'Camel'] });
    expect((await purse(db, id)).photos.map((p) => p.color)).toEqual(['Black', '']);
    await changePurse(db, id, { colors: [] });
    expect((await purse(db, id)).photos.map((p) => p.color)).toEqual(['', '']);
  });

  it('only takes one of the purse’s colors, and saves it as the purse spells it', async () => {
    const { id, tan } = await twoPhotoPurse();
    await expect(setPhotoColor(db, tan, 'Pink')).rejects.toThrow('isn\'t one of this purse\'s colors');
    expect(await setPhotoColor(db, tan, 'tan')).toEqual({ product_id: id, color: 'Tan' });
    expect((await purse(db, id)).photos.map((p) => p.color)).toEqual(['', 'Tan']);
  });

  it('puts the color’s photo on the order', async () => {
    const { id, tan, n: k } = await twoPhotoPurse();
    await setPhotoColor(db, tan, 'Tan');
    const { lines } = await bagLines(db, parseBag(`${id}|Tan:1,${id}|Black:1`), settings());
    const order = await createOrder(db, settings(), lines, shopper, 'test', true);
    expect(order.items.map((i) => [i.name, i.photo_key])).toEqual(
      expect.arrayContaining([
        ['Two Tone Tote (Tan)', `purses/x${k}/tan.jpg`],
        ['Two Tone Tote (Black)', `purses/x${k}/black.jpg`],
      ]),
    );
  });

  it('is set in the store manager and can be undone', async () => {
    const { id, tan } = await twoPhotoPurse();
    const body = new FormData();
    body.append('photo_id', String(tan));
    body.append('color', 'Tan');
    const done = (await (purseActions.photoColor as unknown as (e: unknown) => Promise<{ done: string; change_id: number }>)({
      locals: { db, owner: true },
      params: { id: String(id) },
      request: new Request('https://shop.example/admin', { method: 'POST', body }),
      platform: { env: store },
    }));
    expect(done.done).toContain('Tan');
    const [change] = await recentChanges(db, 1);
    await undoChange(db, change.id);
    expect((await purse(db, id)).photos.map((p) => p.color)).toEqual(['', '']);
  });
});
