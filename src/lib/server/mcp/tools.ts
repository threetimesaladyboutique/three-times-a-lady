import { ratePercent } from '$lib/taxRate';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { Product } from '$lib/server/catalog';
import { moneyShort } from '$lib/money';
import { loadSettings } from '$lib/server/settings';
import { fullAddress } from '$lib/settings';
import { moveOrder, nextStatuses, ownerOrder, ownerOrders, setTracking, type Order, type OrderStatus } from '$lib/server/orders';
import { trackingInfo } from '$lib/tracking';
import { MAX_PHOTOS_PER_CALL, PhotoProblem, pictureFrom } from '$lib/server/owner/images';
import { clearStorePhoto, setStorePhoto, STORE_PHOTO_SPOTS } from '$lib/server/owner/storePhotos';
import { addPhotos, changePurse, clearSamples, coverPhoto, setPhotoColor, createPurse, justAdded, listPurses, movePurse, OwnerProblem, planPlace, purse, purseNames, purseOrder, removePhoto, REPEAT_MINUTES, styleId, styles, type PhotoResult } from '$lib/server/owner/purses';
import { changeSettings, describeEditable, EDITABLE_SECTIONS } from '$lib/server/owner/settings';
import { addStyle, removeStyle, renameStyle } from '$lib/server/owner/styles';
import { arrangePage, describePage } from '$lib/server/owner/pageLayout';
import { PAGE_PARTS } from '$lib/pageLayout';
import { applySetup, BRAND_IMAGES } from '$lib/server/owner/setup';
import { addedPurse, beforeChange, recentChanges, recordChange, undoChange, type Targets } from '$lib/server/owner/history';
import { makeUploadLink, UPLOAD_LINK_HOURS } from '$lib/server/owner/uploads';
import { sendTestOrderEmail, type MailEnv } from '$lib/server/orderEmail';
import { todayList } from '$lib/server/today';
import { tellShopperItShipped } from '$lib/server/shopperEmail';
import { listSubscribers, subscriberCount } from '$lib/server/owner/subscribers';
import { getBlast, listBlasts, notReady, saveDraft } from '$lib/server/owner/blasts';
import { blastProgress, MAX_BODY, MAX_BUTTON_TEXT, MAX_SUBJECT } from '$lib/emailBlast';
import { dailyCap, sendingOff } from '$lib/server/resend';
import { ALREADY_PAID, cancelOrderAndLink, paidAfterCancel, type CancelResult, type SquareEnv } from '$lib/server/square';
import { cardUses, GiftCardProblem, issueCard, listCards, voidCard, type GiftCard, type GiftCardUse } from '$lib/server/giftCards';

export type ToolContext = { db: D1Database; bucket: R2Bucket; origin: string; fetcher?: typeof fetch; mail?: MailEnv; square?: SquareEnv; testMode?: boolean };

export const MAX_CALL_BYTES = 24 * 1024 * 1024;

export const STORE_HICCUP = "The store couldn't finish that just now. Before trying again, check what saved (list_purses with a search, list_orders or recent_changes) so nothing is done twice, then try once more. If it keeps happening, tell the owner to contact whoever set up her store.";

const photo = z
  .object({
    url: z.string().optional().describe('A public https link to the photo. Preferred when you have one.'),
    data: z.string().optional().describe('The photo itself as base64 (a data: URL is fine). Send one photo per call this way; for photos over about 2 MB use photo_upload_link.'),
    mime_type: z.string().optional().describe('image/jpeg, image/png or image/webp.'),
  })
  .describe('One photo: give either url or data.');

const setupPhoto = photo.strict();
const photos = z.array(photo).max(MAX_PHOTOS_PER_CALL);
const status = z.enum(['live', 'draft', 'hidden']);

