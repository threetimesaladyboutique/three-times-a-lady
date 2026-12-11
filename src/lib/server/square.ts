import type { StoreEnv } from './mcp/env';
import { ratePercent } from '$lib/taxRate';
import { money } from '$lib/money';
import { findOrderById, isPaid, markPaid, moveOrder, OrderChanged, ownerOrder, type Order } from './orders';
import { orderEmailsOff, senderAddress, tellOwnerAboutOrder, type MailEnv, type Mailer } from './orderEmail';
import { loadSettings } from './settings';

export const SQUARE_VERSION = '2025-01-23';

export type SquareEnv = Pick<StoreEnv, 'SQUARE_ENVIRONMENT' | 'SQUARE_ACCESS_TOKEN' | 'SQUARE_LOCATION_ID' | 'SQUARE_WEBHOOK_SIGNATURE_KEY'>;

export function squareLive(env: Pick<StoreEnv, 'SQUARE_ENVIRONMENT'>): boolean {
  return env.SQUARE_ENVIRONMENT?.trim().toLowerCase() === 'production';
}

function base(env: SquareEnv): string {
  return squareLive(env) ? 'https://connect.squareup.com' : 'https://connect.squareupsandbox.com';
}

export function squareMissing(env: SquareEnv): string | null {
  const missing = [
    !env.SQUARE_ACCESS_TOKEN?.trim() && 'SQUARE_ACCESS_TOKEN',
    !env.SQUARE_LOCATION_ID?.trim() && 'SQUARE_LOCATION_ID',
    !env.SQUARE_WEBHOOK_SIGNATURE_KEY?.trim() && 'SQUARE_WEBHOOK_SIGNATURE_KEY',
  ].filter(Boolean);
  return missing.length ? `Square is not connected yet (missing ${missing.join(', ')}). Add it in Cloudflare: Workers & Pages, the store, Settings, Variables and Secrets (type Secret). See SQUARE.md.` : null;
}

export class SquareError extends Error {}

