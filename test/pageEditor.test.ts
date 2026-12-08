import { afterEach, describe, expect, it } from 'vitest';
import { actions as pageActions, load as pageLoad } from '../src/routes/admin/page/+page.server';
import { load as changesLoad } from '../src/routes/admin/changes/+page.server';
import fullBrand from '$lib/brand/three-times-a-lady.json';
import { carryEdits, draftChanges, draftOf } from '$lib/pageEditor';
import { PAGE_PARTS, pageOrder, partShown } from '$lib/pageLayout';
import { withDraft, type PageDraft } from '$lib/pagePreview';
import type { PlainChange } from '$lib/server/admin/changeWords';
import { NOTHING_TO_SAVE, savePage } from '$lib/server/admin/pageEditor';
import { ownerToolCall } from '$lib/server/mcp/webmcp';
import { arrangePage } from '$lib/server/owner/pageLayout';
import { changeSettings } from '$lib/server/owner/settings';
import { loadSettings } from '$lib/server/settings';
import { DEFAULT_SETTINGS, type Settings } from '$lib/settings';
import { db, store } from './helpers';

const base = 'https://shop.example';
const owner = { db, owner: true } as unknown as App.Locals;
type Act = (e: unknown) => Promise<unknown>;
const send = (act: unknown, fields: [string, string][], locals: App.Locals = owner) => {
  const body = new FormData();
  for (const [k, v] of fields) body.append(k, v);
  return (act as Act)({ locals, request: new Request(`${base}/admin/page`, { method: 'POST', body }), platform: { env: store } }) as Promise<{ done?: string; change_id?: number | null; status?: number; data?: { problem: string } }>;
};
const history = async () => (await db.prepare('SELECT COUNT(*) AS n FROM change_history').first<{ n: number }>())!.n;
const changes = async () => ((await (changesLoad as unknown as Act)({ locals: owner })) as { changes: PlainChange[] }).changes;

