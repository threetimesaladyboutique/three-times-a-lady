import { describe, expect, it, vi } from 'vitest';
import { bagLines, parseBag } from '$lib/server/bag';
import { createOrder, markPaid, moveOrder, ownerOrders, type Order } from '$lib/server/orders';
import { sendMorningEmail, type OrderMail } from '$lib/server/orderEmail';
import { morningEmail, todayList, todaySummary, waitingText } from '$lib/server/today';
import { db, makePurse, settings } from './helpers';

const now = new Date('2026-11-25T13:00:00Z');
const shopper = { customer_name: 'Dana Smith', email: 'dana@example.com', phone: '870-555-0100', customer_note: '' };
const store = () => {
  const s = settings();
  return { ...s, store: { ...s.store, name: 'Three Times a Lady Boutique', notify_emails: ['pam@example.com'], order_email_from: 'orders@pamsbags.com' } };
};

function order(number: string, status: Order['status'], stamps: Partial<Record<'created_at' | 'paid_at' | 'ordered_at' | 'ready_at', string>>, quantity = 1): Order & { ordered_at?: string; ready_at?: string } {
  return {
    id: 1, number, access_key: 'k', status, customer_name: `Customer ${number}`, email: 'c@example.com', phone: '870-555-0101', customer_note: '',
    subtotal_cents: 4500 * quantity, total_cents: 4500 * quantity, payment_driver: 'square', is_test: false, created_at: '2026-11-01 10:00:00',
    paid_at: null, cancel_reason: null, payment_reference: null, provider_order_id: null, provider_pay_url: null, provider_link_id: null, refunded_cents: 0, ship: false, shipping_cents: 0, ship_address: '', tracking: '', tax_cents: 0, tax_rate: 0, tax_how: '', kind: 'goods', gift_card_cents: 0,
    items: [{ name: 'Blush Crossbody', photo_key: null, unit_price_cents: 4500, quantity, line_total_cents: 4500 * quantity }],
    ...stamps,
  };
}

describe("today's to-do list", () => {
  const orders = [
    order('A1', 'paid', { paid_at: '2026-11-24 20:00:00' }),
    order('A2', 'paid', { paid_at: '2026-11-20 09:00:00' }, 2),
    order('A3', 'ordered', { paid_at: '2026-11-10 09:00:00', ordered_at: '2026-11-12 09:00:00' }),
    order('A4', 'ready', { ready_at: '2026-11-25 12:00:00' }),
  ];

  it('groups open orders by what she does next, oldest first, counting days from that step', () => {
    const t = todayList(orders, now);
    expect(t.to_order.map((o) => [o.number, o.days])).toEqual([['A2', 5], ['A1', 1]]);
    expect(t.to_order[0]).toMatchObject({ customer: 'Customer A2', items: 'Blush Crossbody × 2', total: '$90.00' });
    expect(t.on_the_way.map((o) => [o.number, o.days])).toEqual([['A3', 13]]);
    expect(t.ready_for_pickup.map((o) => [o.number, o.days])).toEqual([['A4', 0]]);
    expect(t.summary).toBe('2 to order from your supplier, 1 on the way, 1 ready for pickup.');
  });

  it('counts calendar days in the store time zone, not 24-hour spans', () => {
    const at7am = new Date('2026-11-25T13:00:00Z');
    const days = (paid_at: string) => todayList([order('D1', 'paid', { paid_at })], at7am).to_order[0].days;
    expect(days('2026-11-25 12:30:00')).toBe(0);
    expect(days('2026-11-25 04:00:00')).toBe(1);
    expect(days('2026-11-24 06:00:00')).toBe(1);
    expect(days('2026-11-24 05:59:00')).toBe(2);
  });

  it('falls back to the order date when a step has no stamp', () => {
    expect(todayList([order('B1', 'ordered', {})], now).on_the_way[0].days).toBe(24);
  });

  it('says plainly when there is nothing to do', () => {
    expect(todaySummary({ to_order: [], on_the_way: [], ready_for_pickup: [] })).toBe('Nothing to do today.');
    expect(waitingText('to_order', 0)).toBe('paid today');
    expect(waitingText('on_the_way', 1)).toBe('ordered yesterday');
    expect(waitingText('ready_for_pickup', 4)).toBe('ready 4 days ago');
  });

  it('writes a morning email with one section per step and a link to the store manager', () => {
    const mail = morningEmail(store(), todayList(orders, now), 'https://shop.example')!;
    expect(mail.subject).toBe('Today at Three Times a Lady Boutique: 2 to order from your supplier, 1 on the way, 1 ready for pickup');
    expect(mail.text).toContain('ORDER FROM YOUR SUPPLIER (2)\n- A2 · Customer A2 · Blush Crossbody × 2 · $90.00 · paid 5 days ago');
    expect(mail.text).toContain('ON THE WAY (1)\n- A3');
    expect(mail.text).toContain('https://shop.example/admin');
    expect(morningEmail(store(), todayList([], now), 'https://shop.example')).toBeNull();
  });
});

describe('the morning email', () => {
  function mailer() {
    const sent: OrderMail[] = [];
    return { sent, EMAIL: { send: vi.fn(async (m: OrderMail) => (sent.push(m), { messageId: 'm1' })) } };
  }

  it('sends nothing on a quiet day', async () => {
    const m = mailer();
    expect(await sendMorningEmail({ EMAIL: m.EMAIL, PUBLIC_URL: 'https://shop.example' }, store(), todayList([], now))).toBe('no morning email: nothing to do');
    expect(m.EMAIL.send).not.toHaveBeenCalled();
  });

  it('stays off when order emails are off', async () => {
    const off = await sendMorningEmail({ PUBLIC_URL: 'https://shop.example' }, store(), todayList([order('C1', 'paid', {})], now));
    expect(off).toMatch(/^no morning email: /);
  });

  it('sends the real open orders to her new-order addresses', async () => {
    const tote = await makePurse({ name: 'Camel Tote', price_cents: 5800 });
    const { lines } = await bagLines(db, parseBag(`${tote}:1`), settings());
    const first = await createOrder(db, settings(), lines, shopper, 'square', false);
    const second = await createOrder(db, settings(), lines, { ...shopper, customer_name: 'Jo Lee' }, 'square', false);
    await markPaid(db, first, 'sq-1');
    await markPaid(db, second, 'sq-2');
    await moveOrder(db, second.number, 'ordered');
    const t = todayList(await ownerOrders(db, 'open', 200), new Date());
    expect(t.to_order.map((o) => o.number)).toContain(first.number);
    expect(t.on_the_way.map((o) => o.number)).toContain(second.number);
    const m = mailer();
    expect(await sendMorningEmail({ EMAIL: m.EMAIL, PUBLIC_URL: 'https://shop.example/admin' }, store(), t)).toBe('morning email sent');
    expect(m.sent[0]).toMatchObject({ to: ['pam@example.com'], from: 'orders@pamsbags.com' });
    expect(m.sent[0].text).toContain(`${second.number} · Jo Lee · Camel Tote · $58.00 · ordered today`);
  });
});