async function square<T>(env: SquareEnv, path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`${base(env)}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      authorization: `Bearer ${env.SQUARE_ACCESS_TOKEN?.trim()}`,
      'square-version': SQUARE_VERSION,
      'content-type': 'application/json',
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { errors?: { code?: string; detail?: string }[] };
  if (!res.ok || data.errors?.length) {
    const e = data.errors?.[0];
    throw new SquareError(`Square said no (${res.status}${e?.code ? ` ${e.code}` : ''}): ${e?.detail ?? 'no details'}`);
  }
  return data;
}

export type PaymentLink = { url: string; orderId: string; linkId: string | null; totalCents: number | null; taxCents: number | null };

export async function createPaymentLink(env: SquareEnv, order: Order, returnUrl: string): Promise<PaymentLink> {
  const money = (cents: number) => ({ amount: cents, currency: 'USD' });
  const giftCard = order.gift_card_cents > 0;
  const data = await square<{ payment_link: { id?: string; url: string; order_id: string }; related_resources?: { orders?: { id?: string; total_money?: { amount: number }; total_tax_money?: { amount: number } }[] } }>(
    env,
    '/v2/online-checkout/payment-links',
    {
      method: 'POST',
      body: {
        idempotency_key: `${order.number}-${order.access_key.slice(0, 16)}`,
        order: {
          location_id: env.SQUARE_LOCATION_ID?.trim(),
          reference_id: order.number,
          line_items: [
            ...order.items.map((i) => ({ name: i.name.slice(0, 500), quantity: String(i.quantity), base_price_money: money(i.unit_price_cents) })),
            ...(order.ship && order.shipping_cents > 0 ? [{ name: 'Shipping', quantity: '1', base_price_money: money(order.shipping_cents) }] : []),
            ...(giftCard && order.tax_cents > 0 ? [{ name: `Sales tax (${ratePercent(order.tax_rate)})`, quantity: '1', base_price_money: money(order.tax_cents) }] : []),
          ],
          ...(!giftCard && order.tax_cents > 0 ? { taxes: [{ uid: 'sales-tax', name: 'Sales tax', percentage: squarePercent(order.tax_rate), scope: 'ORDER' }] } : {}),
          ...(giftCard ? { discounts: [{ uid: 'gift-card', name: 'Gift card', type: 'FIXED_AMOUNT', amount_money: money(order.gift_card_cents), scope: 'ORDER' }] } : {}),
          metadata: { store_order: order.number },
        },
        checkout_options: { redirect_url: returnUrl, ask_for_shipping_address: false },
        pre_populated_data: { buyer_email: order.email },
        payment_note: `Order ${order.number}`,
      },
    },
  );
  let made = data.related_resources?.orders?.find((o) => o.id === data.payment_link.order_id);
  if (!made && (order.tax_cents > 0 || giftCard)) made = (await square<{ order: { total_money?: { amount: number }; total_tax_money?: { amount: number } } }>(env, `/v2/orders/${encodeURIComponent(data.payment_link.order_id)}`)).order;
  return { url: data.payment_link.url, orderId: data.payment_link.order_id, linkId: data.payment_link.id ?? null, totalCents: made?.total_money?.amount ?? null, taxCents: made?.total_tax_money?.amount ?? null };
}

export function squarePercent(rate: number): string {
  return String(Number((rate * 100).toFixed(4)));
}

export async function squarePaidReference(env: SquareEnv, providerOrderId: string, totalCents: number): Promise<string | null> {
  const { order } = await square<{ order: SquareOrder }>(env, `/v2/orders/${encodeURIComponent(providerOrderId)}`);
  const tenders = order.tenders ?? [];
  const paid = tenders.reduce((n, t) => n + (t.amount_money?.amount ?? 0), 0);
  if (!tenders.length || paid < totalCents || (order.net_amount_due_money?.amount ?? 0) > 0) return null;
  return tenders[0].payment_id ?? tenders[0].id;
}

export async function deletePaymentLink(env: SquareEnv, linkId: string): Promise<void> {
  try {
    await square(env, `/v2/online-checkout/payment-links/${encodeURIComponent(linkId)}`, { method: 'DELETE' });
  } catch (e) {
    if (e instanceof SquareError && e.message.includes('(404')) return;
    throw e;
  }
}

export const ALREADY_PAID = 'It was already paid, so it wasn’t cancelled.';

export type CancelResult = Order & { was_already_paid: boolean };

export function wasAlreadyPaid(order: Order): boolean {
  return (order as Partial<CancelResult>).was_already_paid === true;
}

async function keptPaid(db: D1Database, env: SquareEnv & Partial<MailEnv>, number: string, tell: boolean): Promise<CancelResult> {
  const order = (await ownerOrder(db, number))!;
  if (tell) {
    try {
      console.log(env.PUBLIC_URL ? await tellOwnerAboutOrder(env as MailEnv, await loadSettings(db), order, db) : 'no order email: the store address is not set');
    } catch (e) {
      console.error(`Could not email the owner about paid order ${order.number}`, e instanceof Error ? e.message : e);
    }
  }
  return { ...order, was_already_paid: true };
}

export async function cancelOrderAndLink(env: SquareEnv & Partial<MailEnv>, db: D1Database, number: string, reason = ''): Promise<CancelResult> {
  const before = await ownerOrder(db, number);
  if (before?.status !== 'pending_payment') return { ...(await moveOrder(db, number, 'cancelled', reason)), was_already_paid: false };
  if (before.payment_driver === 'square' && env.SQUARE_ACCESS_TOKEN?.trim()) {
    if (before.provider_order_id) {
      let ref: string | null = null;
      try {
        ref = await squarePaidReference(env, before.provider_order_id, before.total_cents);
      } catch (e) {
        console.error(`Could not ask Square whether order ${before.number} was paid; cancelling it anyway`, e instanceof Error ? e.message : e);
      }
      if (ref) {
        const marked = await markPaid(db, before, ref);
        const now = await ownerOrder(db, before.number);
        if (now && isPaid(now)) return keptPaid(db, env, before.number, marked);
      }
    }
    if (before.provider_link_id) {
      try {
        await deletePaymentLink(env, before.provider_link_id);
      } catch (e) {
        console.error(`Could not close the Square payment link for order ${before.number}; cancelling it anyway`, e instanceof Error ? e.message : e);
      }
    }
  }
  try {
    return { ...(await moveOrder(db, number, 'cancelled', reason, 'pending_payment')), was_already_paid: false };
  } catch (e) {
    if (!(e instanceof OrderChanged)) throw e;
    const now = await ownerOrder(db, before.number);
    if (now && isPaid(now)) return keptPaid(db, env, before.number, false);
    if (now?.status === 'cancelled') return { ...now, was_already_paid: false };
    throw e;
  }
}

export function paidAfterCancel(o: Pick<Order, 'status' | 'paid_at' | 'payment_reference'>): boolean {
  return o.status === 'cancelled' && !o.paid_at && !!o.payment_reference;
}

async function notePaidAfterCancel(db: D1Database, order: Order, paymentId: string): Promise<boolean> {
  const res = await db.prepare("UPDATE orders SET payment_reference = ? WHERE id = ? AND status = 'cancelled' AND payment_reference IS NULL").bind(paymentId, order.id).run();
  return res.meta.changes === 1;
}

export async function tellOwnerPaidAfterCancel(db: D1Database, env: Partial<MailEnv>, order: Order, amountCents: number): Promise<string> {
  try {
    if (!env.PUBLIC_URL) return 'no email about it: the store address is not set';
    const mail = env as MailEnv;
    const s = await loadSettings(db);
    const off = orderEmailsOff(mail, s);
    if (off) return `no email about it: ${off}`;
    const text = [
      `${order.customer_name} paid ${money(amountCents)} in Square for order ${order.number}, but that order was already cancelled.`,
      '',
      'The store kept the order cancelled. Please refund the payment in your Square app (or call the customer if you would rather fill the order).',
      '',
      `Phone: ${order.phone}`,
      `Email: ${order.email}`,
      '',
      `See it in your store manager: ${new URL(mail.PUBLIC_URL).origin}/admin?show=cancelled`,
    ].join('\n');
    await (mail.EMAIL as Mailer).send({ to: s.store.notify_emails, from: senderAddress(mail, s)!, subject: `Refund needed: cancelled order ${order.number} was paid · ${s.store.name}`, text });
    return 'owner emailed';
  } catch (e) {
    return `email about it failed: ${e instanceof Error ? e.message : String(e)}`;
  }
}

export async function squareReference(env: SquareEnv, providerOrderId: string): Promise<string | null> {
  const { order } = await square<{ order: { reference_id?: string; location_id?: string } }>(env, `/v2/orders/${encodeURIComponent(providerOrderId)}`);
  return order.location_id === env.SQUARE_LOCATION_ID?.trim() ? (order.reference_id ?? null) : null;
}

type SquareOrder = { tenders?: { id: string; payment_id?: string; amount_money?: { amount: number } }[]; net_amount_due_money?: { amount: number } };

export async function verifySquareSignature(signatureKey: string, notificationUrl: string, body: string, signature: string | null): Promise<boolean> {
  if (!signature) return false;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(signatureKey), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(notificationUrl + body)));
  const expected = btoa(String.fromCharCode(...mac));
  if (expected.length !== signature.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
  return diff === 0;
}


type SquareEvent = {
  type?: string;
  data?: {
    object?: {
      payment?: { id: string; status: string; order_id?: string; amount_money?: { amount: number } };
      refund?: { id: string; status: string; order_id?: string; payment_id?: string; amount_money?: { amount: number } };
    };
  };
};

async function orderFor(db: D1Database, providerOrderId?: string, paymentId?: string): Promise<Order | null> {
  const row = await db
    .prepare("SELECT id FROM orders WHERE payment_driver = 'square' AND ((provider_order_id IS NOT NULL AND provider_order_id = ?) OR (payment_reference IS NOT NULL AND payment_reference = ?))")
    .bind(providerOrderId ?? null, paymentId ?? null)
    .first<{ id: number }>();
  return row ? findOrderById(db, row.id) : null;
}

async function orderByNumber(db: D1Database, number: string): Promise<Order | null> {
  const row = await db.prepare("SELECT id FROM orders WHERE payment_driver = 'square' AND number = ?").bind(number).first<{ id: number }>();
  return row ? findOrderById(db, row.id) : null;
}

export type ReferenceOf = (providerOrderId: string) => Promise<string | null>;

export type OnPaid = (order: Order) => Promise<string>;

export type OnPaidAfterCancel = (order: Order, amountCents: number) => Promise<string>;

export async function applySquareEvent(db: D1Database, event: SquareEvent, referenceOf?: ReferenceOf, onPaid?: OnPaid, onPaidAfterCancel?: OnPaidAfterCancel): Promise<string> {
  const payment = event.data?.object?.payment;
  if (event.type?.startsWith('payment.') && payment) {
    if (payment.status !== 'COMPLETED') return `payment ${payment.id} is ${payment.status}`;
    let order = await orderFor(db, payment.order_id);
    if (!order && payment.order_id && referenceOf) {
      const number = await referenceOf(payment.order_id);
      if (number) order = await orderByNumber(db, number);
    }
    if (!order) return `payment ${payment.id} is not for this store`;
    if ((payment.amount_money?.amount ?? 0) < order.total_cents) return `payment ${payment.id} is less than order ${order.number}`;
    if (!(await markPaid(db, order, payment.id))) {
      if (order.status !== 'cancelled' || order.paid_at) return `order ${order.number} was already ${order.status}`;
      const first = await notePaidAfterCancel(db, order, payment.id);
      const told = first && onPaidAfterCancel ? `; ${await onPaidAfterCancel(order, payment.amount_money?.amount ?? order.total_cents)}` : '';
      return `PAID AFTER CANCEL: payment ${payment.id} came in for cancelled order ${order.number}; refund it in Square${told}`;
    }
    return onPaid ? `order ${order.number} paid; ${await onPaid(order)}` : `order ${order.number} paid`;
  }
  const refund = event.data?.object?.refund;
  if (event.type?.startsWith('refund.') && refund) {
    if (refund.status !== 'COMPLETED') return `refund ${refund.id} is ${refund.status}`;
    const order = await orderFor(db, refund.order_id, refund.payment_id);
    if (!order) return `refund ${refund.id} is not for this store`;
    const amount = refund.amount_money?.amount ?? 0;
    const [unsafe, lowered, , , voided] = await db.batch([
      db
        .prepare(
          `UPDATE gift_cards SET status = 'void', voided_at = datetime('now'), void_reason = ?
           WHERE order_id = ? AND status != 'void' AND balance_cents < ?
             AND EXISTS (SELECT 1 FROM orders WHERE id = ? AND kind = 'gift_card' AND refunded_cents + ? < total_cents)
             AND NOT EXISTS (SELECT 1 FROM payment_refunds WHERE refund_id = ?)
             AND EXISTS (SELECT 1 FROM gift_card_uses u JOIN orders o ON o.id = u.order_id WHERE u.card_id = gift_cards.id AND u.released_at IS NULL AND o.status != 'cancelled')`,
        )
        .bind(`${money(amount)} was refunded in Square (order ${order.number}) while more than the rest of the card was in use on an order. Make a new gift card for what is still owed.`, order.id, amount, order.id, amount, refund.id),
      db
        .prepare(
          `UPDATE gift_cards SET balance_cents = MAX(0, balance_cents - ?)
           WHERE order_id = ? AND status != 'void' AND EXISTS (SELECT 1 FROM orders WHERE id = ? AND kind = 'gift_card') AND NOT EXISTS (SELECT 1 FROM payment_refunds WHERE refund_id = ?)`,
        )
        .bind(amount, order.id, order.id, refund.id),
      db.prepare('INSERT OR IGNORE INTO payment_refunds (refund_id, order_id, amount_cents) VALUES (?, ?, ?)').bind(refund.id, order.id, amount),
      db.prepare('UPDATE orders SET refunded_cents = (SELECT COALESCE(SUM(amount_cents), 0) FROM payment_refunds WHERE order_id = ?) WHERE id = ?').bind(order.id, order.id),
      db
        .prepare("UPDATE gift_cards SET status = 'void', voided_at = datetime('now'), void_reason = ? WHERE order_id = ? AND status != 'void' AND EXISTS (SELECT 1 FROM orders WHERE id = ? AND kind = 'gift_card' AND refunded_cents >= total_cents)")
        .bind(`Refunded in Square (order ${order.number}).`, order.id, order.id),
    ]);
    const card =
      unsafe.meta.changes > 0
        ? `; GIFT CARD VOIDED: the ${money(amount)} refund is more than the card had left because the rest is in use on an order, so the card was voided instead of lowered. Make a new gift card for what is still owed`
        : voided.meta.changes > 0
          ? '; its gift card was voided'
          : lowered.meta.changes > 0
            ? `; its gift card balance was lowered by up to ${money(amount)} (a partial refund, so the card still works)`
            : '';
    const gift = order.kind === 'goods' && order.gift_card_cents > 0 && order.status !== 'cancelled' ? `; NOTE: ${money(order.gift_card_cents)} of this order was paid with a gift card, and a Square refund does not put that back on the card (cancelling the order does)` : '';
    return `order ${order.number} refund ${refund.id} recorded${card}${gift}`;
  }
  return `ignored ${event.type ?? 'unknown event'}`;
}

export async function receiveSquareWebhook(db: D1Database, env: SquareEnv & Partial<MailEnv>, request: Request, onPaid?: OnPaid): Promise<{ status: number; did: string }> {
  const signatureKey = env.SQUARE_WEBHOOK_SIGNATURE_KEY?.trim();
  if (!signatureKey) return { status: 503, did: 'Square is not connected.' };
  const url = new URL(request.url);
  const body = await request.text();
  if (!(await verifySquareSignature(signatureKey, `${url.origin}${url.pathname}`, body, request.headers.get('x-square-hmacsha256-signature')))) return { status: 403, did: 'Bad signature.' };
  let event: SquareEvent;
  try {
    event = JSON.parse(body);
  } catch {
    return { status: 400, did: 'Not JSON.' };
  }
  const referenceOf = env.SQUARE_ACCESS_TOKEN?.trim() ? (id: string) => squareReference(env, id) : undefined;
  try {
    return { status: 200, did: await applySquareEvent(db, event, referenceOf, onPaid, (order, amountCents) => tellOwnerPaidAfterCancel(db, env, order, amountCents)) };
  } catch (e) {
    if (e instanceof SquareError || e instanceof TypeError) return { status: 503, did: `Could not ask Square about it yet, Square will send it again: ${e.message}` };
    throw e;
  }
}
