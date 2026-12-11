import { afterEach, describe, expect, it, vi } from 'vitest';
import { bagLines, parseBag } from '$lib/server/bag';
import { cardForOrder, GiftCardProblem, holdCard, issueCard, pendingCardFor, voidCard } from '$lib/server/giftCards';
import { createGiftCardOrder, createOrder, findOrderById, markPaid, moveOrder, OrderChanged, setPaymentLink } from '$lib/server/orders';
import { newOrderEmail, tellOwnerAboutOrder, type OrderMail } from '$lib/server/orderEmail';
import { cleanColors } from '$lib/server/owner/purses';
import { ALREADY_PAID, applySquareEvent, cancelOrderAndLink, wasAlreadyPaid } from '$lib/server/square';
import { db, makePurse, settings, store } from './helpers';

const shopper = { customer_name: 'Dana Smith', email: 'dana@example.com', phone: '870-555-0100', customer_note: '' };
const sq = { ...store, PAYMENT_DRIVER: '', SQUARE_ACCESS_TOKEN: 'sandbox-token-0123456789', SQUARE_LOCATION_ID: 'LOC1', SQUARE_WEBHOOK_SIGNATURE_KEY: 'sig-key', SQUARE_ENVIRONMENT: 'sandbox' };
const who = { bought_by: 'Dana Smith', bought_email: 'dana@example.com', to_name: 'Aunt June', message: 'Happy birthday!' };
const withEmails = () => {
  const s = settings();
  return { ...s, store: { ...s.store, name: 'Three Times a Lady Boutique', notify_emails: ['pam@example.com'], order_email_from: 'orders@shop.example' } };
};

async function purseOrder(driver = 'square', giftCents = 0) {
  const tote = await makePurse({ name: 'Camel Tote', price_cents: 5800 });
  const { lines } = await bagLines(db, parseBag(`${tote}:1`), settings());
  return createOrder(db, settings(), lines, shopper, driver, true, undefined, undefined, giftCents);
}

async function soldGiftCard(providerOrderId: string, cents = 2500) {
  const order = await createGiftCardOrder(db, settings(), cents, shopper, 'square', true);
  await pendingCardFor(db, order.id, cents, true, who);
  await db.prepare('UPDATE orders SET provider_order_id = ? WHERE id = ?').bind(providerOrderId, order.id).run();
  return (await findOrderById(db, order.id))!;
}

function squareSays(orderJson: () => unknown | Promise<unknown>) {
  const calls: string[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const call = `${init?.method ?? 'GET'} ${String(input).replace('https://connect.squareupsandbox.com', '')}`;
    calls.push(call);
    return Response.json(call.startsWith('GET /v2/orders/') ? { order: await orderJson() } : {});
  });
  return calls;
}

afterEach(() => vi.restoreAllMocks());

