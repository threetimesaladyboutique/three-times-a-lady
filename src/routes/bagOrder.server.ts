import type { Cookies } from '@sveltejs/kit';
import { BAG_COOKIE } from '$lib/server/bag';
import { findOrder, isPaid, type Order } from '$lib/server/orders';

export const BAG_ORDER_COOKIE = 'bag_order';

const settling = new WeakMap<App.Locals, Promise<void>>();

export function rememberBagOrder(cookies: Cookies, order: Pick<Order, 'number' | 'access_key'>): void {
  cookies.set(BAG_ORDER_COOKIE, `${order.number}.${order.access_key}`, { path: '/', httpOnly: true, sameSite: 'lax', maxAge: 60 * 60 * 24 * 30 });
}

export function emptyBagFor(locals: App.Locals, cookies: Cookies, order: Pick<Order, 'number' | 'access_key' | 'status'>): boolean {
  if (cookies.get(BAG_ORDER_COOKIE) !== `${order.number}.${order.access_key}` || order.status === 'pending_payment') return false;
  cookies.delete(BAG_ORDER_COOKIE, { path: '/' });
  if (!isPaid(order)) return false;
  cookies.delete(BAG_COOKIE, { path: '/' });
  locals.bag = new Map();
  return true;
}

export function settleBag(locals: App.Locals, cookies: Cookies): Promise<void> {
  let run = settling.get(locals);
  if (!run) {
    run = (async () => {
      const marker = cookies.get(BAG_ORDER_COOKIE) ?? '';
      const at = marker.lastIndexOf('.');
      if (at < 1) return;
      const order = await findOrder(locals.db, marker.slice(0, at), marker.slice(at + 1));
      if (order) emptyBagFor(locals, cookies, order);
      else cookies.delete(BAG_ORDER_COOKIE, { path: '/' });
    })();
    settling.set(locals, run);
  }
  return run;
}
