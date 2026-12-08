import { fail } from '@sveltejs/kit';
import { OwnerProblem } from '$lib/server/owner/purses';
import { ownerOnly } from '$lib/server/owner/sessions';
import { addStyle, MAX_STYLES, moveStyle, removeStyle, renameStyle, styleList } from '$lib/server/owner/styles';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => ({ styles: await styleList(locals.db), max: MAX_STYLES });

async function attempt(fn: () => Promise<string>) {
  try {
    return { done: await fn() };
  } catch (e) {
    if (e instanceof OwnerProblem) return fail(409, { problem: e.message });
    throw e;
  }
}

const idFrom = (form: FormData) => Number(form.get('id'));
const purseCount = (n: number) => (n === 1 ? '1 purse' : `${n} purses`);

export const actions: Actions = {
  add: async ({ locals, request }) => {
    ownerOnly(locals);
    const form = await request.formData();
    return attempt(async () => `Added the style ${(await addStyle(locals.db, String(form.get('name') ?? ''))).name}.`);
  },
  rename: async ({ locals, request }) => {
    ownerOnly(locals);
    const form = await request.formData();
    return attempt(async () => {
      const { style, was } = await renameStyle(locals.db, idFrom(form), String(form.get('name') ?? ''));
      return style.name === was ? 'Nothing to save. It’s already called that.' : `Renamed ${was} to ${style.name}.`;
    });
  },
  remove: async ({ locals, request }) => {
    ownerOnly(locals);
    const form = await request.formData();
    return attempt(async () => {
      const { removed, purses } = await removeStyle(locals.db, idFrom(form));
      return purses ? `Removed the style ${removed}. ${purseCount(purses)} now ${purses === 1 ? 'has' : 'have'} no style.` : `Removed the style ${removed}.`;
    });
  },
  move: async ({ locals, request }) => {
    ownerOnly(locals);
    const form = await request.formData();
    const to = form.get('to') === 'up' ? 'up' : 'down';
    return attempt(async () => {
      await moveStyle(locals.db, idFrom(form), to);
      return 'Order saved.';
    });
  },
};
