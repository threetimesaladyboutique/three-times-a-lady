import { moneyShort } from '$lib/money';
import { PUT_BACK, UNDID, type ChangeCard, type State } from '$lib/server/owner/history';
import { DEFAULT_SETTINGS } from '$lib/settings';

const SECTIONS: Record<string, string> = {
  store: 'Phone, address and links',
  home: 'Top of the home page',
  about: 'Your story',
  banner: 'Announcement banner',
  hours: 'Hours',
  closures: 'Closed days',
  fulfillment: 'Pickup instructions',
  policies: 'Return policy',
  catalog: 'Wait time and sold purses',
  theme: 'Colors',
  layout: 'Home page words',
};

const FIELDS: Record<string, string> = {
  'store.phone': 'Phone',
  'store.address_line1': 'Street',
  'store.address_line2': 'Suite',
  'store.city': 'City',
  'store.state': 'State',
  'store.zip': 'ZIP',
  'store.address_note': 'How to find you',
  'store.facebook_url': 'Facebook link',
  'home.hero_title': 'Headline',
  'home.hero_script': 'Script words',
  'about.lead': 'First line',
  'about.quote': 'Quote',
  'banner.headline': 'Banner headline',
  'banner.text': 'Banner text',
  'banner.starts_on': 'Banner starts',
  'banner.ends_on': 'Banner ends',
  'catalog.lead_time': 'How long purses take',
};

const SWITCHES: Record<string, [string, string]> = {
  'about.enabled': ['Your story is showing', 'Your story is hidden'],
  'banner.enabled': ['Banner turned on', 'Banner turned off'],
  'catalog.made_to_order': ['Purses are ordered for each customer', 'Purses are in stock'],
  'catalog.show_sold': ['Sold purses stay on the site', 'Sold purses come off the site'],
  'fulfillment.shipping_on': ['Shipping turned on', 'Shipping turned off'],
  'fulfillment.pickup_on': ['Store pickup turned on', 'Store pickup turned off'],
  'fulfillment.collect_sales_tax': ['Sales tax turned on', 'Sales tax turned off'],
  'store.online_only': ['Your shop is online only now (address, hours and pickup are hidden)', 'Your shop shows its address, hours and Visit section again'],
  'store.gift_cards_on': ['Gift cards are for sale on your website', 'Gift cards are no longer for sale on your website'],
};

const DOLLARS: Record<string, string> = {
  'fulfillment.shipping_price': 'Shipping price',
  'fulfillment.free_shipping_over': 'Free shipping when the order is at least',
};

const QUIET: Record<string, string> = {
  'about.photo_key': 'Your photo changed',
  'home.hero_photo_key': 'Top photo changed',
  'about.story': 'Your story changed',
  'home.hero_text': 'Line under the headline changed',
  'fulfillment.pickup_instructions': 'Pickup instructions changed',
  'fulfillment.shipping_note': 'Shipping note changed',
  'policies.returns': 'Return policy changed',
  'policies.taxes': 'Sales tax note changed',
  'store.gift_card_text': 'Words on your gift card page changed',
  'store.notify_emails': 'Where order emails go changed',
  'store.order_email_from': 'Order email “send from” address changed',
  'layout.order': 'Home page sections moved',
  'layout.hidden': 'Home page sections shown or hidden',
};

const HIDDEN = new Set(['about.story_is_sample']);
const SHORT = 60;

