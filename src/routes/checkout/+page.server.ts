import { fail, redirect } from '@sveltejs/kit';
import { BAG_COOKIE, bagLines, serializeBag, subtotal } from '$lib/server/bag';
import { cancelUnpaid, createOrder, NO_TAX, setPaymentLink, validateCustomer, validateShipping, type SalesTax } from '$lib/server/orders';
import { arkansasRate, assetTables, TaxAddressProblem, taxCents } from '$lib/server/tax/arkansas';
import { storeToday } from '$lib/dates';
import { pickupOffered, shippingCents } from '$lib/settings';
import { orderUrl, paymentDriver, paymentUrl } from '$lib/server/payments';
import { createPaymentLink, squareLive } from '$lib/server/square';
import { publicOrigin } from '$lib/server/mcp/env';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
  const { lines, notes } = await bagLines(locals.db, locals.bag, locals.settings);
  if (lines.length === 0) redirect(303, '/bag');
  const sub = subtotal(lines);
  return { lines, notes, subtotal: sub, shipping: shippingCents(locals.settings, sub), pickup: pickupOffered(locals.settings) };
};

const MAX_TAX_ROUNDING = 2;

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
    const typed = { ...customer, ...shipping.fields, fulfillment: ship ? 'ship' : 'pickup' };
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
    let driver: ReturnType<typeof paymentDriver>;
    try {
      driver = paymentDriver(env);
    } catch (e) {
      console.error('Checkout is not set up', e instanceof Error ? e.message : e);
      return fail(503, { customer: typed, errors: {} as typeof errors, payProblem: 'Card checkout is being set up right now. Your bag is safe. Please call the store to order, or try again later.' });
    }
    let order = await createOrder(locals.db, locals.settings, lines, customer, driver, driver === 'test' || !squareLive(env), {
      ship,
      ship_address: ship ? shipping.address : '',
      shipping_cents: ship ? (shipCost ?? 0) : 0,
    }, tax);
    if (driver === 'square') {
      try {
        const link = await createPaymentLink(env, order, `${publicOrigin(env)}${orderUrl(order)}`);
        const squareTax = order.tax_cents > 0 ? link.taxCents : order.tax_cents;
        if (squareTax === null || Math.abs(squareTax - order.tax_cents) > MAX_TAX_ROUNDING || (link.totalCents !== null && link.totalCents !== order.subtotal_cents + order.shipping_cents + squareTax)) {
          throw new Error(`Square total ${link.totalCents} (tax ${link.taxCents}) does not match order ${order.number} total ${order.total_cents} (tax ${order.tax_cents})`);
        }
        order = await setPaymentLink(locals.db, order, link.orderId, link.url, squareTax);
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
