import { STALE_HOLD_MINUTES } from './giftCards';

export const BEING_MADE_SECONDS = 15;
import { cancelUnpaid, findOrderById, markPaid } from './orders';
import { tellOwnerAboutOrder } from './orderEmail';
import { deletePaymentLink, squarePaidReference } from './square';
import type { Settings } from '$lib/settings';

export async function heldOrderIds(db: D1Database, cardId: number, email: string): Promise<number[]> {
  const { results } = await db
    .prepare(
      `SELECT DISTINCT o.id FROM gift_card_uses u JOIN orders o ON o.id = u.order_id
       WHERE u.card_id = ? AND u.released_at IS NULL AND o.status = 'pending_payment' AND (o.created_at <= datetime('now', ?)
         OR (? != '' AND lower(o.email) = ? AND NOT (o.created_at > datetime('now', ?) AND (o.payment_driver = 'gift_card' OR (o.payment_driver = 'square' AND o.provider_order_id IS NULL)))))`,
    )
    .bind(cardId, `-${STALE_HOLD_MINUTES} minutes`, email, email, `-${BEING_MADE_SECONDS} seconds`)
    .all<{ id: number }>();
  return results.map((r) => r.id);
}

export async function freeHolds(db: D1Database, env: App.Platform['env'], s: Settings, cardId: number, email: string): Promise<void> {
  for (const id of await heldOrderIds(db, cardId, email.trim().toLowerCase())) {
    const held = await findOrderById(db, id);
    if (!held) continue;
    try {
      if (held.payment_driver === 'square' && held.provider_order_id) {
        if (!env.SQUARE_ACCESS_TOKEN) continue;
        const ref = await squarePaidReference(env, held.provider_order_id, held.total_cents);
        if (ref) {
          if (await markPaid(db, held, ref)) console.log(await tellOwnerAboutOrder(env, s, held));
          continue;
        }
        if (held.provider_link_id) await deletePaymentLink(env, held.provider_link_id);
      }
      await cancelUnpaid(db, held, 'A newer checkout used the same gift card.');
    } catch (e) {
      console.error('Could not free gift card hold', held.number, e instanceof Error ? e.message : e);
    }
  }
}
