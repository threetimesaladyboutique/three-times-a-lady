import { applyAction } from '$app/forms';
import type { ActionResult } from '@sveltejs/kit';

type Update = (options?: { reset?: boolean; invalidateAll?: boolean }) => Promise<void>;

export const DID_NOT_SEND = 'That didn’t go through. Check your connection and try again.';
export const OUR_SIDE = 'Something went wrong on our side. Nothing was lost. Please try again.';

export async function settle(result: ActionResult, update: Update, reset = false): Promise<void> {
  const status = result.type === 'error' ? result.status : 200;
  if (result.type !== 'error' || (status !== undefined && status < 500)) return update({ reset });
  await applyAction({ type: 'failure', status: status ?? 503, data: { problem: status === undefined ? DID_NOT_SEND : OUR_SIDE } });
}

export const keep = () => async ({ result, update }: { result: ActionResult; update: Update }) => settle(result, update);
