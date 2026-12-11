import { ALREADY_PAID, cancelOrderAndLink } from '$lib/server/square';
import { fail } from '@sveltejs/kit';
import { moveOrder, moveOrderBack, ownerOrder, ownerOrders, setTracking, type OrderStatus } from '$lib/server/orders';
import { ownerOnly } from '$lib/server/owner/sessions';
import { publicOrigin } from '$lib/server/mcp/env';
import { CHANGE_GUIDE } from '$lib/server/mcp/tools';
import { orderEmailsOff } from '$lib/server/orderEmail';
import { tellShopperItShipped } from '$lib/server/shopperEmail';
import { TODAY_STEPS, todayList, waitingText } from '$lib/server/today';
import type { Actions, PageServerLoad } from './$types';

const TABS = ['open', 'pending_payment', 'picked_up', 'cancelled', 'all'] as const;
const MOVES: OrderStatus[] = ['ordered', 'ready', 'picked_up', 'cancelled'];
const BACK_TO: OrderStatus[] = ['paid', 'ordered', 'ready'];
const SAID: Partial<Record<OrderStatus, string>> = { ordered: 'marked as ordered', ready: 'marked ready for pickup', picked_up: 'marked picked up', cancelled: 'cancelled' };

export const load: PageServerLoad = async ({ locals, url, platform }) => {
  const asked = url.searchParams.get('show');
  const show = (TABS as readonly string[]).includes(asked ?? '') ? (asked as (typeof TABS)[number]) : 'open';
  const muse = { url: `${publicOrigin(platform!.env)}/mcp`, examples: CHANGE_GUIDE.map((g) => g.she_says) };
  const orders = await ownerOrders(locals.db, show, 100);
  const openOrders = show === 'open' ? orders : await ownerOrders(locals.db, 'open', 100);
  const dingOrders = openOrders.map((o) => ({ number: o.number, status: o.status }));
  const today = show === 'open' ? todayList(orders, new Date()) : null;
  const giftSales = orders.filter((o) => o.kind === 'gift_card');
  const giftCodes: Record<string, string> = {};
  const giftFor: Record<string, string> = {};
  if (giftSales.length) {
    const { results } = await locals.db
      .prepare(`SELECT order_id, code, to_name FROM gift_cards WHERE status != 'pending' AND order_id IN (${giftSales.map(() => '?').join(',')})`)
      .bind(...giftSales.map((o) => o.id))
      .all<{ order_id: number; code: string; to_name: string }>();
    for (const row of results) {
      const sale = giftSales.find((o) => o.id === row.order_id);
      if (sale) giftCodes[sale.number] = row.code;
      if (sale && row.to_name) giftFor[sale.number] = row.to_name;
    }
  }
  const waiting: Record<string, string> = {};
  if (today) for (const { step } of TODAY_STEPS) for (const o of today[step]) waiting[o.number] = waitingText(step, o.days);
  return { show, orders, today: today ? { summary: today.summary, steps: TODAY_STEPS.map(({ step, status, heading }) => ({ status, heading, numbers: today[step].map((o) => o.number) })) } : null, waiting, giftCodes, giftFor, dingOrders, muse, mailOff: orderEmailsOff(platform!.env, locals.settings) !== null };
};

export const actions: Actions = {
  move: async ({ locals, request, platform }) => {
    ownerOnly(locals);
    const form = await request.formData();
    const number = String(form.get('number') ?? '');
    const to = String(form.get('to') ?? '') as OrderStatus;
    if (!MOVES.includes(to)) return fail(422, { problem: 'Pick what happened to the order.' });
    try {
      const from = (await ownerOrder(locals.db, number))?.status;
      let order = to === 'cancelled' ? await cancelOrderAndLink(platform!.env, locals.db, number, '') : await moveOrder(locals.db, number, to, '');
      if (to === 'cancelled' && order.status !== 'cancelled') return { done: `${order.number}: ${ALREADY_PAID}` };
      const tracking = String(form.get('tracking') ?? '').trim();
      if (order.ship && to === 'picked_up' && tracking) order = await setTracking(locals.db, order.number, tracking);
      const undo = from && BACK_TO.includes(from) ? { action: '?/moveBack', fields: { number: order.number, from, to } } : undefined;
      const said = order.ship && to === 'picked_up' ? 'marked shipped' : order.ship && to === 'ordered' ? 'marked ordered, shipping to the customer' : order.ship && to === 'ready' ? 'marked here, ready to ship' : SAID[to];
      const emailed = to === 'picked_up' ? await tellShopperItShipped(platform!.env, locals.settings, locals.db, order) : '';
      return { done: `${order.number}: ${said}.${emailed ? ` ${emailed}` : ''}`, undo };
    } catch (e) {
      return fail(409, { problem: (e as Error).message });
    }
  },
  tracking: async ({ locals, request }) => {
    ownerOnly(locals);
    const form = await request.formData();
    try {
      const order = await setTracking(locals.db, String(form.get('number') ?? ''), String(form.get('tracking') ?? ''));
      return { done: order.tracking ? `${order.number}: tracking number saved.` : `${order.number}: tracking number removed.` };
    } catch (e) {
      return fail(409, { problem: (e as Error).message });
    }
  },
  moveBack: async ({ locals, request }) => {
    ownerOnly(locals);
    const form = await request.formData();
    const from = String(form.get('from') ?? '') as OrderStatus;
    const to = String(form.get('to') ?? '') as OrderStatus;
    if (!BACK_TO.includes(from) || !MOVES.includes(to)) return fail(422, { problem: 'That order can’t be put back.' });
    try {
      const order = await moveOrderBack(locals.db, String(form.get('number') ?? ''), from, to);
      return { done: `${order.number}: put back.` };
    } catch (e) {
      return fail(409, { problem: (e as Error).message });
    }
  },
};
