import type { Settings } from '$lib/settings';
import { byIds, effectivePrice, type Product } from './catalog';

export type Bag = Map<string, number>;

export type BagLine = { key: string; product: Product; color: string; qty: number; unit: number; line: number; max: number };

export const BAG_COOKIE = 'bag';
const MAX_LINES = 20;
const MADE_TO_ORDER_MAX = 10;

export function bagKey(productId: number, color = ''): string {
  return color ? `${productId}|${color}` : String(productId);
}

export function splitKey(key: string): { id: number; color: string } {
  const at = key.indexOf('|');
  return at < 0 ? { id: Number(key), color: '' } : { id: Number(key.slice(0, at)), color: key.slice(at + 1) };
}

export function parseBag(raw: string | undefined): Bag {
  const bag: Bag = new Map();
  for (const part of (raw ?? '').split(',').slice(0, MAX_LINES)) {
    const m = /^(\d{1,9})(?:\|([^,:|]{1,30}))?:(\d{1,2})$/.exec(part);
    if (m && Number(m[3]) > 0) bag.set(bagKey(Number(m[1]), m[2] ?? ''), Number(m[3]));
  }
  return bag;
}

export function serializeBag(bag: Bag): string {
  return [...bag].map(([key, qty]) => `${key}:${qty}`).join(',');
}

export function bagCount(bag: Bag): number {
  return [...bag.values()].reduce((a, b) => a + Math.min(b, MADE_TO_ORDER_MAX), 0);
}

export function maxQuantity(s: Settings): number {
  return s.catalog.made_to_order ? MADE_TO_ORDER_MAX : 1;
}

export function setQuantity(bag: Bag, key: string, qty: number, s: Settings): Bag {
  const next = new Map(bag);
  const clamped = Math.min(Math.max(Math.trunc(qty), 0), maxQuantity(s));
  if (clamped === 0) next.delete(key);
  else if (next.has(key) || next.size < MAX_LINES) next.set(key, clamped);
  return next;
}

export async function bagLines(db: D1Database, bag: Bag, s: Settings): Promise<{ lines: BagLine[]; notes: string[]; bag: Bag }> {
  const products = await byIds(db, [...new Set([...bag.keys()].map((k) => splitKey(k).id))]);
  const lines: BagLine[] = [];
  const notes: string[] = [];
  const kept: Bag = new Map();
  const max = maxQuantity(s);
  const perProduct = new Map<number, number>();
  for (const [key, qty] of bag) {
    const { id, color: asked } = splitKey(key);
    const product = products.find((p) => p.id === id);
    if (!product || product.status !== 'live') {
      notes.push(product ? `${product.name} isn't available anymore, so we took it out of your bag.` : 'Something in your bag isn’t available anymore, so we took it out.');
      continue;
    }
    if (product.sold_out) {
      notes.push(`${product.name} sold, so we took it out of your bag.`);
      continue;
    }
    const color = product.colors.find((c) => c.toLowerCase() === asked.toLowerCase()) ?? '';
    if (product.colors.length > 0 && !color) {
      notes.push(asked ? `${product.name} doesn't come in ${asked} anymore, so we took it out of your bag. Pick another color on its page.` : `Pick a color for ${product.name} on its page, then add it again.`);
      continue;
    }
    const line = bagKey(id, color);
    const room = max - (perProduct.get(id) ?? 0);
    if (room <= 0) {
      notes.push(`Only ${max} of ${product.name} can be ordered, so we took the extra out of your bag.`);
      continue;
    }
    const add = Math.min(qty, room);
    perProduct.set(id, (perProduct.get(id) ?? 0) + add);
    const q = add + (kept.get(line) ?? 0);
    const unit = effectivePrice(product);
    if (kept.has(line)) {
      const earlier = lines.find((l) => l.key === line)!;
      earlier.qty = q;
      earlier.line = unit * q;
    } else {
      lines.push({ key: line, product, color, qty: q, unit, line: unit * q, max });
    }
    kept.set(line, q);
  }
  return { lines, notes, bag: kept };
}

export const MAX_COOKIE_CHARS = 3500;

export function fitsCookie(bag: Bag): boolean {
  return encodeURIComponent(serializeBag(bag)).length <= MAX_COOKIE_CHARS;
}

export function lineName(name: string, color: string): string {
  return color ? `${name} (${color})` : name;
}

export function subtotal(lines: BagLine[]): number {
  return lines.reduce((sum, l) => sum + l.line, 0);
}
