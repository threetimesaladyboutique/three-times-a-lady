#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const asked = process.argv[2];
const now = new Date();
const quarter = asked ?? `${now.getUTCFullYear()}-${String(Math.floor(now.getUTCMonth() / 3) * 3 + 1).padStart(2, '0')}`;
const m = /^(\d{4})-(01|04|07|10)$/.exec(quarter);
if (!m) {
  console.error('Usage: npm run tax:arkansas -- 2027-04   (the first month of a quarter: 01, 04, 07 or 10)');
  process.exit(1);
}
const tag = `${m[2]}${m[1]}`;
const base = 'https://geostor-dfa.s3.amazonaws.com/SSTP';
const work = mkdtempSync(join(tmpdir(), 'ar-tax-'));

async function download(name) {
  const res = await fetch(`${base}/${name}`);
  if (!res.ok) throw new Error(`${base}/${name} answered ${res.status}. Arkansas may not have posted the ${quarter} files yet.`);
  const path = join(work, name);
  writeFileSync(path, new Uint8Array(await res.arrayBuffer()));
  return path;
}

const rates = await download(`ARR${tag}.csv`);
const zip = await download(`ARB${tag}.zip`);
execFileSync('unzip', ['-o', '-q', zip, '-d', work]);
const boundary = readdirSync(work).find((f) => /^ARB.*\.csv$/i.test(f));
if (!boundary) throw new Error(`No boundary CSV inside ARB${tag}.zip`);
execFileSync(process.execPath, [join(here, 'build-arkansas.mjs'), join(work, boundary), rates], { stdio: 'inherit' });
console.log(`Arkansas tax tables for ${quarter} are in static/tax/ar. Run npm run ci, then commit and push.`);
