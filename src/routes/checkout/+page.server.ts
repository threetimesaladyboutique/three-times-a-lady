import { fail, redirect } from '@sveltejs/kit';
import { BAG_COOKIE, bagLines, serializeBag, subtotal } from '$lib/server/bag';
import { cancelUnpaid, createOrder, findOrderById, markPaid, NO_TAX, setPaymentLink, validateCustomer, validateShipping, type SalesTax } from '$lib/server/orders';
import { arkansasRate, assetTables, TaxAddressProblem, taxCents } from '$lib/server/tax/arkansas';
import { storeToday } from '$lib/dates';
import { pickupOffered, shippingCents } from '$lib/settings';
import { orderUrl, paymentDriver, paymentUrl, testPaymentsOn } from '$lib/server/payments';
import { cardProblem, findCard, holdCard, releaseStaleHolds, testCardProblem, type GiftCard } from '$lib/server/giftCards';
import { tellOwnerAboutOrder } from '$lib/server/orderEmail';
import { createPaymentLink, deletePaymentLink, squareLive, squarePaidReference } from '$lib/server/square';
import type { Settings } from '$lib/settings';
import { publicOrigin } from '$lib/server/mcp/env';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
  const { lines, notes } = await bagLines(locals.db, locals.bag, locals.settings);
  if (lines.length === 0) redirect(303, '/bag');
  const sub = subtotal(lines);
  return { lines, notes, subtotal: sub, shipping: shippingCents(locals.settings, sub), pickup: pickupOffered(locals.settings) };
};


