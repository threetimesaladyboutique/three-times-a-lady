import { ALL_FIELDS, sameValue, type DraftSection, type Field } from '$lib/pageEditor';
import { nextSection } from '$lib/server/owner/settings';
import { OwnerProblem } from '$lib/server/owner/purses';
import { loadSettings, sectionWrite } from '$lib/server/settings';
import type { Settings } from '$lib/settings';
import { tracked } from './tracked';

const SECTIONS = ['layout', 'home', 'about'] as const;
export const NOTHING_TO_SAVE = 'Nothing to save. It’s already like that.';

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const tidy = (v: string) => v.replace(/\r\n?/g, '\n').trim();

const ITEM_MAX = 200;
const count = (v: unknown) => (Array.isArray(v) ? v.length : 0);
const length = (v: unknown) => (typeof v === 'string' ? v.length : 0);

function cleanField(f: Field, value: unknown, now: unknown): unknown {
  if (f.kind === 'text' || f.kind === 'area') {
    if (typeof value !== 'string') throw new OwnerProblem(`${f.label} should be words.`);
    const text = tidy(value);
    if (text.length > Math.max(f.max, length(now))) throw new OwnerProblem(`${f.label} is too long. Keep it under ${f.max} letters.`);
    return text;
  }
  if (f.kind === 'choice') {
    if (!f.choices.some(([choice]) => choice === value)) throw new OwnerProblem(`Pick one of the choices for ${f.label}.`);
    return value;
  }
  if (!Array.isArray(value)) throw new OwnerProblem(`${f.label} should be a list.`);
  if (f.kind === 'list') {
    const list = value.map((item) => (typeof item === 'string' ? tidy(item) : '')).filter((item) => item !== '');
    if (list.length > Math.max(f.most, count(now))) throw new OwnerProblem(`${f.label} can have up to ${f.most}.`);
    if (list.some((item) => item.length > ITEM_MAX)) throw new OwnerProblem(`One of the ${f.label.toLowerCase()} is too long. Keep each under ${ITEM_MAX} letters.`);
    return list;
  }
  const rows = value
    .map((row) => Object.fromEntries(f.columns.map((c) => [c.name, isObject(row) && typeof row[c.name] === 'string' ? tidy(row[c.name] as string) : ''])))
    .filter((row) => f.columns.some((c) => !c.choices && row[c.name] !== ''));
  if (rows.length > Math.max(f.most, count(now))) throw new OwnerProblem(`${f.label} can have up to ${f.most}.`);
  const longest = (name: string) => Math.max(0, ...(Array.isArray(now) ? now : []).map((row) => (isObject(row) ? length(row[name]) : 0)));
  for (const row of rows) {
    for (const c of f.columns) {
      if (c.max && row[c.name].length > Math.max(c.max, longest(c.name))) throw new OwnerProblem(`${c.label} in ${f.label} is too long. Keep it under ${c.max} letters.`);
      if (c.choices && !c.choices.some(([choice]) => choice === row[c.name])) throw new OwnerProblem(`Pick a picture for each row in ${f.label}.`);
    }
  }
  return rows;
}

function cleanChanges(current: Settings, sent: unknown): Partial<Record<DraftSection, Record<string, unknown>>> {
  if (!isObject(sent)) throw new OwnerProblem('That didn’t come through right. Reload the page and try again.');
  const out: Partial<Record<DraftSection, Record<string, unknown>>> = {};
  for (const at of SECTIONS) {
    const part = sent[at];
    if (part === undefined) continue;
    if (!isObject(part)) throw new OwnerProblem('That didn’t come through right. Reload the page and try again.');
    const now = current[at] as Record<string, unknown>;
    const changed: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(part)) {
      const field = ALL_FIELDS.find((f) => f.at === at && f.key === key);
      let clean: unknown;
      if (field) clean = cleanField(field, value, now[key]);
      else if (at === 'layout' && (key === 'order' || key === 'hidden') && Array.isArray(value) && value.every((v) => typeof v === 'string')) clean = value;
      else if (at === 'about' && key === 'enabled' && typeof value === 'boolean') clean = value;
      else throw new OwnerProblem('That didn’t come through right. Reload the page and try again.');
      if (!sameValue(clean, now[key])) changed[key] = clean;
    }
    if (Object.keys(changed).length > 0) out[at] = changed;
  }
  return out;
}

export async function savePage(db: D1Database, sent: unknown): Promise<{ done: string; change_id: number | null }> {
  const current = await loadSettings(db);
  const changes = cleanChanges(current, sent);
  const sections = SECTIONS.filter((at) => changes[at]);
  if (sections.length === 0) return { done: NOTHING_TO_SAVE, change_id: null };
  const next = sections.map((at) => [at, nextSection(current, at, changes[at])] as const);
  const { change_id } = await tracked(
    db,
    { settings: [...sections] },
    async () => {
      await db.batch(next.map(([at, value]) => sectionWrite(db, at, value)));
    },
    () => 'Changed the home page',
  );
  return change_id === null ? { done: NOTHING_TO_SAVE, change_id } : { done: 'Home page saved. It’s on your site now.', change_id };
}