async function tool(name: string, args: Record<string, unknown> = {}) {
  const res = await ownerToolCall(
    new Request(`${base}/admin/tools`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', origin: base },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    }),
    store,
    true,
  );
  const body = (await res.json()) as { result: { content: { text: string }[]; isError?: boolean } };
  const text = body.result.content[0].text;
  return body.result.isError ? { error: text } : JSON.parse(text);
}

afterEach(async () => {
  await db.prepare("DELETE FROM settings WHERE key IN ('layout', 'home', 'about')").run();
});

describe('a store that never opens the page editor', () => {
  it('shows every section in the order the home page always had', async () => {
    expect(await db.prepare("SELECT 1 FROM settings WHERE key = 'layout'").first()).toBeNull();
    const s = await loadSettings(db);
    expect(pageOrder(s)).toEqual(['hero', 'trust', 'shop', 'how', 'about', 'more', 'visit']);
    expect(PAGE_PARTS.filter((part) => !partShown(s, part))).toEqual([]);
  });

  it('keeps the words the home page had before they could be changed', () => {
    const was = {
      shop_button: 'Shop the purses',
      shop_eyebrow: 'The collection',
      shop_title: 'Shop',
      shop_script: 'purses',
      how_eyebrow: 'How it works',
      how_title: 'No more ordering',
      how_script: 'in the comments',
      how_sub: "Pick what you love, pay online, and it's yours.",
      step1_title: 'Pick your purse',
      step1_text: 'Browse the collection and add your favorites to your bag.',
      step2_title: 'Check out online',
      step2_text: 'Pay from your phone. You get a confirmation by email.',
      more_eyebrow: 'In the store',
      more_title: 'More to',
      more_script: 'love',
      more_sub: 'Purses are online first. Come see the rest in person.',
      visit_eyebrow: 'Visit us',
      visit_title: 'Come see us',
    };
    expect(DEFAULT_SETTINGS.layout).toEqual({ order: [...PAGE_PARTS], hidden: [], ...was });
    expect(fullBrand.settings.layout).toEqual(DEFAULT_SETTINGS.layout);
  });

  it('still shows the whole page when a saved layout is damaged', async () => {
    await db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('layout', ?)").bind(JSON.stringify({ order: ['visit', 'nope', 'shop', 'shop', 7], hidden: 'trust' })).run();
    const s = await loadSettings(db);
    expect(pageOrder(s)).toEqual(['hero', 'visit', 'shop', 'trust', 'how', 'about', 'more']);
    expect(partShown(s, 'trust')).toBe(true);
    expect(s.layout.shop_title).toBe('Shop');
  });

  it('can still be opened and repaired in the editor after a damaged layout', async () => {
    for (const damaged of ['{"order":null,"hidden":"trust"}', '"oops"', '[1]', '{"order":["hero","shop"]}']) {
      await db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('layout', ?)").bind(damaged).run();
      const s = await loadSettings(db);
      expect(s.layout.visit_title).toBe('Come see us');
      expect(draftOf(s).layout.order).toHaveLength(PAGE_PARTS.length);
      expect((await savePage(db, { layout: { how_title: 'Ordering is' } })).change_id).toBeGreaterThan(0);
      const fixed = await loadSettings(db);
      expect(fixed.layout.order).toEqual(pageOrder(s));
      expect(fixed.layout.how_title).toBe('Ordering is');
    }
  });

  it('follows her story switch from Store info', async () => {
    await changeSettings(db, 'about', { enabled: false });
    expect(partShown(await loadSettings(db), 'about')).toBe(false);
  });
});

describe('saving from the page editor', () => {
  it('saves the order, a hidden section and new words as one change she can undo', async () => {
    const before = await loadSettings(db);
    const saved = await send(pageActions.save, [
      ['changes', JSON.stringify({ layout: { order: ['hero', 'about', 'shop', 'trust', 'how', 'more', 'visit'], hidden: ['how'], shop_title: ' Browse ' }, home: { hero_title: 'Purses made for', ticks: ['Ships to your door', ' ', 'Pay online'] }, about: { quote_cite: 'Pamela' } })],
    ]);
    expect(saved.done).toBe('Home page saved. It’s on your site now.');
    const s = await loadSettings(db);
    expect(pageOrder(s)).toEqual(['hero', 'about', 'shop', 'trust', 'how', 'more', 'visit']);
    expect(partShown(s, 'how')).toBe(false);
    expect(s.layout.shop_title).toBe('Browse');
    expect(s.home.hero_title).toBe('Purses made for');
    expect(s.home.ticks).toEqual(['Ships to your door', 'Pay online']);
    expect(s.home.hero_photo_key).toBe(before.home.hero_photo_key);
    expect(s.about.quote_cite).toBe('Pamela');
    expect(s.about.story_is_sample).toBe(before.about.story_is_sample);

    const [latest] = await changes();
    expect(latest).toMatchObject({ what: 'Changed the home page', label: 'Undo', can_undo: true });
    expect(latest.changed).toEqual(expect.arrayContaining(['Home page sections moved', 'Home page sections shown or hidden', 'Headline: Handbags made for → Purses made for']));

    const undone = await send(pageActions.undo, [['change_id', String(saved.change_id)]]);
    expect(undone.done).toBe('Undone: changed the home page.');
    expect(await loadSettings(db)).toEqual(before);
  });

  it('says so and records nothing when nothing changed', async () => {
    const s = await loadSettings(db);
    const count = await history();
    expect(await savePage(db, draftOf(s))).toEqual({ done: NOTHING_TO_SAVE, change_id: null });
    expect(await savePage(db, {})).toEqual({ done: NOTHING_TO_SAVE, change_id: null });
    expect(await history()).toBe(count);
  });

  it('refuses what would break the page, and saves none of it', async () => {
    const before = await loadSettings(db);
    const count = await history();
    const refused = async (sent: unknown, problem: string) => {
      const res = await send(pageActions.save, [['changes', JSON.stringify(sent)]]);
      expect(res.status).toBe(422);
      expect(res.data!.problem).toContain(problem);
    };
    await refused({ home: { hero_title: 'Saved first?' }, layout: { order: ['shop', 'hero', 'trust', 'how', 'about', 'more', 'visit'] } }, 'stays first');
    await refused({ layout: { order: ['hero', 'shop'] } }, 'each home page section once');
    await refused({ layout: { hidden: ['shop'] } }, "can't be hidden");
    await refused({ layout: { hidden: ['about'] } }, 'enabled');
    await refused({ home: { hero_photo_key: 'store/x.jpg' } }, 'Reload the page');
    await refused({ store: { name: 'Other' }, home: 'x' }, 'Reload the page');
    await refused({ home: { hero_style: 'neon' } }, 'Pick one of the choices');
    await refused({ home: { trust: [{ icon: 'skull', title: 'A', text: 'B' }] } }, 'Pick a picture');
    await refused({ home: { ticks: ['1', '2', '3', '4', '5'] } }, 'up to 4');
    await refused({ layout: { shop_button: 'x'.repeat(41) } }, 'too long');
    expect((await send(pageActions.save, [['changes', '{oops']])).status).toBe(422);
    expect(await loadSettings(db)).toEqual(before);
    expect(await history()).toBe(count);
  });

  it('holds each row to the length the form shows, but lets her edit a longer list Muse made', async () => {
    const res = await send(pageActions.save, [['changes', JSON.stringify({ home: { trust: [{ icon: 'bag', title: 'x'.repeat(61), text: 'ok' }] } })]]);
    expect(res.data!.problem).toBe('Bold words in Promises is too long. Keep it under 60 letters.');
    await changeSettings(db, 'home', { ticks: ['One', 'Two', 'Three', 'Four', 'Five', 'Six'], hero_text: 'y'.repeat(900) });
    const saved = await savePage(db, { home: { ticks: ['One', 'Two', 'Three', 'Four', 'Five', 'Six!'], hero_text: 'y'.repeat(899) } });
    expect(saved.change_id).toBeGreaterThan(0);
    await expect(savePage(db, { home: { ticks: ['1', '2', '3', '4', '5', '6', '7'] } })).rejects.toThrow('up to 4');
    expect((await loadSettings(db)).home.ticks[5]).toBe('Six!');
  });

  it('is for the signed-in owner only', async () => {
    const guest = { db, owner: false } as unknown as App.Locals;
    for (const act of [pageActions.save, pageActions.photo, pageActions.clearPhoto, pageActions.undo]) {
      await expect(send(act, [['changes', '{}']], guest)).rejects.toMatchObject({ status: 403 });
    }
  });

  it('opens with what is on the site now', async () => {
    const loaded = (await (pageLoad as unknown as Act)({ locals: owner })) as { saved: PageDraft; photos: Record<string, string | null> };
    const s = await loadSettings(db);
    expect(loaded.saved).toEqual(draftOf(s));
    expect(loaded.saved.layout.order).toEqual([...PAGE_PARTS]);
    expect(loaded.saved.home).not.toHaveProperty('hero_photo_key');
    expect(loaded.photos).toEqual({ home: s.home.hero_photo_key, about: s.about.photo_key });
  });
});

describe('the draft she sees in the preview', () => {
  const s = DEFAULT_SETTINGS as Settings;

  it('lays her unsaved words over the saved page without touching it', () => {
    const draft = draftOf(s);
    draft.home.hero_title = 'New headline';
    draft.layout.order = ['hero', 'visit', 'trust', 'shop', 'how', 'about', 'more'];
    const shown = withDraft(s, draft);
    expect(shown.home.hero_title).toBe('New headline');
    expect(shown.home.hero_photo_key).toBe(s.home.hero_photo_key);
    expect(pageOrder(shown)[1]).toBe('visit');
    expect(s.home.hero_title).toBe(DEFAULT_SETTINGS.home.hero_title);
    expect(draftChanges(draftOf(s), draft)).toEqual({ home: { hero_title: 'New headline' }, layout: { order: draft.layout.order } });
  });

  it('keeps what she is typing when the saved page changes under her', () => {
    const was = draftOf(s);
    const typing = draftOf(s);
    typing.home.hero_text = 'Still typing';
    const now = draftOf(s);
    now.about.enabled = !s.about.enabled;
    now.home.hero_title = 'Undone headline';
    const next = carryEdits(typing, was, now);
    expect(next.home.hero_text).toBe('Still typing');
    expect(next.home.hero_title).toBe('Undone headline');
    expect(next.about.enabled).toBe(!s.about.enabled);
  });
});

describe('Muse arranging the home page', () => {
  it('moves the named sections up, hides and shows, and can be undone', async () => {
    const before = await loadSettings(db);
    const moved = await tool('arrange_home_page', { order: ['about', 'shop'], hide: ['how', 'about'] });
    expect(moved.error).toBeUndefined();
    expect(moved.home_page.map((p: { section: string }) => p.section)).toEqual(['hero', 'about', 'shop', 'trust', 'how', 'more', 'visit']);
    expect(moved.home_page.filter((p: { showing: boolean; note?: string }) => !p.showing && !p.note).map((p: { section: string }) => p.section)).toEqual(['about', 'how']);
    expect((await loadSettings(db)).about.enabled).toBe(false);

    const back = await tool('arrange_home_page', { show: ['about'] });
    expect(back.home_page.find((p: { section: string }) => p.section === 'about').showing).toBe(true);
    expect((await loadSettings(db)).layout.hidden).toEqual(['how']);

    await tool('undo_change', { change_id: back.change_id });
    await tool('undo_change', { change_id: moved.change_id });
    expect(await loadSettings(db)).toEqual(before);
  });

  it('reports the page without changing it, and refuses what cannot be done', async () => {
    const count = await history();
    const now = await tool('arrange_home_page');
    expect(now.home_page[0]).toEqual({ section: 'hero', name: 'Top of the page', showing: true, can_hide: false, can_move: false });
    expect((await tool('arrange_home_page', { show: ['how'], order: ['trust', 'shop'] })).change_id).toBeUndefined();
    expect(await db.prepare("SELECT 1 FROM settings WHERE key = 'layout'").first()).toBeNull();
    expect(now.home_page.find((p: { section: string }) => p.section === 'more')).toMatchObject({ showing: false, note: expect.stringContaining('list is empty') });
    expect((await tool('arrange_home_page', { hide: ['shop'] })).error).toContain("can't be hidden");
    expect((await tool('arrange_home_page', { order: ['footer'] })).error).toContain('not home page sections');
    expect((await tool('arrange_home_page', { hide: ['how'], show: ['how'] })).error).toContain('both hide and show');
    expect((await tool('update_store_settings', { section: 'layout', changes: { order: ['shop', 'hero'] } })).error).toContain('each home page section once');
    await expect(arrangePage(db, { hide: ['hero'] })).rejects.toThrow("can't be hidden");
    expect(await history()).toBe(count);
  });

  it('changes a heading further down the page through the settings tool', async () => {
    const changed = await tool('update_store_settings', { section: 'layout', changes: { how_title: 'Ordering is', how_script: 'easy' } });
    expect(changed.error).toBeUndefined();
    const s = await loadSettings(db);
    expect([s.layout.how_title, s.layout.how_script]).toEqual(['Ordering is', 'easy']);
    expect(pageOrder(s)).toEqual([...PAGE_PARTS]);
    await tool('undo_change', { change_id: changed.change_id });
  });
});
