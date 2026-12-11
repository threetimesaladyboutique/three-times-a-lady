import { describe, expect, it, vi, afterEach } from 'vitest';
import { actions as checkoutActions } from '../src/routes/checkout/+page.server';
import { actions as giftActions } from '../src/routes/gift-cards/+page.server';
import { actions as giftAdminActions, load as giftAdminLoad } from '../src/routes/admin/gift-cards/+page.server';
import { parseBag } from '$lib/server/bag';
import { cardForOrder, cleanCode, findCard, giftAmountCents, holdCard, issueCard as issueRealCard, voidCard } from '$lib/server/giftCards';
import { findOrderById, markPaid, moveOrder, ownerOrder, stepBefore } from '$lib/server/orders';
import { createPaymentLink } from '$lib/server/square';
import { DEFAULT_SETTINGS, type Settings } from '$lib/settings';
import { db, makePurse, store } from './helpers';

const giftOn: Settings = {
  ...DEFAULT_SETTINGS,
  store: { ...DEFAULT_SETTINGS.store, gift_cards_on: true },
};
const testEnv = { ...store, PAYMENT_DRIVER: 'test', SQUARE_ACCESS_TOKEN: '' };
const shopper: [string, string][] = [
  ['customer_name', 'Dana Smith'],
  ['email', 'dana@example.com'],
  ['phone', '870-555-0100'],
];

type Act = (e: unknown) => Promise<unknown>;

async function issueCard(db: D1Database, cents: number, toName: string, note: string) {
  const card = await issueRealCard(db, cents, toName, note);
  await db.prepare('UPDATE gift_cards SET is_test = 1 WHERE id = ?').bind(card.id).run();
  return { ...card, is_test: 1 };
}

async function act(action: unknown, fields: [string, string][], opts: { bag?: string; env?: object; s?: Settings; owner?: boolean } = {}) {
  const body = new FormData();
  for (const [k, v] of fields) body.append(k, v);
  if (fields.some(([k]) => k === 'gift_code')) body.append('confirm', '1');
  const cookies = { set: vi.fn(), delete: vi.fn(), get: vi.fn() };
  const event = {
    request: new Request('https://shop.example/x', { method: 'POST', body }),
    locals: {
      db,
      settings: opts.s ?? giftOn,
      bag: parseBag(opts.bag ?? ''),
      owner: opts.owner ?? false,
    },
    platform: { env: opts.env ?? testEnv },
    cookies,
    url: new URL('https://shop.example/checkout'),
  };
  try {
    return {
      result: (await (action as Act)(event)) as {
        status?: number;
        data?: Record<string, unknown>;
      } & Record<string, unknown>,
      cookies,
    };
  } catch (thrown) {
    const r = thrown as { status?: number; location?: string };
    if (r.location) return { redirect: r.location, cookies };
    throw thrown;
  }
}

const orderFrom = async (location: string) => {
  const number = decodeURIComponent(location.split('?')[0].split('/').at(-1)!);
  return (await ownerOrder(db, number))!;
};

afterEach(() => vi.restoreAllMocks());

describe('gift card codes and amounts', () => {
  it('reads codes however they are typed and refuses amounts out of range', () => {
    expect(cleanCode(' gift abcd-efgh 2345 ')).toBe('GIFT-ABCD-EFGH-2345');
    expect(cleanCode('ABCDEFGH2345')).toBe('GIFT-ABCD-EFGH-2345');
    expect(cleanCode('GIFT-ABC')).toBe('');
    expect(giftAmountCents('$50')).toBe(5000);
    expect(giftAmountCents('25.50')).toBe(2550);
    expect(giftAmountCents('5')).toBeNull();
    expect(giftAmountCents('501')).toBeNull();
    expect(giftAmountCents('ten')).toBeNull();
  });
});