describe('the owner cancels an order the shopper just paid', () => {
  it('asks Square first, marks it paid instead of cancelling, keeps the payment page and tells the owner', async () => {
    const order = await setPaymentLink(db, await purseOrder(), 'SQ-JUST-1', 'https://square.link/u/j', 0, 'LINK-JUST-1');
    const calls = squareSays(() => ({ tenders: [{ id: 'T1', payment_id: 'PAY-JUST-1', amount_money: { amount: order.total_cents } }], net_amount_due_money: { amount: 0 } }));
    await db.prepare("INSERT INTO settings (key, value) VALUES ('store', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify({ notify_emails: ['owner@example.com'], order_email_from: 'orders@shop.example' })).run();
    const sent: OrderMail[] = [];
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const result = await cancelOrderAndLink({ ...sq, PUBLIC_URL: 'https://shop.example', EMAIL: { send: async (m: OrderMail) => void sent.push(m) } }, db, order.number, '');
    expect(result).toMatchObject({ status: 'paid', payment_reference: 'PAY-JUST-1', was_already_paid: true });
    expect(wasAlreadyPaid(result)).toBe(true);
    expect(ALREADY_PAID).toBe('It was already paid, so it wasn’t cancelled.');
    expect(calls).toEqual(['GET /v2/orders/SQ-JUST-1']);
    expect((await findOrderById(db, order.id))?.status).toBe('paid');
    expect(sent.map((m) => m.subject)).toEqual([expect.stringContaining(`New order ${order.number}`)]);
  });

  it('cancels and closes the payment page when Square says it is unpaid', async () => {
    const order = await setPaymentLink(db, await purseOrder(), 'SQ-JUST-2', 'https://square.link/u/k', 0, 'LINK-JUST-2');
    const calls = squareSays(() => ({ tenders: [], net_amount_due_money: { amount: order.total_cents } }));
    const result = await cancelOrderAndLink(sq, db, order.number, 'Changed her mind');
    expect(result).toMatchObject({ status: 'cancelled', was_already_paid: false });
    expect(wasAlreadyPaid(result)).toBe(false);
    expect(calls).toEqual(['GET /v2/orders/SQ-JUST-2', 'DELETE /v2/online-checkout/payment-links/LINK-JUST-2']);
  });

  it('does not overwrite a payment that lands between the check and the cancel', async () => {
    const order = await setPaymentLink(db, await purseOrder(), 'SQ-JUST-3', 'https://square.link/u/m', 0, 'LINK-JUST-3');
    squareSays(async () => {
      await applySquareEvent(db, { type: 'payment.updated', data: { object: { payment: { id: 'PAY-JUST-3', status: 'COMPLETED', order_id: 'SQ-JUST-3', amount_money: { amount: order.total_cents } } } } });
      return { tenders: [] };
    });
    const result = await cancelOrderAndLink(sq, db, order.number, '');
    expect(result).toMatchObject({ status: 'paid', payment_reference: 'PAY-JUST-3', was_already_paid: true });
    await expect(moveOrder(db, order.number, 'cancelled', '', 'pending_payment')).rejects.toBeInstanceOf(OrderChanged);
    expect((await findOrderById(db, order.id))?.status).toBe('paid');
  });
});

describe('the owner cancels an order a gift card helped pay', () => {
  it('cancels and puts the gift card money back in one batch', async () => {
    const card = await issueCard(db, 5000, 'June', '', true);
    const order = await purseOrder('test', 2000);
    expect(await holdCard(db, card.id, order.id, 2000)).toBe(true);
    await markPaid(db, order, 'test-pay');
    const batch = vi.spyOn(db, 'batch');
    const cancelled = await moveOrder(db, order.number, 'cancelled', 'Out of stock');
    expect(cancelled.status).toBe('cancelled');
    expect(batch).toHaveBeenCalledTimes(1);
    expect(batch.mock.calls[0][0]).toHaveLength(4);
    expect(await db.prepare('SELECT balance_cents, status FROM gift_cards WHERE id = ?').bind(card.id).first()).toEqual({ balance_cents: 5000, status: 'active' });
    expect(await db.prepare('SELECT released_at IS NOT NULL AS released FROM gift_card_uses WHERE order_id = ?').bind(order.id).first()).toEqual({ released: 1 });
  });

  it('leaves the hold and a pending gift card alone when the order is not in the state the caller read', async () => {
    const card = await issueCard(db, 5000, 'June', '', true);
    const order = await purseOrder('test', 2000);
    await holdCard(db, card.id, order.id, 2000);
    await markPaid(db, order, 'test-pay-2');
    await expect(moveOrder(db, order.number, 'cancelled', '', 'pending_payment')).rejects.toThrow('changed while saving');
    expect(await db.prepare('SELECT balance_cents FROM gift_cards WHERE id = ?').bind(card.id).first()).toEqual({ balance_cents: 3000 });
    const sale = await soldGiftCard('SQ-PEND-CXL');
    expect((await moveOrder(db, sale.number, 'cancelled', '')).status).toBe('cancelled');
    expect(await cardForOrder(db, sale.id)).toMatchObject({ status: 'void', void_reason: `Order ${sale.number} was cancelled.` });
  });
});

describe('a partial Square refund of a gift card sale while the card is in use', () => {
  const refund = (id: string, orderId: string, amount: number) => ({ type: 'refund.updated', data: { object: { refund: { id, status: 'COMPLETED', order_id: orderId, amount_money: { amount } } } } });

  it('voids the card when the refund is more than what is left, so a released hold cannot bring the refunded money back', async () => {
    const sale = await soldGiftCard('SQ-HELD-1');
    await markPaid(db, sale, 'PAY-HELD-1');
    const card = (await cardForOrder(db, sale.id))!;
    const using = await purseOrder('test', 2500);
    expect(await holdCard(db, card.id, using.id, 2500)).toBe(true);
    const did = await applySquareEvent(db, refund('RH1', 'SQ-HELD-1', 1000));
    expect(did).toContain('GIFT CARD VOIDED');
    expect(await cardForOrder(db, sale.id)).toMatchObject({ status: 'void', void_reason: expect.stringContaining('Make a new gift card') });
    await moveOrder(db, using.number, 'cancelled', 'Never paid');
    expect(await cardForOrder(db, sale.id)).toMatchObject({ status: 'void' });
    expect((await findOrderById(db, sale.id))?.refunded_cents).toBe(1000);
    expect(await applySquareEvent(db, refund('RH1', 'SQ-HELD-1', 1000))).not.toContain('VOIDED');
  });

  it('still just lowers the balance when the card has enough left to cover the refund', async () => {
    const sale = await soldGiftCard('SQ-HELD-2');
    await markPaid(db, sale, 'PAY-HELD-2');
    const card = (await cardForOrder(db, sale.id))!;
    const using = await purseOrder('test', 1000);
    await holdCard(db, card.id, using.id, 1000);
    expect(await applySquareEvent(db, refund('RH2', 'SQ-HELD-2', 1000))).toContain('balance was lowered');
    expect(await cardForOrder(db, sale.id)).toMatchObject({ status: 'active', balance_cents: 500 });
    await moveOrder(db, using.number, 'cancelled', 'Never paid');
    expect(await cardForOrder(db, sale.id)).toMatchObject({ status: 'active', balance_cents: 1500 });
  });
});

describe('voiding a gift card nobody has paid for yet', () => {
  it('refuses and leaves the card pending so a late payment still turns it on', async () => {
    const sale = await soldGiftCard('SQ-VOID-PEND');
    const card = (await cardForOrder(db, sale.id))!;
    await expect(voidCard(db, card.code, 'oops')).rejects.toThrow(new GiftCardProblem('That gift card hasn’t been paid for yet.'));
    expect((await cardForOrder(db, sale.id))?.status).toBe('pending');
    await markPaid(db, sale, 'PAY-VOID-PEND');
    expect((await cardForOrder(db, sale.id))?.status).toBe('active');
    expect((await voidCard(db, card.code, 'Lost')).status).toBe('void');
  });
});

describe('purse colors typed as one line', () => {
  it('splits on commas and new lines, as the store manager does', () => {
    expect(cleanColors(['Black, Tan'])).toEqual(['Black', 'Tan']);
    expect(cleanColors(['Black,Tan\nHot  Pink', ' tan ', 'Red|Wine'])).toEqual(['Black', 'Tan', 'Hot Pink', 'Red Wine']);
    expect(cleanColors([',', ''])).toEqual([]);
  });
});

describe('the new-order email for a gift card sale', () => {
  it('gives the owner the code, who it is for and how to reach the buyer', async () => {
    const sale = await soldGiftCard('SQ-MAIL-1');
    await markPaid(db, sale, 'PAY-MAIL-1');
    const card = (await cardForOrder(db, sale.id))!;
    const sent: OrderMail[] = [];
    const paid = (await findOrderById(db, sale.id))!;
    expect(await tellOwnerAboutOrder({ DB: db, EMAIL: { send: async (m: OrderMail) => void sent.push(m) }, PUBLIC_URL: 'https://shop.example' } as never, withEmails(), paid)).toBe(`order email for ${sale.number} sent`);
    const text = sent[0].text;
    expect(text).toContain(`GIFT CARD CODE: ${card.code}`);
    expect(text).toContain('For: Aunt June');
    expect(text).toContain('Message: Happy birthday!');
    expect(text).toContain('Bought by: Dana Smith, dana@example.com, 870-555-0100');
    expect(text).toContain('https://shop.example/admin/gift-cards');
  });

  it('never prints the code of a card that is not active, and keeps the old pointer when it has no card', async () => {
    const sale = await soldGiftCard('SQ-MAIL-2');
    const card = (await cardForOrder(db, sale.id))!;
    expect(newOrderEmail(withEmails(), sale, 'https://shop.example', card).text).not.toContain(card.code);
    expect(newOrderEmail(withEmails(), sale, 'https://shop.example').text).toContain('The code is on the Gift cards page');
  });
});
