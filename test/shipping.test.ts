import { afterEach, describe, expect, it, vi } from 'vitest';
import { bagLines, parseBag } from '$lib/server/bag';
import { createOrder, findOrder, shopperStatus, validateShipping } from '$lib/server/orders';
import { changeSettings } from '$lib/server/owner/settings';
import { loadSettings } from '$lib/server/settings';
import { createPaymentLink } from '$lib/server/square';
import { newOrderEmail } from '$lib/server/orderEmail';
import { shippingCents } from '$lib/settings';
import { db, makePurse, settings, store } from './helpers';

const shopper = { customer_name: 'Dana Smith', email: 'dana@example.com', phone: '870-555-0100', customer_note: '' };
const sq = { ...store, PAYMENT_DRIVER: '', SQUARE_ACCESS_TOKEN: 'sandbox-token-0123456789', SQUARE_LOCATION_ID: 'LOC1', SQUARE_WEBHOOK_SIGNATURE_KEY: 'sig-key', SQUARE_ENVIRONMENT: 'sandbox' };

afterEach(async () => {
  vi.restoreAllMocks();
  await db.prepare("DELETE FROM settings WHERE key = 'fulfillment'").run();
});

describe('shipping', () => {
  it('is off until the owner sets a price and turns it on', async () => {
    expect(shippingCents(await loadSettings(db), 5000)).toBeNull();
    await expect(changeSettings(db, 'fulfillment', { shipping_on: true })).rejects.toThrow('Set a shipping price');
    await expect(changeSettings(db, 'fulfillment', { shipping_price: -2 })).rejects.toThrow('shipping_price');
    await changeSettings(db, 'fulfillment', { shipping_on: true, shipping_price: 9.95, free_shipping_over: 150 });
    const s = await loadSettings(db);
    expect(shippingCents(s, 5000)).toBe(995);
    expect(shippingCents(s, 15000)).toBe(0);
    await changeSettings(db, 'fulfillment', { shipping_on: false });
    expect(shippingCents(await loadSettings(db), 5000)).toBeNull();
  });

  it('needs a full US address', () => {
    expect(validateShipping({ ship_line1: '12 Oak St', ship_city: 'Bay', ship_state: 'ar', ship_zip: '72411' })).toMatchObject({ problem: null, address: '12 Oak St\nBay, AR 72411' });
    expect(validateShipping({ ship_line1: '12 Oak St', ship_city: 'Bay', ship_state: 'Arkansas', ship_zip: '72411' }).problem).toMatch(/full shipping address/);
    expect(validateShipping({ ship_line1: '', ship_city: 'Bay', ship_state: 'AR', ship_zip: '72411' }).problem).toMatch(/full shipping address/);
  });

  it('adds the shipping charge to the order, the Square link and the owner email', async () => {
    const tote = await makePurse({ name: 'Camel Tote', price_cents: 5800 });
    const { lines } = await bagLines(db, parseBag(`${tote}:1`), settings());
    const order = await createOrder(db, settings(), lines, shopper, 'square', true, { ship: true, ship_address: '12 Oak St\nBay, AR 72411', shipping_cents: 995 });
    expect(order).toMatchObject({ ship: true, shipping_cents: 995, subtotal_cents: 5800, total_cents: 6795, ship_address: '12 Oak St\nBay, AR 72411' });
    expect((await findOrder(db, order.number, order.access_key))?.ship).toBe(true);
    expect(shopperStatus({ status: 'picked_up', ship: true })).toBe('Shipped');
    expect(shopperStatus({ status: 'picked_up' })).toBe('Picked up');
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ payment_link: { url: 'https://square.link/u/s', order_id: 'SQ-SHIP' } })));
    await createPaymentLink(sq, order, 'https://shop.example/r');
    const items = JSON.parse(String((fetch.mock.calls[0][1] as RequestInit).body)).order.line_items;
    expect(items).toEqual([
      { name: 'Camel Tote', quantity: '1', base_price_money: { amount: 5800, currency: 'USD' } },
      { name: 'Shipping', quantity: '1', base_price_money: { amount: 995, currency: 'USD' } },
    ]);
    expect(newOrderEmail(settings(), order, 'https://shop.example').text).toContain('SHIP TO:\nDana Smith\n12 Oak St\nBay, AR 72411');
  });

  it('keeps pickup orders exactly as before', async () => {
    const tote = await makePurse({ name: 'Camel Tote', price_cents: 5800 });
    const { lines } = await bagLines(db, parseBag(`${tote}:1`), settings());
    const order = await createOrder(db, settings(), lines, shopper, 'test', true);
    expect(order).toMatchObject({ ship: false, shipping_cents: 0, total_cents: 5800, ship_address: '' });
  });
});

describe('pickup toggle', () => {
  afterEach(async () => {
    await db.prepare("DELETE FROM settings WHERE key = 'fulfillment'").run();
  });

  it('can turn pickup off only while shipping is on', async () => {
    const { pickupOffered } = await import('$lib/settings');
    expect(pickupOffered(await loadSettings(db))).toBe(true);
    await expect(changeSettings(db, 'fulfillment', { pickup_on: false })).rejects.toThrow('can’t both be off');
    await changeSettings(db, 'fulfillment', { shipping_on: true, shipping_price: 12, pickup_on: false });
    expect(pickupOffered(await loadSettings(db))).toBe(false);
    await expect(changeSettings(db, 'fulfillment', { shipping_on: false })).rejects.toThrow('can’t both be off');
  });
});
