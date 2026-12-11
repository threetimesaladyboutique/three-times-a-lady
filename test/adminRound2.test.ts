import { describe, expect, it } from 'vitest';
import { actions as storeActions } from '../src/routes/admin/store/+page.server';
import { load as changesLoad } from '../src/routes/admin/changes/+page.server';
import type { PlainChange } from '$lib/server/admin/changeWords';
import { db, store } from './helpers';

const owner = { db, owner: true } as unknown as App.Locals;
type Act = (e: unknown) => Promise<unknown>;
const run = (act: unknown, fields: [string, string][]) => {
  const body = new FormData();
  for (const [k, v] of fields) body.append(k, v);
  return (act as Act)({ locals: owner, request: new Request('https://shop.example/admin/store', { method: 'POST', body }), platform: { env: store }, params: {}, url: new URL('https://shop.example/admin/store') }) as Promise<Record<string, unknown>>;
};
const changes = async () => ((await (changesLoad as unknown as Act)({ locals: owner })) as { changes: PlainChange[] }).changes;

describe('Recent changes names gift card, tax and shipping settings', () => {
  it('says what changed for gift cards instead of “Phone, address and links”', async () => {
    await run(storeActions.gift, [['gift_cards_on', 'on'], ['gift_card_text', 'A sweet little gift.']]);
    await run(storeActions.gift, [['gift_card_text', 'A sweet little gift.']]);
    const [off, on] = await changes();
    expect(off.changed).toEqual(['Gift cards are no longer for sale on your website']);
    expect(on.changed).toEqual(expect.arrayContaining(['Words on your gift card page changed']));
    expect(JSON.stringify([off, on])).not.toMatch(/Phone, address and links|gift_card/);
  });

  it('says what changed for sales tax, the shipping price and free shipping', async () => {
    const pickup: [string, string][] = [['pickup_on', 'on'], ['shipping_price', '9.95'], ['free_shipping_over', '150'], ['collect_sales_tax', 'on'], ['taxes', 'We charge Arkansas sales tax.']];
    await run(storeActions.pickup, pickup);
    const [first] = await changes();
    expect(first.changed).toEqual(expect.arrayContaining(['Shipping price: none → $9.95', 'Free shipping when the order is at least: none → $150', 'Sales tax note changed']));
    await run(storeActions.pickup, [['pickup_on', 'on'], ['shipping_price', '12'], ['taxes', 'We charge Arkansas sales tax.']]);
    const [second] = await changes();
    expect(second.changed).toEqual(expect.arrayContaining(['Shipping price: $9.95 → $12', 'Free shipping when the order is at least: $150 → none']));
    expect(second.changed.some((l) => /^Sales tax turned (on|off)$/.test(l))).toBe(true);
    expect(JSON.stringify([first, second])).not.toMatch(/Pickup instructions changed|Return policy changed|shipping_price|collect_sales_tax/);
  });
});