function parsed(v: string | null | undefined): unknown {
  if (v === null || v === undefined) return null;
  try {
    return JSON.parse(v) as unknown;
  } catch {
    return v;
  }
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const shown = (v: unknown) => (v === null || v === undefined || v === '' ? 'empty' : String(v));
const dollars = (v: unknown) => (Number(v) > 0 ? moneyShort(Math.round(Number(v) * 100)) : 'none');

function settingLines(section: string, was: unknown, now: unknown): string[] {
  const whole = `${SECTIONS[section] ?? 'Store details'} changed`;
  if (!isObject(was) || !isObject(now) || section === 'theme') return [whole];
  const lines: string[] = [];
  for (const field of new Set([...Object.keys(was), ...Object.keys(now)])) {
    const key = `${section}.${field}`;
    if (HIDDEN.has(key) || same(was[field], now[field])) continue;
    if (SWITCHES[key]) lines.push(SWITCHES[key][now[field] ? 0 : 1]);
    else if (DOLLARS[key]) lines.push(`${DOLLARS[key]}: ${dollars(was[field])} → ${dollars(now[field])}`);
    else if (QUIET[key]) lines.push(QUIET[key]);
    else if (FIELDS[key] && shown(was[field]).length <= SHORT && shown(now[field]).length <= SHORT) lines.push(`${FIELDS[key]}: ${shown(was[field])} → ${shown(now[field])}`);
    else lines.push(FIELDS[key] ? `${FIELDS[key]} changed` : whole);
  }
  return [...new Set(lines)];
}

const STATUS: Record<string, string> = { live: 'now on the site', hidden: 'hidden from the site', draft: 'saved as a draft' };
const cents = (v: unknown) => (v === null || v === undefined ? 'none' : moneyShort(Number(v)));

function purseParts(was: Record<string, unknown>, now: Record<string, unknown>): string[] {
  const parts: string[] = [];
  const changed = (field: string) => !same(was[field], now[field]);
  if (changed('name')) parts.push(`renamed from “${String(was.name)}”`);
  if (changed('price_cents')) parts.push(`price ${cents(was.price_cents)} → ${cents(now.price_cents)}`);
  if (changed('sale_price_cents')) parts.push(`sale price ${cents(was.sale_price_cents)} → ${cents(now.sale_price_cents)}`);
  if (changed('sold_out')) parts.push(now.sold_out ? 'marked sold' : 'for sale again');
  if (changed('status')) parts.push(STATUS[String(now.status)] ?? 'changed');
  if (changed('description')) parts.push('description changed');
  if (changed('category_id')) parts.push('style changed');
  return parts;
}

export function plainLines(before: State, after: State): string[] {
  const lines: string[] = [];
  const starter = DEFAULT_SETTINGS as unknown as Record<string, unknown>;
  for (const key of Object.keys(after.settings)) lines.push(...settingLines(key, parsed(before.settings[key]) ?? starter[key], parsed(after.settings[key]) ?? starter[key]));
  let moved = 0;
  for (const [id, now] of Object.entries(after.purses)) {
    const was = before.purses[id] ?? { row: null, photos: [] };
    const name = String(now.row?.name ?? was.row?.name ?? 'A purse');
    if (was.row === null) lines.push(`${name}: added`);
    else if (now.row === null) lines.push(`${name}: taken off the site`);
    else {
      const parts = purseParts(was.row, now.row);
      const order = (photos: Record<string, unknown>[]) => [...photos].sort((a, b) => Number(a.sort) - Number(b.sort) || Number(a.id) - Number(b.id)).map((p) => p.id);
      if (was.photos.length !== now.photos.length) parts.push(`photos ${was.photos.length} → ${now.photos.length}`);
      else if (!same(order(was.photos), order(now.photos))) parts.push('photo order changed');
      if (parts.length) lines.push(`${name}: ${parts.join(', ')}`);
      else if (!same(was.row.position, now.row.position)) moved++;
    }
  }
  if (moved > 0) lines.push(moved === 1 ? 'Shop order changed' : `Shop order changed (${moved} purses moved)`);
  return lines;
}

export function plainTitle(summary: string): string {
  const prefix = summary.startsWith(UNDID) ? 'Undone: ' : summary.startsWith(PUT_BACK) ? PUT_BACK : '';
  const rest = summary.slice(summary.startsWith(UNDID) ? UNDID.length : summary.startsWith(PUT_BACK) ? PUT_BACK.length : 0);
  const plain = rest
    .replace(/ on the store manager$/, '')
    .replace(/ \([a-z_, ]+\)$/, '')
    .replace(/^Changed purse /, 'Changed ');
  return prefix ? `${prefix}${plain[0].toLowerCase()}${plain.slice(1)}` : plain;
}

export function plainWhyNot(reason: string): string {
  if (reason.includes('already undone')) return 'This was already undone.';
  if (reason.includes('changed again')) return 'This was changed again later. Undo the newer change first.';
  return 'This one can’t be undone anymore.';
}

export function undoLabel(summary: string): 'Undo' | 'Redo' {
  return summary.startsWith(UNDID) ? 'Redo' : 'Undo';
}

export type PlainChange = { id: number; when: string; what: string; changed: string[]; undone: boolean; label: 'Undo' | 'Redo'; can_undo: boolean; why_not: string | null };

export function plainChange(c: ChangeCard): PlainChange {
  return {
    id: c.id,
    when: c.when,
    what: plainTitle(c.what),
    changed: c.changed,
    undone: c.undone,
    label: undoLabel(c.what),
    can_undo: !c.undone && c.can_undo !== false,
    why_not: c.why_not && !c.undone ? plainWhyNot(c.why_not) : null,
  };
}
