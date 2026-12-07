import { plainChange, plainLines } from '$lib/server/admin/changeWords';
import { undoFromForm } from '$lib/server/admin/tracked';
import { recentChanges } from '$lib/server/owner/history';
import { ownerOnly } from '$lib/server/owner/sessions';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => ({ changes: (await recentChanges(locals.db, 30, plainLines)).map(plainChange) });

export const actions: Actions = {
  undo: async ({ locals, request }) => {
    ownerOnly(locals);
    return undoFromForm(locals.db, await request.formData());
  },
};
