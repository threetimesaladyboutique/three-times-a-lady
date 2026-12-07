import { fail } from '@sveltejs/kit';
import { changeSettings } from '$lib/server/owner/settings';
import { OwnerProblem } from '$lib/server/owner/purses';
import { ownerOnly } from '$lib/server/owner/sessions';
import { loadSettings } from '$lib/server/settings';
import { plainPhotoProblem } from '$lib/server/admin/purseForm';
import { PhotoProblem, readPicture } from '$lib/server/owner/images';
import { clearStorePhoto, setStorePhoto, STORE_PHOTO_SPOTS, type StorePhotoSpot } from '$lib/server/owner/storePhotos';
import { THEME_COLORS, themeChanges } from '$lib/server/admin/themeForm';
import { DEFAULT_SETTINGS, SCRIPT_FONTS } from '$lib/settings';
import { tracked, undoFromForm } from '$lib/server/admin/tracked';
import { publicOrigin } from '$lib/server/mcp/env';
import { orderEmailsOff, sendTestOrderEmail } from '$lib/server/orderEmail';
import type { EditableSection } from '$lib/server/owner/settings';
import { kitProfile } from '$lib/server/owner/kit';
import { applySetup } from '$lib/server/owner/setup';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
  const s = await loadSettings(locals.db);
  return {
    newStore: s.store.name === DEFAULT_SETTINGS.store.name,
    emails: { notify: s.store.notify_emails.join(', '), from: s.store.order_email_from },
    banner: s.banner,
    hours: s.hours,
    closures: s.closures,
    aboutPhoto: s.about.photo_key,
    homePhoto: s.home.hero_photo_key,
    aboutOn: s.about.enabled,
    theme: s.theme,
    colors: THEME_COLORS,
    fonts: SCRIPT_FONTS,
    about: { enabled: s.about.enabled, lead: s.about.lead, quote: s.about.quote, story: s.about.story, story_is_sample: s.about.story_is_sample },
    home: { hero_title: s.home.hero_title, hero_script: s.home.hero_script, hero_text: s.home.hero_text },
    contact: pick(s.store, CONTACT_KEYS),
    pickup: { pickup_instructions: s.fulfillment.pickup_instructions, shipping_on: s.fulfillment.shipping_on, pickup_on: s.fulfillment.pickup_on !== false, shipping_price: s.fulfillment.shipping_price ? String(s.fulfillment.shipping_price) : '', free_shipping_over: s.fulfillment.free_shipping_over ? String(s.fulfillment.free_shipping_over) : '', shipping_note: s.fulfillment.shipping_note, returns: s.policies.returns, made_to_order: s.catalog.made_to_order, lead_time: s.catalog.lead_time, show_sold: s.catalog.show_sold },
  };
};

function rows<A extends string, B extends string>(form: FormData, a: A, b: B): Record<A | B, string>[] {
  const left = form.getAll(a).map(String);
  const right = form.getAll(b).map(String);
  return left.map((v, i) => ({ [a]: v.trim(), [b]: (right[i] ?? '').trim() }) as Record<A | B, string>).filter((r) => r[a] !== '' || r[b] !== '');
}

async function problemWith(fn: () => Promise<unknown>): Promise<string | null> {
  try {
    await fn();
    return null;
  } catch (e) {
    if (e instanceof OwnerProblem) return e.message;
    throw e;
  }
}

const NOTHING = 'Nothing to save. It’s already like that.';

function asLink(text: string): string {
  if (text === '' || /^https:\/\//i.test(text)) return text;
  return `https://${text.replace(/^http:\/\//i, '')}`;
}

const CONTACT_KEYS = ['phone', 'address_line1', 'address_line2', 'city', 'state', 'zip', 'address_note', 'facebook_url'] as const;

function pick<T extends Record<string, unknown>, K extends keyof T>(from: T, keys: readonly K[]): Pick<T, K> {
  return Object.fromEntries(keys.map((k) => [k, from[k]])) as Pick<T, K>;
}

function changedOnly(current: Record<string, unknown>, next: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(next).filter(([k, v]) => current[k] !== v));
}

function texts<K extends string>(f: FormData, keys: readonly K[]): Record<K, string> {
  return Object.fromEntries(keys.map((k) => [k, String(f.get(k) ?? '').replace(/\r\n?/g, '\n').trim()])) as Record<K, string>;
}

async function saveSections(db: D1Database, label: string, parts: [EditableSection, Record<string, unknown>][]): Promise<{ problem: string } | { done: string; change_id: number | null }> {
  const s = await loadSettings(db);
  const changes = parts.map(([section, next]) => [section, changedOnly(s[section] as Record<string, unknown>, next)] as const).filter(([, c]) => Object.keys(c).length > 0);
  if (changes.length === 0) return { done: NOTHING, change_id: null };
  let problem: string | null = null;
  const { change_id } = await tracked(
    db,
    { settings: changes.map(([section]) => section) },
    async () => {
      for (const [section, c] of changes) {
        problem = await problemWith(() => changeSettings(db, section, c));
        if (problem) return;
      }
    },
    () => `Changed ${label}`,
  );
  return problem ? { problem } : { done: `${label[0].toUpperCase()}${label.slice(1)} saved.`, change_id };
}

