import { fail } from '@sveltejs/kit';
import { PhotoProblem, readPicture } from '$lib/server/owner/images';
import { clearStorePhoto, setStorePhoto, STORE_PHOTO_SPOTS, type StorePhotoSpot } from '$lib/server/owner/storePhotos';
import { plainPhotoProblem } from './purseForm';
import { tracked } from './tracked';

function spotFrom(form: FormData): StorePhotoSpot | null {
  const spot = String(form.get('spot') ?? '');
  return (STORE_PHOTO_SPOTS as readonly string[]).includes(spot) ? (spot as StorePhotoSpot) : null;
}

export async function storePhotoFromForm(db: D1Database, bucket: R2Bucket, form: FormData) {
  const spot = spotFrom(form);
  if (!spot) return fail(422, { problem: 'Pick which photo to change.' });
  const file = form.get('photos') ?? form.get('photo');
  if (!(file instanceof File) || file.size === 0) return fail(422, { problem: 'Pick a photo first.' });
  let picture;
  try {
    picture = readPicture(new Uint8Array(await file.arrayBuffer()));
  } catch (e) {
    if (e instanceof PhotoProblem) return fail(422, { problem: plainPhotoProblem(e.message) });
    throw e;
  }
  const { change_id } = await tracked(db, { settings: [spot] }, () => setStorePhoto(db, bucket, spot, picture), () => (spot === 'about' ? 'Changed your photo' : 'Changed the top photo'));
  return { done: spot === 'about' ? 'Your photo is on the site.' : 'The top photo is on the site.', change_id };
}

export async function clearStorePhotoFromForm(db: D1Database, form: FormData) {
  const spot = spotFrom(form);
  if (!spot) return fail(422, { problem: 'Pick which photo to remove.' });
  const { change_id } = await tracked(db, { settings: [spot] }, () => clearStorePhoto(db, spot), () => (spot === 'about' ? 'Removed your photo' : 'Removed the top photo'));
  return { done: 'Photo removed.', change_id };
}
