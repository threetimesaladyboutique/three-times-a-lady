import type { StoreEnv } from './mcp/env';
import type { GiftCard } from './giftCards';
import { testPaymentsOn } from './payments';
import { squareLive } from './square';

export function isTestPayment(env: Pick<StoreEnv, 'PAYMENT_DRIVER' | 'SQUARE_ACCESS_TOKEN' | 'SQUARE_ENVIRONMENT'>): boolean {
  return testPaymentsOn(env) || !squareLive(env);
}

export function cardModeProblem(card: Pick<GiftCard, 'is_test'>, testOrder: boolean): string | null {
  if (card.is_test === 1 && !testOrder) return 'That gift card was made while the store was in test mode, so it can’t pay for a real order.';
  if (card.is_test !== 1 && testOrder) return 'That is a real gift card, so it can’t be used while the store is in test mode. Its balance is safe.';
  return null;
}
