import { ratePercent } from '$lib/taxRate';
import type { Settings } from '$lib/settings';
import { money } from '$lib/money';
import type { Order } from './orders';
import { cardForOrder, type GiftCard } from './giftCards';
import { morningEmail, type Today } from './today';

export type OrderMail = { to: string[]; from: string; subject: string; text: string };
export type Mailer = { send(message: OrderMail): Promise<unknown> };
export type MailEnv = { EMAIL?: unknown; ORDER_EMAIL_FROM?: string; RESEND_API_KEY?: string; RESEND_API_URL?: string; NEWS_DAILY_CAP?: string; PUBLIC_URL: string };

export function senderAddress(env: Pick<MailEnv, 'ORDER_EMAIL_FROM'>, s?: Settings): string | null {
  return env.ORDER_EMAIL_FROM?.trim() || s?.store.order_email_from?.trim() || null;
}

export function orderEmailsOff(env: MailEnv, s: Settings): string | null {
  if (!isMailer(env.EMAIL)) return 'the store has no email sender (the EMAIL binding in wrangler.jsonc)';
  if (!senderAddress(env, s)) return 'no sending address is set yet (order_email_from); order emails start once the store has its own domain (see SETUP-PASTE.md step 7)';
  if (s.store.notify_emails.length === 0) return 'no email address is set for new orders (notify_emails)';
  return null;
}

export type SoldCard = Pick<GiftCard, 'code' | 'status' | 'to_name' | 'message'>;

export function newOrderEmail(s: Settings, order: Order, origin: string, card: SoldCard | null = null): Omit<OrderMail, 'to' | 'from'> {
  const code = card?.status === 'active' ? card.code : null;
  const items = order.items.map((i) => `- ${i.quantity} × ${i.name}: ${money(i.line_total_cents)}`);
  const lines = [
    order.kind === 'gift_card' ? `${order.customer_name} just bought a digital gift card (order ${order.number}).` : `${order.customer_name} just paid for order ${order.number}.`,
    order.is_test ? 'This was a TEST order. No money was taken.' : '',
    '',
    ...items,
    order.ship ? `Shipping: ${order.shipping_cents > 0 ? money(order.shipping_cents) : 'Free'}` : 'Store pickup',
    order.tax_cents > 0 ? `Sales tax (${ratePercent(order.tax_rate)}): ${money(order.tax_cents)}${order.tax_how === 'zip_highest' ? ' (the street address didn’t match the state’s list exactly, so the highest rate that could apply was used)' : ''}` : '',
    order.gift_card_cents > 0 ? `Gift card: -${money(order.gift_card_cents)}` : '',
    `${order.gift_card_cents > 0 ? 'Paid by card' : 'Total'}: ${money(order.total_cents)}`,
    ...(order.kind === 'gift_card' && code
      ? [
          '',
          `GIFT CARD CODE: ${code}`,
          `For: ${card?.to_name || 'not said'}`,
          card?.message ? `Message: ${card.message}` : '',
          `Bought by: ${order.customer_name}, ${order.email}, ${order.phone}`,
          `The website shows ${order.customer_name} this code after paying. If they did not get it, text or email it to them. It is also on the Gift cards page of your store manager: ${origin}/admin/gift-cards`,
        ]
      : [order.kind === 'gift_card' ? `\nThis was a gift card sale. The code is on the Gift cards page of your store manager: ${origin}/admin/gift-cards` : '']),
    order.ship ? `\nSHIP TO:\n${order.customer_name}\n${order.ship_address}` : '',
    '',
    `Phone: ${order.phone}`,
    `Email: ${order.email}`,
    order.customer_note ? `Note: ${order.customer_note}` : '',
    '',
    `See it in your store manager: ${origin}/admin`,
  ];
  return {
    subject: `${order.is_test ? 'TEST ' : ''}New order ${order.number} · ${money(order.total_cents)} · ${s.store.name}`,
    text: lines.filter((l, i, all) => l !== '' || (i > 0 && all[i - 1] !== '')).join('\n'),
  };
}

export async function tellOwnerAboutOrder(env: MailEnv, s: Settings, order: Order, db: D1Database | undefined = (env as { DB?: D1Database }).DB): Promise<string> {
  const off = orderEmailsOff(env, s);
  if (off) return `no order email: ${off}`;
  const card = order.kind === 'gift_card' && db ? await soldCard(db, order.id) : null;
  return send(env, s, newOrderEmail(s, order, new URL(env.PUBLIC_URL).origin, card), `order email for ${order.number}`);
}

export async function sendTestOrderEmail(env: MailEnv, s: Settings): Promise<string> {
  const off = orderEmailsOff(env, s);
  if (off) return `Order emails are off: ${off}.`;
  const sample = { subject: `TEST New order email · ${s.store.name}`, text: `This is a test from your store. New paid orders will arrive like this, from ${senderAddress(env, s)}.\n\nSee your orders: ${new URL(env.PUBLIC_URL).origin}/admin` };
  const did = await send(env, s, sample, 'test order email');
  return did.includes('failed') ? `${did}. Check that Email Routing is on for the domain and that each new-order address is verified there.` : `${did} to ${s.store.notify_emails.join(', ')}. Ask her to check her inbox (and spam).`;
}

export async function sendMorningEmail(env: MailEnv, s: Settings, t: Today): Promise<string> {
  const mail = morningEmail(s, t, new URL(env.PUBLIC_URL).origin);
  if (!mail) return 'no morning email: nothing to do';
  const off = orderEmailsOff(env, s);
  if (off) return `no morning email: ${off}`;
  return send(env, s, mail, 'morning email');
}

async function soldCard(db: D1Database, orderId: number): Promise<SoldCard | null> {
  try {
    return await cardForOrder(db, orderId);
  } catch (e) {
    console.error('Could not read the gift card for the order email', e instanceof Error ? e.message : e);
    return null;
  }
}

async function send(env: MailEnv, s: Settings, mail: Omit<OrderMail, 'to' | 'from'>, what: string): Promise<string> {
  try {
    await (env.EMAIL as Mailer).send({ to: s.store.notify_emails, from: senderAddress(env, s)!, ...mail });
    return `${what} sent`;
  } catch (e) {
    const code = (e as { code?: string }).code;
    return `${what} failed${code ? ` (${code})` : ''}: ${e instanceof Error ? e.message : String(e)}`;
  }
}

function isMailer(x: unknown): x is Mailer {
  return typeof (x as Mailer | undefined)?.send === 'function';
}
