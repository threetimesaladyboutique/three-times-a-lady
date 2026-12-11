import { error, fail } from '@sveltejs/kit';
import { asChanges, colorList, readFields, readUploads, type PurseFields } from '$lib/server/admin/purseForm';
import type { Product } from '$lib/server/catalog';
import { tracked, undoFromForm } from '$lib/server/admin/tracked';
import { changePurse, cleanColors, movePhoto, setPhotoColor, OwnerProblem, photoOrder, planMove, purse, removePhoto, storePictures, styles } from '$lib/server/owner/purses';
import { ownerOnly } from '$lib/server/owner/sessions';
import type { Actions, PageServerLoad } from './$types';

function sameColors(typed: string, saved: string[]): boolean {
  try {
    return cleanColors(colorList(typed)).join('\n') === saved.join('\n');
  } catch {
    return false;
  }
}

const NOTHING = 'Nothing to save. It’s already like that.';
const asCents = (text: string) => Math.round(Number(text.replace(/[$,\s]/g, '')) * 100);

function sameAsSaved(fields: PurseFields, saved: Product): boolean {
  return (
    fields.name === saved.name &&
    asCents(fields.price) === saved.price_cents &&
    (fields.sale_price === '' ? saved.sale_price_cents === null : asCents(fields.sale_price) === saved.sale_price_cents) &&
    fields.description.replace(/\r\n/g, '\n') === saved.description &&
    fields.style === (saved.category_slug ?? '') &&
    fields.status === saved.status &&
    fields.sold === Boolean(saved.sold_out) &&
    sameColors(fields.colors, saved.colors)
  );
}

function purseId(raw: string): number {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) error(404, 'Not found');
  return id;
}

async function owned(db: D1Database, purseIdValue: number, photoId: number): Promise<boolean> {
  return (await db.prepare('SELECT 1 FROM photos WHERE id = ? AND product_id = ?').bind(photoId, purseIdValue).first()) !== null;
}

export const load: PageServerLoad = async ({ locals, params, url }) => {
  const id = purseId(params.id);
  try {
    const added = Number(url.searchParams.get('added'));
    return { product: await purse(locals.db, id), styles: await styles(locals.db), added: url.searchParams.has('added'), addedChange: Number.isInteger(added) && added > 0 ? added : null };
  } catch (e) {
    if (e instanceof OwnerProblem) error(404, 'That purse isn’t here anymore.');
    throw e;
  }
};

export const actions: Actions = {
  save: async ({ locals, params, request, platform }) => {
    ownerOnly(locals);
    const id = purseId(params.id);
    const form = await request.formData();
    const fields = readFields(form);
    const uploads = await readUploads(form);
    if (uploads.problems.length) return fail(422, { fields, problems: uploads.problems });
    try {
      if (uploads.pictures.length === 0 && sameAsSaved(fields, await purse(locals.db, id))) return { done: NOTHING, change_id: null };
      const { change_id } = await tracked(
        locals.db,
        { purses: [id] },
        async () => {
          await changePurse(locals.db, id, asChanges(fields));
          await storePictures(locals.db, platform!.env.PHOTOS, id, uploads.pictures);
        },
        () => `Changed purse "${fields.name}"${uploads.pictures.length ? ` and added ${uploads.pictures.length} photo${uploads.pictures.length === 1 ? '' : 's'}` : ''}`,
      );
      return { done: change_id === null ? NOTHING : 'Saved.', change_id };
    } catch (e) {
      if (e instanceof OwnerProblem) return fail(422, { fields, problems: [e.message] });
      throw e;
    }
  },
  addPhotos: async ({ locals, params, request, platform }) => {
    ownerOnly(locals);
    const id = purseId(params.id);
    const uploads = await readUploads(await request.formData());
    if (uploads.problems.length) return fail(422, { problems: uploads.problems });
    if (uploads.pictures.length === 0) return fail(422, { problems: ['Pick a photo first.'] });
    try {
      const { name } = await purse(locals.db, id);
      const n = uploads.pictures.length;
      const { change_id } = await tracked(locals.db, { purses: [id] }, () => storePictures(locals.db, platform!.env.PHOTOS, id, uploads.pictures), () => `Added ${n} photo${n === 1 ? '' : 's'} to "${name}"`);
      return { done: n === 1 ? 'Photo added.' : `${n} photos added.`, change_id };
    } catch (e) {
      if (e instanceof OwnerProblem) return fail(422, { problems: [e.message] });
      throw e;
    }
  },
  movePhoto: async ({ locals, params, request }) => {
    ownerOnly(locals);
    const id = purseId(params.id);
    const form = await request.formData();
    const photo = Number(form.get('photo_id'));
    const to = Number(form.get('to'));
    if (!(await owned(locals.db, id, photo)) || !(await owned(locals.db, id, to))) return fail(404, { problems: ['That photo isn’t on this purse.'] });
    const { name } = await purse(locals.db, id);
    const plan = planMove(await photoOrder(locals.db, id), photo, to);
    const { change_id } = await tracked(locals.db, { purses: [id] }, () => movePhoto(locals.db, plan), () => `Changed the photo order of "${name}"`);
    return { done: 'Photo moved.', change_id };
  },
  photoColor: async ({ locals, params, request }) => {
    ownerOnly(locals);
    const id = purseId(params.id);
    const form = await request.formData();
    const photo = Number(form.get('photo_id'));
    if (!(await owned(locals.db, id, photo))) return fail(404, { problems: ['That photo isn’t on this purse.'] });
    const { name } = await purse(locals.db, id);
    try {
      const { change_id, result: { color } } = await tracked(locals.db, { purses: [id] }, () => setPhotoColor(locals.db, photo, String(form.get('color') ?? '')), (r) => (r.color ? `Set a photo of "${name}" to show ${r.color}` : `Took the color off a photo of "${name}"`));
      return { done: color ? `This photo now shows when a shopper picks ${color}.` : 'This photo no longer goes with a color.', change_id };
    } catch (e) {
      if (e instanceof OwnerProblem) return fail(422, { problems: [e.message] });
      throw e;
    }
  },
  undo: async ({ locals, request }) => {
    ownerOnly(locals);
    return undoFromForm(locals.db, await request.formData());
  },
  removePhoto: async ({ locals, params, request }) => {
    ownerOnly(locals);
    const id = purseId(params.id);
    const photo = Number((await request.formData()).get('photo_id'));
    if (!(await owned(locals.db, id, photo))) return fail(404, { problems: ['That photo isn’t on this purse.'] });
    const { name } = await purse(locals.db, id);
    const { change_id } = await tracked(locals.db, { purses: [id] }, () => removePhoto(locals.db, photo), () => `Removed a photo from "${name}"`);
    return { done: 'Photo removed.', change_id };
  },
};
