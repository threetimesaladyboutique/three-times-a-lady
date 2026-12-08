import { hiddenParts, PAGE_PARTS, pageOrder, type PagePart } from './pageLayout';
import type { PageDraft } from './pagePreview';
import type { Settings } from './settings';

export type DraftSection = keyof PageDraft;
type Choice = readonly (readonly [value: string, label: string])[];
type Base = { at: DraftSection; key: string; label: string; hint?: string };
export type Column = { name: string; label: string; choices?: Choice; max?: number };
export type Field =
  | (Base & { kind: 'text'; max: number })
  | (Base & { kind: 'area'; max: number; rows: number })
  | (Base & { kind: 'choice'; choices: Choice })
  | (Base & { kind: 'list'; add: string; most: number })
  | (Base & { kind: 'rows'; add: string; most: number; columns: readonly Column[] });

export type PartEditor = { fields: readonly Field[]; photo?: { spot: 'home' | 'about'; title: string; hint: string }; note?: string };

const TRUST_ICONS: Choice = [['bag', 'Bag'], ['star', 'Sparkle'], ['heart', 'Heart'], ['phone', 'Phone'], ['clock', 'Clock']];
const STORE_ICONS: Choice = [['bag', 'Bag'], ['shirt', 'Shirt'], ['ring', 'Ring'], ['shoe', 'Shoe'], ['sparkle', 'Sparkle']];

const heading = (prefix: string, sub: boolean): Field[] => [
  { at: 'layout', key: `${prefix}_eyebrow`, label: 'Small line above the heading', kind: 'text', max: 60 },
  { at: 'layout', key: `${prefix}_title`, label: 'Heading', kind: 'text', max: 80 },
  { at: 'layout', key: `${prefix}_script`, label: 'Script words after it', kind: 'text', max: 60 },
  ...(sub ? [{ at: 'layout', key: `${prefix}_sub`, label: 'Line under the heading', kind: 'text', max: 200 } as Field] : []),
];

