import { describe, expect, it } from 'vitest';
import { stylesOnShelf } from '$lib/server/catalog';
import { purse, styles } from '$lib/server/owner/purses';
import { addStyle, moveStyle, removeStyle, renameStyle, styleList } from '$lib/server/owner/styles';
import { ownerToolCall } from '$lib/server/mcp/webmcp';
import { db, makePurse, store } from './helpers';

const base = 'https://shop.example';

async function tool(name: string, args: Record<string, unknown> = {}) {
  const res = await ownerToolCall(
    new Request(`${base}/admin/tools`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', origin: base },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    }),
    store,
    true,
  );
  const body = (await res.json()) as { result: { content: { text: string }[]; isError?: boolean } };
  const text = body.result.content[0].text;
  return body.result.isError ? { error: text } : JSON.parse(text);
}

const names = async () => (await styles(db)).map((s) => s.name);

describe('purse styles', () => {
  it('adds a style at the end, under the same group, and refuses a repeat or a bad name', async () => {
    const before = await names();
    const added = await addStyle(db, '  Wallets ');
    expect(added).toMatchObject({ name: 'Wallets', slug: 'wallets', group: 'Handbags' });
    expect(await names()).toEqual([...before, 'Wallets']);
    await expect(addStyle(db, 'wallets')).rejects.toThrow('already have a style called Wallets');
    await expect(addStyle(db, 'W')).rejects.toThrow('2 to 40 letters');
    await removeStyle(db, added.id);
    expect(await names()).toEqual(before);
  });

  it('renames a style and its purses follow it', async () => {
    const added = await addStyle(db, 'Backpacks');
    const id = await makePurse({ name: 'Canvas Backpack', price_cents: 4000 });
    await db.prepare('UPDATE products SET category_id = ? WHERE id = ?').bind(added.id, id).run();
    const { style, was } = await renameStyle(db, added.id, 'Mini backpacks');
    expect({ was, name: style.name, slug: style.slug }).toEqual({ was: 'Backpacks', name: 'Mini backpacks', slug: 'mini-backpacks' });
    expect((await purse(db, id)).category_name).toBe('Mini backpacks');
    await expect(renameStyle(db, added.id, 'Totes')).rejects.toThrow('already have a style called Totes');
    expect((await styleList(db)).find((s) => s.id === added.id)?.purses).toBe(1);
    expect((await stylesOnShelf(db)).map((s) => s.name)).toContain('Mini backpacks');
    expect(await removeStyle(db, added.id)).toEqual({ removed: 'Mini backpacks', purses: 1 });
    expect((await purse(db, id)).category_name).toBeNull();
    await expect(removeStyle(db, added.id)).rejects.toThrow('isn’t there any more');
  });

  it('moves a style up and down', async () => {
    const before = await styles(db);
    const last = before[before.length - 1];
    const moved = (await moveStyle(db, last.id, 'up')).map((s) => s.name);
    expect(moved.indexOf(last.name)).toBe(before.length - 2);
    expect((await moveStyle(db, last.id, 'down')).map((s) => s.name)).toEqual(before.map((s) => s.name));
    expect((await moveStyle(db, before[0].id, 'up')).map((s) => s.name)).toEqual(before.map((s) => s.name));
  });

  it('lets Muse add, rename and remove a style', async () => {
    const before = await names();
    expect((await tool('add_style', { name: 'Belt bags' })).styles).toEqual([...before, 'Belt bags']);
    expect(await tool('rename_style', { style: 'belt bags', new_name: 'Fanny packs' })).toMatchObject({ renamed: 'Belt bags', to: 'Fanny packs' });
    expect((await tool('rename_style', { style: 'Nope', new_name: 'Other' })).error).toMatch(/not one of the store's styles/);
    expect(await tool('remove_style', { style: 'Fanny packs' })).toMatchObject({ removed: 'Fanny packs', purses_now_without_a_style: 0, styles: before });
  });
});
