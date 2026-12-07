import { describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildServer, STORE_HICCUP, type ToolContext } from '$lib/server/mcp/tools';
import { addedPurse, beforeChange, recordChange } from '$lib/server/owner/history';
import { readPicture } from '$lib/server/owner/images';
import { changePurse, createPurse, storePictures } from '$lib/server/owner/purses';
import { base64, db, jpeg, store } from './helpers';

const photo = { data: base64(jpeg(800, 1000)) };

async function connect(overrides: Partial<ToolContext> = {}) {
  const server = buildServer({ db, bucket: store.PHOTOS, origin: 'https://shop.example', ...overrides });
  const client = new Client({ name: 'muse-test', version: '1.0.0' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return async (name: string, args: Record<string, unknown> = {}) => {
    const res = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
    return res.isError ? { error: res.content[0].text } : JSON.parse(res.content[0].text);
  };
}

function failOnce(match: RegExp): D1Database {
  let armed = true;
  return new Proxy(db, {
    get(target, key) {
      if (key !== 'prepare') {
        const value = Reflect.get(target, key);
        return typeof value === 'function' ? value.bind(target) : value;
      }
      return (sql: string) => {
        if (armed && match.test(sql)) {
          armed = false;
          throw new Error('D1 network connection lost');
        }
        return target.prepare(sql);
      };
    },
  });
}

const purseCount = async (name: string) => (await db.prepare('SELECT COUNT(*) AS n FROM products WHERE name = ?').bind(name).first<{ n: number }>())!.n;

describe('when Muse sends the same add twice', () => {
  it('keeps one purse and says it was already added', async () => {
    const call = await connect();
    const first = await call('add_purse', { name: 'Retry Tote', price: 45, photos: [photo] });
    const again = await call('add_purse', { name: 'Retry Tote', price: 45, photos: [photo] });
    expect(again.already_added).toBe(true);
    expect(again.purse.id).toBe(first.purse.id);
    expect(again.purse.photos).toHaveLength(1);
    expect(await purseCount('Retry Tote')).toBe(1);
  });

  it('adds the photos a first try lost, and puts the purse live', async () => {
    const call = await connect();
    const bare = await call('add_purse', { name: 'Lost Photo Clutch', price: 38 });
    expect(bare.purse.status).toBe('draft');
    const again = await call('add_purse', { name: 'Lost Photo Clutch', price: 38, photos: [photo] });
    expect(again).toMatchObject({ already_added: true, purse: { id: bare.purse.id, status: 'live' } });
    expect(again.purse.photos).toHaveLength(1);
    expect(again.change_id).toEqual(expect.any(Number));
    expect(await purseCount('Lost Photo Clutch')).toBe(1);
  });

  it('still adds a new purse when the price differs, or after the first was undone', async () => {
    const call = await connect();
    await call('add_purse', { name: 'Twin Hobo', price: 40, photos: [photo] });
    await call('add_purse', { name: 'Twin Hobo', price: 42, photos: [photo] });
    expect(await purseCount('Twin Hobo')).toBe(2);
    await call('add_purse', { name: 'Undone Satchel', price: 50, photos: [photo] });
    await call('undo_change', {});
    const fresh = await call('add_purse', { name: 'Undone Satchel', price: 50, photos: [photo] });
    expect(fresh.already_added).toBeUndefined();
    expect(await purseCount('Undone Satchel')).toBe(2);
  });
});

describe('when the store hits a snag', () => {
  it('keeps the purse as a draft with an upload link if the photos cannot be saved', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken = { ...store.PHOTOS, put: async () => Promise.reject(new Error('R2 is down')) } as unknown as R2Bucket;
    const call = await connect({ bucket: broken });
    const added = await call('add_purse', { name: 'Snag Bucket Bag', price: 52, photos: [photo] });
    expect(added.purse.status).toBe('draft');
    expect(added.photo_problems).toEqual(['The photos could not be saved just now.']);
    expect(added.photo_upload_link.url).toMatch(/^https:\/\/shop\.example\/add-photos\//);
    const retried = await (await connect())('add_purse', { name: 'Snag Bucket Bag', price: 52, photos: [photo] });
    expect(retried).toMatchObject({ already_added: true, purse: { status: 'live' } });
    expect(await purseCount('Snag Bucket Bag')).toBe(1);
    errors.mockRestore();
  });

  it('answers in plain words instead of failing the call', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken = { prepare: () => { throw new Error('D1 network connection lost'); } } as unknown as D1Database;
    const call = await connect({ db: broken });
    expect(await call('list_purses', {})).toEqual({ error: STORE_HICCUP });
    expect(errors).toHaveBeenCalled();
    errors.mockRestore();
  });

  it('finishes a purse whose first add died before going live, and records the add so undo works', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const flaky = await connect({ db: failOnce(/^UPDATE products SET .*status = \?/) });
    expect(await flaky('add_purse', { name: 'Half Done Wristlet', price: 33, photos: [photo] })).toEqual({ error: STORE_HICCUP });
    const call = await connect();
    const again = await call('add_purse', { name: 'half done wristlet', price: 33, photos: [photo] });
    expect(again).toMatchObject({ already_added: true, purse: { status: 'live' }, change_id: expect.any(Number) });
    expect(again.purse.photos).toHaveLength(1);
    expect(again.photo_upload_link).toBeUndefined();
    expect(await purseCount('Half Done Wristlet')).toBe(1);
    expect((await call('recent_changes', { limit: 1 })).changes[0].what).toBe('Added purse "Half Done Wristlet"');
    await call('undo_change', {});
    expect((await call('get_purse', { purse_id: again.purse.id })).status).toBe('hidden');
    errors.mockRestore();
  });

  it('trusts the photos actually saved, even when a later step of saving them fails', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const call = await connect({ db: failOnce(/is_sample = 0 WHERE id/) });
    const added = await call('add_purse', { name: 'Stubborn Saddle Bag', price: 61, photos: [photo] });
    expect(added.purse).toMatchObject({ status: 'live' });
    expect(added.purse.photos).toHaveLength(1);
    expect(added.photo_problems).toEqual([]);
    expect(added.photo_upload_link).toBeUndefined();
    errors.mockRestore();
  });

  it('knows a purse added on the store manager page was already recorded', async () => {
    const call = await connect();
    const pending = await beforeChange(db, {});
    const made = await createPurse(db, { name: 'Manager Page Pouch', price: 27, description: '', status: 'draft' });
    await storePictures(db, store.PHOTOS, made.id, [readPicture(jpeg(800, 1000))]);
    await changePurse(db, made.id, { status: 'live' });
    await recordChange(db, 'store_manager', 'Added purse "Manager Page Pouch"', addedPurse(pending, made.id));
    const again = await call('add_purse', { name: 'Manager Page Pouch', price: 27, photos: [photo] });
    expect(again).toMatchObject({ already_added: true, purse: { id: made.id, status: 'live' } });
    expect(again.change_id).toBeUndefined();
  });
});
