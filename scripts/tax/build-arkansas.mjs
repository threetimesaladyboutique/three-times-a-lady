#!/usr/bin/env node
import { createReadStream, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const [boundaryCsv, rateCsv] = process.argv.slice(2);
if (!boundaryCsv || !rateCsv) {
  console.error('Usage: node scripts/tax/build-arkansas.mjs <ARBmmyyyy.csv> <ARRmmyyyy.csv>');
  process.exit(1);
}
const out = join(root, 'static', 'tax', 'ar');
const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');

const JURISDICTION = { '45': 'state', '00': 'county', '01': 'city' };
const rates = [];
for (const line of readFileSync(rateCsv, 'utf8').split(/\r?\n/)) {
  const f = line.split(',');
  if (f.length < 9 || f[0] !== '05') continue;
  if (f[8] < today) continue;
  const kind = JURISDICTION[f[1]];
  if (!kind) throw new Error(`Unknown jurisdiction type ${f[1]} in ${line}`);
  rates.push({ kind, code: f[2], rate: Number(f[3]), from: f[7], to: f[8] });
}

const SUFFIX = { street: 'st', avenue: 'ave', road: 'rd', drive: 'dr', lane: 'ln', boulevard: 'blvd', circle: 'cir', court: 'ct', place: 'pl', highway: 'hwy', parkway: 'pkwy', terrace: 'ter', trail: 'trl', way: 'way', cove: 'cv', loop: 'loop' };
const DIRECTION = { north: 'n', south: 's', east: 'e', west: 'w', northeast: 'ne', northwest: 'nw', southeast: 'se', southwest: 'sw' };
const word = (w) => {
  const t = w.toLowerCase().replace(/[^a-z0-9]/g, '');
  return SUFFIX[t] ?? DIRECTION[t] ?? t;
};
const street = (name) => name.split(/\s+/).map(word).filter(Boolean).join(' ');

const zips = new Map();
const zipOf = (zip) => {
  if (!zips.has(zip)) zips.set(zip, { places: new Map(), ranges: [], whole: null });
  return zips.get(zip);
};
const placeIndex = (z, county, city) => {
  const key = `${county}|${city}`;
  if (!z.places.has(key)) z.places.set(key, z.places.size);
  return z.places.get(key);
};

const lines = createInterface({ input: createReadStream(boundaryCsv) });
for await (const line of lines) {
  const f = line.split(',');
  if (f[2] < today) continue;
  const county = f[24];
  const city = f[25] ?? '';
  if (f[0] === 'A') {
    const zip = f[15];
    if (!/^\d{5}$/.test(zip)) continue;
    const z = zipOf(zip);
    const parity = f[5] === 'O' ? 1 : f[5] === 'E' ? 2 : 0;
    const name = street([f[6], f[7], f[8], f[9]].filter(Boolean).join(' '));
    z.ranges.push([name, Number(f[3]) || 0, Number(f[4]) || 0, parity, placeIndex(z, county, city)]);
  } else if (f[0] === 'Z' && /^\d{5}$/.test(f[17])) {
    for (let n = Number(f[17]); n <= Number(f[19] || f[17]); n++) {
      const z = zipOf(String(n).padStart(5, '0'));
      z.whole = placeIndex(z, county, city);
    }
  } else if (f[0] === '4' && /^\d{5}$/.test(f[17])) {
    placeIndex(zipOf(f[17]), county, city);
  }
}

function merged(list) {
  const result = [];
  for (const parity of [0, 1, 2]) {
    const side = list.filter((r) => r[2] === parity).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    let run = null;
    for (const [lo, hi, , p] of side) {
      if (run && run[3] === p) run[1] = Math.max(run[1], hi);
      else {
        if (run) result.push(run);
        run = [lo, hi, parity, p];
      }
    }
    if (run) result.push(run);
  }
  return result;
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
let bytes = 0;
for (const [zip, z] of zips) {
  const places = [...z.places.keys()].map((k) => k.split('|'));
  const byStreet = new Map();
  for (const [name, lo, hi, parity, p] of z.ranges) {
    const list = byStreet.get(name) ?? [];
    list.push([lo, hi, parity, p]);
    byStreet.set(name, list);
  }
  const streets = {};
  if (places.length > 1) {
    for (const [name, list] of byStreet) streets[name] = merged(list);
  }
  const body = JSON.stringify({ places, whole: z.whole, streets });
  bytes += body.length;
  writeFileSync(join(out, `${zip}.json`), body);
}
const effective = rates.reduce((latest, r) => (r.from > latest ? r.from : latest), '');
writeFileSync(join(out, 'rates.json'), JSON.stringify({ built: today, source: { boundary: boundaryCsv.split('/').pop(), rates: rateCsv.split('/').pop() }, newest_change: effective, rates }));
console.log(`${zips.size} ZIP files, ${(bytes / 1e6).toFixed(1)} MB, ${rates.length} rate rows`);
