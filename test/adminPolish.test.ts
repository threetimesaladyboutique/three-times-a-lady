import { describe, expect, it } from 'vitest';
import { actions as orderActions } from '../src/routes/admin/+page.server';
import { actions as purseActions } from '../src/routes/admin/purses/+page.server';
import { actions as onePurseActions } from '../src/routes/admin/purses/[id]/+page.server';
import { actions as storeActions } from '../src/routes/admin/store/+page.server';
import { load as changesLoad } from '../src/routes/admin/changes/+page.server';
import { sendToSignIn } from '$lib/adminArea';
import { shortDay } from '$lib/dates';
import { dollarsText } from '$lib/money';
import { plainTitle, plainWhyNot, type PlainChange } from '$lib/server/admin/changeWords';
import { bagLines, parseBag } from '$lib/server/bag';
import { createOrder, markPaid, ownerOrder } from '$lib/server/orders';
import { contrast } from '$lib/server/owner/contrast';
import { purse } from '$lib/server/owner/purses';
import { changeSettings } from '$lib/server/owner/settings';
import { loadSettings } from '$lib/server/settings';
import { DEFAULT_SETTINGS } from '$lib/settings';
import { db, jpeg, makePurse, settings, store } from './helpers';

const owner = { db, owner: true } as unknown as App.Locals;
const post = (fields: [string, string | File][]) => {
  const body = new FormData();
  for (const [k, v] of fields) body.append(k, v);
  return new Request('https://shop.example/admin', { method: 'POST', body });
};
type Act = (e: unknown) => Promise<unknown>;
const run = (act: unknown, fields: [string, string | File][], params: Record<string, string> = {}) =>
  (act as Act)({ locals: owner, request: post(fields), platform: { env: store }, params, url: new URL('https://shop.example/admin') }) as Promise<Record<string, unknown>>;
const changes = async () => ((await (changesLoad as unknown as Act)({ locals: owner })) as { changes: PlainChange[] }).changes;
const shopper = { customer_name: 'Dana Smith', email: 'dana@example.com', phone: '870-555-0100', customer_note: '' };

