import { fail } from '@sveltejs/kit';
import { draftOf } from '$lib/pageEditor';
import { savePage } from '$lib/server/admin/pageEditor';
import { clearStorePhotoFromForm, storePhotoFromForm } from '$lib/server/admin/storePhotoForms';
import { undoFromForm } from '$lib/server/admin/tracked';
import { OwnerProblem } from '$lib/server/owner/purses';
import { ownerOnly } from '$lib/server/owner/sessions';
import { loadSettings } from '$lib/server/settings';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
  const s = await loadSettings(locals.db);
  return { saved: draftOf(s), photos: { home: s.home.hero_photo_key, about: s.about.photo_key } };
};

export const actions: Actions = {
  save: async ({ locals, request }) => {
    ownerOnly(locals);
    let sent: unknown;
    try {
      sent = JSON.parse(String((await request.formData()).get('changes') ?? ''));
    } catch {
      return fail(422, { problem: 'That didn’t come through right. Reload the page and try again.' });
    }
    try {
      return await savePage(locals.db, sent);
    } catch (e) {
      if (e instanceof OwnerProblem) return fail(422, { problem: e.message });
      throw e;
    }
  },
  photo: async ({ locals, request, platform }) => {
    ownerOnly(locals);
    return storePhotoFromForm(locals.db, platform!.env.PHOTOS, await request.formData());
  },
  clearPhoto: async ({ locals, request }) => {
    ownerOnly(locals);
    return clearStorePhotoFromForm(locals.db, await request.formData());
  },
  undo: async ({ locals, request }) => {
    ownerOnly(locals);
    return undoFromForm(locals.db, await request.formData());
  },
};
