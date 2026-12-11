import { error } from '@sveltejs/kit';
import { findOrder, isPaid, markPaid } from '$lib/server/orders';
import { cardForOrder } from '$lib/server/giftCards';
import { paymentUrl } from '$lib/server/payments';
import { squarePaidReference } from '$lib/server/square';
import { tellOwnerAboutOrder } from '$lib/server/orderEmail';
import { emptyBagFor } from '../../bagOrder.server';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, params, url, platform, cookies }) => {
  const key = url.searchParams.get('key');
  let order = key ? await findOrder(locals.db, params.number, key) : null;
  if (!order) error(404, 'We couldn’t find that order.');
  if (order.status === 'pending_payment' && order.payment_driver === 'square' && order.provider_order_id && platform?.env.SQUARE_ACCESS_TOKEN) {
    try {
      const ref = await squarePaidReference(platform.env, order.provider_order_id, order.total_cents);
      if (ref && (await markPaid(locals.db, order, ref))) {
        console.log(await tellOwnerAboutOrder(platform.env, locals.settings, order));
        order = (await findOrder(locals.db, params.number, key!))!;
      }
    } catch (e) {
      console.error('Square check failed', order.number, e instanceof Error ? e.message : e);
    }
  }
  const card = order.kind === 'gift_card' && isPaid(order) ? await cardForOrder(locals.db, order.id) : null;
  const emptied = emptyBagFor(locals, cookies, order);
  return {
    order,
    ...(emptied ? { bagCount: 0 } : {}),
    payUrl: order.status === 'pending_payment' ? paymentUrl(order) : null,
    giftCard: card && card.status !== 'pending' ? { code: card.code, amount_cents: card.amount_cents, balance_cents: card.balance_cents, to_name: card.to_name, message: card.message, void: card.status === 'void' } : null,
  };
};