export const PART_EDITORS: Record<PagePart, PartEditor> = {
  hero: {
    photo: { spot: 'home', title: 'Top photo', hint: '(the big photo at the top of the home page)' },
    fields: [
      { at: 'home', key: 'hero_title', label: 'Headline', kind: 'text', max: 200 },
      { at: 'home', key: 'hero_script', label: 'Script words after it', kind: 'text', max: 200 },
      { at: 'home', key: 'hero_text', label: 'Line under it', kind: 'area', max: 600, rows: 3 },
      { at: 'layout', key: 'shop_button', label: 'First button', kind: 'text', max: 40, hint: 'Jumps down to your purses.' },
      { at: 'about', key: 'button', label: 'Second button', kind: 'text', max: 40, hint: 'Jumps to your story while it is showing.' },
      { at: 'home', key: 'ticks', label: 'Short points under the buttons', kind: 'list', add: 'Add a point', most: 4 },
      { at: 'home', key: 'ribbon', label: 'Words on the moving ribbon', kind: 'list', add: 'Add ribbon words', most: 8 },
      { at: 'home', key: 'hero_style', label: 'Background', kind: 'choice', choices: [['dark', 'Dark'], ['light', 'Light']] },
    ],
  },
  trust: {
    fields: [
      {
        at: 'home',
        key: 'trust',
        label: 'Promises',
        kind: 'rows',
        add: 'Add a promise',
        most: 4,
        columns: [
          { name: 'icon', label: 'Picture', choices: TRUST_ICONS },
          { name: 'title', label: 'Bold words', max: 60 },
          { name: 'text', label: 'Small words', max: 120 },
        ],
      },
    ],
  },
  shop: {
    fields: [...heading('shop', false), { at: 'home', key: 'shop_note', label: 'Note under the heading', kind: 'text', max: 200, hint: 'Leave empty for no note.' }],
    note: 'Your purses show here. Add and arrange them under Purses.',
  },
  how: {
    fields: [
      ...heading('how', true),
      { at: 'layout', key: 'step1_title', label: 'Step 1', kind: 'text', max: 60 },
      { at: 'layout', key: 'step1_text', label: 'Step 1 words', kind: 'area', max: 200, rows: 2 },
      { at: 'layout', key: 'step2_title', label: 'Step 2', kind: 'text', max: 60 },
      { at: 'layout', key: 'step2_text', label: 'Step 2 words', kind: 'area', max: 200, rows: 2 },
    ],
    note: 'Step 3 writes itself from your pickup and shipping choices in Store info.',
  },
  about: {
    photo: { spot: 'about', title: 'Your photo', hint: '(shows next to your story)' },
    fields: [
      { at: 'about', key: 'eyebrow', label: 'Small line above the heading', kind: 'text', max: 60 },
      { at: 'about', key: 'title', label: 'Heading', kind: 'text', max: 80 },
      { at: 'about', key: 'title_script', label: 'Script words after it', kind: 'text', max: 60 },
      { at: 'about', key: 'lead', label: 'First line', kind: 'text', max: 400 },
      { at: 'about', key: 'quote', label: 'Quote', kind: 'text', max: 400 },
      { at: 'about', key: 'quote_cite', label: 'Who said it', kind: 'text', max: 100 },
      { at: 'about', key: 'story', label: 'Your story', kind: 'area', max: 4000, rows: 7 },
      {
        at: 'about',
        key: 'facts',
        label: 'Quick facts',
        kind: 'rows',
        add: 'Add a fact',
        most: 4,
        columns: [
          { name: 'big', label: 'Big words', max: 40 },
          { name: 'small', label: 'Small words', max: 120 },
        ],
      },
    ],
  },
  more: {
    fields: [
      ...heading('more', true),
      {
        at: 'home',
        key: 'in_store_lines',
        label: 'What else you carry',
        kind: 'rows',
        add: 'Add one',
        most: 8,
        columns: [
          { name: 'name', label: 'Name', max: 60 },
          { name: 'icon', label: 'Picture', choices: STORE_ICONS },
        ],
      },
    ],
    note: 'This section only shows while the list has something in it.',
  },
  visit: {
    fields: [
      { at: 'layout', key: 'visit_eyebrow', label: 'Small line above the heading', kind: 'text', max: 60 },
      { at: 'layout', key: 'visit_title', label: 'Heading', kind: 'text', max: 80, hint: 'Your city is added after it.' },
    ],
    note: 'Your address, phone and hours come from Store info.',
  },
};

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

export const ALL_FIELDS: readonly Field[] = PAGE_PARTS.flatMap((part) => PART_EDITORS[part].fields);

export function draftOf(s: Settings): PageDraft {
  const draft: PageDraft = { layout: { order: pageOrder(s), hidden: hiddenParts(s) }, home: {}, about: { enabled: s.about.enabled } };
  for (const f of ALL_FIELDS) draft[f.at][f.key] = copy((s[f.at] as Record<string, unknown>)[f.key]);
  return draft;
}

export const sameValue = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

export function draftChanges(base: PageDraft, draft: PageDraft): Partial<PageDraft> {
  const out: Partial<PageDraft> = {};
  for (const at of ['layout', 'home', 'about'] as const) {
    const changed = Object.entries(draft[at]).filter(([key, value]) => !sameValue(value, base[at][key]));
    if (changed.length > 0) out[at] = Object.fromEntries(changed);
  }
  return out;
}

export function carryEdits(draft: PageDraft, was: PageDraft, now: PageDraft): PageDraft {
  const next = copy(now);
  for (const at of ['layout', 'home', 'about'] as const) {
    for (const [key, value] of Object.entries(draft[at])) {
      if (key in next[at] && !sameValue(value, was[at][key])) next[at][key] = value;
    }
  }
  return next;
}