async function wholeSection(db: D1Database, section: 'hours' | 'closures', label: string, value: unknown): Promise<{ problem: string } | { done: string; change_id: number | null }> {
  let problem: string | null = null;
  const { change_id } = await tracked(
    db,
    { settings: [section] },
    async () => {
      problem = await problemWith(() => changeSettings(db, section, value));
    },
    () => `Changed ${label}`,
  );
  if (problem) return { problem };
  return change_id === null ? { done: NOTHING, change_id } : { done: `${label[0].toUpperCase()}${label.slice(1)} saved.`, change_id };
}

function settled<K extends Record<string, unknown>>(r: { problem: string } | { done: string; change_id: number | null }, keep: K = {} as K) {
  return 'problem' in r ? fail(422, { ...keep, problem: r.problem }) : r;
}

function spotFrom(form: FormData): StorePhotoSpot | null {
  const spot = String(form.get('spot') ?? '');
  return (STORE_PHOTO_SPOTS as readonly string[]).includes(spot) ? (spot as StorePhotoSpot) : null;
}

export const actions: Actions = {
  kit: async ({ locals, request, platform }) => {
    ownerOnly(locals);
    const files = (await request.formData()).getAll('kit').filter((f): f is File => f instanceof File && f.size > 0);
    if (files.length === 0) return fail(422, { problem: 'Pick the kit files first: the .json file and its pictures.' });
    try {
      const profile = await kitProfile(files);
      const { change_id } = await tracked(locals.db, { settings: 'all' }, () => applySetup(locals.db, platform!.env.PHOTOS, profile), (r) => `Set up the store from a kit (${r.changed.join(', ') || 'pictures only'})`);
      return { done: 'Your store is set up from the kit. Open your site to see it.', change_id };
    } catch (e) {
      if (e instanceof OwnerProblem) return fail(422, { problem: e.message });
      throw e;
    }
  },
  photo: async ({ locals, request, platform }) => {
    ownerOnly(locals);
    const form = await request.formData();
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
    const { change_id } = await tracked(locals.db, { settings: [spot] }, () => setStorePhoto(locals.db, platform!.env.PHOTOS, spot, picture), () => (spot === 'about' ? 'Changed your photo' : 'Changed the top photo'));
    return { done: spot === 'about' ? 'Your photo is on the site.' : 'The top photo is on the site.', change_id };
  },
  clearPhoto: async ({ locals, request }) => {
    ownerOnly(locals);
    const spot = spotFrom(await request.formData());
    if (!spot) return fail(422, { problem: 'Pick which photo to remove.' });
    const { change_id } = await tracked(locals.db, { settings: [spot] }, () => clearStorePhoto(locals.db, spot), () => (spot === 'about' ? 'Removed your photo' : 'Removed the top photo'));
    return { done: 'Photo removed.', change_id };
  },
  banner: async ({ locals, request }) => {
    ownerOnly(locals);
    const f = await request.formData();
    const text = (k: string) => String(f.get(k) ?? '').trim();
    const banner = { enabled: f.get('enabled') === 'on', headline: text('headline'), text: text('text'), starts_on: text('starts_on') || null, ends_on: text('ends_on') || null };
    if (banner.enabled && !banner.headline && !banner.text) return fail(422, { banner, problem: 'Type a headline before turning the banner on.' });
    if (banner.starts_on && banner.ends_on && banner.ends_on < banner.starts_on) return fail(422, { banner, problem: 'The end date is before the start date.' });
    return settled(await saveSections(locals.db, 'banner', [['banner', banner]]), { banner });
  },
  hours: async ({ locals, request }) => {
    ownerOnly(locals);
    const hours = rows(await request.formData(), 'label', 'value');
    if (hours.length === 0) return fail(422, { hours, problem: 'Add at least one row of hours.' });
    if (hours.some((h) => !h.label || !h.value)) return fail(422, { hours, problem: 'Each row needs the days and the hours.' });
    return settled(await wholeSection(locals.db, 'hours', 'hours', hours), { hours });
  },
  theme: async ({ locals, request }) => {
    ownerOnly(locals);
    return settled(await saveSections(locals.db, 'colors', [['theme', themeChanges(await request.formData())]]));
  },
  starterColors: async ({ locals }) => {
    ownerOnly(locals);
    const starter = Object.fromEntries([...THEME_COLORS.map((c) => [c.key, DEFAULT_SETTINGS.theme[c.key]]), ['font_script', DEFAULT_SETTINGS.theme.font_script]]) as Record<string, string>;
    const saved = await saveSections(locals.db, 'colors', [['theme', starter]]);
    return settled('done' in saved && saved.change_id !== null ? { ...saved, done: 'Back to the starter colors.' } : saved);
  },
  closures: async ({ locals, request }) => {
    ownerOnly(locals);
    const closures = rows(await request.formData(), 'date', 'note');
    if (closures.some((c) => !c.date)) return fail(422, { closures, problem: 'Pick a date for each closed day.' });
    return settled(await wholeSection(locals.db, 'closures', 'closed days', closures), { closures });
  },
  about: async ({ locals, request }) => {
    ownerOnly(locals);
    const f = await request.formData();
    const about = { enabled: f.get('enabled') === 'on', ...texts(f, ['lead', 'quote', 'story'] as const) };
    return settled(await saveSections(locals.db, 'your story', [['about', about]]), { about });
  },
  home: async ({ locals, request }) => {
    ownerOnly(locals);
    const home = texts(await request.formData(), ['hero_title', 'hero_script', 'hero_text'] as const);
    return settled(await saveSections(locals.db, 'home page words', [['home', home]]), { home });
  },
  contact: async ({ locals, request }) => {
    ownerOnly(locals);
    const typed = texts(await request.formData(), CONTACT_KEYS);
    const contact = { ...typed, facebook_url: asLink(typed.facebook_url) };
    const saved = await saveSections(locals.db, 'phone and address', [['store', contact]]);
    return settled('problem' in saved && saved.problem.startsWith('facebook_url') ? { problem: 'The Facebook link should look like https://facebook.com/yourpage, with no spaces.' } : saved, { contact });
  },
  pickup: async ({ locals, request }) => {
    ownerOnly(locals);
    const f = await request.formData();
    const t = texts(f, ['pickup_instructions', 'returns', 'lead_time', 'shipping_price', 'free_shipping_over', 'shipping_note'] as const);
    const pickup = { ...t, made_to_order: f.get('made_to_order') === 'on', show_sold: f.get('show_sold') === 'on', shipping_on: f.get('shipping_on') === 'on', pickup_on: f.get('pickup_on') === 'on' };
    const dollars = (text: string) => (text === '' ? 0 : Number(text.replace(/[$,\s]/g, '')));
    const price = dollars(t.shipping_price);
    const freeOver = dollars(t.free_shipping_over);
    if (!Number.isFinite(price) || !Number.isFinite(freeOver)) return fail(422, { problem: 'Type the shipping amounts as dollars, like 9.95.', pickup });
    return settled(
      await saveSections(locals.db, 'pickup, shipping and returns', [
        ['fulfillment', { pickup_instructions: t.pickup_instructions, pickup_on: pickup.pickup_on, shipping_on: pickup.shipping_on, shipping_price: price, free_shipping_over: freeOver, shipping_note: t.shipping_note }],
        ['policies', { returns: t.returns }],
        ['catalog', { made_to_order: pickup.made_to_order, lead_time: t.lead_time, show_sold: pickup.show_sold }],
      ]),
      { pickup },
    );
  },
  emails: async ({ locals, request, platform }) => {
    ownerOnly(locals);
    const form = await request.formData();
    const notify = String(form.get('notify') ?? '').split(/[\s,;]+/).map((v) => v.trim()).filter(Boolean);
    const from = String(form.get('from') ?? '').trim();
    const keep = { emails: { notify: String(form.get('notify') ?? ''), from } };
    try {
      const { change_id } = await tracked(locals.db, { settings: ['store'] }, () => applySetup(locals.db, platform!.env.PHOTOS, { store_setup: { notify_emails: notify, order_email_from: from } }), () => 'Changed the order email addresses');
      return { done: 'Order email addresses saved.', change_id };
    } catch (e) {
      if (e instanceof OwnerProblem) return fail(422, { ...keep, problem: e.message.replace(/^store_setup: /, '').replace('notify_emails should be', 'Send new orders to should be').replace('order_email_from should be', 'Send from should be') });
      throw e;
    }
  },
  testEmail: async ({ locals, platform }) => {
    ownerOnly(locals);
    const s = await loadSettings(locals.db);
    const env = { ...platform!.env, PUBLIC_URL: publicOrigin(platform!.env) };
    if (orderEmailsOff(env, s)) return fail(422, { problem: 'Order emails aren’t turned on yet. Ask your website helper to turn them on. Your orders still show under Orders.' });
    const sent = await sendTestOrderEmail(env, s);
    if (sent.includes('failed')) return fail(502, { problem: 'The test email didn’t send. Ask your website helper to check the email setup.' });
    return { done: `Test email sent to ${s.store.notify_emails.join(', ')}. Check your inbox, and your spam folder.` };
  },
  undo: async ({ locals, request }) => {
    ownerOnly(locals);
    return undoFromForm(locals.db, await request.formData());
  },
};
