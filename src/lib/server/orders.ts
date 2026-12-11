import type { Settings } from '$lib/settings';
import { moneyShort } from '$lib/money';
import { bagKey, lineName, subtotal, type Bag, type BagLine } from './bag';
import { cleanTracking } from '$lib/tracking';
import { photoForColor } from '$lib/photos';
import { activateStatement, releaseStatements } from './giftCards';

import { nextStatuses, type OrderStatus } from '$lib/orderStatus';
export { nextStatuses, type OrderStatus };

export type Order = {
  id: number;
  number: string;
  access_key: string;
  status: OrderStatus;
  customer_name: string;
  email: string;
  phone: string;
  customer_note: string;
  subtotal_cents: number;
  total_cents: number;
  payment_driver: string;
  is_test: boolean;
  created_at: string;
  paid_at: string | null;
  cancel_reason: string | null;
  payment_reference: string | null;
  provider_order_id: string | null;
  provider_pay_url: string | null;
  provider_link_id: string | null;
  refunded_cents: number;
  ship: boolean;
  shipping_cents: number;
  ship_address: string;
  tracking: string;
  tax_cents: number;
  tax_rate: number;
  tax_how: string;
  kind: 'goods' | 'gift_card';
  gift_card_cents: number;
  items: OrderItem[];
};

export type OrderItem = { name: string; photo_key: string | null; unit_price_cents: number; quantity: number; line_total_cents: number };

export type Customer = { customer_name: string; email: string; phone: string; customer_note: string };

export type CustomerErrors = Partial<Record<keyof Customer | 'ship_address' | 'gift_code', string>>;

export type Delivery = { ship: boolean; ship_address: string; shipping_cents: number };

export type SalesTax = { tax_cents: number; tax_rate: number; tax_how: string };

export const NO_TAX: SalesTax = { tax_cents: 0, tax_rate: 0, tax_how: '' };

export type ShipFields = { ship_line1: string; ship_line2: string; ship_city: string; ship_state: string; ship_zip: string };

export function validateShipping(form: Record<string, unknown>): { fields: ShipFields; address: string; problem: string | null } {
  const text = (k: string, max: number) => String(form[k] ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  const fields: ShipFields = {
    ship_line1: text('ship_line1', 120),
    ship_line2: text('ship_line2', 120),
    ship_city: text('ship_city', 80),
    ship_state: text('ship_state', 40).toUpperCase(),
    ship_zip: text('ship_zip', 10),
  };
  const ok = fields.ship_line1.length >= 3 && fields.ship_city.length >= 2 && /^[A-Z]{2}$/.test(fields.ship_state) && /^\d{5}(-\d{4})?$/.test(fields.ship_zip);
  const address = [fields.ship_line1, fields.ship_line2, `${fields.ship_city}, ${fields.ship_state} ${fields.ship_zip}`].filter(Boolean).join('\n');
  return { fields, address, problem: ok ? null : 'Please enter your full shipping address: street, city, state and ZIP code.' };
}

export function validateCustomer(form: Record<string, unknown>): { customer: Customer; errors: CustomerErrors } {
  const text = (k: string, max: number) => String(form[k] ?? '').trim().slice(0, max);
  const customer: Customer = {
    customer_name: text('customer_name', 80),
    email: text('email', 254).toLowerCase(),
    phone: text('phone', 40),
    customer_note: text('customer_note', 1000),
  };
  const errors: CustomerErrors = {};
  if (customer.customer_name.length < 2) errors.customer_name = 'Please enter your name.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(customer.email)) errors.email = 'Please enter an email address like name@example.com.';
  const digits = customer.phone.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) errors.phone = 'Please enter a phone number we can call.';
  return { customer, errors };
}

function randomKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function createOrder(
  db: D1Database,
  s: Settings,
  lines: BagLine[],
  customer: Customer,
  driver: string,
  isTest: boolean,
  delivery: Delivery = { ship: false, ship_address: '', shipping_cents: 0 },
  tax: SalesTax = NO_TAX,
  giftCardCents = 0,
): Promise<Order> {
  if (lines.length === 0) throw new Error('The bag is empty.');
  const items = subtotal(lines);
  const shipping = delivery.ship ? Math.max(0, delivery.shipping_cents) : 0;
  const taxCents = Math.max(0, Math.round(tax.tax_cents));
  const gift = Math.min(Math.max(0, Math.round(giftCardCents)), items + shipping + taxCents);
  const total = items + shipping + taxCents - gift;
  const accessKey = randomKey();
  const created = await db
    .prepare(
      `INSERT INTO orders (access_key, customer_name, email, phone, customer_note, subtotal_cents, total_cents, payment_driver, is_test, ship, shipping_cents, ship_address, tax_cents, tax_rate, tax_how, gift_card_cents)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    )
    .bind(accessKey, customer.customer_name, customer.email, customer.phone, customer.customer_note, items, total, driver, isTest ? 1 : 0, delivery.ship ? 1 : 0, shipping, delivery.ship ? delivery.ship_address : '', taxCents, taxCents > 0 ? tax.tax_rate : 0, taxCents > 0 ? tax.tax_how : '', gift)
    .first<{ id: number }>();
  if (!created) throw new Error('The order could not be saved.');
  const number = `${s.store.order_prefix}${1000 + created.id}`;
  await db.batch([
    db.prepare('UPDATE orders SET number = ? WHERE id = ?').bind(number, created.id),
    ...lines.map((l) =>
      db
        .prepare('INSERT INTO order_items (order_id, product_id, name, color, photo_key, unit_price_cents, quantity, line_total_cents) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(created.id, l.product.id, lineName(l.product.name, l.color), l.color, photoForColor(l.product.photos, l.color)?.key ?? null, l.unit, l.qty, l.line),
    ),
  ]);
  const order = await findOrder(db, number, accessKey);
  if (!order) throw new Error('The order could not be read back.');
  return order;
}

export async function createGiftCardOrder(db: D1Database, s: Settings, amountCents: number, customer: Customer, driver: string, isTest: boolean): Promise<Order> {
  const accessKey = randomKey();
  const created = await db
    .prepare(
      `INSERT INTO orders (access_key, customer_name, email, phone, customer_note, subtotal_cents, total_cents, payment_driver, is_test, kind)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'gift_card') RETURNING id`,
    )
    .bind(accessKey, customer.customer_name, customer.email, customer.phone, customer.customer_note, amountCents, amountCents, driver, isTest ? 1 : 0)
    .first<{ id: number }>();
  if (!created) throw new Error('The order could not be saved.');
  const number = `${s.store.order_prefix}${1000 + created.id}`;
  await db.batch([
    db.prepare('UPDATE orders SET number = ? WHERE id = ?').bind(number, created.id),
    db
      .prepare('INSERT INTO order_items (order_id, product_id, name, color, photo_key, unit_price_cents, quantity, line_total_cents) VALUES (?, NULL, ?, \'\', NULL, ?, 1, ?)')
      .bind(created.id, `Digital gift card (${moneyShort(amountCents)})`, amountCents, amountCents),
  ]);
  const order = await findOrder(db, number, accessKey);
  if (!order) throw new Error('The order could not be read back.');
  return order;
}

export async function findOrder(db: D1Database, number: string, accessKey: string): Promise<Order | null> {
  const row = await db.prepare('SELECT * FROM orders WHERE number = ?').bind(number).first<OrderRow>();
  if (!row || !timingSafeEqual(row.access_key, accessKey)) return null;
  return withItems(db, row);
}

export async function findOrderById(db: D1Database, id: number): Promise<Order | null> {
  const row = await db.prepare('SELECT * FROM orders WHERE id = ?').bind(id).first<OrderRow>();
  return row ? withItems(db, row) : null;
}

type OrderRow = Omit<Order, 'items' | 'is_test' | 'ship'> & { is_test: number; ship: number };

async function withItems(db: D1Database, row: OrderRow): Promise<Order> {
  const { results } = await db
    .prepare('SELECT name, photo_key, unit_price_cents, quantity, line_total_cents FROM order_items WHERE order_id = ? ORDER BY id')
    .bind(row.id)
    .all<OrderItem>();
  return { ...row, is_test: row.is_test === 1, ship: row.ship === 1, items: results };
}

export async function setPaymentLink(db: D1Database, order: Order, providerOrderId: string, payUrl: string, taxCents = order.tax_cents, linkId: string | null = null): Promise<Order & { saved: boolean }> {
  const total = order.subtotal_cents + order.shipping_cents + taxCents - order.gift_card_cents;
  const res = await db
    .prepare("UPDATE orders SET provider_order_id = ?, provider_pay_url = ?, provider_link_id = ?, tax_cents = ?, total_cents = ? WHERE id = ? AND status = 'pending_payment'")
    .bind(providerOrderId, payUrl, linkId, taxCents, total, order.id)
    .run();
  return { ...order, provider_order_id: providerOrderId, provider_pay_url: payUrl, provider_link_id: linkId, tax_cents: taxCents, total_cents: total, saved: res.meta.changes === 1 };
}

export async function markPaid(db: D1Database, order: Order, reference: string): Promise<boolean> {
  const [res] = await db.batch([
    db.prepare("UPDATE orders SET status = 'paid', paid_at = datetime('now'), payment_reference = ? WHERE id = ? AND status = 'pending_payment'").bind(reference, order.id),
    activateStatement(db, order.id),
    db.prepare("UPDATE orders SET status = 'picked_up', picked_up_at = datetime('now') WHERE id = ? AND status = 'paid' AND kind = 'gift_card'").bind(order.id),
  ]);
  return res.meta.changes === 1;
}

export async function cancelUnpaid(db: D1Database, order: Order, reason: string): Promise<Bag | null> {
  const [res] = await db.batch([
    db.prepare("UPDATE orders SET status = 'cancelled', cancelled_at = datetime('now'), cancel_reason = ? WHERE id = ? AND status = 'pending_payment'").bind(reason, order.id),
    ...releaseStatements(db, order.id),
  ]);
  if (res.meta.changes !== 1) return null;
  const { results } = await db
    .prepare('SELECT product_id, color, quantity FROM order_items WHERE order_id = ? AND product_id IS NOT NULL')
    .bind(order.id)
    .all<{ product_id: number; color: string; quantity: number }>();
  return new Map(results.map((r) => [bagKey(r.product_id, r.color), r.quantity]));
}

export function isPaid(o: Pick<Order, 'status'>): boolean {
  return o.status !== 'pending_payment' && o.status !== 'cancelled';
}

export function shopperStatus(o: Pick<Order, 'status'> & { ship?: boolean }): string {
  if (o.ship && o.status === 'ready') return 'Getting it ready to ship.';
  if (o.ship && o.status === 'picked_up') return 'Shipped';
  if (o.ship && o.status === 'ordered') return 'Ordered. It’s on its way to your door soon.';
  return {
    pending_payment: 'Waiting for payment',
    paid: 'Paid. We’re getting it ready for you.',
    ordered: 'Ordered. We’ll let you know when it’s in.',
    ready: 'Ready for pickup',
    picked_up: 'Picked up',
    cancelled: 'Cancelled',
  }[o.status];
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export type OwnerOrderFilter = 'open' | 'all' | OrderStatus;


const STAMP: Partial<Record<OrderStatus, string>> = { ordered: 'ordered_at', ready: 'ready_at', picked_up: 'picked_up_at', cancelled: 'cancelled_at' };


export async function ownerOrders(db: D1Database, filter: OwnerOrderFilter = 'open', limit = 50): Promise<Order[]> {
  const where =
    filter === 'open' ? "WHERE status IN ('paid', 'ordered', 'ready')" : filter === 'all' ? '' : 'WHERE status = ?';
  const stmt = db.prepare(`SELECT * FROM orders ${where} ORDER BY id DESC LIMIT ?`);
  const bound = filter === 'open' || filter === 'all' ? stmt.bind(Math.min(Math.max(limit, 1), 200)) : stmt.bind(filter, Math.min(Math.max(limit, 1), 200));
  const { results } = await bound.all<OrderRow>();
  if (results.length === 0) return [];
  const { results: items } = await db
    .prepare(`SELECT order_id, name, photo_key, unit_price_cents, quantity, line_total_cents FROM order_items WHERE order_id IN (${results.map(() => '?').join(',')}) ORDER BY id`)
    .bind(...results.map((r) => r.id))
    .all<OrderItem & { order_id: number }>();
  return results.map((r) => ({
    ...r,
    is_test: r.is_test === 1,
    ship: r.ship === 1,
    items: items.filter((i) => i.order_id === r.id).map(({ order_id: _, ...i }) => i),
  }));
}

export async function ownerOrder(db: D1Database, number: string): Promise<Order | null> {
  const row = await db.prepare('SELECT number, access_key FROM orders WHERE number = ?').bind(number.trim().toUpperCase()).first<{ number: string; access_key: string }>();
  return row ? findOrder(db, row.number, row.access_key) : null;
}

export async function setTracking(db: D1Database, number: string, raw: string): Promise<Order> {
  const order = await ownerOrder(db, number);
  if (!order) throw new Error(`There is no order ${number}.`);
  if (!order.ship) throw new Error(`Order ${order.number} is not a shipped order.`);
  await db.prepare('UPDATE orders SET tracking = ? WHERE id = ?').bind(cleanTracking(raw), order.id).run();
  return (await ownerOrder(db, order.number))!;
}

export class OrderChanged extends Error {}

export async function moveOrder(db: D1Database, number: string, to: OrderStatus, reason = '', from?: OrderStatus): Promise<Order> {
  const order = await ownerOrder(db, number);
  if (!order) throw new Error(`There is no order ${number}.`);
  if (from && order.status !== from) throw new OrderChanged(`Order ${order.number} changed while saving. Please try again.`);
  if (!nextStatuses(order.status).includes(to)) {
    const allowed = nextStatuses(order.status);
    throw new Error(`Order ${order.number} is ${order.status.replace('_', ' ')}${allowed.length ? `; it can move to ${allowed.map((s) => s.replace('_', ' ')).join(' or ')}` : ' and cannot change anymore'}.`);
  }
  const stamp = STAMP[to];
  const [res] = await db.batch([
    db
      .prepare(`UPDATE orders SET status = ?${stamp ? `, ${stamp} = datetime('now')` : ''}${to === 'cancelled' ? ', cancel_reason = ?' : ''} WHERE id = ? AND status = ?`)
      .bind(...(to === 'cancelled' ? [to, reason.trim().slice(0, 300) || 'Cancelled by the store.', order.id, order.status] : [to, order.id, order.status])),
    ...(to === 'cancelled'
      ? [
          ...releaseStatements(db, order.id),
          db
            .prepare("UPDATE gift_cards SET status = 'void', voided_at = datetime('now'), void_reason = ? WHERE order_id = ? AND status != 'void' AND EXISTS (SELECT 1 FROM orders WHERE id = ? AND status = 'cancelled')")
            .bind(`Order ${order.number} was cancelled.`, order.id, order.id),
        ]
      : []),
  ]);
  if (res.meta.changes !== 1) throw new OrderChanged(`Order ${order.number} changed while saving. Please try again.`);
  return (await ownerOrder(db, order.number))!;
}

type Steps = { id: number; number: string; status: OrderStatus; paid_at: string | null; ordered_at: string | null; ready_at: string | null; refunded_cents: number; gift_card_cents?: number; kind?: string };

export function stepBefore(order: Omit<Steps, 'id' | 'number'>): OrderStatus | null {
  if (!order.paid_at || order.refunded_cents > 0) return null;
  if (order.status === 'cancelled' && ((order.gift_card_cents ?? 0) > 0 || order.kind === 'gift_card')) return null;
  if (order.status === 'ordered') return 'paid';
  if (order.status === 'ready') return order.ordered_at ? 'ordered' : 'paid';
  if (order.status === 'picked_up' || order.status === 'cancelled') return order.ready_at ? 'ready' : order.ordered_at ? 'ordered' : 'paid';
  return null;
}

export async function moveOrderBack(db: D1Database, number: string, from: OrderStatus, to: OrderStatus): Promise<Order> {
  const order = await db
    .prepare('SELECT id, number, status, paid_at, ordered_at, ready_at, refunded_cents, gift_card_cents, kind FROM orders WHERE number = ?')
    .bind(number.trim().toUpperCase())
    .first<Steps>();
  if (!order) throw new Error(`There is no order ${number}.`);
  if (order.status !== to) throw new Error(`Order ${order.number} changed since then, so it can’t be put back. Please check it.`);
  if (stepBefore(order) !== from || !nextStatuses(from).includes(to)) throw new Error(`Order ${order.number} can’t be put back that way.`);
  const stamp = STAMP[to];
  const res = await db
    .prepare(`UPDATE orders SET status = ?${stamp ? `, ${stamp} = NULL` : ''}${to === 'cancelled' ? ', cancel_reason = NULL' : ''} WHERE id = ? AND status = ?`)
    .bind(from, order.id, to)
    .run();
  if (res.meta.changes !== 1) throw new Error(`Order ${order.number} changed while saving. Please try again.`);
  return (await ownerOrder(db, order.number))!;
}
