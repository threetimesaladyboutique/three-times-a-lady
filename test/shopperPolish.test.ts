import { afterEach, describe, expect, it, vi } from 'vitest';
import { actions as checkoutActions } from '../src/routes/checkout/+page.server';
import { BAG_ORDER_COOKIE, emptyBagFor, settleBag } from '../src/routes/bagOrder.server';
import { parseBag, bagLines } from '$lib/server/bag';
import { findCard, holdCard, issueCard } from '$lib/server/giftCards';
import { cancelUnpaid, createOrder, findOrderById, markPaid, ownerOrder, setPaymentLink, validateShipping } from '$lib/server/orders';
import { prettyPhone } from '$lib/phone';
import { DEFAULT_SETTINGS, type Settings } from '$lib/settings';
import { db, makePurse, store } from './helpers';

const giftOn: Settings = { ...DEFAULT_SETTINGS, store: { ...DEFAULT_SETTINGS.store, gift_cards_on: true } };
const testEnv = { ...store, PAYMENT_DRIVER: 'test', SQUARE_ACCESS_TOKEN: '' };
const sandbox = { ...store, PAYMENT_DRIVER: 'square', SQUARE_ACCESS_TOKEN: 't', SQUARE_LOCATION_ID: 'LOC1', SQUARE_WEBHOOK_SIGNATURE_KEY: 'k', SQUARE_ENVIRONMENT: 'sandbox' };
const shopper: [string, string][] = [
  ['customer_name', 'Dana Smith'],
  ['email', 'dana@example.com'],
  ['phone', '870-555-0100'],
];
const dana = { customer_name: 'Dana Smith', email: 'dana@example.com', phone: '870-555-0100', customer_note: '' };

type Answer = { status?: number; data?: Record<string, unknown> } & Record<string, unknown>;

function jar(start: Record<string, string> = {}) {
  const kept = new Map(Object.entries(start));
  return { kept, get: (name: string) => kept.get(name), set: vi.fn((name: string, value: string) => void kept.set(name, value)), delete: vi.fn((name: string) => void kept.delete(name)) };
}

