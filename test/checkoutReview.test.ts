import { afterEach, describe, expect, it, vi } from 'vitest';
import zip72401 from '../static/tax/ar/72401.json';
import rates from '../static/tax/ar/rates.json';
import { actions as checkoutActions } from '../src/routes/checkout/+page.server';
import { actions as giftActions } from '../src/routes/gift-cards/+page.server';
import { parseBag } from '$lib/server/bag';
import { cardForOrder, findCard, holdCard, issueCard } from '$lib/server/giftCards';
import { createOrder, findOrderById, markPaid, ownerOrder } from '$lib/server/orders';
import { arkansasRate, storeRate, TaxAddressProblem, type RateTable, type TaxTables, type ZipTable } from '$lib/server/tax/arkansas';
import { cardModeProblem, isTestPayment } from '$lib/server/testPayment';
import { shippedOutsideArkansas, stateCode } from '$lib/usStates';
import { bagLines } from '$lib/server/bag';
import { DEFAULT_SETTINGS, type Settings } from '$lib/settings';
import { db, makePurse, store } from './helpers';

const giftOn: Settings = { ...DEFAULT_SETTINGS, store: { ...DEFAULT_SETTINGS.store, gift_cards_on: true } };
const shipOnly: Settings = { ...giftOn, fulfillment: { ...giftOn.fulfillment, shipping_on: true, shipping_price: 10, pickup_on: false, collect_sales_tax: true } };
const testEnv = { ...store, PAYMENT_DRIVER: 'test', SQUARE_ACCESS_TOKEN: '' };
const sandbox = { ...store, PAYMENT_DRIVER: 'square', SQUARE_ACCESS_TOKEN: 't', SQUARE_LOCATION_ID: 'LOC1', SQUARE_WEBHOOK_SIGNATURE_KEY: 'k', SQUARE_ENVIRONMENT: 'sandbox' };
const live = { ...sandbox, SQUARE_ENVIRONMENT: 'production' };
const shopper: [string, string][] = [
  ['customer_name', 'Dana Smith'],
  ['email', 'dana@example.com'],
  ['phone', '870-555-0100'],
];
const memphis: [string, string][] = [
  ['fulfillment', 'ship'],
  ['ship_line1', '1 Main St'],
  ['ship_city', 'Memphis'],
  ['ship_state', 'TN'],
  ['ship_zip', '38103'],
];
const tables: TaxTables = {
  zip: async (zip) => (zip === '72401' ? (zip72401 as unknown as ZipTable) : null),
  rates: async () => rates as unknown as RateTable,
};

type Answer = { status?: number; data?: Record<string, unknown> } & Record<string, unknown>;

async function checkout(fields: [string, string][], opts: { bag: string; env?: object; s?: Settings }) {
  const body = new FormData();
  for (const [k, v] of fields) body.append(k, v);
  const cookies = { set: vi.fn(), delete: vi.fn(), get: vi.fn() };
  const event = {
    request: new Request('https://shop.example/checkout', { method: 'POST', body }),
    locals: { db, settings: opts.s ?? giftOn, bag: parseBag(opts.bag), owner: false },
    platform: { env: opts.env ?? testEnv },
    cookies,
    url: new URL('https://shop.example/checkout'),
  };
  try {
    return { result: (await (checkoutActions.default as (e: unknown) => Promise<unknown>)(event)) as Answer, cookies };
  } catch (thrown) {
    const r = thrown as { location?: string };
    if (r.location) return { redirect: r.location, cookies };
    throw thrown;
  }
}

async function testCard(cents: number) {
  const card = await issueCard(db, cents, '', '');
  await db.prepare('UPDATE gift_cards SET is_test = 1 WHERE id = ?').bind(card.id).run();
  return card;
}

const orderCount = async () => (await db.prepare('SELECT COUNT(*) AS n FROM orders').first<{ n: number }>())!.n;
const orderFrom = async (location: string) => (await ownerOrder(db, decodeURIComponent(location.split('?')[0].split('/').at(-1)!)))!;
const heldBy = (code: string) =>
  db
    .prepare("SELECT o.id, o.number FROM orders o JOIN gift_card_uses u ON u.order_id = o.id JOIN gift_cards c ON c.id = u.card_id WHERE c.code = ? AND o.status = 'pending_payment' AND u.released_at IS NULL")
    .bind(code)
    .first<{ id: number; number: string }>();

afterEach(() => vi.restoreAllMocks());

