import { fail, redirect } from '@sveltejs/kit';
import { BAG_COOKIE, bagLines, serializeBag, subtotal } from '$lib/server/bag';
import { cancelUnpaid, createOrder, findOrderById, markPaid, NO_TAX, setPaymentLink, validateCustomer, validateShipping, type CustomerErrors, type SalesTax, type ShipFields } from '$lib/server/orders';
import { arkansasRate, assetTables, storeRate, TaxAddressProblem, taxCents } from '$lib/server/tax/arkansas';
import { storeToday } from '$lib/dates';
import { pickupOffered, shippingCents } from '$lib/settings';
import { orderUrl, paymentDriver, paymentUrl } from '$lib/server/payments';
import { cardProblem, findCard, holdCard, maskCode, type GiftCard } from '$lib/server/giftCards';
import { freeHolds } from '$lib/server/giftHolds';
import { cardModeProblem, isTestPayment } from '$lib/server/testPayment';
import { tellOwnerAboutOrder } from '$lib/server/orderEmail';
import { createPaymentLink } from '$lib/server/square';
import { publicOrigin } from '$lib/server/mcp/env';
import type { Actions, PageServerLoad } from './$types';

type Review = {
  subtotal_cents: number;
  ship: boolean;
  shipping_cents: number;
  tax_cents: number;
  tax_rate: number;
  out_of_state: boolean;
  gift_code: string;
  gift_cents: number;
  due_cents: number;
  changed: boolean;
  card_left_cents: number;
  ship_address: string;
};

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
    const noReview: Review | null = null;
    const back = (status: number, found: CustomerErrors, shipInvalid: string[] = [], payProblem = '') => fail(status, { customer: typed, errors: found, shipInvalid, payProblem, review: noReview });
    if (form.edit === '1') return { customer: typed, errors: {} as CustomerErrors, shipInvalid: [] as string[], payProblem: '', review: noReview };
    if (Object.keys(errors).length > 0) return back(422, errors, ship && shipping.problem ? shipFieldsToFix(shipping.fields) : []);
    const env = platform!.env;
    const s = locals.settings;
    const shipCents = ship ? (shipCost ?? 0) : 0;
    let tax: SalesTax = NO_TAX;
    let outOfState = false;
    if (s.fulfillment.collect_sales_tax) {
      const tables = assetTables(env.ASSETS, url.origin);
      try {
        const found = ship
          ? await arkansasRate(tables, { line1: shipping.fields.ship_line1, city: shipping.fields.ship_city, state: shipping.fields.ship_state, zip: shipping.fields.ship_zip }, storeToday())
          : await storeRate(tables, { line1: `${s.store.address_line1}`, city: s.store.city, state: s.store.state, zip: s.store.zip }, storeToday());
        tax = { tax_cents: taxCents(subtotal(lines) + shipCents, found.rate), tax_rate: found.rate, tax_how: found.how };
        outOfState = ship && found.how === 'out_of_state';
      } catch (e) {
        if (e instanceof TaxAddressProblem && ship) return back(422, { ...errors, ship_address: e.message }, ['ship_state', 'ship_zip']);
        console.error('Sales tax lookup failed', e instanceof Error ? e.message : e);
        return back(503, {}, [], 'We couldn’t work out the sales tax just now. Your bag is safe. Please try again in a minute, or call the store.');
      }
    }
    const beforeGift = subtotal(lines) + shipCents + tax.tax_cents;
    const testOrder = isTestPayment(env);
    let card: GiftCard | null = null;
    let giftCents = 0;
    if (giftCode) {
      card = s.store.gift_cards_on ? await findCard(locals.db, giftCode) : null;
      if (card) {
        await freeHolds(locals.db, env, s, card.id, form.confirm === '1' ? customer.email : '');
        card = await findCard(locals.db, card.code);
      }
      const problem = cardProblem(card) ?? cardModeProblem(card!, testOrder);
      if (problem) return back(422, { ...errors, gift_code: problem });
      giftCents = Math.min(card!.balance_cents, beforeGift);
    }
    const allOnCard = card !== null && giftCents === beforeGift;
    const dueCents = beforeGift - giftCents;
    const totalChanged = form.confirm === '1' && form.reviewed_due !== undefined && Number(form.reviewed_due) !== dueCents;
    if (card && (form.confirm !== '1' || totalChanged)) {
      const review: Review = {
        subtotal_cents: subtotal(lines),
        ship,
        shipping_cents: shipCents,
        tax_cents: tax.tax_cents,
        tax_rate: tax.tax_rate,
        out_of_state: outOfState,
        gift_code: maskCode(card.code),
        gift_cents: giftCents,
        due_cents: dueCents,
        changed: totalChanged,
        card_left_cents: card.balance_cents - giftCents,
        ship_address: ship ? shipping.address : '',
      };
      return { customer: typed, errors: {} as CustomerErrors, shipInvalid: [] as string[], payProblem: '', review: review as Review | null };
    }
    let driver: ReturnType<typeof paymentDriver> | 'gift_card';
    try {
      driver = allOnCard ? 'gift_card' : paymentDriver(env);
    } catch (e) {
      console.error('Checkout is not set up', e instanceof Error ? e.message : e);
      return back(503, {}, [], 'Card checkout is being set up right now. Your bag is safe. Please call the store to order, or try again later.');
    }
    let order = await createOrder(locals.db, locals.settings, lines, customer, driver, testOrder, { ship, ship_address: ship ? shipping.address : '', shipping_cents: shipCents }, tax, giftCents);
    if (card && !(await holdCard(locals.db, card.id, order.id, order.gift_card_cents))) {
      const restored = await cancelUnpaid(locals.db, order, 'The gift card balance changed.');
      if (restored) cookies.set(BAG_COOKIE, serializeBag(restored), { path: '/', httpOnly: true, sameSite: 'lax', maxAge: 60 * 60 * 24 * 30 });
      return back(409, { gift_code: 'That gift card’s balance just changed. Please try again.' });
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
        return back(502, {}, [], 'We couldn’t open the card checkout just now. Your bag is safe. Please try again in a minute, or call the store.');
      }
    }
    cookies.delete(BAG_COOKIE, { path: '/' });
    redirect(303, paymentUrl(order)!);
  },
};

function shipFieldsToFix(f: ShipFields): string[] {
  const wrong: string[] = [];
  if (f.ship_line1.length < 3) wrong.push('ship_line1');
  if (f.ship_city.length < 2) wrong.push('ship_city');
  if (!/^[A-Z]{2}$/.test(f.ship_state)) wrong.push('ship_state');
  if (!/^\d{5}(-\d{4})?$/.test(f.ship_zip)) wrong.push('ship_zip');
  return wrong;
}