async function checkout(fields: [string, string][], opts: { bag: string; env?: object; s?: Settings }) {
  const body = new FormData();
  for (const [k, v] of fields) body.append(k, v);
  const cookies = jar({ bag: opts.bag });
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

afterEach(() => vi.restoreAllMocks());

describe('a shopper who left the pay page and starts again', () => {
  it('sees the gift card again on the review step, then places the order', async () => {
    const card = await testCard(2000);
    const purse = await makePurse({ price_cents: 4800 });
    const fields: [string, string][] = [...shopper, ['gift_code', card.code]];
    const left = await orderFrom((await checkout([...fields, ['confirm', '1']], { bag: `${purse}:1` })).redirect!);
    expect((await findCard(db, card.code))!.balance_cents).toBe(0);

    const review = await checkout(fields, { bag: `${purse}:1` });
    expect(review.result?.review).toMatchObject({ gift_cents: 2000, due_cents: 2800 });
    expect((await findOrderById(db, left.id))!.status).toBe('cancelled');

    const again = await checkout([...fields, ['confirm', '1'], ['reviewed_due', '2800']], { bag: `${purse}:1` });
    expect(await orderFrom(again.redirect!)).toMatchObject({ status: 'pending_payment', gift_card_cents: 2000, total_cents: 2800 });
  });

  it('keeps the bag until the order is paid, then empties it', async () => {
    const purse = await makePurse({ price_cents: 4800 });
    const { redirect, cookies } = await checkout(shopper, { bag: `${purse}:1` });
    expect(redirect).toMatch(/^\/pay\/test\//);
    expect(cookies.kept.get('bag')).toBe(`${purse}:1`);
    const order = await orderFrom(redirect!);
    expect(cookies.kept.get(BAG_ORDER_COOKIE)).toBe(`${order.number}.${order.access_key}`);

    const waiting = { db, settings: giftOn, bag: parseBag(`${purse}:1`), owner: false };
    await settleBag(waiting, cookies as never);
    expect(waiting.bag.size).toBe(1);
    expect(cookies.kept.has('bag')).toBe(true);

    await markPaid(db, order, 'test-paid');
    const after = { db, settings: giftOn, bag: parseBag(`${purse}:1`), owner: false };
    await settleBag(after, cookies as never);
    expect(after.bag.size).toBe(0);
    expect(cookies.kept.has('bag')).toBe(false);
    expect(cookies.kept.has(BAG_ORDER_COOKIE)).toBe(false);
  });

  it('keeps the bag when the order was cancelled, and leaves another shopper’s bag alone', async () => {
    const purse = await makePurse({ price_cents: 4800 });
    const { redirect, cookies } = await checkout(shopper, { bag: `${purse}:1` });
    const order = await orderFrom(redirect!);
    const other = jar({ bag: `${purse}:2` });
    await markPaid(db, order, 'test-paid');
    expect(emptyBagFor({ db, settings: giftOn, bag: parseBag(`${purse}:2`), owner: false }, other as never, (await findOrderById(db, order.id))!)).toBe(false);
    expect(other.kept.get('bag')).toBe(`${purse}:2`);

    const second = await checkout(shopper, { bag: `${purse}:1` });
    const dropped = await orderFrom(second.redirect!);
    await cancelUnpaid(db, dropped, 'The checkout was not finished.');
    const locals = { db, settings: giftOn, bag: parseBag(`${purse}:1`), owner: false };
    await settleBag(locals, second.cookies as never);
    expect(locals.bag.size).toBe(1);
    expect(second.cookies.kept.has('bag')).toBe(true);
    expect(second.cookies.kept.has(BAG_ORDER_COOKIE)).toBe(false);
    expect(cookies.kept.has('bag')).toBe(true);
  });
});

describe('Place order tapped twice', () => {
  const token = '0f8fad5b-d9cb-469f-a165-70867728950e';

  it('makes one paid order and sends the second tap to it', async () => {
    const card = await testCard(20000);
    const purse = await makePurse({ price_cents: 4800 });
    const fields: [string, string][] = [...shopper, ['gift_code', card.code], ['confirm', '1'], ['reviewed_due', '0'], ['checkout_token', token]];
    const before = await orderCount();
    const first = await checkout(fields, { bag: `${purse}:1` });
    const second = await checkout(fields, { bag: `${purse}:1` });
    expect(first.redirect).toMatch(/^\/order\//);
    expect(second.redirect).toBe(first.redirect);
    expect(await orderCount()).toBe(before + 1);
    expect((await findCard(db, card.code))!.balance_cents).toBe(15200);
    expect(second.cookies.kept.has('bag')).toBe(false);
  });

  it('makes one paid order when both taps arrive together', async () => {
    const card = await testCard(20000);
    const purse = await makePurse({ price_cents: 4800 });
    const together = '1f8fad5b-d9cb-469f-a165-70867728950e';
    const fields: [string, string][] = [...shopper, ['gift_code', card.code], ['confirm', '1'], ['reviewed_due', '0'], ['checkout_token', together]];
    const [a, b] = await Promise.all([checkout(fields, { bag: `${purse}:1` }), checkout(fields, { bag: `${purse}:1` })]);
    const paid = await db.prepare("SELECT COUNT(*) AS n FROM orders WHERE checkout_token = ? AND status = 'paid'").bind(together).first<{ n: number }>();
    expect(paid!.n).toBe(1);
    expect((await findCard(db, card.code))!.balance_cents).toBe(15200);
    expect(a.redirect).toMatch(/^\/order\//);
    expect(b.redirect).toBe(a.redirect);
  });

  it('lets a new order through when the token’s first order is still unpaid or was cancelled', async () => {
    const purse = await makePurse({ price_cents: 4800 });
    const again = '2f8fad5b-d9cb-469f-a165-70867728950e';
    const fields: [string, string][] = [...shopper, ['checkout_token', again]];
    const first = await orderFrom((await checkout(fields, { bag: `${purse}:1` })).redirect!);
    const second = await orderFrom((await checkout(fields, { bag: `${purse}:1` })).redirect!);
    expect(second.id).not.toBe(first.id);
    await markPaid(db, second, 'test-paid');
    const third = await checkout(fields, { bag: `${purse}:1` });
    expect(third.redirect).toMatch(new RegExp(`^/order/${second.number}`));
  });
});

describe('a checkout that is closed while its Square link is being made', () => {
  it('is left alone by the same shopper’s other checkout while it is seconds old', async () => {
    const card = await testCard(3000);
    const purse = await makePurse({ price_cents: 4800 });
    const { lines } = await bagLines(db, parseBag(`${purse}:1`), giftOn);
    const making = await createOrder(db, giftOn, lines, dana, 'square', true, undefined, undefined, 3000);
    await holdCard(db, card.id, making.id, 3000);
    const { result } = await checkout([...shopper, ['gift_code', card.code]], { bag: `${purse}:1` });
    expect(String((result?.data?.errors as Record<string, string>).gift_code)).toContain('no balance');
    expect((await findOrderById(db, making.id))!.status).toBe('pending_payment');

    await db.prepare("UPDATE orders SET created_at = datetime('now', '-1 minute') WHERE id = ?").bind(making.id).run();
    const later = await checkout([...shopper, ['gift_code', card.code]], { bag: `${purse}:1` });
    expect(later.result?.review).toMatchObject({ gift_cents: 3000 });
    expect((await findOrderById(db, making.id))!.status).toBe('cancelled');
  });

  it('says so when the link could not be saved', async () => {
    const purse = await makePurse({ price_cents: 4800 });
    const { lines } = await bagLines(db, parseBag(`${purse}:1`), giftOn);
    const order = await createOrder(db, giftOn, lines, dana, 'square', true);
    expect((await setPaymentLink(db, order, 'SQ-OK', 'https://square.link/ok', 0, 'LINK-OK')).saved).toBe(true);
    await cancelUnpaid(db, order, 'Closed.');
    expect((await setPaymentLink(db, order, 'SQ-LATE', 'https://square.link/late', 0, 'LINK-LATE')).saved).toBe(false);
  });

  it('closes the new Square link and asks the shopper to try again', async () => {
    const calls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const method = init?.method ?? 'GET';
      calls.push(`${method} ${String(input).replace('https://connect.squareupsandbox.com', '')}`);
      if (method === 'POST') {
        const body = JSON.parse(String(init?.body));
        await db.prepare("UPDATE orders SET status = 'cancelled', cancel_reason = 'A newer checkout used the same gift card.' WHERE number = ?").bind(body.order.reference_id).run();
        const due = body.order.line_items.reduce((t: number, i: { base_price_money: { amount: number } }) => t + i.base_price_money.amount, 0);
        return Response.json({ payment_link: { id: `LINK-${body.order.reference_id}`, url: 'https://square.link/gone', order_id: `SQ-${body.order.reference_id}` }, related_resources: { orders: [{ id: `SQ-${body.order.reference_id}`, total_money: { amount: due } }] } });
      }
      return Response.json({});
    });
    const purse = await makePurse({ price_cents: 4800 });
    const { result, redirect, cookies } = await checkout(shopper, { bag: `${purse}:1`, env: sandbox });
    expect(redirect).toBeUndefined();
    expect(result?.status).toBe(502);
    expect(String(result?.data?.payProblem)).toContain('try again');
    expect(calls.some((c) => c.startsWith('DELETE /v2/online-checkout/payment-links/LINK-'))).toBe(true);
    expect(cookies.kept.get('bag')).toBe(`${purse}:1`);
  });
});

describe('small words', () => {
  it('asks for the whole address in plain words', () => {
    expect(validateShipping({ ship_line1: '1 Main St' }).problem).toBe('Please enter your full shipping address: street, city, state and ZIP code.');
  });

  it('shows a phone number the way people write it', () => {
    expect(prettyPhone('5015551234')).toBe('(501) 555-1234');
  });
});
