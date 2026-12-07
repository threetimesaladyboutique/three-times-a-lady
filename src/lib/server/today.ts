import { storeToday } from '$lib/dates';
import { money } from '$lib/money';
import type { Settings } from '$lib/settings';
import type { Order } from './orders';

export type TodayStep = 'to_order' | 'on_the_way' | 'ready_for_pickup';

export type TodayItem = {
  number: string;
  customer: string;
  phone: string;
  items: string;
  total: string;
  days: number;
  test: boolean;
};

export type Today = Record<TodayStep, TodayItem[]> & { summary: string };

export const TODAY_STEPS: { step: TodayStep; status: Order['status']; heading: string; since: string }[] = [
  { step: 'to_order', status: 'paid', heading: 'Order from your supplier', since: 'paid' },
  { step: 'on_the_way', status: 'ordered', heading: 'On the way', since: 'ordered' },
  { step: 'ready_for_pickup', status: 'ready', heading: 'Ready for pickup', since: 'ready' },
];

type DatedOrder = Order & { ordered_at?: string | null; ready_at?: string | null };

export function todayList(orders: DatedOrder[], now: Date): Today {
  const since: Record<TodayStep, (o: DatedOrder) => string | null> = {
    to_order: (o) => o.paid_at,
    on_the_way: (o) => o.ordered_at ?? null,
    ready_for_pickup: (o) => o.ready_at ?? null,
  };
  const today = Object.fromEntries(
    TODAY_STEPS.map(({ step, status }) => [
      step,
      orders
        .filter((o) => o.status === status)
        .map((o) => ({
          number: o.number,
          customer: o.customer_name,
          phone: o.phone,
          items: o.items.map((i) => `${i.name}${i.quantity > 1 ? ` × ${i.quantity}` : ''}`).join(', '),
          total: money(o.total_cents),
          days: daysSince(since[step](o) ?? o.created_at, now),
          test: o.is_test,
        }))
        .sort((a, b) => b.days - a.days),
    ]),
  ) as Record<TodayStep, TodayItem[]>;
  return { ...today, summary: todaySummary(today) };
}

export function todaySummary(t: Record<TodayStep, TodayItem[]>): string {
  const parts = [
    t.to_order.length ? `${t.to_order.length} to order from your supplier` : '',
    t.on_the_way.length ? `${t.on_the_way.length} on the way` : '',
    t.ready_for_pickup.length ? `${t.ready_for_pickup.length} ready for pickup` : '',
  ].filter(Boolean);
  return parts.length ? `${parts.join(', ')}.` : 'Nothing to do today.';
}

export function waitingText(step: TodayStep, days: number): string {
  const when = days === 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
  return `${TODAY_STEPS.find((s) => s.step === step)!.since} ${when}`;
}

export function morningEmail(s: Settings, t: Today, origin: string): { subject: string; text: string } | null {
  if (TODAY_STEPS.every(({ step }) => t[step].length === 0)) return null;
  const lines = [`Good morning! Here's what your store needs today: ${t.summary}`];
  for (const { step, heading } of TODAY_STEPS) {
    if (t[step].length === 0) continue;
    lines.push('', `${heading.toUpperCase()} (${t[step].length})`);
    for (const o of t[step]) lines.push(`- ${o.number} · ${o.customer} · ${o.items} · ${o.total} · ${waitingText(step, o.days)}${o.test ? ' · TEST' : ''}`);
  }
  lines.push('', `Mark them done in your store manager: ${origin}/admin`);
  return { subject: `Today at ${s.store.name}: ${t.summary.replace(/\.$/, '')}`, text: lines.join('\n') };
}

function daysSince(stamp: string, now: Date): number {
  const at = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(stamp) ? stamp : `${stamp.replace(' ', 'T')}Z`);
  if (Number.isNaN(at.getTime())) return 0;
  const day = (d: Date) => Date.parse(`${storeToday(d)}T00:00:00Z`);
  return Math.max(0, Math.round((day(now) - day(at)) / 86_400_000));
}