export const CHANGE_GUIDE: { she_says: string; do: string }[] = [
  { she_says: 'Add this purse (with photos and a price)', do: 'add_purse with name, price, description, style and photos' },
  { she_says: 'Change a price, name or description / put it on sale', do: 'list_purses search:"<words>" to find it, then update_purse (sale_price; null ends the sale)' },
  { she_says: 'This photo is the black one / show this photo when they pick tan', do: 'set_photo_color photo_id, color (one of the purse\'s colors; "" to undo). Get photo ids from get_purse' },
  { she_says: 'It comes in black, tan and pink / add a color choice', do: 'update_purse colors:["Black", "Tan", "Pink"] (the whole list; [] removes the choice)' },
  { she_says: 'This one sold / take it down / put it back up', do: 'update_purse sold:true, or status "hidden" / "live"' },
  { she_says: 'Put this purse first / move the pink one after the black tote', do: 'move_purse with purse_ids and to:"first", "last", "after" or "before" (other_purse_id for after/before; find ids with list_purses)' },
  { she_says: 'Add a new purse style / rename a style / remove a style', do: 'add_style name, rename_style style and new_name, or remove_style style (its purses stay on the site with no style)' },
  { she_says: 'Add more photos / use this as the main photo', do: 'add_photos (as_cover:true for the main photo), or set_cover_photo' },
  { she_says: 'Use this picture of me on the site', do: 'set_store_photo spot:"about"' },
  { she_says: 'Change the big photo at the top of the site', do: 'set_store_photo spot:"home"' },
  { she_says: 'Change my hours', do: 'update_store_settings section:"hours" changes:[{label:"Monday – Friday", value:"10 AM – 5 PM"}, …] (send the whole list)' },
  { she_says: "We're closed on a day", do: 'update_store_settings section:"closures" changes:[{date:"2026-12-25", note:"Christmas"}] (send the whole list)' },
  { she_says: 'Announce a sale or event', do: 'update_store_settings section:"banner" changes:{enabled:true, headline:"…", text:"…", starts_on:"2026-12-01", ends_on:"2026-12-24"}' },
  { she_says: 'Change my story / the About section', do: 'update_store_settings section:"about" changes:{story:"<her words>"} (only words she gave you)' },
  { she_says: 'Change the words at the top of the home page', do: 'update_store_settings section:"home" changes:{hero_title, hero_script, hero_text}' },
  { she_says: 'Move my story above the purses / hide the How it works part / show it again', do: 'arrange_home_page order:["about","shop"] (list the sections in the order she wants; the rest keep their order), hide:["how"], show:["how"]' },
  { she_says: 'Change a heading or button further down the home page', do: 'update_store_settings section:"layout" changes:{shop_title, shop_script, how_title, step1_text, shop_button, …} (names from what_can_i_change; leave order and hidden to arrange_home_page)' },
  { she_says: 'New phone number, address or Facebook link', do: 'update_store_settings section:"store"' },
  { she_says: 'Turn on shipping for $9.95 / free shipping over $150 / turn off shipping', do: 'update_store_settings section:"fulfillment" {shipping_on:true, shipping_price:9.95} or {free_shipping_over:150} or {shipping_on:false}; store pickup on/off is {pickup_on:true/false} (pickup and shipping cannot both be off) (dollars; a price is needed before shipping can be on; one flat price per order)' },
  { she_says: 'Turn gift cards on or off / change the words on the gift card page', do: 'update_store_settings section:"store" {gift_cards_on:true|false, gift_card_text:"<her words, optional>"}' },
  { she_says: 'How much is left on a gift card / who bought gift cards', do: 'list_gift_cards (search:"<code, name or email>")' },
  { she_says: 'Make a gift card for someone / move an old in-store gift card online', do: 'make_gift_card amount (dollars), to_name, note; read her the new code' },
  { she_says: 'Cancel / void a gift card', do: 'confirm the code with her, then void_gift_card code, reason (it can never be used again)' },
  { she_says: 'What we say about sales tax', do: 'update_store_settings section:"policies" {taxes:"<her words>"} (shown on the Taxes | Shipping page)' },
  { she_says: 'Stop / start adding sales tax at checkout', do: 'update_store_settings section:"fulfillment" {collect_sales_tax:false} or {collect_sales_tax:true} (Arkansas rate from the ship-to street address)' },
  { she_says: 'Add Topanga / Jewelry / Shoes to the Shop the Store menu', do: 'add_style name; the menu lists every style that has something on the site, so give it items with update_purse style' },
  { she_says: 'Pickup instructions / return policy', do: 'update_store_settings section:"fulfillment" {pickup_instructions} or section:"policies" {returns}' },
  { she_says: 'How long special orders take / hide sold purses', do: 'update_store_settings section:"catalog" {lead_time, show_sold}' },
  { she_says: 'Change the colors or the script font', do: 'update_store_settings section:"theme" changes:{hot:"#e0177c", font_script:"Allura"} (colors are #rrggbb)' },
  { she_says: 'Set up my new store (first time)', do: 'setup_store with the whole store profile in one call, after she says it looks right' },
  { she_says: 'Undo that / put it back the way it was', do: 'undo_change (no id undoes her last change; it puts back exactly what was there before)' },
  { she_says: 'What did we change? / undo the price change from yesterday', do: 'recent_changes, then undo_change change_id:<id>' },
  { she_says: 'What do I need to do today?', do: 'todays_to_do (show it as a short table: to order from her supplier, on the way, ready for pickup)' },
  { she_says: 'What orders do I have?', do: 'list_orders (open orders by default)' },
  { she_says: 'Am I getting order emails? / turn on order emails', do: 'test_order_email (sends her a sample; if it says off or failed, it says why). Turning them on is step 7 of SETUP-PASTE.md' },
  { she_says: 'I ordered it / it came in / they picked it up', do: 'update_order status "ordered" / "ready" / "picked_up"' },
  { she_says: 'How many people are on my email list? / who signed up?', do: 'list_subscribers (the count, the newest sign-ups and her past emails)' },
  { she_says: 'Write an email to my customers about the new arrivals / a sale', do: 'draft_email_blast subject, message, optional button_text and button_link. It only saves a draft: she adds photos, looks at it and sends it herself in her store manager under Email list' },
];

const GUIDE_TEXT = CHANGE_GUIDE.map((g) => `- "${g.she_says}" → ${g.do}`).join('\n');

export const SERVER_INSTRUCTIONS = `This connector runs the owner's online purse store (made-to-order purses, store pickup, plus flat-rate shipping when she turns it on). Everything she asks to change on her website is a tool call here, and it shows on the site right away: no code, no deploy.
If you're not sure how to do something, call what_can_i_change first: it lists every kind of change with the exact field names and the store's current values.

What she says → what to call:
${GUIDE_TEXT}

Adding a purse: from her photos, suggest a short name and a warm two-paragraph description, pick the style from store_summary, and use the price she gave. Unless she already said to post it, show her the name, price and description in one message and ask before calling add_purse. Send one photo with add_purse and the rest with add_photos, one per call. If a photo is more than about 2 MB, or she has several, give her the photo upload link (photo_upload_link) instead: the store handles big photos best that way. A call over 24 MB is refused. If you can't pass photos, call add_purse without them: the purse waits as a draft, and the link it returns lets her pick the photos on her phone, which puts it on the site. If add_purse times out or fails, calling it again with the same name and price is safe: it returns the purse already saved, adds any photos it is missing, and never makes a second copy.
Prices are in US dollars. "sold" marks a one-of-a-kind purse as sold; "hidden" takes it off the site. Sample purses are placeholders; offer to remove them with remove_sample_purses once she has her own.
Orders: move an order to "ordered" when she orders it from her supplier, "ready" when it arrives, and "picked_up" when the customer has it. For an order marked ship (it has a ship_address), she orders it from her supplier shipped straight to that address: give her the address, move it to "ordered" when she orders it, then "picked_up" when it has shipped (skip "ready"). Never mention suppliers to shoppers, or say a purse is ordered in for them, in anything shoppers see (descriptions, banners, messages): say it arrives in about the lead time instead. Only cancel an order when she asks to. Marking a shipped order "picked_up" emails the customer that it shipped (with the tracking link when there is one) once the store's email sending is connected; the result says so under customer_email.
Email list: shoppers sign up on her website. You can write an email for her with draft_email_blast, but you can never send one: read her the draft, then tell her to open Email list in her store manager to add photos, check the preview and press send. Never add people to the list yourself.
Undo: every change to purses, photos and store settings is saved in a history. When she says "undo that", "put it back" or "I liked it better before", call undo_change: with no id it undoes her most recent change, and you can undo again to step further back. To undo something older, call recent_changes and pass its change_id. Undoing an undo puts the change back. If undo_change says something was changed again since, tell her in plain words and undo the later change first. Order changes and emails to customers can't be undone. Changes to the website's code are not in this history; whoever set up her store rolls those back.
After a change, give her the website link so she can see it. If something she wants isn't in this list (a new kind of page or a new kind of section), tell her it's not something you can change yet and that whoever set up her store can add it.`;

