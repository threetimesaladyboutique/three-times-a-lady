import { describe, expect, it } from 'vitest';
import { actions as purseActions } from '../src/routes/admin/purses/+page.server';
import { actions as storeActions } from '../src/routes/admin/store/+page.server';
import { buildServer } from '$lib/server/mcp/tools';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { planPlace, purseOrder, type Placed } from '$lib/server/owner/purses';
import { recentChanges, undoChange } from '$lib/server/owner/history';
import { loadSettings } from '$lib/server/settings';
import { db, makePurse, store } from './helpers';

const rows = (...pos: number[]): Placed[] => pos.map((p, i) => ({ id: i + 1, pos: p }));
const apply = (list: Placed[], plan: Map<number, number>) =>
  list
    .map((r) => ({ id: r.id, pos: plan.get(r.id) ?? r.pos }))
    .sort((a, b) => a.pos - b.pos || b.id - a.id)
    .map((r) => r.id);

describe('placing purses anywhere', () => {
  const list = rows(1, 2, 3, 4, 5, 6);

  it('moves one purse first, last, after or before another, touching only that purse when there is room', () => {
    expect(apply(list, planPlace(list, [5], 'first'))).toEqual([5, 1, 2, 3, 4, 6]);
    expect([...planPlace(list, [5], 'first').keys()]).toEqual([5]);
    expect(apply(list, planPlace(list, [2], 'last'))).toEqual([1, 3, 4, 5, 6, 2]);
    expect(apply(list, planPlace(list, [6], { after: 2 }))).toEqual([1, 2, 6, 3, 4, 5]);
    expect(apply(list, planPlace(list, [1], { before: 5 }))).toEqual([2, 3, 4, 1, 5, 6]);
  });

  it('moves several together, in their shop order, wherever they started', () => {
    expect(apply(list, planPlace(list, [6, 2, 4], 'first'))).toEqual([2, 4, 6, 1, 3, 5]);
    expect(apply(list, planPlace(list, [1, 3], { after: 5 }))).toEqual([2, 4, 5, 1, 3, 6]);
    const spread = rows(10, 20, 30, 40);
    const plan = planPlace(spread, [4, 3], { after: 1 });
    expect(apply(spread, plan)).toEqual([1, 3, 4, 2]);
    expect([...plan.keys()].sort()).toEqual([3, 4]);
  });

  it('handles tied positions and does nothing when it is already there', () => {
    const tied = rows(0, 0, 0, 0);
    const ordered = [...tied].sort((a, b) => a.pos - b.pos || b.id - a.id);
    expect(apply(tied, planPlace(ordered, [1], { after: 3 }))).toEqual([4, 3, 1, 2]);
    expect(planPlace(list, [2], { after: 1 }).size).toBe(0);
    expect(() => planPlace(list, [2, 3], { after: 3 })).toThrow('next to itself');
    expect(() => planPlace(list, [99], 'first')).toThrow('isn’t in the list');
  });
});

const owner = { db, owner: true } as unknown as App.Locals;
const post = (fields: [string, string][]) => {
  const body = new FormData();
  for (const [k, v] of fields) body.append(k, v);
  return new Request('https://shop.example/admin', { method: 'POST', body });
};
type Act = (e: unknown) => Promise<unknown>;
const run = (act: unknown, fields: [string, string][]) => (act as Act)({ locals: owner, request: post(fields), platform: { env: store }, url: new URL('https://shop.example/admin') }) as Promise<Record<string, unknown>>;

describe('reordering on the store manager page', () => {
  it('drags a purse, moves several at once, sorts, and every step can be undone', async () => {
    const a = await makePurse({ name: 'Order A', position: 1, price_cents: 3000 });
    const b = await makePurse({ name: 'Order B', position: 2, price_cents: 1000 });
    const c = await makePurse({ name: 'Order C', position: 3, price_cents: 2000 });
    const mine = async () => (await purseOrder(db)).map((r) => r.id).filter((id) => [a, b, c].includes(id));

    const dragged = await run(purseActions.place, [['id', String(c)], ['where', `before:${a}`]]);
    expect(dragged.done).toBe('Moved "Order C" before "Order A".');
    expect(await mine()).toEqual([c, a, b]);

    const sorted = await run(purseActions.sort, [['by', 'price_low']]);
    expect(sorted.change_id).toEqual(expect.any(Number));
    expect(await mine()).toEqual([b, c, a]);
    await undoChange(db, sorted.change_id as number);
    expect(await mine()).toEqual([c, a, b]);

    await run(purseActions.place, [['id', String(a)], ['id', String(c)], ['where', 'last']]);
    expect(await mine()).toEqual([b, c, a]);
  });

  it('marks several purses sold in one step that undoes together', async () => {
    const a = await makePurse({ name: 'Bulk A' });
    const b = await makePurse({ name: 'Bulk B' });
    const done = await run(purseActions.bulk, [['id', String(a)], ['id', String(b)], ['what', 'sold']]);
    expect(done.done).toBe('2 purses marked sold.');
    await undoChange(db, done.change_id as number);
    const sold = await db.prepare('SELECT COUNT(*) AS n FROM products WHERE id IN (?, ?) AND sold_out = 1').bind(a, b).first<{ n: number }>();
    expect(sold!.n).toBe(0);
  });

  it('hides over a hundred purses in one step, counts repeats once, and changes nothing when one is gone', async () => {
    const ids: number[] = [];
    for (let i = 0; i < 120; i++) ids.push(await makePurse({ name: `Many ${i}` }));
    const fields: [string, string][] = [...ids, ids[0]].map((id) => ['id', String(id)]);
    const hidden = await run(purseActions.bulk, [...fields, ['what', 'hide']]);
    expect(hidden.done).toBe('120 purses hidden from the site.');
    const count = async () => (await db.prepare(`SELECT COUNT(*) AS n FROM products WHERE status = 'hidden' AND name LIKE 'Many %'`).first<{ n: number }>())!.n;
    expect(await count()).toBe(120);
    await undoChange(db, hidden.change_id as number);
    expect(await count()).toBe(0);

    const gone = await run(purseActions.bulk, [['id', String(ids[0])], ['id', '999999'], ['what', 'hide']]);
    expect(gone.status).toBe(422);
    expect(await count()).toBe(0);
  });

  it('refuses a sort it does not know', async () => {
    expect((await run(purseActions.sort, [['by', 'toString']])).status).toBe(422);
  });
});

