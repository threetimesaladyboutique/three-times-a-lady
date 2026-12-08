import { OwnerProblem, slugify, styles, type StyleChoice } from './purses';

export type StyleRow = { id: number; name: string; slug: string; purses: number };

export const MAX_STYLES = 30;

export async function styleList(db: D1Database): Promise<StyleRow[]> {
  const all = await styles(db);
  const { results } = await db.prepare('SELECT category_id AS id, COUNT(*) AS n FROM products WHERE category_id IS NOT NULL GROUP BY category_id').all<{ id: number; n: number }>();
  const count = new Map(results.map((r) => [r.id, r.n]));
  return all.map((s) => ({ id: s.id, name: s.name, slug: s.slug, purses: count.get(s.id) ?? 0 }));
}

function cleanStyleName(raw: string): string {
  const name = raw.replace(/\s+/g, ' ').trim();
  if (name.length < 2 || name.length > 40) throw new OwnerProblem('A style name needs 2 to 40 letters, like Totes or Wallets.');
  return name;
}

function sameName(all: StyleChoice[], name: string, exceptId = 0): StyleChoice | undefined {
  return all.find((s) => s.id !== exceptId && s.name.toLowerCase() === name.toLowerCase());
}

async function freeSlug(db: D1Database, name: string, exceptId = 0): Promise<string> {
  const base = slugify(name);
  for (let n = 1; n < 100; n++) {
    const slug = n === 1 ? base : `${base}-${n}`;
    if (!(await db.prepare('SELECT 1 FROM categories WHERE slug = ? AND id != ?').bind(slug, exceptId).first())) return slug;
  }
  return `${base}-${crypto.randomUUID().slice(0, 8)}`;
}

function found(all: StyleChoice[], id: number): StyleChoice {
  const style = all.find((s) => s.id === id);
  if (!style) throw new OwnerProblem('That style isn’t there any more.');
  return style;
}

export async function addStyle(db: D1Database, raw: string): Promise<StyleChoice> {
  const name = cleanStyleName(raw);
  const all = await styles(db);
  const twin = sameName(all, name);
  if (twin) throw new OwnerProblem(`You already have a style called ${twin.name}.`);
  if (all.length >= MAX_STYLES) throw new OwnerProblem(`A store can have up to ${MAX_STYLES} styles. Remove one first.`);
  const group = await db.prepare('SELECT parent_id FROM categories WHERE parent_id IS NOT NULL ORDER BY sort, id LIMIT 1').first<{ parent_id: number }>();
  const parent = group?.parent_id ?? null;
  const row = await db
    .prepare('INSERT INTO categories (parent_id, name, slug, sort) VALUES (?, ?, ?, (SELECT COALESCE(MAX(sort), 0) + 1 FROM categories WHERE parent_id IS ?)) RETURNING id')
    .bind(parent, name, await freeSlug(db, name), parent)
    .first<{ id: number }>();
  return found(await styles(db), row!.id);
}

export async function renameStyle(db: D1Database, id: number, raw: string): Promise<{ style: StyleChoice; was: string }> {
  const name = cleanStyleName(raw);
  const all = await styles(db);
  const style = found(all, id);
  const twin = sameName(all, name, id);
  if (twin) throw new OwnerProblem(`You already have a style called ${twin.name}.`);
  await db
    .prepare('UPDATE categories SET name = ?, slug = ? WHERE id = ?')
    .bind(name, await freeSlug(db, name, id), id)
    .run();
  return { style: found(await styles(db), id), was: style.name };
}

export async function removeStyle(db: D1Database, id: number): Promise<{ removed: string; purses: number }> {
  const all = await styles(db);
  const style = found(all, id);
  if (all.length <= 1) throw new OwnerProblem('Keep at least one style. Rename this one instead.');
  const used = await db.prepare('SELECT COUNT(*) AS n FROM products WHERE category_id = ?').bind(id).first<{ n: number }>();
  await db.batch([db.prepare('UPDATE products SET category_id = NULL WHERE category_id = ?').bind(id), db.prepare('DELETE FROM categories WHERE id = ?').bind(id)]);
  return { removed: style.name, purses: used?.n ?? 0 };
}

export async function moveStyle(db: D1Database, id: number, to: 'up' | 'down'): Promise<StyleChoice[]> {
  const all = await styles(db);
  const at = all.findIndex((s) => s.id === id);
  if (at < 0) throw new OwnerProblem('That style isn’t there any more.');
  const swap = to === 'up' ? at - 1 : at + 1;
  if (swap < 0 || swap >= all.length) return all;
  [all[at], all[swap]] = [all[swap], all[at]];
  await db.batch(all.map((s, i) => db.prepare('UPDATE categories SET sort = ? WHERE id = ?').bind(i + 1, s.id)));
  return styles(db);
}