export const actions: Actions = {
  default: async ({ request, locals, platform, cookies, url }) => {
    const form = Object.fromEntries(await request.formData());
    const { customer, errors } = validateCustomer(form);
    const { lines } = await bagLines(locals.db, locals.bag, locals.settings);
    if (lines.length === 0) redirect(303, '/bag');
    const shipCost = shippingCents(locals.settings, subtotal(lines));
    const ship = shipCost !== null && (form.fulfillment === 'ship' || !pickupOffered(locals.settings));
    const shipping = validateShipping(form);
    if (ship && shipping.problem) errors.ship_address = shipping.problem;
    const giftCode = String(form.gift_code ?? '').trim().slice(0, 40);
    const typed = { ...customer, ...shipping.fields, fulfillment: ship ? 'ship' : 'pickup', gift_code: giftCode };
    if (Object.keys(errors).length > 0) return fail(422, { customer: typed, errors });
    const env = platform!.env;
    const s = locals.settings;
    let tax: SalesTax = NO_TAX;
    if (s.fulfillment.collect_sales_tax) {
      const where = ship
        ? { line1: shipping.fields.ship_line1, city: shipping.fields.ship_city, state: shipping.fields.ship_state, zip: shipping.fields.ship_zip }
        : { line1: `${s.store.address_line1}`, city: s.store.city, state: s.store.state, zip: s.store.zip };
      try {
        const found = await arkansasRate(assetTables(env.ASSETS, url.origin), where, storeToday());
        tax = { tax_cents: taxCents(subtotal(lines) + (ship ? (shipCost ?? 0) : 0), found.rate), tax_rate: found.rate, tax_how: found.how };
      } catch (e) {
        if (e instanceof TaxAddressProblem && ship) return fail(422, { customer: typed, errors: { ...errors, ship_address: e.message } });
        console.error('Sales tax lookup failed', e instanceof Error ? e.message : e);
        return fail(503, { customer: typed, errors: {} as typeof errors, payProblem: 'We couldn’t work out the sales tax just now. Your bag is safe. Please try again in a minute, or call the store.' });
      }
    }
    let card: GiftCard | null = null;
    let giftCents = 0;
    if (giftCode) {
      card = s.store.gift_cards_on ? await findCard(locals.db, giftCode) : null;
      if (card) {
        await freeStaleHolds(locals.db, env, s, card.id);
        card = await findCard(locals.db, card.code);
      }
      const problem = cardProblem(card) ?? testCardProblem(card!, testPaymentsOn(env) || !squareLive(env));
      if (problem) return fail(422, { customer: typed, errors: { ...errors, gift_code: problem } });
      giftCents = Math.min(card!.balance_cents, subtotal(lines) + (ship ? (shipCost ?? 0) : 0) + tax.tax_cents);
    }
    const allOnCard = card !== null && giftCents === subtotal(lines) + (ship ? (shipCost ?? 0) : 0) + tax.tax_cents;
    let driver: ReturnType<typeof paymentDriver> | 'gift_card';
    try {
      driver = allOnCard ? 'gift_card' : paymentDriver(env);
    } catch (e) {
      console.error('Checkout is not set up', e instanceof Error ? e.message : e);
      return fail(503, { customer: typed, errors: {} as typeof errors, payProblem: 'Card checkout is being set up right now. Your bag is safe. Please call the store to order, or try again later.' });
    }
    const isTest = driver === 'test' || testPaymentsOn(env) || !squareLive(env);
    let order = await createOrder(locals.db, locals.settings, lines, customer, driver, isTest, {
      ship,
      ship_address: ship ? shipping.address : '',
      shipping_cents: ship ? (shipCost ?? 0) : 0,
    }, tax, giftCents);
    if (card && !(await holdCard(locals.db, card.id, order.id, order.gift_card_cents))) {
      const restored = await cancelUnpaid(locals.db, order, 'The gift card balance changed.');
      if (restored) cookies.set(BAG_COOKIE, serializeBag(restored), { path: '/', httpOnly: true, sameSite: 'lax', maxAge: 60 * 60 * 24 * 30 });
      return fail(409, { customer: typed, errors: { gift_code: 'That gift card’s balance just changed. Please try again.' } as typeof errors });
    }
    if (driver === 'gift_card') {
      if (await markPaid(locals.db, order, `gift-card-${card!.code.slice(-4)}`)) console.log(await tellOwnerAboutOrder(env, s, (await findOrderById(locals.db, order.id))!));
      cookies.delete(BAG_COOKIE, { path: '/' });
      redirect(303, orderUrl(order));
    }
    if (driver === 'square') {
      try {
        const link = await createPaymentLink(env, order, `${publicOrigin(env)}${orderUrl(order)}`);
        const squareTax = order.gift_card_cents > 0 ? order.tax_cents : order.tax_cents > 0 ? link.taxCents : order.tax_cents;
        const expected = order.subtotal_cents + order.shipping_cents + (squareTax ?? 0) - order.gift_card_cents;
        if (squareTax === null || Math.abs(squareTax - order.tax_cents) > lines.length + 2 || (link.totalCents !== null && link.totalCents !== expected) || (order.gift_card_cents > 0 && link.totalCents === null)) {
          throw new Error(`Square total ${link.totalCents} (tax ${link.taxCents}) does not match order ${order.number} total ${order.total_cents} (tax ${order.tax_cents})`);
        }
        order = await setPaymentLink(locals.db, order, link.orderId, link.url, squareTax, link.linkId);
      } catch (e) {
        console.error('Square payment link failed', order.number, e instanceof Error ? e.message : e);
        const restored = await cancelUnpaid(locals.db, order, 'Card checkout could not start.');
        if (restored) cookies.set(BAG_COOKIE, serializeBag(restored), { path: '/', httpOnly: true, sameSite: 'lax', maxAge: 60 * 60 * 24 * 30 });
        return fail(502, { customer: typed, errors: {} as typeof errors, payProblem: 'We couldn’t open the card checkout just now. Your bag is safe. Please try again in a minute, or call the store.' });
      }
    }
    cookies.delete(BAG_COOKIE, { path: '/' });
    redirect(303, paymentUrl(order)!);
  },
};

async function freeStaleHolds(db: D1Database, env: App.Platform['env'], s: Settings, cardId: number): Promise<void> {
  for (const id of await releaseStaleHolds(db, cardId)) {
    const stale = await findOrderById(db, id);
    if (!stale) continue;
    try {
      if (stale.payment_driver === 'square') {
        if (!stale.provider_order_id || !stale.provider_link_id || !env.SQUARE_ACCESS_TOKEN) continue;
        const ref = await squarePaidReference(env, stale.provider_order_id, stale.total_cents);
        if (ref) {
          if (await markPaid(db, stale, ref)) console.log(await tellOwnerAboutOrder(env, s, stale));
          continue;
        }
        await deletePaymentLink(env, stale.provider_link_id);
      }
      await cancelUnpaid(db, stale, 'A newer checkout used the same gift card.');
    } catch (e) {
      console.error('Could not free gift card hold', stale.number, e instanceof Error ? e.message : e);
    }
  }
}
