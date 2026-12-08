import type { Settings } from './settings';

export const PAGE_PARTS = ['hero', 'trust', 'shop', 'how', 'about', 'more', 'visit'] as const;
export type PagePart = (typeof PAGE_PARTS)[number];

export const TOP_PART: PagePart = 'hero';
export const LAYOUT_HIDEABLE = ['trust', 'how', 'more'] as const;
export const CAN_HIDE: readonly PagePart[] = [...LAYOUT_HIDEABLE, 'about'];

export const PART_NAMES: Record<PagePart, string> = {
  hero: 'Top of the page',
  trust: 'Promise strip',
  shop: 'Shop purses',
  how: 'How it works',
  about: 'Your story',
  more: 'More in the store',
  visit: 'Visit us',
};

const isPart = (v: unknown): v is PagePart => typeof v === 'string' && (PAGE_PARTS as readonly string[]).includes(v);

export function pageOrder(s: Pick<Settings, 'layout'>): PagePart[] {
  const saved = Array.isArray(s.layout?.order) ? (s.layout.order as unknown[]).filter(isPart) : [];
  const order = [...new Set<PagePart>([TOP_PART, ...saved, ...PAGE_PARTS])];
  return order;
}

export function hiddenParts(s: Pick<Settings, 'layout'>): PagePart[] {
  const saved = Array.isArray(s.layout?.hidden) ? (s.layout.hidden as unknown[]) : [];
  return LAYOUT_HIDEABLE.filter((part) => saved.includes(part));
}

export function partShown(s: Pick<Settings, 'layout' | 'about'>, part: PagePart): boolean {
  if (part === 'about') return s.about.enabled;
  return !hiddenParts(s).includes(part);
}
