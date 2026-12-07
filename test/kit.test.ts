import { describe, expect, it } from 'vitest';
import { actions as storeActions } from '../src/routes/admin/store/+page.server';
import { recentChanges, undoChange } from '$lib/server/owner/history';
import { loadSettings } from '$lib/server/settings';
import { db, jpeg, png, store } from './helpers';

const owner = { db, owner: true } as unknown as App.Locals;
type Act = (e: unknown) => Promise<unknown>;
const send = (files: File[]) => {
  const body = new FormData();
  for (const f of files) body.append('kit', f);
  return (storeActions.kit as unknown as Act)({ locals: owner, request: new Request('https://shop.example/admin/store', { method: 'POST', body }), platform: { env: store }, url: new URL('https://shop.example/admin/store') }) as Promise<Record<string, unknown> & { data?: Record<string, unknown>; status?: number }>;
};
const kitFile = (kit: unknown, name = 'store-kit.json') => new File([JSON.stringify(kit)], name, { type: 'application/json' });
const kit = {
  sections: {
    store: { name: 'Kit Test Boutique', city: 'Jonesboro', state: 'AR' },
    home: { in_store_lines: [{ name: 'Jewelry', icon: 'ring' }] },
    about: { facts: [{ big: 'Jonesboro', small: 'Race Street' }] },
  },
  store_setup: { order_prefix: 'KIT-', header_name: 'Kit Test', notify_emails: ['owner@shop.example'], logo_wide: true },
  brand_images: { logo: { file: 'wordmark.png' }, icon: { file: 'brand/icon-64.png' } },
  owner_photo: { file: 'owner.jpg' },
};
const pictures = () => [new File([png(600, 200)], 'wordmark.png', { type: 'image/png' }), new File([png(64, 64)], 'icon-64.png', { type: 'image/png' }), new File([jpeg(800, 1000)], 'owner.jpg', { type: 'image/jpeg' })];

describe('setting up the store from a kit in the store manager', () => {
  it('applies the kit file with its pictures in one step, and one undo puts it all back', async () => {
    const before = JSON.stringify(await loadSettings(db));
    const done = await send([kitFile(kit), ...pictures()]);
    expect(done.done).toBe('Your store is set up from the kit. Open your site to see it.');
    const s = await loadSettings(db);
    expect(s.store.name).toBe('Kit Test Boutique');
    expect(s.store.order_prefix).toBe('KIT-');
    expect(s.store.logo).toMatch(/^\/photos\/store\/brand\/logo-[0-9a-f-]+\.png$/);
    expect(s.store.icon).toMatch(/^\/photos\/store\/brand\/icon-[0-9a-f-]+\.png$/);
    expect(s.about.photo_key).toMatch(/^store\/about\//);
    expect(s.home.in_store_lines).toEqual([{ name: 'Jewelry', icon: 'ring' }]);
    expect(s.about.facts).toEqual([{ big: 'Jonesboro', small: 'Race Street' }]);
    expect(await store.PHOTOS.head(s.store.logo.slice('/photos/'.length))).not.toBeNull();
    const [latest] = await recentChanges(db, 1);
    expect(latest.what).toContain('Set up the store from a kit');
    await undoChange(db, latest.id);
    expect(JSON.stringify(await loadSettings(db))).toBe(before);
  });

  it('names what is missing or wrong and saves nothing', async () => {
    const before = JSON.stringify(await loadSettings(db));
    const problem = async (files: File[]) => ((await send(files)) as { data?: { problem?: string } }).data?.problem;
    expect(await problem([])).toContain('Pick the kit files first');
    expect(await problem(pictures())).toContain('store-kit.json');
    expect(await problem([kitFile(kit), ...pictures().slice(1)])).toContain('wordmark.png for logo');
    expect(await problem([kitFile({ ...kit, extras: true }), ...pictures()])).toContain('"extras" isn\'t part of a kit');
    expect(await problem([new File(['not json'], 'store-kit.json'), ...pictures()])).toContain("isn't a kit file");
    expect(await problem([kitFile({ ...kit, store_setup: { order_prefix: 'kit' } }), ...pictures()])).toContain('order_prefix');
    expect(await problem([kitFile(kit), new File([new Uint8Array([1, 2, 3])], 'wordmark.png'), ...pictures().slice(1)])).toContain('wordmark.png:');
    expect(JSON.stringify(await loadSettings(db))).toBe(before);
  });
});

describe('order email addresses in the store manager', () => {
  const save = (notify: string, from: string) => {
    const body = new FormData();
    body.append('notify', notify);
    body.append('from', from);
    return (storeActions.emails as unknown as Act)({ locals: owner, request: new Request('https://shop.example/admin/store', { method: 'POST', body }), platform: { env: store }, url: new URL('https://shop.example/admin/store') }) as Promise<Record<string, unknown> & { data?: Record<string, unknown> }>;
  };

  it('saves where new orders go and the from address, in plain words when wrong', async () => {
    expect((await save('Pam@Shop.Example, helper@shop.example', 'Orders@Shop.Example')).done).toBe('Order email addresses saved.');
    const s = await loadSettings(db);
    expect(s.store.notify_emails).toEqual(['pam@shop.example', 'helper@shop.example']);
    expect(s.store.order_email_from).toBe('orders@shop.example');
    expect(((await save('not an email', '')) as { data?: { problem?: string } }).data?.problem).toContain('Send new orders to should be');
    expect(((await save('pam@shop.example', 'nope')) as { data?: { problem?: string } }).data?.problem).toContain('Send from should be');
    expect((await loadSettings(db)).store.notify_emails).toEqual(['pam@shop.example', 'helper@shop.example']);
  });
});