export function buildServer(ctx: ToolContext): McpServer {
  const server = new McpServer({ name: 'boutique-store', version: '1.0.0' }, { instructions: SERVER_INSTRUCTIONS });
  const run = (fn: () => Promise<unknown>) => answer(fn);
  const tracked = async <T>(tool: string, targets: Targets, fn: () => Promise<T>, summary: (result: T) => string): Promise<T | (T & { change_id: number })> => {
    const pending = await beforeChange(ctx.db, targets);
    const result = await fn();
    const id = await recordChange(ctx.db, tool, summary(result), pending);
    return id !== null && result !== null && typeof result === 'object' && !Array.isArray(result) ? { ...result, change_id: id } : result;
  };
  const savePhotos = async (purseId: number, list: z.infer<typeof photos>): Promise<PhotoResult> => {
    try {
      return await addPhotos(ctx.db, ctx.bucket, purseId, list, false, ctx.fetcher);
    } catch (e) {
      if (e instanceof OwnerProblem || e instanceof PhotoProblem) return { added: [], problems: [e.message] };
      console.error('add_purse photos failed', e);
      const saved = await ctx.db.prepare('SELECT COUNT(*) AS n FROM photos WHERE product_id = ?').bind(purseId).first<{ n: number }>().catch(() => null);
      return { added: [], problems: saved?.n ? [] : ['The photos could not be saved just now.'] };
    }
  };
  const addRecorded = async (p: Product): Promise<boolean> =>
    (await ctx.db
      .prepare("SELECT 1 FROM change_history WHERE json_type(before_state, ?) = 'null' LIMIT 1")
      .bind(`$.purses."${p.id}".row`)
      .first()) !== null;
  const repeatAdd = async (earlier: Product, args: { photos: z.infer<typeof photos>; status: 'live' | 'draft' | 'hidden' }) => {
    const pending = await beforeChange(ctx.db, { purses: [earlier.id] });
    const unrecorded = !(await addRecorded(earlier));
    if (unrecorded) addedPurse(pending, earlier.id);
    const problems = earlier.photos.length === 0 && args.photos.length > 0 ? (await savePhotos(earlier.id, args.photos)).problems : [];
    let now = await purse(ctx.db, earlier.id);
    if (now.photos.length > 0 && args.status === 'live' && now.status === 'draft') now = await changePurse(ctx.db, earlier.id, { status: 'live' });
    const change_id = await recordChange(ctx.db, unrecorded ? 'add_purse' : 'add_photos', unrecorded ? `Added purse "${now.name}"` : `Finished adding "${now.name}"`, pending);
    const link = now.photos.length === 0 ? await makeUploadLink(ctx.db, ctx.origin, now.id, args.status === 'live') : null;
    const state = link ? ' It still has no photos; send the owner the photo upload link.' : now.status === 'live' ? ' It is on the website.' : '';
    return {
      purse: card(ctx, now, true),
      already_added: true,
      ...(change_id === null ? {} : { change_id }),
      ...(problems.length ? { photo_problems: problems } : {}),
      ...(link ? { photo_upload_link: link } : {}),
      note: `This purse was added in the last ${REPEAT_MINUTES} minutes, so no second copy was made.${state} To add another purse with the same name and price on purpose, give it a slightly different name.`,
    };
  };
  const photoPurse = async (photoId: number) => {
    const row = await ctx.db.prepare('SELECT product_id FROM photos WHERE id = ?').bind(photoId).first<{ product_id: number }>();
    if (!row) throw new OwnerProblem(`There is no photo with id ${photoId}.`);
    return row.product_id;
  };

  server.registerTool(
    'what_can_i_change',
    {
      title: 'What can I change?',
      description:
        'Start here when unsure. Lists every change the owner can make to her store, the tool that does each one, and every settings section with its exact field names and current values.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    () =>
      run(async () => ({
        website: ctx.origin,
        how_it_works: 'Every change below is live on the website as soon as the tool returns. Settings: send only the fields that change, except hours and closures, which take the whole list.',
        undo: 'Changes to purses, photos and settings can be undone: undo_change puts back her last change, recent_changes lists older ones with their change_id.',
        changes: CHANGE_GUIDE,
        settings_now: describeEditable(await loadSettings(ctx.db)),
        not_possible_yet: 'New kinds of pages and new kinds of home page sections. Tell her whoever set up her store can add these.',
      })),
  );

  server.registerTool(
    'store_summary',
    {
      title: 'Store summary',
      description: 'How many purses are live, drafts, hidden, sold or samples; the purse styles; orders that need attention; and the store address and phone.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    () =>
      run(async () => {
        const counts = await ctx.db
          .prepare(
            `SELECT SUM(status = 'live') AS live, SUM(status = 'draft') AS drafts, SUM(status = 'hidden') AS hidden, SUM(sold_out = 1) AS sold, SUM(is_sample = 1) AS samples FROM products`,
          )
          .first<Record<string, number | null>>();
        const open = await ctx.db.prepare("SELECT status, COUNT(*) AS n FROM orders WHERE status IN ('paid', 'ordered', 'ready') GROUP BY status").all<{ status: string; n: number }>();
        const s = await loadSettings(ctx.db);
        return {
          store: s.store.name,
          website: ctx.origin,
          address: fullAddress(s),
          phone: s.store.phone,
          purses: Object.fromEntries(Object.entries(counts ?? {}).map(([k, v]) => [k, v ?? 0])),
          styles: (await styles(ctx.db)).map((st) => st.name),
          open_orders: Object.fromEntries(open.results.map((r) => [r.status, r.n])),
          made_to_order: s.catalog.made_to_order,
          lead_time: s.catalog.lead_time,
        };
      }),
  );

  server.registerTool(
    'list_purses',
    {
      title: 'List purses',
      description: 'List purses in the store, newest first in shelf order. Filter by status or search by words in the name or description.',
      inputSchema: {
        filter: z.enum(['all', 'live', 'draft', 'hidden', 'sold', 'samples']).default('all'),
        search: z.string().max(80).optional(),
        limit: z.number().int().min(1).max(200).default(50),
      },
      annotations: { readOnlyHint: true },
    },
    ({ filter, search, limit }) => run(async () => (await listPurses(ctx.db, filter, search ?? '', limit)).map((p) => card(ctx, p, false))),
  );

  server.registerTool(
    'get_purse',
    {
      title: 'Get a purse',
      description: 'Everything about one purse, including its photo ids and links.',
      inputSchema: { purse_id: z.number().int() },
      annotations: { readOnlyHint: true },
    },
    ({ purse_id }) => run(async () => card(ctx, await purse(ctx.db, purse_id), true)),
  );

  server.registerTool(
    'add_purse',
    {
      title: 'Add a purse',
      description:
        'Add a new purse with its photos. With photos it goes live on the website right away unless status is "draft". Without photos it waits as a draft and returns a phone upload link; when she adds photos there, it goes live.',
      inputSchema: {
        name: z.string().min(2).max(120).describe('Short name shoppers see, like "Camel Pebbled Leather Tote".'),
        price: z.number().positive().describe('Price in US dollars, like 58.'),
        description: z.string().max(4000).default('').describe('Two short warm paragraphs about the purse.'),
        style: z.string().optional().describe('One of the store styles from store_summary, like Totes or Crossbody.'),
        sale_price: z.number().positive().optional().describe('Optional lower sale price in dollars.'),
        colors: z.array(z.string().max(30)).max(20).optional().describe('Colors shoppers pick from, like ["Black", "Tan"]. Leave out when it comes in one color.'),
        status: status.default('live'),
        photos: photos.default([]).describe('The purse photos; the first is the cover. One or two per call when sending base64.'),
      },
      annotations: { destructiveHint: false, openWorldHint: true },
    },
    (args) =>
      run(async () => {
        const earlier = await justAdded(ctx.db, args.name, args.price);
        if (earlier) return repeatAdd(earlier, args);
        const pending = await beforeChange(ctx.db, {});
        const created = await createPurse(ctx.db, { ...args, status: 'draft' });
        addedPurse(pending, created.id);
        const result = await savePhotos(created.id, args.photos);
        if ((await purse(ctx.db, created.id)).photos.length > 0) {
          const fresh = args.status === 'draft' ? created : await changePurse(ctx.db, created.id, { status: args.status });
          const change_id = await recordChange(ctx.db, 'add_purse', `Added purse "${created.name}"`, pending);
          return { purse: card(ctx, await purse(ctx.db, fresh.id), true), photo_problems: result.problems, change_id };
        }
        if (args.status === 'hidden') await changePurse(ctx.db, created.id, { status: 'hidden' });
        const link = await makeUploadLink(ctx.db, ctx.origin, created.id, args.status === 'live');
        const change_id = await recordChange(ctx.db, 'add_purse', `Added purse "${created.name}"`, pending);
        return {
          change_id,
          purse: card(ctx, await purse(ctx.db, created.id), true),
          photo_problems: result.problems,
          photo_upload_link: link,
          note: args.status === 'live' ? 'Saved as a draft with no photos. Send the owner the photo upload link; it goes live when she adds photos there.' : 'Saved with no photos. Send the owner the photo upload link.',
        };
      }),
  );

  server.registerTool(
    'update_purse',
    {
      title: 'Change a purse',
      description:
        'Change a purse: name, price, sale price (null removes the sale), description, style, colors (the full list shoppers pick from), status (live, draft, hidden), sold (true marks it sold), or position (lower shows first; to put a purse first, last or after another one, use move_purse instead). Only send what changes.',
      inputSchema: {
        purse_id: z.number().int(),
        name: z.string().min(2).max(120).optional(),
        price: z.number().positive().optional(),
        sale_price: z.number().positive().nullable().optional(),
        description: z.string().max(4000).optional(),
        style: z.string().nullable().optional(),
        status: status.optional(),
        sold: z.boolean().optional(),
        position: z.number().int().optional(),
        colors: z.array(z.string().max(30)).max(20).optional().describe('The whole list of colors shoppers pick from; [] removes the color choice.'),
      },
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    ({ purse_id, ...changes }) =>
      run(() =>
        tracked(
          'update_purse',
          { purses: [purse_id] },
          async () => card(ctx, await changePurse(ctx.db, purse_id, changes), true),
          (c) => `Changed purse "${c.name}" (${Object.keys(changes).join(', ')})`,
        ),
      ),
  );

  server.registerTool(
    'move_purse',
    {
      title: 'Move purses in the shop order',
      description:
        'Change where one or more purses show in the shop: first, last, right after another purse, or right before it. Several purses move together and keep their order. The other purses keep theirs. Can be undone.',
      inputSchema: {
        purse_ids: z.array(z.number().int()).min(1).max(200).describe('The purse or purses to move, from list_purses.'),
        to: z.enum(['first', 'last', 'after', 'before']),
        other_purse_id: z.number().int().optional().describe('With to:"after" or "before": the purse to put them next to.'),
      },
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    ({ purse_ids, to, other_purse_id }) =>
      run(async () => {
        if ((to === 'after' || to === 'before') && other_purse_id === undefined) throw new OwnerProblem(`Say which purse to put them ${to} with other_purse_id.`);
        const names = [...(await purseNames(ctx.db, purse_ids)).values()];
        const other = to === 'after' || to === 'before' ? await purse(ctx.db, other_purse_id!) : null;
        const where = other ? (to === 'after' ? { after: other.id } : { before: other.id }) : (to as 'first' | 'last');
        const plan = planPlace(await purseOrder(ctx.db), purse_ids, where);
        const said = other ? `${to} "${other.name}"` : to === 'first' ? 'to the front' : 'to the end';
        const who = names.length === 1 ? `"${names[0]}"` : `${names.length} purses`;
        const result = await tracked(
          'move_purse',
          { purses: [...plan.keys()] },
          async () => {
            await movePurse(ctx.db, plan);
            return { moved: names, now: said, shop_order_first_12: (await listPurses(ctx.db, 'live', '', 12)).map((p) => p.name) };
          },
          () => `Moved ${who} ${said}`,
        );
        return { ...result, website: ctx.origin };
      }),
  );

  server.registerTool(
    'add_photos',
    {
      title: 'Add photos to a purse',
      description: 'Add up to 10 photos to an existing purse. Set as_cover to put them first.',
      inputSchema: { purse_id: z.number().int(), photos: photos.min(1), as_cover: z.boolean().default(false) },
      annotations: { destructiveHint: false, openWorldHint: true },
    },
    ({ purse_id, photos: list, as_cover }) =>
      run(async () => {
        let added = 0;
        return tracked(
          'add_photos',
          { purses: [purse_id] },
          async () => {
            const result = await addPhotos(ctx.db, ctx.bucket, purse_id, list, as_cover, ctx.fetcher);
            added = result.added.length;
            return { purse: card(ctx, await purse(ctx.db, purse_id), true), photo_problems: result.problems };
          },
          (r) => `Added ${added} photo${added === 1 ? '' : 's'} to "${r.purse.name}"${as_cover ? ' as the cover' : ''}`,
        );
      }),
  );

  server.registerTool(
    'photo_upload_link',
    {
      title: 'Phone photo upload link',
      description: `A private link the owner opens on her phone to pick photos for a purse. Works for ${UPLOAD_LINK_HOURS} hours. Use it when photos can't be sent through this connector.`,
      inputSchema: { purse_id: z.number().int() },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    ({ purse_id }) => run(() => makeUploadLink(ctx.db, ctx.origin, purse_id)),
  );

  server.registerTool(
    'set_cover_photo',
    {
      title: 'Choose the cover photo',
      description: 'Make one photo the first (cover) photo of its purse.',
      inputSchema: { photo_id: z.number().int() },
      annotations: { idempotentHint: true, destructiveHint: false },
    },
    ({ photo_id }) =>
      run(async () => {
        const product_id = await photoPurse(photo_id);
        return tracked(
          'set_cover_photo',
          { purses: [product_id] },
          async () => {
            await coverPhoto(ctx.db, photo_id);
            return card(ctx, await purse(ctx.db, product_id), true);
          },
          (c) => `Changed the cover photo of "${c.name}"`,
        );
      }),
  );

  server.registerTool(
    'set_photo_color',
    {
      title: 'Show a photo for one color',
      description: 'Say which of the purse\'s colors a photo shows. When a shopper picks that color, the site shows that photo, and the bag, checkout and order use it. color "" means the photo goes with any color. Find photo ids with get_purse.',
      inputSchema: { photo_id: z.number().int(), color: z.string().max(30).describe('One of the purse\'s colors, or "" for none.') },
      annotations: { idempotentHint: true, destructiveHint: false },
    },
    ({ photo_id, color }) =>
      run(async () => {
        const product_id = await photoPurse(photo_id);
        return tracked(
          'set_photo_color',
          { purses: [product_id] },
          async () => {
            await setPhotoColor(ctx.db, photo_id, color);
            return card(ctx, await purse(ctx.db, product_id), true);
          },
          (c) => (color.trim() ? `Set a photo of "${c.name}" to show ${color.trim()}` : `Took the color off a photo of "${c.name}"`),
        );
      }),
  );

  server.registerTool(
    'remove_photo',
    {
      title: 'Remove a photo',
      description: 'Take one photo off a purse. undo_change puts it back.',
      inputSchema: { photo_id: z.number().int() },
      annotations: { destructiveHint: true },
    },
    ({ photo_id }) =>
      run(async () => {
        const product_id = await photoPurse(photo_id);
        return tracked(
          'remove_photo',
          { purses: [product_id] },
          async () => {
            await removePhoto(ctx.db, photo_id);
            return card(ctx, await purse(ctx.db, product_id), true);
          },
          (c) => `Removed a photo from "${c.name}"`,
        );
      }),
  );

  server.registerTool(
    'remove_sample_purses',
    {
      title: 'Remove the sample purses',
      description: 'Delete the placeholder sample purses that came with the store. Her own purses are not touched. Ask the owner first.',
      inputSchema: { confirm: z.literal(true).describe('Set to true once the owner has said yes.') },
      annotations: { destructiveHint: true },
    },
    () =>
      run(async () => {
        const { results } = await ctx.db.prepare('SELECT id FROM products WHERE is_sample = 1').all<{ id: number }>();
        return tracked(
          'remove_sample_purses',
          { purses: results.map((r) => r.id) },
          async () => ({ removed: await clearSamples(ctx.db) }),
          (r) => `Removed ${r.removed} sample purse${r.removed === 1 ? '' : 's'}`,
        );
      }),
  );

  server.registerTool(
    'test_order_email',
    {
      title: 'Send a test order email',
      description: 'Sends a sample new-order email (marked TEST) to the new-order addresses (notify_emails), to check order emails work. Answers why when they are off or the send fails.',
      inputSchema: {},
    },
    () => run(async () => ({ result: ctx.mail ? await sendTestOrderEmail(ctx.mail, await loadSettings(ctx.db)) : 'Order emails are not available here.' })),
  );

  server.registerTool(
    'list_orders',
    {
      title: 'List orders',
      description: 'Orders, newest first. "open" (the default) means paid orders that still need ordering, are waiting to arrive, or are ready for pickup.',
      inputSchema: {
        filter: z.enum(['open', 'all', 'pending_payment', 'paid', 'ordered', 'ready', 'picked_up', 'cancelled']).default('open'),
        limit: z.number().int().min(1).max(200).default(50),
      },
      annotations: { readOnlyHint: true },
    },
    ({ filter, limit }) => run(async () => (await ownerOrders(ctx.db, filter, limit)).map(orderCard)),
  );

  server.registerTool(
    'todays_to_do',
    {
      title: "Today's to-do list",
      description:
        'What the store needs from her today, in three groups: purses to order from her supplier (paid), orders on the way (ordered), and orders ready for pickup. Each has the customer, the purses and how many days it has waited. Show it to her as a short table, oldest first, and offer to move any of them along with update_order.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    () => run(async () => todayList(await ownerOrders(ctx.db, 'open', 200), new Date())),
  );

  server.registerTool(
    'get_order',
    {
      title: 'Get an order',
      description: 'One order by its number, like SHOP-1004.',
      inputSchema: { number: z.string().min(3).max(30) },
      annotations: { readOnlyHint: true },
    },
    ({ number }) =>
      run(async () => {
        const order = await ownerOrder(ctx.db, number);
        if (!order) throw new OwnerProblem(`There is no order ${number}.`);
        return orderCard(order);
      }),
  );

  server.registerTool(
    'update_order',
    {
      title: 'Move an order along',
      description:
        'Change an order\'s status: "ordered" (ordered from the supplier), "ready" (in the store for pickup), or "picked_up" (the customer has it, or for a shipped order, she shipped it). For a shipped order, pass the tracking number she gives you as tracking; to add or fix tracking on an order already shipped, call this again with status "picked_up" and the tracking number.',
      inputSchema: {
        number: z.string().min(3).max(30),
        status: z.enum(['ordered', 'ready', 'picked_up']),
        tracking: z.string().max(60).optional().describe('For a shipped order: the tracking number she pasted. Shown to the customer on their order page.'),
      },
      annotations: { destructiveHint: false },
    },
    ({ number, status: to, tracking }) =>
      run(async () => {
        const now = await ownerOrder(ctx.db, number);
        if (now && !now.ship && tracking?.trim()) throw new OwnerProblem(`Order ${now.number} is not a shipped order, so it has no tracking number.`);
        const order = now && now.status === to && tracking?.trim() ? now : await ownerMove(ctx.db, number, to);
        const moved = tracking?.trim() ? await ownerTracking(ctx.db, order.number, tracking) : order;
        const emailed = to === 'picked_up' && ctx.mail ? await tellShopperItShipped(ctx.mail, await loadSettings(ctx.db), ctx.db, moved, ctx.fetcher) : '';
        return emailed ? { ...orderCard(moved), customer_email: emailed } : orderCard(moved);
      }),
  );

  server.registerTool(
    'cancel_order',
    {
      title: 'Cancel an order',
      description: 'Cancel an order. This cannot be undone, and a paid order must also be refunded where it was paid. Cancelling an order that is still waiting for payment also closes its Square payment page and puts any gift card amount back on the card. Only do this when the owner asks, and confirm the order number with her first.',
      inputSchema: { number: z.string().min(3).max(30), reason: z.string().min(2).max(300).describe('Shown to the customer, like "This purse is no longer made."') },
      annotations: { destructiveHint: true },
    },
    ({ number, reason }) =>
      run(async () => {
        const order = await ownerCancel(ctx, number, reason);
        return order.was_already_paid ? { not_cancelled: `${ALREADY_PAID} Tell her the customer paid for it in Square. To stop the order now, call cancel_order again and refund the payment in her Square app.`, ...orderCard(order) } : orderCard(order);
      }),
  );

  server.registerTool(
    'list_gift_cards',
    {
      title: 'List gift cards',
      description: 'Gift cards sold on the website or made by the owner, newest first, with code, balance left, who bought it, who it is for, and the orders it was used on. Pending (unpaid) gift card sales are left out.',
      inputSchema: { search: z.string().max(60).optional().describe('Part of a code, a name or an email.') },
      annotations: { readOnlyHint: true },
    },
    ({ search }) =>
      run(async () => {
        const cards = await listCards(ctx.db, search ?? '', 100);
        const uses = await cardUses(ctx.db, cards.map((c) => c.id));
        return cards.map((c) => giftCardCard(c, uses.get(c.id) ?? []));
      }),
  );

  server.registerTool(
    'make_gift_card',
    {
      title: 'Make a gift card',
      description: 'Make a gift card that works right away, with no payment (a prize, a make-good, or moving a customer\'s old in-store gift card balance online). Only when the owner asks. Read her the new code.',
      inputSchema: {
        amount: z.number().min(1).max(500).describe('Dollars, like 50 or 25.5.'),
        to_name: z.string().max(80).optional(),
        note: z.string().max(300).optional().describe('Only the owner sees it.'),
      },
      annotations: { destructiveHint: false },
    },
    ({ amount, to_name, note }) =>
      run(async () => {
        try {
          return giftCardCard(await issueCard(ctx.db, Math.round(amount * 100), to_name ?? '', note ?? '', ctx.testMode === true), []);
        } catch (e) {
          if (e instanceof GiftCardProblem) throw new OwnerProblem(e.message);
          throw e;
        }
      }),
  );

  server.registerTool(
    'void_gift_card',
    {
      title: 'Void a gift card',
      description: 'Stop a gift card from ever being used again. This cannot be undone. Only when the owner asks; confirm the code with her first. If the buyer is getting their money back, she refunds them in Square too.',
      inputSchema: { code: z.string().min(12).max(40), reason: z.string().max(300).optional() },
      annotations: { destructiveHint: true },
    },
    ({ code, reason }) =>
      run(async () => {
        try {
          return giftCardCard(await voidCard(ctx.db, code, reason ?? ''), []);
        } catch (e) {
          if (e instanceof GiftCardProblem) throw new OwnerProblem(e.message);
          throw e;
        }
      }),
  );

  server.registerTool(
    'list_subscribers',
    {
      title: 'Email list',
      description: 'Her email list: how many shoppers are signed up, the newest sign-ups, her past emails with how many people each reached, and whether sending is connected. Read only. Shoppers join on her website; she adds or removes people in her store manager under Email list.',
      inputSchema: { limit: z.number().int().min(1).max(100).default(20).describe('How many of the newest sign-ups to list.') },
      annotations: { readOnlyHint: true },
    },
    ({ limit }) =>
      run(async () => {
        const cap = dailyCap(ctx.mail ?? {});
        const off = ctx.mail ? sendingOff(ctx.mail, await loadSettings(ctx.db)) : 'this connection has no email sender';
        return {
          subscribed: await subscriberCount(ctx.db),
          newest: (await listSubscribers(ctx.db, '', limit)).map((s) => ({ email: s.email, first_name: s.name || null, signed_up: s.created_at, where: s.source })),
          emails: (await listBlasts(ctx.db, 10)).map((b) => ({ id: b.id, subject: b.subject, status: b.status, progress: blastProgress(b, cap), sent: b.sent_at })),
          sending: off ? `Not connected yet: ${off}. Whoever set up her store connects it.` : `Connected. Up to ${cap} emails go out a day.`,
          manage: `${ctx.origin}/admin/emails`,
        };
      }),
  );

  server.registerTool(
    'draft_email_blast',
    {
      title: 'Draft an email to her list',
      description:
        'Save a draft of an email to her email list. It is never sent from here: she opens Email list in her store manager, adds photos if she wants, checks the preview and sends it herself. Write the message as plain text in her voice, with a blank line between paragraphs. Never mention suppliers or that purses are ordered in. Pass draft_id to change a draft you already made instead of making a second one.',
      inputSchema: {
        subject: z.string().min(2).max(MAX_SUBJECT).describe('The subject line shoppers see in their inbox.'),
        message: z.string().min(2).max(MAX_BODY).describe('Plain text. A blank line starts a new paragraph.'),
        button_text: z.string().max(MAX_BUTTON_TEXT).optional().describe('Words on an optional button, like "Shop new arrivals".'),
        button_link: z.string().max(500).optional().describe('Where the button goes: a page on her site (a purse link from list_purses, or "/" for the home page).'),
        draft_id: z.number().int().optional().describe('A draft made earlier with this tool, to replace its words.'),
      },
      annotations: { destructiveHint: false },
    },
    ({ subject, message, button_text, button_link, draft_id }) =>
      run(async () => {
        const fields = { subject, body: message, button_text: button_text ?? '', button_url: button_link ?? '' };
        const problem = notReady({ subject: subject.trim(), body: message.trim(), button_text: fields.button_text.trim(), button_url: fields.button_url.trim() });
        if (problem) throw new OwnerProblem(problem);
        if (draft_id !== undefined && (await getBlast(ctx.db, draft_id)).made_by !== 'muse') throw new OwnerProblem('That draft is one she wrote herself, so it is left alone. Leave out draft_id to save a new draft.');
        const draft = await saveDraft(ctx.db, ctx.origin, draft_id ?? null, fields, 'muse');
        return {
          draft_id: draft.id,
          subject: draft.subject,
          message: draft.body,
          button: draft.button_text ? { text: draft.button_text, link: draft.button_url } : null,
          status: 'draft',
          would_go_to: await subscriberCount(ctx.db),
          next: `Not sent. She opens ${ctx.origin}/admin/emails?draft=${draft.id} to add photos, check the preview and send it.`,
        };
      }),
  );

  server.registerTool(
    'add_style',
    {
      title: 'Add a purse style',
      description: 'Add a new purse style (a group shoppers can tap on the site, like Wallets). It shows on the site once a live purse uses it. Returns every style.',
      inputSchema: { name: z.string().min(2).max(40) },
      annotations: { destructiveHint: false },
    },
    ({ name }) =>
      run(async () => {
        const added = await addStyle(ctx.db, name);
        return { added: added.name, styles: (await styles(ctx.db)).map((st) => st.name) };
      }),
  );

  server.registerTool(
    'rename_style',
    {
      title: 'Rename a purse style',
      description: 'Rename one of the purse styles from store_summary. The purses in it keep the style under its new name.',
      inputSchema: { style: z.string().min(2).max(60).describe('The style as it is named now.'), new_name: z.string().min(2).max(40) },
      annotations: { destructiveHint: false },
    },
    ({ style, new_name }) =>
      run(async () => {
        const { style: now, was } = await renameStyle(ctx.db, (await styleId(ctx.db, style))!, new_name);
        return { renamed: was, to: now.name, styles: (await styles(ctx.db)).map((st) => st.name) };
      }),
  );

  server.registerTool(
    'remove_style',
    {
      title: 'Remove a purse style',
      description: 'Remove one of the purse styles. Its purses stay on the site with no style. Only do this when the owner asks, and confirm the style name with her first.',
      inputSchema: { style: z.string().min(2).max(60) },
      annotations: { destructiveHint: true },
    },
    ({ style }) =>
      run(async () => {
        const gone = await removeStyle(ctx.db, (await styleId(ctx.db, style))!);
        return { removed: gone.removed, purses_now_without_a_style: gone.purses, styles: (await styles(ctx.db)).map((st) => st.name) };
      }),
  );

  server.registerTool(
    'get_store_settings',
    {
      title: 'Store settings',
      description: `Everything on the website she can change in words, with current values: ${EDITABLE_SECTIONS.join(', ')}. Store is name, address, phone and links (online_only true hides her address, hours, Visit section and pickup because her shop is online only; gift_cards_on turns her website gift cards on or off, gift_card_text is the words on her gift card page); home is the words at the top of the home page; about is her Meet section; banner is the announcement bar; hours are her open hours; closures are days the shop is closed; fulfillment is pickup instructions, pickup_on, and shipping (shipping_on, shipping_price, free_shipping_over in dollars, shipping_note); policies is the return policy and the sales tax note (taxes); catalog is lead time and showing sold purses; layout is the headings and button words for the rest of the home page (its order and hidden lists are changed with arrange_home_page).`,
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    () => run(async () => describeEditable(await loadSettings(ctx.db))),
  );

  server.registerTool(
    'update_store_settings',
    {
      title: 'Change store settings',
      description:
        'Change one part of the website. For store, home, about, banner, fulfillment, policies and catalog, send only the fields that change, using the names from get_store_settings or what_can_i_change. For hours and closures, send the whole new list. Examples: {section:"banner", changes:{enabled:true, headline:"Black Friday", text:"20% off all totes", ends_on:"2026-11-30"}}; {section:"hours", changes:[{label:"Monday – Saturday", value:"10 AM – 6 PM"}, {label:"Sunday", value:"Closed"}]}; {section:"closures", changes:[{date:"2026-12-25", note:"Merry Christmas"}]}; {section:"store", changes:{phone:"(870) 555-0100"}}. It is live on the site as soon as this returns.',
      inputSchema: {
        section: z.enum(EDITABLE_SECTIONS),
        changes: z.union([z.record(z.string(), z.unknown()), z.array(z.record(z.string(), z.unknown()))]),
      },
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    ({ section, changes }) =>
      run(() => tracked('update_store_settings', { settings: [section] }, () => changeSettings(ctx.db, section, changes), () => `Changed the store's ${section} settings`)),
  );

  server.registerTool(
    'arrange_home_page',
    {
      title: 'Arrange the home page',
      description:
        `Move the sections of the home page up or down, or hide and show them. Sections: ${PAGE_PARTS.join(', ')} (hero is the top of the page and always stays first; trust is the strip of promises; shop is the purses; how is How it works; about is her story; more is what else the shop carries; visit is address and hours). order: list sections in the order she wants; any left out keep their current order after them. hide and show: trust, how, about and more can be hidden; hero, shop and visit always show. With no arguments it only reports the page as it is now. Examples: {order:["about","shop"]} puts her story above the purses; {hide:["how"]}; {show:["how"]}. It is live as soon as this returns, and undo_change puts it back.`,
      inputSchema: {
        order: z.array(z.string()).max(PAGE_PARTS.length).optional(),
        hide: z.array(z.string()).max(PAGE_PARTS.length).optional(),
        show: z.array(z.string()).max(PAGE_PARTS.length).optional(),
      },
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    ({ order, hide, show }) =>
      run(async () => {
        if (order === undefined && !hide?.length && !show?.length) return { home_page: describePage(await loadSettings(ctx.db)), website: ctx.origin };
        return tracked('arrange_home_page', { settings: ['layout', 'about'] }, async () => ({ home_page: await arrangePage(ctx.db, { order, hide, show }), website: ctx.origin }), () => 'Arranged the home page');
      }),
  );

  server.registerTool(
    'set_store_photo',
    {
      title: 'Set the owner photo or the top photo',
      description:
        'Put a photo on the store outside the purses: spot "about" is the owner\'s own photo in the Meet section, spot "home" is the big photo at the top of the home page. Send remove: true instead of a photo to take it down.',
      inputSchema: {
        spot: z.enum(STORE_PHOTO_SPOTS),
        photo: photo.optional(),
        remove: z.boolean().optional(),
      },
      annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    ({ spot, photo: input, remove }) =>
      run(async () => {
        const label = spot === 'about' ? 'owner photo' : 'top photo on the home page';
        if (remove) {
          return tracked('set_store_photo', { settings: [spot] }, async () => {
            await clearStorePhoto(ctx.db, spot);
            return { spot, photo: null };
          }, () => `Took down the ${label}`);
        }
        if (!input) throw new OwnerProblem('Send a photo, or remove: true.');
        const picture = await pictureFrom(input, ctx.fetcher);
        return tracked('set_store_photo', { settings: [spot] }, async () => {
          const key = await setStorePhoto(ctx.db, ctx.bucket, spot, picture);
          return { spot, photo: `${ctx.origin}/photos/${key}`, website: ctx.origin };
        }, () => `Changed the ${label}`);
      }),
  );

  server.registerTool(
    'setup_store',
    {
      title: 'Set up the whole store at once',
      description:
        'First-time setup: applies the whole store profile in one call (name, address, phone, hours, words, colors, logos, owner photo, top photo). Read the profile back to the owner and get her yes before calling. Each section takes the same fields as update_store_settings (see what_can_i_change). Nothing is saved unless every part is valid, so fix what the error names and send it again. store_setup holds fields only set here: order_prefix (like "TTL-"), header_name, email_from_name, notify_emails (where new-order emails go), order_email_from (the address order emails come from, on her own domain, like orders@myshop.com; see SETUP-PASTE.md step 7), logo_wide. It can be called again later with only store_setup. Images take a url or base64 data, like photos.',
      inputSchema: z.strictObject({
        sections: z
          .strictObject(Object.fromEntries(EDITABLE_SECTIONS.map((s) => [s, z.union([z.record(z.string(), z.unknown()), z.array(z.record(z.string(), z.unknown()))]).optional()])))
          .optional()
          .describe('Settings sections to change, keyed by section name. hours and closures take the whole list.'),
        store_setup: z
          .strictObject({
            order_prefix: z.string().optional(),
            header_name: z.string().optional(),
            email_from_name: z.string().optional(),
            notify_emails: z.array(z.string()).optional(),
            order_email_from: z.string().optional(),
            logo_wide: z.boolean().optional(),
          })
          .optional(),
        brand_images: z
          .strictObject(Object.fromEntries(BRAND_IMAGES.map((f) => [f, setupPhoto.optional()])))
          .optional()
          .describe('logo (main logo), logo_mark (small mark beside the name), logo_tall, logo_footer, icon (browser tab icon, square).'),
        owner_photo: setupPhoto.optional().describe('The owner\'s own photo for the Meet section.'),
        top_photo: setupPhoto.optional().describe('The big photo at the top of the home page.'),
      }),
      annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    (profile) =>
      run(async () => {
        const done = await tracked('setup_store', { settings: 'all' }, () => applySetup(ctx.db, ctx.bucket, profile, ctx.fetcher), (r) => `Set up the store (${r.changed.join(', ') || 'no changes'})`);
        return { ...done, website: ctx.origin, settings_now: describeEditable(await loadSettings(ctx.db)) };
      }),
  );

  server.registerTool(
    'recent_changes',
    {
      title: 'Recent changes',
      description:
        'The latest changes made to purses, photos and store settings through this connector, newest first: what changed (old → new), when, whether it was undone, and whether it can be undone now. Use it when she asks what was changed, or to find the change_id for an older undo.',
      inputSchema: { limit: z.number().int().min(1).max(50).default(10) },
      annotations: { readOnlyHint: true },
    },
    ({ limit }) => run(async () => ({ changes: await recentChanges(ctx.db, limit) })),
  );

  server.registerTool(
    'undo_change',
    {
      title: 'Undo a change',
      description:
        'Put back exactly what was there before a change to a purse, its photos or the store settings. With no change_id it undoes her most recent change still in effect; call it again to step further back. Pass a change_id from recent_changes to undo an older one; undoing an undo puts the change back. If the same thing was changed again since, it explains which change to undo first. Undoing an added purse hides it from the website. Orders and customer emails are not undone.',
      inputSchema: { change_id: z.number().int().optional() },
      annotations: { destructiveHint: false },
    },
    ({ change_id }) => run(async () => ({ ...(await undoChange(ctx.db, change_id)), website: ctx.origin })),
  );

  return server;
}

async function ownerMove(db: D1Database, number: string, to: OrderStatus, reason = ''): Promise<Order> {
  try {
    return await moveOrder(db, number, to, reason);
  } catch (e) {
    throw new OwnerProblem((e as Error).message);
  }
}

async function ownerCancel(ctx: ToolContext, number: string, reason: string): Promise<CancelResult> {
  try {
    return await cancelOrderAndLink({ ...ctx.mail, ...ctx.square }, ctx.db, number, reason);
  } catch (e) {
    throw new OwnerProblem((e as Error).message);
  }
}

async function ownerTracking(db: D1Database, number: string, tracking: string): Promise<Order> {
  try {
    return await setTracking(db, number, tracking);
  } catch (e) {
    throw new OwnerProblem((e as Error).message);
  }
}

function card(ctx: ToolContext, p: Product, full: boolean) {
  return {
    id: p.id,
    name: p.name,
    price: moneyShort(p.price_cents),
    sale_price: p.sale_price_cents ? moneyShort(p.sale_price_cents) : null,
    status: p.status,
    sold: p.sold_out,
    sample: p.is_sample,
    style: p.category_name,
    colors: p.colors,
    link: `${ctx.origin}/p/${p.slug}`,
    ...(full
      ? { description: p.description, photos: p.photos.map((ph) => ({ id: ph.id, url: `${ctx.origin}/photos/${ph.key}`, color: ph.color || null })) }
      : { photo_count: p.photos.length }),
  };
}

function giftCardCard(c: GiftCard, uses: GiftCardUse[]) {
  return {
    code: c.code,
    status: c.status === 'void' ? 'voided' : 'active',
    amount: moneyShort(c.amount_cents),
    balance_left: moneyShort(c.balance_cents),
    bought_by: c.order_id ? { name: c.bought_by, email: c.bought_email } : null,
    made_by_owner: c.order_id === null,
    for: c.to_name || null,
    note: c.note || null,
    created: c.created_at,
    void_reason: c.status === 'void' ? c.void_reason : null,
    used_on: uses.map((u) => ({ order: u.order_number, amount: moneyShort(u.amount_cents), put_back: u.released_at !== null })),
  };
}

function orderCard(o: Order) {
  return {
    number: o.number,
    status: o.status,
    can_move_to: nextStatuses(o.status),
    test_order: o.is_test,
    customer: { name: o.customer_name, email: o.email, phone: o.phone, note: o.customer_note || null },
    items: o.items.map((i) => ({ name: i.name, quantity: i.quantity, line_total: moneyShort(i.line_total_cents) })),
    delivery: o.ship ? 'ship' : 'pickup',
    ship_address: o.ship ? o.ship_address : null,
    shipping: o.ship ? moneyShort(o.shipping_cents) : null,
    tracking: o.ship ? trackingInfo(o.tracking) : null,
    sales_tax: o.tax_cents > 0 ? { amount: moneyShort(o.tax_cents), rate: ratePercent(o.tax_rate), how: o.tax_how } : null,
    gift_card_used: o.gift_card_cents > 0 ? moneyShort(o.gift_card_cents) : null,
    gift_card_sale: o.kind === 'gift_card',
    total: moneyShort(o.total_cents),
    placed: o.created_at,
    paid: o.paid_at,
    refunded: o.refunded_cents > 0 ? moneyShort(o.refunded_cents) : null,
    cancel_reason: o.cancel_reason,
    paid_after_cancel: paidAfterCancel(o) ? 'A payment came in for this order after it was cancelled. She needs to refund it in her Square app.' : null,
  };
}

async function answer(fn: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    const value = await fn();
    return { content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] };
  } catch (e) {
    if (e instanceof OwnerProblem || e instanceof PhotoProblem) return { isError: true, content: [{ type: 'text', text: e.message }] };
    console.error('store tool failed', e);
    return { isError: true, content: [{ type: 'text', text: STORE_HICCUP }] };
  }
}
