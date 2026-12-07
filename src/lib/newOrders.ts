export type OrderStub = { number: string; status: string };

const PAST_PAYMENT = new Set(['paid', 'ordered', 'ready', 'picked_up', 'cancelled']);

export function knownNumbers(orders: OrderStub[]): Set<string> {
  return new Set(orders.filter((o) => PAST_PAYMENT.has(o.status)).map((o) => o.number));
}

export function newPaidOrders(seen: Set<string>, orders: OrderStub[]): string[] {
  return orders.filter((o) => o.status === 'paid' && !seen.has(o.number)).map((o) => o.number);
}