describe('store settings on the store manager page', () => {
  it('saves her story, words, contact and pickup details, and each save can be undone', async () => {
    const story = await run(storeActions.about, [['enabled', 'on'], ['lead', 'Owned by Pam.'], ['quote', 'Purses for every lady.'], ['story', 'I opened the shop in 2019.']]);
    expect(story).toMatchObject({ done: 'Your story saved.', change_id: expect.any(Number) });
    let s = await loadSettings(db);
    expect(s.about).toMatchObject({ lead: 'Owned by Pam.', story: 'I opened the shop in 2019.', story_is_sample: false });

    await run(storeActions.contact, [['phone', '(870) 555-0199'], ['address_line1', '2111 Race Street'], ['address_line2', 'Suite 4'], ['city', 'Jonesboro'], ['state', 'AR'], ['zip', '72401'], ['address_note', ''], ['facebook_url', '']]);
    await run(storeActions.pickup, [['made_to_order', 'on'], ['pickup_on', 'on'], ['lead_time', '2–3 weeks'], ['pickup_instructions', 'Come by the shop.'], ['returns', 'All sales final.']]);
    s = await loadSettings(db);
    expect(s.store.phone).toBe('(870) 555-0199');
    expect(s.fulfillment.pickup_instructions).toBe('Come by the shop.');
    expect(s.policies.returns).toBe('All sales final.');
    expect(s.catalog.show_sold).toBe(false);

    const home = await run(storeActions.home, [['hero_title', 'Bags for'], ['hero_script', 'every lady'], ['hero_text', 'Pick up in Jonesboro.']]);
    await undoChange(db, home.change_id as number);
    expect((await loadSettings(db)).home.hero_title).not.toBe('Bags for');

    expect(await run(storeActions.home, [['hero_title', (await loadSettings(db)).home.hero_title], ['hero_script', (await loadSettings(db)).home.hero_script], ['hero_text', (await loadSettings(db)).home.hero_text]])).toEqual({ done: 'Nothing to save. It’s already like that.', change_id: null });
    expect(await run(storeActions.contact, [['facebook_url', 'not a link']])).toMatchObject({ status: 422, data: { problem: expect.stringContaining('The Facebook link should look like') } });
    await run(storeActions.contact, [['phone', '(870) 555-0199'], ['address_line1', '2111 Race Street'], ['address_line2', 'Suite 4'], ['city', 'Jonesboro'], ['state', 'AR'], ['zip', '72401'], ['address_note', ''], ['facebook_url', 'facebook.com/pam']]);
    expect((await loadSettings(db)).store.facebook_url).toBe('https://facebook.com/pam');
    expect((await recentChanges(db, 8)).some((c) => c.what === 'Changed your story')).toBe(true);
  });

  it('treats a story with browser line endings as unchanged', async () => {
    await run(storeActions.about, [['enabled', 'on'], ['lead', 'L'], ['quote', 'Q'], ['story', 'First part.\r\n\r\nSecond part.']]);
    expect((await loadSettings(db)).about.story).toBe('First part.\n\nSecond part.');
    expect(await run(storeActions.about, [['enabled', 'on'], ['lead', 'L'], ['quote', 'Q'], ['story', 'First part.\r\n\r\nSecond part.']])).toEqual({ done: 'Nothing to save. It’s already like that.', change_id: null });
  });

  it('does not mark the sample story as hers when she saves without touching it', async () => {
    const before = await loadSettings(db);
    await run(storeActions.about, [['enabled', 'on'], ['lead', 'New first line'], ['quote', before.about.quote], ['story', before.about.story]]);
    expect((await loadSettings(db)).about.story_is_sample).toBe(before.about.story_is_sample);
  });
});

describe('Muse moving purses', () => {
  it('puts several purses right after another one', async () => {
    const a = await makePurse({ name: 'Muse A', position: 1 });
    const b = await makePurse({ name: 'Muse B', position: 2 });
    const c = await makePurse({ name: 'Muse C', position: 3 });
    const server = buildServer({ db, bucket: store.PHOTOS, origin: 'https://shop.example' });
    const client = new Client({ name: 't', version: '1' });
    const [x, y] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(x), client.connect(y)]);
    const res = (await client.callTool({ name: 'move_purse', arguments: { purse_ids: [a, b], to: 'after', other_purse_id: c } })) as { content: { text: string }[] };
    expect(JSON.parse(res.content[0].text)).toMatchObject({ moved: ['Muse A', 'Muse B'], now: 'after "Muse C"', change_id: expect.any(Number) });
    expect((await purseOrder(db)).map((r) => r.id).filter((id) => [a, b, c].includes(id))).toEqual([c, a, b]);
    const missing = (await client.callTool({ name: 'move_purse', arguments: { purse_ids: [a], to: 'after' } })) as { isError?: boolean; content: { text: string }[] };
    expect(missing.isError).toBe(true);
  });
});
