import { afterEach, describe, expect, it, vi } from 'vitest';
import { bagKey, bagLines, parseBag, serializeBag } from '$lib/server/bag';
import { bySlug, stylesOnShelf } from '$lib/server/catalog';
import { cancelUnpaid, createOrder } from '$lib/server/orders';
import { changePurse, cleanColors, createPurse } from '$lib/server/owner/purses';
import { changeSettings, describeEditable } from '$lib/server/owner/settings';
import { loadSettings } from '$lib/server/settings';
import { createPaymentLink } from '$lib/server/square';
import { db, makePurse, settings, store } from './helpers';

const shopper = { customer_name: 'Dana Smith', email: 'dana@example.com', phone: '870-555-0100', customer_note: '' };

afterEach(async () => {
  vi.restoreAllMocks();
  await db.prepare("DELETE FROM settings WHERE key IN ('store', 'policies')").run();
});

describe('color choices', () => {
  it('keeps a tidy list of colors and refuses ones that are too long', () => {
    expect(cleanColors([' Black ', 'tan', 'Black', '', 'Hot pink, glitter', 'a|b:c'])).toEqual(['Black', 'tan', 'Hot pink', 'glitter', 'a b c']);
    expect(() => cleanColors(['x'.repeat(31)])).toThrow('too long for a color');
    expect(() => cleanColors(Array.from({ length: 21 }, (_, i) => `Color ${i}`))).toThrow('up to 20 colors');
  });

  it('saves colors when a purse is added and changed', async () => {
    const added = await createPurse(db, { name: 'Pebbled Bucket Bag', price: 64, colors: ['Black', 'Tan'] });
    expect(added.colors).toEqual(['Black', 'Tan']);
    expect((await changePurse(db, added.id, { colors: ['Pink'] })).colors).toEqual(['Pink']);
    expect((await changePurse(db, added.id, { colors: [] })).colors).toEqual([]);
  });

  it('reads color lines from the bag cookie, one line per color', () => {
    const bag = parseBag('12|Black:1,12|Tan:2,15:1,9|bad,:1,9|:1');
    expect([...bag]).toEqual([
      ['12|Black', 1],
      ['12|Tan', 2],
      ['15', 1],
    ]);
    expect(serializeBag(bag)).toBe('12|Black:1,12|Tan:2,15:1');
  });

  it('keeps only colors the purse comes in, and asks for a color when none was picked', async () => {
    const bucket = await makePurse({ name: 'Bucket Bag', colors: ['Black', 'Tan'] });
    const plain = await makePurse({ name: 'Plain Tote' });
    const { lines, notes, bag } = await bagLines(db, parseBag(`${bucket}|black:1,${bucket}|Tan:2,${bucket}|Green:1,${bucket}:1,${plain}|Red:1`), settings());
    expect(lines.map((l) => [l.product.name, l.color, l.qty])).toEqual([
      ['Bucket Bag', 'Black', 1],
      ['Bucket Bag', 'Tan', 2],
      ['Plain Tote', '', 1],
    ]);
    expect(notes).toEqual(["Bucket Bag doesn't come in Green anymore, so we took it out of your bag. Pick another color on its page.", 'Pick a color for Bucket Bag on its page, then add it again.']);
    expect([...bag.keys()]).toEqual([bagKey(bucket, 'Black'), bagKey(bucket, 'Tan'), String(plain)]);
  });

  it('puts the color on the order, the Square checkout, and back in the bag if paying stops', async () => {
    const bucket = await makePurse({ name: 'Bucket Bag', price_cents: 6400, colors: ['Black', 'Tan'] });
    const { lines } = await bagLines(db, parseBag(`${bucket}|Tan:1`), settings());
    const order = await createOrder(db, settings(), lines, shopper, 'test', true);
    expect(order.items.map((i) => i.name)).toEqual(['Bucket Bag (Tan)']);
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ payment_link: { url: 'https://square.link/u/x', order_id: 'SQ1' } }));
    const sq = { ...store, SQUARE_ACCESS_TOKEN: 't', SQUARE_LOCATION_ID: 'LOC1', SQUARE_WEBHOOK_SIGNATURE_KEY: 'k', SQUARE_ENVIRONMENT: 'sandbox' };
    await createPaymentLink(sq, order, 'https://example.com/order');
    const sent = JSON.parse(String(fetch.mock.calls[0][1]?.body));
    expect(sent.order.line_items[0]).toMatchObject({ name: 'Bucket Bag (Tan)', quantity: '1', base_price_money: { amount: 6400, currency: 'USD' } });
    expect([...(await cancelUnpaid(db, order, 'stopped'))!]).toEqual([[`${bucket}|Tan`, 1]]);
  });

  it('shows colors on the product', async () => {
    const id = await makePurse({ name: 'Color Clutch', colors: ['Gold'] });
    const row = await db.prepare('SELECT slug FROM products WHERE id = ?').bind(id).first<{ slug: string }>();
    expect((await bySlug(db, row!.slug))?.colors).toEqual(['Gold']);
  });
});

