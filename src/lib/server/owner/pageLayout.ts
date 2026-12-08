import { CAN_HIDE, PAGE_PARTS, PART_NAMES, TOP_PART, hiddenParts, pageOrder, partShown, type PagePart } from '$lib/pageLayout';
import { loadSettings, sectionWrite } from '$lib/server/settings';
import type { Settings } from '$lib/settings';
import { OwnerProblem } from './purses';
import { nextSection } from './settings';

export type Arrangement = { order?: string[]; hide?: string[]; show?: string[] };
export type PageNow = { section: PagePart; name: string; showing: boolean; can_hide: boolean; can_move: boolean; note?: string }[];

const known = (list: string[] | undefined, what: string): PagePart[] => {
  const bad = (list ?? []).filter((part) => !(PAGE_PARTS as readonly string[]).includes(part));
  if (bad.length > 0) throw new OwnerProblem(`${what} has ${bad.map((part) => `"${part}"`).join(', ')}, which ${bad.length === 1 ? 'is' : 'are'} not home page sections. Sections: ${PAGE_PARTS.join(', ')}.`);
  return [...new Set(list ?? [])] as PagePart[];
};

const EMPTY_NOTE = 'It is switched on, but its list is empty, so it does not show yet.';

export function describePage(s: Settings): PageNow {
  const empty = (section: PagePart) => (section === 'trust' && s.home.trust.length === 0) || (section === 'more' && s.home.in_store_lines.length === 0);
  return pageOrder(s).map((section) => {
    const on = partShown(s, section);
    return { section, name: PART_NAMES[section], showing: on && !empty(section), can_hide: CAN_HIDE.includes(section), can_move: section !== TOP_PART, ...(on && empty(section) ? { note: EMPTY_NOTE } : {}) };
  });
}

export async function arrangePage(db: D1Database, { order, hide, show }: Arrangement): Promise<PageNow> {
  const current = await loadSettings(db);
  const hiding = known(hide, 'hide');
  const showing = known(show, 'show');
  const both = hiding.filter((part) => showing.includes(part));
  if (both.length > 0) throw new OwnerProblem(`"${both[0]}" is in both hide and show. Pick one.`);
  const fixed = hiding.filter((part) => !CAN_HIDE.includes(part));
  if (fixed.length > 0) throw new OwnerProblem(`${fixed.map((part) => `"${part}"`).join(', ')} can't be hidden. These can: ${CAN_HIDE.join(', ')}.`);

  const listed = known(order, 'order').filter((part) => part !== TOP_PART);
  const rest = pageOrder(current).filter((part) => part !== TOP_PART && !listed.includes(part));
  const layout: Record<string, unknown> = { order: [TOP_PART, ...listed, ...rest] };
  const hidden = hiddenParts(current).filter((part) => !showing.includes(part));
  layout.hidden = [...hidden, ...hiding.filter((part) => part !== 'about')];
  const nextLayout = nextSection(current, 'layout', layout) as Settings['layout'];
  const about = hiding.includes('about') ? false : showing.includes('about') ? true : current.about.enabled;

  const writes: D1PreparedStatement[] = [];
  if (JSON.stringify(nextLayout) !== JSON.stringify(current.layout)) writes.push(sectionWrite(db, 'layout', nextLayout));
  if (about !== current.about.enabled) writes.push(sectionWrite(db, 'about', nextSection(current, 'about', { enabled: about })));
  if (writes.length > 0) await db.batch(writes);
  return describePage(await loadSettings(db));
}
