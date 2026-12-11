import { stateCode } from '$lib/usStates';

export type ZipTable = { places: [string, string][]; whole: number | null; streets: Record<string, [number, number, number, number][]> };
export type RateRow = { kind: 'state' | 'county' | 'city'; code: string; rate: number; from: string; to: string };
export type RateTable = { built: string; rates: RateRow[] };

export type TaxAddress = { line1: string; city: string; state: string; zip: string };

export type TaxRate = {
  rate: number;
  how: 'out_of_state' | 'street' | 'zip' | 'zip_highest';
  county: string;
  city: string;
};

export type TaxTables = { zip(zip: string): Promise<ZipTable | null>; rates(): Promise<RateTable> };

const SUFFIX: Record<string, string> = {
  street: 'st', avenue: 'ave', av: 'ave', road: 'rd', drive: 'dr', lane: 'ln', boulevard: 'blvd', circle: 'cir', court: 'ct', place: 'pl', highway: 'hwy', hiway: 'hwy', parkway: 'pkwy', terrace: 'ter', trail: 'trl', cove: 'cv',
};
const DIRECTION: Record<string, string> = { north: 'n', south: 's', east: 'e', west: 'w', northeast: 'ne', northwest: 'nw', southeast: 'se', southwest: 'sw' };
const LOOSE = new Set(['st', 'ave', 'rd', 'dr', 'ln', 'blvd', 'cir', 'ct', 'pl', 'hwy', 'pkwy', 'ter', 'trl', 'cv', 'way', 'loop', 'n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw', 'ar', 'us', 'state', 'county', 'cr', 'co']);
const UNIT = /\b(apt|apartment|suite|ste|unit|bldg|building|lot|rm|room|fl|floor|trlr|spc|space)\b.*$|#.*$/i;

function word(w: string): string {
  const t = w.toLowerCase().replace(/[^a-z0-9]/g, '');
  return SUFFIX[t] ?? DIRECTION[t] ?? t;
}

function core(name: string): string {
  return name
    .split(/\s+/)
    .map(word)
    .filter((t) => t && !LOOSE.has(t))
    .join(' ');
}

export function splitStreet(line1: string): { number: number | null; core: string } {
  const clean = line1.replace(UNIT, '').replace(/[.,]/g, ' ').trim();
  const m = /^(\d+)[a-z]?\s+(.*)$/i.exec(clean);
  return m ? { number: Number(m[1]), core: core(m[2]) } : { number: null, core: core(clean) };
}

export function combinedRate(t: RateTable, county: string, city: string, day: string): number {
  const at = day.replace(/-/g, '');
  const pick = (kind: RateRow['kind'], code: string) => t.rates.find((r) => r.kind === kind && r.code === code && r.from <= at && at <= r.to)?.rate ?? 0;
  const state = t.rates.find((r) => r.kind === 'state' && r.from <= at && at <= r.to)?.rate ?? 0;
  return Math.round((state + pick('county', county) + (city ? pick('city', city) : 0)) * 1e6) / 1e6;
}

export class TaxAddressProblem extends Error {}

export async function arkansasRate(tables: TaxTables, address: TaxAddress, day: string): Promise<TaxRate> {
  const zip = address.zip.trim().slice(0, 5);
  const table = /^\d{5}$/.test(zip) ? await tables.zip(zip) : null;
  if (stateCode(address.state) !== 'AR') {
    if (table && table.places.length > 0) throw new TaxAddressProblem('That ZIP code is in Arkansas. Please check the ZIP and state.');
    return { rate: 0, how: 'out_of_state', county: '', city: '' };
  }
  if (!table || table.places.length === 0) throw new TaxAddressProblem('That ZIP code isn’t an Arkansas ZIP code. Please check the ZIP and state.');
  const rates = await tables.rates();
  const rateOf = (i: number) => combinedRate(rates, table.places[i][0], table.places[i][1], day);
  const answer = (i: number, how: TaxRate['how']): TaxRate => ({ rate: rateOf(i), how, county: table.places[i][0], city: table.places[i][1] });
  const all = table.places.map((_, i) => i);
  if (new Set(all.map(rateOf)).size === 1) return answer(0, 'zip');
  const { number, core: wanted } = splitStreet(address.line1);
  if (number !== null && wanted) {
    const hits = new Set<number>();
    for (const [name, ranges] of Object.entries(table.streets)) {
      if (core(name) !== wanted) continue;
      for (const [lo, hi, parity, place] of ranges) {
        if (number < lo || number > hi) continue;
        if (parity === 1 && number % 2 === 0) continue;
        if (parity === 2 && number % 2 === 1) continue;
        hits.add(place);
      }
    }
    const found = [...hits];
    if (found.length > 0 && new Set(found.map(rateOf)).size === 1) return answer(found[0], 'street');
    if (found.length > 0) return answer(highestOf(found, rateOf), 'zip_highest');
  }
  return answer(highestOf(all, rateOf), 'zip_highest');
}

export async function storeRate(tables: TaxTables, store: TaxAddress, day: string): Promise<TaxRate> {
  try {
    return await arkansasRate(tables, store, day);
  } catch (e) {
    if (!(e instanceof TaxAddressProblem) || stateCode(store.state) === 'AR') throw e;
    return arkansasRate(tables, { ...store, state: 'AR' }, day);
  }
}

function highestOf(places: number[], rateOf: (i: number) => number): number {
  return places.reduce((best, i) => (rateOf(i) > rateOf(best) ? i : best), places[0]);
}

export function taxCents(baseCents: number, rate: number): number {
  return Math.round(baseCents * rate);
}

export function assetTables(assets: { fetch(input: Request | string): Promise<Response> } | undefined, origin: string): TaxTables {
  const get = async <T>(path: string): Promise<T | null> => {
    if (!assets) return null;
    const res = await assets.fetch(new Request(new URL(path, origin)));
    return res.ok ? ((await res.json()) as T) : null;
  };
  let rates: Promise<RateTable> | null = null;
  return {
    zip: (zip) => get<ZipTable>(`/tax/ar/${zip}.json`),
    rates: () => {
      rates ??= get<RateTable>('/tax/ar/rates.json').then((t) => {
        if (!t) throw new Error('The Arkansas tax rate table is missing from the site.');
        return t;
      });
      return rates;
    },
  };
}