describe('the Shop the Store menu', () => {
  it('lists each style that has something on the site, in her order', async () => {
    const jewelry = await db.prepare("INSERT INTO categories (parent_id, name, slug, sort) VALUES (1, 'Jewelry', 'jewelry-menu', 90) RETURNING id").first<{ id: number }>();
    await db.prepare("INSERT INTO categories (parent_id, name, slug, sort) VALUES (1, 'Shoes', 'shoes-menu', 91)").run();
    await makePurse({ name: 'Pearl Earrings', category_id: jewelry!.id });
    const menu = (await stylesOnShelf(db)).map((s) => s.slug);
    expect(menu).toContain('jewelry-menu');
    expect(menu).not.toContain('shoes-menu');
  });
});

describe('gift cards and the tax note', () => {
  it('saves a Square gift card link and words, and refuses a link that is not https', async () => {
    expect((await loadSettings(db)).store.gift_card_url).toBe('');
    await expect(changeSettings(db, 'store', { gift_card_url: 'squareup.com/gift' })).rejects.toThrow('https://');
    await changeSettings(db, 'store', { gift_card_url: 'https://squareup.com/gift/ABC/order', gift_card_text: 'Send her some sparkle.' });
    const s = await loadSettings(db);
    expect(s.store.gift_card_url).toBe('https://squareup.com/gift/ABC/order');
    expect((describeEditable(s).store as Record<string, unknown>).gift_card_text).toBe('Send her some sparkle.');
  });

  it('keeps her sales tax note with the policies', async () => {
    await changeSettings(db, 'policies', { taxes: 'Arkansas sales tax is added at checkout.' });
    const s = await loadSettings(db);
    expect(s.policies.taxes).toBe('Arkansas sales tax is added at checkout.');
    expect(s.policies.returns).toBe('');
  });
});

describe('one-of-a-kind items with colors', () => {
  it('lets a shop that is not made to order sell only one of an item, whatever the colors', async () => {
    const bag = await makePurse({ name: 'Only One Bag', colors: ['Black', 'Tan'] });
    const { lines, notes } = await bagLines(db, parseBag(`${bag}|Black:1,${bag}|Tan:1`), settings({ made_to_order: false }));
    expect(lines.map((l) => [l.color, l.qty])).toEqual([['Black', 1]]);
    expect(notes).toEqual(['Only 1 of Only One Bag can be ordered, so we took the extra out of your bag.']);
  });

  it('caps a made-to-order item at 10 across its colors', async () => {
    const bag = await makePurse({ name: 'Many Colors Bag', colors: ['Black', 'Tan'] });
    const { lines } = await bagLines(db, parseBag(`${bag}|Black:7,${bag}|Tan:7`), settings({ made_to_order: true }));
    expect(lines.map((l) => [l.color, l.qty])).toEqual([
      ['Black', 7],
      ['Tan', 3],
    ]);
  });
});