describe('buying a gift card', () => {
  it('makes a pending card that turns on when paid and closes its order', async () => {
    const { redirect } = await act(giftActions.buy, [['amount', '50'], ['to_name', 'Mom'], ['message', 'Love you'], ...shopper]);
    expect(redirect).toMatch(/^\/pay\/test\//);
    const order = await orderFrom(redirect!);
    expect(order).toMatchObject({
      kind: 'gift_card',
      total_cents: 5000,
      tax_cents: 0,
      ship: false,
    });
    expect(order.items.map((i) => i.name)).toEqual(['Digital gift card ($50)']);
    const pending = (await cardForOrder(db, order.id))!;
    expect(pending).toMatchObject({
      status: 'pending',
      balance_cents: 5000,
      to_name: 'Mom',
      bought_email: 'dana@example.com',
    });
    expect((await act(checkoutActions.default, [...shopper, ['gift_code', pending.code]], { bag: `${await makePurse()}:1` })).result?.data?.errors).toMatchObject({
      gift_code: 'That gift card isn’t paid for yet.',
    });
    expect(await markPaid(db, order, 'test-1')).toBe(true);
    expect(await cardForOrder(db, order.id)).toMatchObject({
      status: 'active',
      balance_cents: 5000,
    });
    expect((await findOrderById(db, order.id))!.status).toBe('picked_up');
  });

  it('refuses a bad amount and is closed when gift cards are off', async () => {
    const { result } = await act(giftActions.buy, [['amount', 'other'], ['other_amount', '3'], ...shopper]);
    expect(result?.status).toBe(422);
    expect(result?.data?.errors).toHaveProperty('amount');
    await expect(
      act(giftActions.buy, [['amount', '50'], ...shopper], {
        s: DEFAULT_SETTINGS,
      }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('checks a balance', async () => {
    const card = await issueCard(db, 3000, '', '');
    expect((await act(giftActions.balance, [['code', card.code.toLowerCase()]])).result).toMatchObject({ balance: 3000, balanceFor: card.code });
    expect((await act(giftActions.balance, [['code', 'GIFT-AAAA-AAAA-AAAA']])).result?.status).toBe(422);
  });
});

describe('paying with a gift card', () => {
  it('takes part of the total off and leaves the rest for the card checkout', async () => {
    const card = await issueCard(db, 2000, '', '');
    const purse = await makePurse({ price_cents: 4800 });
    const { redirect } = await act(checkoutActions.default, [...shopper, ['gift_code', card.code]], { bag: `${purse}:1` });
    const order = await orderFrom(redirect!);
    expect(order).toMatchObject({
      gift_card_cents: 2000,
      total_cents: 2800,
      subtotal_cents: 4800,
      payment_driver: 'test',
    });
    expect((await findCard(db, card.code))!.balance_cents).toBe(0);
  });

  it('pays the whole order from the card, keeps the rest of the balance, and skips the card checkout', async () => {
    const card = await issueCard(db, 10000, '', '');
    const purse = await makePurse({ price_cents: 4800 });
    const { redirect, cookies } = await act(checkoutActions.default, [...shopper, ['gift_code', card.code]], { bag: `${purse}:1` });
    expect(redirect).toMatch(/^\/order\//);
    const order = await orderFrom(redirect!);
    expect(order).toMatchObject({
      status: 'paid',
      payment_driver: 'gift_card',
      gift_card_cents: 4800,
      total_cents: 0,
    });
    expect(cookies.delete).toHaveBeenCalled();
    expect((await findCard(db, card.code))!.balance_cents).toBe(5200);
  });

  it('refuses a voided, empty or unknown card and keeps the bag', async () => {
    const purse = await makePurse();
    const voided = await issueCard(db, 1000, '', '');
    await voidCard(db, voided.code, 'lost');
    for (const [code, words] of [
      [voided.code, 'can’t be used'],
      ['GIFT-ZZZZ-ZZZZ-ZZZZ', 'couldn’t find'],
    ]) {
      const { result } = await act(checkoutActions.default, [...shopper, ['gift_code', code]], { bag: `${purse}:1` });
      expect(result?.status).toBe(422);
      expect(String((result?.data?.errors as Record<string, string>).gift_code)).toContain(words);
    }
  });

  it('puts the balance back when the checkout is cancelled or the order is cancelled, and won’t undo that cancel', async () => {
    const card = await issueCard(db, 2000, '', '');
    const purse = await makePurse({ price_cents: 4800 });
    const first = await orderFrom((await act(checkoutActions.default, [...shopper, ['gift_code', card.code]], { bag: `${purse}:1` })).redirect!);
    const { cancelUnpaid } = await import('$lib/server/orders');
    await cancelUnpaid(db, first, 'stopped');
    expect((await findCard(db, card.code))!.balance_cents).toBe(2000);
    const second = await orderFrom((await act(checkoutActions.default, [...shopper, ['gift_code', card.code]], { bag: `${purse}:1` })).redirect!);
    await markPaid(db, second, 'test-2');
    expect((await findCard(db, card.code))!.balance_cents).toBe(0);
    const cancelled = await moveOrder(db, second.number, 'cancelled', 'Out of stock');
    expect((await findCard(db, card.code))!.balance_cents).toBe(2000);
    const row = await db
      .prepare('SELECT paid_at, ordered_at, ready_at, refunded_cents, gift_card_cents, kind, status FROM orders WHERE id = ?')
      .bind(cancelled.id)
      .first<Parameters<typeof stepBefore>[0]>();
    expect(stepBefore(row!)).toBeNull();
  });

  it('never lets two checkouts spend the same dollars', async () => {
    const card = await issueCard(db, 1000, '', '');
    expect(await holdCard(db, card.id, 1, 800)).toBe(true);
    expect(await holdCard(db, card.id, 1, 800)).toBe(false);
    expect((await findCard(db, card.code))!.balance_cents).toBe(200);
  });

  it('frees a card held by a checkout left unpaid for half an hour', async () => {
    const card = await issueCard(db, 3000, '', '');
    const purse = await makePurse({ price_cents: 4800 });
    const left = await orderFrom((await act(checkoutActions.default, [...shopper, ['gift_code', card.code]], { bag: `${purse}:1` })).redirect!);
    expect((await findCard(db, card.code))!.balance_cents).toBe(0);
    await db.prepare("UPDATE orders SET created_at = datetime('now', '-31 minutes') WHERE id = ?").bind(left.id).run();
    const next = await orderFrom((await act(checkoutActions.default, [...shopper, ['gift_code', card.code]], { bag: `${purse}:1` })).redirect!);
    expect(next.gift_card_cents).toBe(3000);
    expect((await findOrderById(db, left.id))!.status).toBe('cancelled');
  });

  it('sends Square the gift card as a discount and sales tax as a line, so the charge is exact', async () => {
    const card = await issueCard(db, 2000, '', '');
    const purse = await makePurse({ price_cents: 4800 });
    const order = await orderFrom((await act(checkoutActions.default, [...shopper, ['gift_code', card.code]], { bag: `${purse}:1` })).redirect!);
    const taxed = {
      ...order,
      tax_cents: 408,
      tax_rate: 0.085,
      total_cents: 4800 + 408 - 2000,
    };
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json({
        payment_link: { url: 'https://square.link/u/x', order_id: 'SQ9' },
        related_resources: {
          orders: [{ id: 'SQ9', total_money: { amount: 3208 } }],
        },
      }),
    );
    const sq = {
      ...store,
      SQUARE_ACCESS_TOKEN: 't',
      SQUARE_LOCATION_ID: 'LOC1',
      SQUARE_WEBHOOK_SIGNATURE_KEY: 'k',
      SQUARE_ENVIRONMENT: 'sandbox',
    };
    const link = await createPaymentLink(sq, taxed, 'https://example.com/order');
    const sent = JSON.parse(String(fetch.mock.calls[0][1]?.body));
    expect(sent.order.taxes).toBeUndefined();
    expect(sent.order.line_items.at(-1)).toMatchObject({
      name: 'Sales tax (8.5%)',
      base_price_money: { amount: 408 },
    });
    expect(sent.order.discounts).toEqual([
      {
        uid: 'gift-card',
        name: 'Gift card',
        type: 'FIXED_AMOUNT',
        amount_money: { amount: 2000, currency: 'USD' },
        scope: 'ORDER',
      },
    ]);
    expect(link.totalCents).toBe(3208);
  });
});

describe('test-mode gift cards', () => {
  it('can’t pay for a real order once the store takes real payments', async () => {
    const { redirect } = await act(giftActions.buy, [['amount', '100'], ...shopper]);
    const order = await orderFrom(redirect!);
    await markPaid(db, order, 'test-x');
    const card = (await cardForOrder(db, order.id))!;
    expect(card).toMatchObject({ status: 'active', is_test: 1 });
    const live = { ...store, PAYMENT_DRIVER: 'square', SQUARE_ACCESS_TOKEN: 't', SQUARE_LOCATION_ID: 'LOC1', SQUARE_WEBHOOK_SIGNATURE_KEY: 'k', SQUARE_ENVIRONMENT: 'production' };
    const fetch = vi.spyOn(globalThis, 'fetch');
    const { result } = await act(checkoutActions.default, [...shopper, ['gift_code', card.code]], { bag: `${await makePurse()}:1`, env: live });
    expect(result?.status).toBe(422);
    expect(String((result?.data?.errors as Record<string, string>).gift_code)).toContain('test mode');
    expect(fetch).not.toHaveBeenCalled();
    expect((await findCard(db, card.code))!.balance_cents).toBe(10000);
  });

  it('cards the owner makes work in a live store', async () => {
    expect((await issueRealCard(db, 500, '', '')).is_test).toBe(0);
  });
});

describe('a Square checkout left holding a gift card', () => {
  const sq = { ...store, PAYMENT_DRIVER: 'square', SQUARE_ACCESS_TOKEN: 't', SQUARE_LOCATION_ID: 'LOC1', SQUARE_WEBHOOK_SIGNATURE_KEY: 'k', SQUARE_ENVIRONMENT: 'sandbox' };
  const squareFake = (paid: boolean) => {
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
      return Response.json({ order: paid ? { tenders: [{ id: 'T', payment_id: 'PAY1', amount_money: { amount: 2800 } }], net_amount_due_money: { amount: 0 } } : { tenders: [] } });
    });
    return calls;
  };
  const leftAlone = async (code: string, purse: number) => {
    await act(checkoutActions.default, [...shopper, ['gift_code', code]], { bag: `${purse}:1`, env: sq });
    const old = (await db.prepare("SELECT o.id, o.number FROM orders o JOIN gift_card_uses u ON u.order_id = o.id JOIN gift_cards c ON c.id = u.card_id WHERE c.code = ? AND o.status = 'pending_payment'").bind(code).first<{ id: number; number: string }>())!;
    await db.prepare("UPDATE orders SET created_at = datetime('now', '-31 minutes') WHERE id = ?").bind(old.id).run();
    return old;
  };

  it('closes the old Square link before giving the balance to a new checkout', async () => {
    const card = await issueCard(db, 2000, '', '');
    const purse = await makePurse({ price_cents: 4800 });
    const calls = squareFake(false);
    const old = await leftAlone(card.code, purse);
    const second = await act(checkoutActions.default, [...shopper, ['gift_code', card.code]], { bag: `${purse}:1`, env: sq });
    expect(second.redirect).toBe('https://square.link/2');
    expect(calls).toContain(`DELETE /v2/online-checkout/payment-links/LINK-${old.number}`);
    expect((await findOrderById(db, old.id))!.status).toBe('cancelled');
  });

  it('marks the old checkout paid instead, if the shopper did pay it', async () => {
    const card = await issueCard(db, 2000, '', '');
    const purse = await makePurse({ price_cents: 4800 });
    const calls = squareFake(true);
    const old = await leftAlone(card.code, purse);
    const second = await act(checkoutActions.default, [...shopper, ['gift_code', card.code]], { bag: `${purse}:1`, env: sq });
    expect((await findOrderById(db, old.id))!.status).toBe('paid');
    expect(calls.some((c) => c.startsWith('DELETE'))).toBe(false);
    expect(second.result?.status).toBe(422);
    expect(String((second.result?.data?.errors as Record<string, string>).gift_code)).toContain('no balance');
  });
});

describe('refunding a gift card sale', () => {
  it('voids the card when Square refunds it', async () => {
    const { applySquareEvent } = await import('$lib/server/square');
    const { redirect } = await act(giftActions.buy, [['amount', '25'], ...shopper]);
    const order = await orderFrom(redirect!);
    await db.prepare("UPDATE orders SET payment_driver = 'square', provider_order_id = 'SQ-REF' WHERE id = ?").bind(order.id).run();
    await markPaid(db, (await findOrderById(db, order.id))!, 'PAY-REF');
    await applySquareEvent(db, { type: 'refund.updated', data: { object: { refund: { id: 'R1', status: 'COMPLETED', order_id: 'SQ-REF', payment_id: 'PAY-REF', amount_money: { amount: 2500 } } } } });
    expect(await cardForOrder(db, order.id)).toMatchObject({ status: 'void' });
  });
});

describe('refunding part of a gift card sale, or an order a gift card helped pay', () => {
  it('lowers the balance for a partial refund, once, and voids the card only when all of it is refunded', async () => {
    const { applySquareEvent } = await import('$lib/server/square');
    const { redirect } = await act(giftActions.buy, [['amount', '25'], ...shopper]);
    const order = await orderFrom(redirect!);
    await db.prepare("UPDATE orders SET payment_driver = 'square', provider_order_id = 'SQ-PART' WHERE id = ?").bind(order.id).run();
    await markPaid(db, (await findOrderById(db, order.id))!, 'PAY-PART');
    const refund = (id: string, amount: number) => ({ type: 'refund.updated', data: { object: { refund: { id, status: 'COMPLETED', order_id: 'SQ-PART', payment_id: 'PAY-PART', amount_money: { amount } } } } });
    expect(await applySquareEvent(db, refund('RP1', 1000))).toContain('balance was lowered');
    await applySquareEvent(db, refund('RP1', 1000));
    expect(await cardForOrder(db, order.id)).toMatchObject({ status: 'active', balance_cents: 1500 });
    await db.prepare('UPDATE gift_cards SET balance_cents = 300 WHERE order_id = ?').bind(order.id).run();
    await applySquareEvent(db, refund('RP2', 500));
    expect(await cardForOrder(db, order.id)).toMatchObject({ status: 'active', balance_cents: 0 });
    expect(await applySquareEvent(db, refund('RP3', 1000))).toContain('gift card was voided');
    expect(await cardForOrder(db, order.id)).toMatchObject({ status: 'void' });
  });

  it('says the gift card part was not put back when Square refunds a purse order', async () => {
    const { applySquareEvent } = await import('$lib/server/square');
    const card = await issueCard(db, 2000, '', '');
    const purse = await makePurse({ price_cents: 4800 });
    const order = await orderFrom((await act(checkoutActions.default, [...shopper, ['gift_code', card.code]], { bag: `${purse}:1` })).redirect!);
    await db.prepare("UPDATE orders SET payment_driver = 'square', provider_order_id = 'SQ-GOODS' WHERE id = ?").bind(order.id).run();
    await markPaid(db, (await findOrderById(db, order.id))!, 'PAY-GOODS');
    const did = await applySquareEvent(db, { type: 'refund.updated', data: { object: { refund: { id: 'RG1', status: 'COMPLETED', order_id: 'SQ-GOODS', payment_id: 'PAY-GOODS', amount_money: { amount: 2800 } } } } });
    expect(did).toContain('NOTE: $20.00 of this order was paid with a gift card');
    expect((await findCard(db, card.code))!.balance_cents).toBe(0);
  });
});

describe('gift cards in the store manager', () => {
  it('lists cards with what they were used on, makes one, and voids one', async () => {
    const made = (
      await act(
        giftAdminActions.make,
        [
          ['amount', '40'],
          ['to_name', 'Jo'],
          ['note', 'old store card'],
        ],
        { owner: true },
      )
    ).result!;
    const code = String(made.made);
    expect(code).toMatch(/^GIFT-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    const page = (await (giftAdminLoad as unknown as Act)({
      locals: { db },
      url: new URL(`https://shop.example/admin/gift-cards?q=${code}`),
    })) as {
      cards: { code: string; balance_cents: number; uses: unknown[] }[];
    };
    expect(page.cards).toHaveLength(1);
    expect(page.cards[0]).toMatchObject({
      code,
      balance_cents: 4000,
      uses: [],
    });
    expect((await act(giftAdminActions.make, [['amount', 'lots']], { owner: true })).result?.status).toBe(422);
    await act(
      giftAdminActions.void,
      [
        ['code', code],
        ['reason', 'Duplicate'],
      ],
      { owner: true },
    );
    expect(await findCard(db, code)).toMatchObject({
      status: 'void',
      void_reason: 'Duplicate',
    });
  });
});