describe('checking the numbers before a gift card is used', () => {
  it('shows the breakdown first and takes nothing until the shopper confirms', async () => {
    const card = await testCard(10000);
    const purse = await makePurse({ price_cents: 4800 });
    const before = await orderCount();
    const fields: [string, string][] = [...shopper, ...memphis, ['gift_code', card.code]];
    const first = await checkout(fields, { bag: `${purse}:1`, s: shipOnly });
    expect(first.redirect).toBeUndefined();
    expect(first.result?.review).toMatchObject({ subtotal_cents: 4800, ship: true, shipping_cents: 1000, tax_cents: 0, out_of_state: true, gift_cents: 5800, due_cents: 0, card_left_cents: 4200, changed: false });
    expect(String((first.result?.review as { gift_code: string }).gift_code)).not.toContain(card.code.slice(5, 9));
    expect(await orderCount()).toBe(before);
    expect((await findCard(db, card.code))!.balance_cents).toBe(10000);
    expect(first.cookies.delete).not.toHaveBeenCalled();

    const placed = await checkout([...fields, ['confirm', '1'], ['reviewed_due', '0']], { bag: `${purse}:1`, s: shipOnly });
    expect(placed.redirect).toMatch(/^\/order\//);
    expect(await orderFrom(placed.redirect!)).toMatchObject({ status: 'paid', payment_driver: 'gift_card', gift_card_cents: 5800, total_cents: 0 });
    expect((await findCard(db, card.code))!.balance_cents).toBe(4200);
  });

  it('shows what is left to pay when the card covers part, and ignores amounts the browser posts', async () => {
    const card = await testCard(2000);
    const purse = await makePurse({ price_cents: 4800 });
    const fields: [string, string][] = [...shopper, ['gift_code', card.code]];
    const first = await checkout(fields, { bag: `${purse}:1` });
    expect(first.result?.review).toMatchObject({ gift_cents: 2000, due_cents: 2800, card_left_cents: 0, ship: false });
    const paid = await checkout([...fields, ['confirm', '1'], ['reviewed_due', '2800'], ['gift_cents', '4800'], ['due_cents', '0']], { bag: `${purse}:1` });
    expect(paid.redirect).toMatch(/^\/pay\/test\//);
    expect(await orderFrom(paid.redirect!)).toMatchObject({ status: 'pending_payment', gift_card_cents: 2000, total_cents: 2800 });
  });

  it('asks again when the total is not the one the shopper saw', async () => {
    const card = await testCard(10000);
    const purse = await makePurse({ price_cents: 4800 });
    const fields: [string, string][] = [...shopper, ['gift_code', card.code]];
    await checkout(fields, { bag: `${purse}:1` });
    await db.prepare('UPDATE gift_cards SET balance_cents = 1000 WHERE id = ?').bind(card.id).run();
    const before = await orderCount();
    const again = await checkout([...fields, ['confirm', '1'], ['reviewed_due', '0']], { bag: `${purse}:1` });
    expect(again.result?.review).toMatchObject({ gift_cents: 1000, due_cents: 3800, changed: true });
    expect(await orderCount()).toBe(before);
  });

  it('goes back to the form with what was typed', async () => {
    const purse = await makePurse();
    const { result } = await checkout([...shopper, ['gift_code', 'GIFT-ZZZZ-ZZZZ-ZZZZ'], ['edit', '1']], { bag: `${purse}:1` });
    expect(result).toMatchObject({ review: null, errors: {}, customer: { customer_name: 'Dana Smith', gift_code: 'GIFT-ZZZZ-ZZZZ-ZZZZ' } });
  });

  it('names the address fields to fix', async () => {
    const purse = await makePurse();
    const { result } = await checkout([...shopper, ['fulfillment', 'ship'], ['ship_line1', '1 Main St'], ['ship_city', 'Memphis'], ['ship_state', 'TN'], ['ship_zip', '381']], { bag: `${purse}:1`, s: shipOnly });
    expect(result?.status).toBe(422);
    expect(result?.data?.shipInvalid).toEqual(['ship_zip']);
  });
});

describe('a gift card held by a checkout the shopper left', () => {
  it('comes back at once when the same shopper checks out again', async () => {
    const card = await testCard(2000);
    const purse = await makePurse({ price_cents: 4800 });
    const fields: [string, string][] = [...shopper, ['gift_code', card.code], ['confirm', '1']];
    const first = await orderFrom((await checkout(fields, { bag: `${purse}:1` })).redirect!);
    expect((await findCard(db, card.code))!.balance_cents).toBe(0);
    const second = await orderFrom((await checkout(fields, { bag: `${purse}:1` })).redirect!);
    expect(second.gift_card_cents).toBe(2000);
    expect((await findOrderById(db, first.id))!.status).toBe('cancelled');
    expect((await findCard(db, card.code))!.balance_cents).toBe(0);
  });

  it('stays held when a different shopper tries the card inside half an hour', async () => {
    const card = await testCard(2000);
    const purse = await makePurse({ price_cents: 4800 });
    const first = await orderFrom((await checkout([...shopper, ['gift_code', card.code], ['confirm', '1']], { bag: `${purse}:1` })).redirect!);
    const other: [string, string][] = [['customer_name', 'Lee Jones'], ['email', 'lee@example.com'], ['phone', '870-555-0111'], ['gift_code', card.code], ['confirm', '1']];
    const { result } = await checkout(other, { bag: `${purse}:1` });
    expect(String((result?.data?.errors as Record<string, string>).gift_code)).toContain('no balance');
    expect((await findOrderById(db, first.id))!.status).toBe('pending_payment');
  });

  it('checks Square and closes the link for the same shopper’s earlier Square checkout', async () => {
    const calls: string[] = [];
    let n = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const method = init?.method ?? 'GET';
      calls.push(`${method} ${String(input).replace('https://connect.squareupsandbox.com', '')}`);
      if (method === 'POST') {
        n++;
        const body = JSON.parse(String(init?.body));
        const due = body.order.line_items.reduce((t: number, i: { base_price_money: { amount: number } }) => t + i.base_price_money.amount, 0) - (body.order.discounts?.[0]?.amount_money.amount ?? 0);
        return Response.json({ payment_link: { id: `LINK-${body.order.reference_id}`, url: `https://square.link/${n}`, order_id: `SQ-${body.order.reference_id}` }, related_resources: { orders: [{ id: `SQ-${body.order.reference_id}`, total_money: { amount: due } }] } });
      }
      if (method === 'DELETE') return Response.json({});
      return Response.json({ order: { tenders: [] } });
    });
    const card = await testCard(2000);
    const purse = await makePurse({ price_cents: 4800 });
    const fields: [string, string][] = [...shopper, ['gift_code', card.code], ['confirm', '1']];
    await checkout(fields, { bag: `${purse}:1`, env: sandbox });
    const old = (await heldBy(card.code))!;
    const second = await checkout(fields, { bag: `${purse}:1`, env: sandbox });
    expect(second.redirect).toBe('https://square.link/2');
    expect(calls).toContain(`GET /v2/orders/SQ-${old.number}`);
    expect(calls).toContain(`DELETE /v2/online-checkout/payment-links/LINK-${old.number}`);
    expect((await findOrderById(db, old.id))!.status).toBe('cancelled');
  });

  it('is freed when the old Square checkout never got a payment link', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    const card = await testCard(3000);
    const purse = await makePurse({ price_cents: 4800 });
    const { lines } = await bagLines(db, parseBag(`${purse}:1`), giftOn);
    const stuck = await createOrder(db, giftOn, lines, { customer_name: 'Lee Jones', email: 'lee@example.com', phone: '870-555-0111', customer_note: '' }, 'square', true, undefined, undefined, 3000);
    await holdCard(db, card.id, stuck.id, 3000);
    await db.prepare("UPDATE orders SET created_at = datetime('now', '-31 minutes') WHERE id = ?").bind(stuck.id).run();
    const { result } = await checkout([...shopper, ['gift_code', card.code]], { bag: `${purse}:1` });
    expect(result?.review).toMatchObject({ gift_cents: 3000 });
    expect((await findOrderById(db, stuck.id))!.status).toBe('cancelled');
    expect((await findCard(db, card.code))!.balance_cents).toBe(3000);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('test and real gift cards stay apart', () => {
  it('a real card can’t be spent on a test order, and a test card can’t be spent on a real one', async () => {
    const real = await issueCard(db, 5000, '', '');
    const purse = await makePurse({ price_cents: 4800 });
    for (const env of [testEnv, sandbox]) {
      const { result } = await checkout([...shopper, ['gift_code', real.code], ['confirm', '1']], { bag: `${purse}:1`, env });
      expect(result?.status).toBe(422);
      expect(String((result?.data?.errors as Record<string, string>).gift_code)).toContain('real gift card');
    }
    expect((await findCard(db, real.code))!.balance_cents).toBe(5000);
    expect(cardModeProblem({ is_test: 1 }, false)).toContain('test mode');
    expect(cardModeProblem({ is_test: 1 }, true)).toBeNull();
    expect(cardModeProblem({ is_test: 0 }, false)).toBeNull();
  });

  it('checkout and the gift card page agree on what a test payment is', async () => {
    expect(isTestPayment(testEnv)).toBe(true);
    expect(isTestPayment(sandbox)).toBe(true);
    expect(isTestPayment(live)).toBe(false);
    expect(isTestPayment({ ...live, PAYMENT_DRIVER: 'test' })).toBe(true);
    const body = new FormData();
    for (const [k, v] of [['amount', '50'], ...shopper]) body.append(k, v);
    let location = '';
    try {
      await (giftActions.buy as (e: unknown) => Promise<unknown>)({ request: new Request('https://shop.example/gift-cards', { method: 'POST', body }), locals: { db, settings: giftOn }, platform: { env: { ...live, PAYMENT_DRIVER: 'test' } } });
    } catch (thrown) {
      location = (thrown as { location: string }).location;
    }
    const order = await orderFrom(location);
    await markPaid(db, order, 'test-parity');
    expect((await cardForOrder(db, order.id))!.is_test).toBe(1);
  });
});

describe('sales tax for store pickup', () => {
  const day = '2027-01-15';
  it('reads the store’s state however it is typed', async () => {
    expect(stateCode('Arkansas')).toBe('AR');
    expect(stateCode(' ar ')).toBe('AR');
    expect(stateCode('Ark.')).toBe('AR');
    expect(stateCode('tennessee')).toBe('TN');
    for (const state of ['Arkansas', 'ar', 'AR']) {
      expect(await storeRate(tables, { line1: '2111 Race Street', city: 'Jonesboro', state, zip: '72401' }, day)).toMatchObject({ rate: 0.085, how: 'street' });
    }
  });

  it('uses the ZIP when the store’s state or street can’t be read, instead of failing', async () => {
    await expect(arkansasRate(tables, { line1: '', city: '', state: '', zip: '72401' }, day)).rejects.toBeInstanceOf(TaxAddressProblem);
    const found = await storeRate(tables, { line1: '', city: '', state: '', zip: '72401' }, day);
    expect(found.how).toBe('zip_highest');
    expect(found.rate).toBeGreaterThanOrEqual(0.085);
    await expect(storeRate(tables, { line1: '1 Main', city: 'Jonesboro', state: 'AR', zip: '' }, day)).rejects.toBeInstanceOf(TaxAddressProblem);
  });

  it('charges a pickup order the store’s rate when the store’s state is spelled out', async () => {
    const taxed: Settings = { ...giftOn, store: { ...giftOn.store, address_line1: '2111 Race Street', city: 'Jonesboro', state: 'Arkansas', zip: '72401' }, fulfillment: { ...giftOn.fulfillment, collect_sales_tax: true } };
    const assets = { fetch: async (input: Request | string) => { const path = new URL(typeof input === 'string' ? input : input.url).pathname; return path.endsWith('/rates.json') ? Response.json(rates) : path.endsWith('/72401.json') ? Response.json(zip72401) : new Response('', { status: 404 }); } };
    const purse = await makePurse({ price_cents: 10000 });
    const { redirect } = await checkout(shopper, { bag: `${purse}:1`, s: taxed, env: { ...testEnv, ASSETS: assets } });
    expect(await orderFrom(redirect!)).toMatchObject({ tax_cents: 850, total_cents: 10850 });
  });
});

describe('sales tax line for orders shipped out of state', () => {
  it('shows only for shipped goods with no tax and a state other than Arkansas', () => {
    const order = { ship: true, ship_address: '1 Main St\nMemphis, TN 38103', tax_cents: 0, kind: 'goods' };
    expect(shippedOutsideArkansas(order, true)).toBe(true);
    expect(shippedOutsideArkansas(order, false)).toBe(false);
    expect(shippedOutsideArkansas({ ...order, ship_address: '2111 Race St\nJonesboro, AR 72401' }, true)).toBe(false);
    expect(shippedOutsideArkansas({ ...order, ship: false, ship_address: '' }, true)).toBe(false);
  });
});