describe('the Changes page in plain words', () => {
  it('describes a price change, a sold purse and a move without field names', async () => {
    await makePurse({ name: 'Front Tote', position: 1 });
    const id = await makePurse({ name: 'Plain Tote', price_cents: 6250, position: 2 });
    await run(purseActions.quick, [['id', String(id)], ['what', 'price'], ['price', '51'], ['sale_price', '']]);
    await run(purseActions.quick, [['id', String(id)], ['what', 'sold']]);
    await run(purseActions.place, [['id', String(id)], ['where', 'first']]);
    const [moved, sold, priced] = await changes();
    expect(priced).toMatchObject({ what: 'Changed "Plain Tote"', changed: ['Plain Tote: price $62.50 → $51'], label: 'Undo' });
    expect(sold.changed).toEqual(['Plain Tote: marked sold']);
    expect(moved.what).toBe('Moved "Plain Tote" to the front');
    expect(moved.changed).toEqual(['Shop order changed']);
    expect(JSON.stringify([moved, sold, priced])).not.toMatch(/price_cents|sold_out|position|store manager/);
  });

  it('describes store changes by their section, never as raw data', async () => {
    await run(storeActions.hours, [['label', 'Monday – Friday'], ['value', '10 AM – 6 PM'], ['label', 'Saturday'], ['value', '10 AM – 4 PM']]);
    await run(storeActions.banner, [['enabled', 'on'], ['headline', 'Spring sale'], ['text', '']]);
    const [banner, hours] = await changes();
    expect(hours).toMatchObject({ what: 'Changed hours', changed: ['Hours changed'] });
    expect(banner.changed).toEqual(expect.arrayContaining(['Banner turned on', expect.stringMatching(/^Banner headline: .* → Spring sale$/)]));
    expect(JSON.stringify([banner, hours])).not.toMatch(/[{[]"label"|banner\.|enabled/);
  });

  it('labels the button by what tapping it does, and never nests the words', async () => {
    const id = await makePurse({ name: 'Label Tote' });
    const sold = await run(purseActions.quick, [['id', String(id)], ['what', 'sold']]);
    const undone = await run(purseActions.undo, [['change_id', String(sold.change_id)]]);
    expect(undone).toMatchObject({ done: 'Undone: changed "Label Tote".', undo_label: 'Redo' });
    const back = await run(purseActions.undo, [['change_id', String(undone.change_id)]]);
    expect(back).toMatchObject({ done: 'Put back: changed "Label Tote".', undo_label: 'Undo' });
    const [putBack, undid, first] = await changes();
    expect(putBack).toMatchObject({ what: 'Put back: changed "Label Tote"', label: 'Undo', can_undo: true });
    expect(undid).toMatchObject({ what: 'Undone: changed "Label Tote"', undone: true, can_undo: false });
    expect(first).toMatchObject({ what: 'Changed "Label Tote"', undone: false });
  });

  it('explains a blocked undo without change numbers', async () => {
    const id = await makePurse({ name: 'Blocked Tote' });
    const first = await run(purseActions.quick, [['id', String(id)], ['what', 'sold']]);
    await run(purseActions.quick, [['id', String(id)], ['what', 'hide']]);
    const blocked = await run(purseActions.undo, [['change_id', String(first.change_id)]]);
    expect(blocked).toMatchObject({ status: 409, data: { problem: 'That was changed again later. Undo the newer change first.' } });
    const row = (await changes()).find((c) => c.id === first.change_id)!;
    expect(row).toMatchObject({ can_undo: false, why_not: 'This was changed again later. Undo the newer change first.' });
    expect(plainWhyNot('It was already undone (change 4).')).toBe('This was already undone.');
    expect(plainTitle('Changed the hours on the store manager')).toBe('Changed the hours');
  });
});

describe('orders on the store manager page', () => {
  it('lets her take back a tap, and words each step plainly', async () => {
    const tote = await makePurse({ name: 'Order Tote', price_cents: 5800 });
    const { lines } = await bagLines(db, parseBag(`${tote}:1`), settings());
    const order = await createOrder(db, settings(), lines, shopper, 'square', false);
    await markPaid(db, order, 'sq-polish');

    const picked = await run(orderActions.move, [['number', order.number], ['to', 'picked_up']]);
    expect(picked).toMatchObject({ done: `${order.number}: marked picked up.`, undo: { action: '?/moveBack', fields: { number: order.number, from: 'paid', to: 'picked_up' } } });
    expect(await run(orderActions.moveBack, [['number', order.number], ['from', 'paid'], ['to', 'picked_up']])).toEqual({ done: `${order.number}: put back.` });
    expect(await ownerOrder(db, order.number)).toMatchObject({ status: 'paid', picked_up_at: null });

    await run(orderActions.move, [['number', order.number], ['to', 'cancelled']]);
    await run(orderActions.moveBack, [['number', order.number], ['from', 'paid'], ['to', 'cancelled']]);
    expect(await ownerOrder(db, order.number)).toMatchObject({ status: 'paid', cancel_reason: null, cancelled_at: null });

    expect((await run(orderActions.moveBack, [['number', order.number], ['from', 'ready'], ['to', 'ordered']])).status).toBe(409);
    expect((await run(orderActions.moveBack, [['number', order.number], ['from', 'pending_payment'], ['to', 'cancelled']])).status).toBe(422);
    expect((await run(orderActions.moveBack, [['number', order.number], ['from', 'ordered'], ['to', 'ready']])).status).toBe(409);
    expect(await ownerOrder(db, order.number)).toMatchObject({ status: 'paid' });
  });

  it('only puts an order back to the step it really came from', async () => {
    const tote = await makePurse({ name: 'Strict Tote', price_cents: 5800 });
    const { lines } = await bagLines(db, parseBag(`${tote}:1`), settings());
    const order = await createOrder(db, settings(), lines, shopper, 'square', false);
    await markPaid(db, order, 'sq-strict');
    await run(orderActions.move, [['number', order.number], ['to', 'cancelled']]);
    expect((await run(orderActions.moveBack, [['number', order.number], ['from', 'ready'], ['to', 'cancelled']])).status).toBe(409);
    expect((await run(orderActions.moveBack, [['number', order.number], ['from', 'ordered'], ['to', 'cancelled']])).status).toBe(409);
    await db.prepare('UPDATE orders SET refunded_cents = 5800 WHERE number = ?').bind(order.number).run();
    expect((await run(orderActions.moveBack, [['number', order.number], ['from', 'paid'], ['to', 'cancelled']])).status).toBe(409);
    expect(await ownerOrder(db, order.number)).toMatchObject({ status: 'cancelled' });

    const unpaid = await createOrder(db, settings(), lines, shopper, 'square', false);
    await db.prepare("UPDATE orders SET status = 'cancelled', cancelled_at = datetime('now') WHERE number = ?").bind(unpaid.number).run();
    expect((await run(orderActions.moveBack, [['number', unpaid.number], ['from', 'paid'], ['to', 'cancelled']])).status).toBe(409);
    expect(await ownerOrder(db, unpaid.number)).toMatchObject({ status: 'cancelled', paid_at: null });

    const stepped = await createOrder(db, settings(), lines, shopper, 'square', false);
    await markPaid(db, stepped, 'sq-stepped');
    await run(orderActions.move, [['number', stepped.number], ['to', 'ordered']]);
    await run(orderActions.move, [['number', stepped.number], ['to', 'ready']]);
    expect((await run(orderActions.moveBack, [['number', stepped.number], ['from', 'paid'], ['to', 'ready']])).status).toBe(409);
    expect(await run(orderActions.moveBack, [['number', stepped.number], ['from', 'ordered'], ['to', 'ready']])).toEqual({ done: `${stepped.number}: put back.` });
    expect(await ownerOrder(db, stepped.number)).toMatchObject({ status: 'ordered', ready_at: null });
  });
});

describe('a signed-out tap', () => {
  it('sends an instant button to the sign-in page instead of a broken page', async () => {
    const tap = sendToSignIn(new Request('https://shop.example/admin/purses?/quick', { method: 'POST', headers: { 'x-sveltekit-action': 'true' } }), false);
    expect(tap.status).toBe(200);
    expect(await tap.json()).toEqual({ type: 'redirect', status: 303, location: '/admin/sign-in' });
    expect(await sendToSignIn(new Request('https://shop.example/admin/purses/__data.json'), true).json()).toEqual({ type: 'redirect', location: '/admin/sign-in' });
    const page = sendToSignIn(new Request('https://shop.example/admin/purses'), false);
    expect([page.status, page.headers.get('location')]).toEqual([303, '/admin/sign-in']);
  });
});

describe('store colors', () => {
  it('refuses colors nobody could read, for the page and for Muse alike', async () => {
    const before = (await loadSettings(db)).theme;
    const white = await run(storeActions.theme, [['ink', '#ffffff']]);
    expect(white).toMatchObject({ status: 422, data: { problem: expect.stringContaining('too hard to read') } });
    await expect(changeSettings(db, 'theme', { hot: '#ffe9f3' })).rejects.toThrow('too light');
    expect((await loadSettings(db)).theme).toEqual(before);
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 0);
    expect(contrast(DEFAULT_SETTINGS.theme.ink, DEFAULT_SETTINGS.theme.cream)).toBeGreaterThan(4.5);
  });

  it('still lets her change the font when the saved colors were already light', async () => {
    const saved = (await loadSettings(db)).theme;
    await db.prepare("INSERT INTO settings (key, value) VALUES ('theme', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify({ ...saved, hot: '#ff69b4' })).run();
    await changeSettings(db, 'theme', { font_script: 'Allura' });
    expect((await loadSettings(db)).theme).toMatchObject({ hot: '#ff69b4', font_script: 'Allura' });
    await expect(changeSettings(db, 'theme', { hot: '#ffb6d9' })).rejects.toThrow('too light');
    await db.prepare("INSERT INTO settings (key, value) VALUES ('theme', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(saved)).run();
  });

  it('goes back to the starter colors in one tap, with undo', async () => {
    await run(storeActions.theme, [['hot', '#0044cc']]);
    const reset = await run(storeActions.starterColors, []);
    expect(reset).toMatchObject({ done: 'Back to the starter colors.', change_id: expect.any(Number) });
    expect((await loadSettings(db)).theme.hot).toBe(DEFAULT_SETTINGS.theme.hot);
    expect(await run(storeActions.starterColors, [])).toEqual({ done: 'Nothing to save. It’s already like that.', change_id: null });
  });
});

describe('store info checks', () => {
  it('catches a half-filled hours row, an empty banner and backwards dates, and keeps what she typed', async () => {
    const before = await loadSettings(db);
    expect(await run(storeActions.hours, [['label', ''], ['value', '10 AM – 5 PM']])).toMatchObject({ status: 422, data: { problem: 'Each row needs the days and the hours.', hours: [{ label: '', value: '10 AM – 5 PM' }] } });
    expect(await run(storeActions.hours, [['label', ''], ['value', '']])).toMatchObject({ status: 422, data: { problem: 'Add at least one row of hours.' } });
    expect(await run(storeActions.closures, [['date', ''], ['note', 'Christmas']])).toMatchObject({ status: 422, data: { problem: 'Pick a date for each closed day.' } });
    expect(await run(storeActions.banner, [['enabled', 'on'], ['headline', ''], ['text', '']])).toMatchObject({ status: 422, data: { problem: 'Type a headline before turning the banner on.' } });
    expect(await run(storeActions.banner, [['headline', 'Sale'], ['text', ''], ['starts_on', '2026-12-10'], ['ends_on', '2026-12-01']])).toMatchObject({ status: 422, data: { problem: 'The end date is before the start date.' } });
    const after = await loadSettings(db);
    expect([after.hours, after.closures, after.banner]).toEqual([before.hours, before.closures, before.banner]);
  });

  it('says plainly when order emails are not turned on', async () => {
    const sent = await run(storeActions.testEmail, []);
    expect(sent).toMatchObject({ status: 422, data: { problem: expect.stringContaining('aren’t turned on yet') } });
    expect(JSON.stringify(sent)).not.toMatch(/order_email_from|SETUP-PASTE|binding/);
  });
});

describe('photos on the purse page', () => {
  it('adds a picked photo right away, with undo, and says so when the file is not a photo', async () => {
    const id = await makePurse({ name: 'Photo Tote' });
    const params = { id: String(id) };
    const added = await run(onePurseActions.addPhotos, [['photos', new File([jpeg(900, 1200)], 'new.jpg', { type: 'image/jpeg' })]], params);
    expect(added).toMatchObject({ done: 'Photo added.', change_id: expect.any(Number) });
    expect((await purse(db, id)).photos).toHaveLength(2);
    const bad = await run(onePurseActions.addPhotos, [['photos', new File([new Uint8Array([1, 2, 3, 4])], 'notes.txt', { type: 'text/plain' })]], params);
    expect(bad).toMatchObject({ status: 422, data: { problems: ['notes.txt: That file isn’t a photo we can use. Try a different one.'] } });
    expect(await run(onePurseActions.addPhotos, [], params)).toMatchObject({ status: 422, data: { problems: ['Pick a photo first.'] } });
    await run(onePurseActions.undo, [['change_id', String(added.change_id)]], params);
    expect((await purse(db, id)).photos).toHaveLength(1);
  });
});

describe('how prices and days read', () => {
  it('keeps the cents and names the day', () => {
    expect([dollarsText(5800), dollarsText(6250), dollarsText(null), dollarsText(0)]).toEqual(['58', '62.50', '', '']);
    expect(shortDay('2026-11-05 18:30:00')).toBe('Nov 5');
    expect(shortDay('2026-11-05 03:30:00')).toBe('Nov 4');
  });
});

describe('saving a purse without changing it', () => {
  it('says nothing changed and adds no line to Recent changes', async () => {
    const id = await makePurse({ name: 'Same Tote', price_cents: 6250 });
    const params = { id: String(id) };
    const typed = (price: string): [string, string][] => [['name', 'Same Tote'], ['price', price], ['sale_price', ''], ['description', 'Soft leather.'], ['style', ''], ['status', 'live']];
    const count = async () => (await db.prepare('SELECT COUNT(*) AS n FROM change_history').first<{ n: number }>())!.n;
    const before = await count();
    expect(await run(onePurseActions.save, typed('$62.50'), params)).toEqual({ done: 'Nothing to save. It’s already like that.', change_id: null });
    expect(await count()).toBe(before);
    expect(await run(onePurseActions.save, typed('60'), params)).toMatchObject({ done: 'Saved.', change_id: expect.any(Number) });
    expect((await purse(db, id)).price_cents).toBe(6000);
    expect(await count()).toBe(before + 1);
  });
});
