import { PhotoProblem, readPicture } from './images';
import { OwnerProblem } from './purses';
import type { KitPicture, SetupProfile } from './setup';

export const KIT_FILE = 'store-kit.json';
const KIT_PARTS = ['sections', 'store_setup', 'brand_images', 'owner_photo', 'top_photo'] as const;
const PHOTO_PARTS = ['owner_photo', 'top_photo'] as const;

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const baseName = (name: string) => name.toLowerCase().split(/[\\/]/).pop() ?? '';

export async function kitProfile(files: File[]): Promise<SetupProfile> {
  const kits = files.filter((f) => baseName(f.name).endsWith('.json'));
  if (kits.length === 0) throw new OwnerProblem(`Pick the kit's ${KIT_FILE} file together with its pictures.`);
  if (kits.length > 1) throw new OwnerProblem('Pick just one kit file (the .json) with its pictures.');
  const kit = kits[0];
  let raw: unknown;
  try {
    raw = JSON.parse(await kit.text());
  } catch {
    throw new OwnerProblem(`${kit.name} isn't a kit file this store can read.`);
  }
  if (!isObject(raw)) throw new OwnerProblem(`${kit.name} isn't a kit file this store can read.`);
  for (const key of Object.keys(raw)) {
    if (!(KIT_PARTS as readonly string[]).includes(key)) throw new OwnerProblem(`"${key}" isn't part of a kit. Parts: ${KIT_PARTS.join(', ')}.`);
  }

  const byName = new Map(files.map((f) => [baseName(f.name), f]));
  const picture = async (field: string, ref: unknown): Promise<KitPicture> => {
    if (!isObject(ref) || typeof ref.file !== 'string' || ref.file.trim() === '') throw new OwnerProblem(`${field} should name a picture file, like {"file": "logo.png"}.`);
    const file = byName.get(baseName(ref.file));
    if (!file) throw new OwnerProblem(`The kit uses ${ref.file} for ${field}, but that file wasn't picked. Pick it along with ${kit.name}.`);
    try {
      return { picture: readPicture(new Uint8Array(await file.arrayBuffer())) };
    } catch (e) {
      if (e instanceof PhotoProblem) throw new OwnerProblem(`${ref.file}: ${e.message}`);
      throw e;
    }
  };

  const profile: SetupProfile = {};
  if (raw.sections !== undefined) profile.sections = raw.sections as SetupProfile['sections'];
  if (raw.store_setup !== undefined) profile.store_setup = raw.store_setup as SetupProfile['store_setup'];
  if (raw.brand_images !== undefined) {
    if (!isObject(raw.brand_images)) throw new OwnerProblem('brand_images should list each logo with its file, like {"logo": {"file": "logo.png"}}.');
    const images: Record<string, KitPicture> = {};
    for (const [field, ref] of Object.entries(raw.brand_images)) images[field] = await picture(field, ref);
    profile.brand_images = images as SetupProfile['brand_images'];
  }
  for (const part of PHOTO_PARTS) {
    if (raw[part] !== undefined) profile[part] = await picture(part, raw[part]);
  }
  return profile;
}
