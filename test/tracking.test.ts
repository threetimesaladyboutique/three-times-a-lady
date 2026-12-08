import { describe, expect, it } from 'vitest';
import { bagLines, parseBag } from '$lib/server/bag';
import { createOrder, markPaid, moveOrder, ownerOrder, setTracking } from '$lib/server/orders';
import { ownerToolCall } from '$lib/server/mcp/webmcp';
import { trackingInfo } from '$lib/tracking';
import { db, makePurse, settings, store } from './helpers';

const base = 'https://shop.example';
const shopper = { customer_name: 'Dana Smith', email: 'dana@example.com', phone: '870-555-0100', customer_note: '' };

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

async function paidOrder(ship: boolean, ref: string) {
  const tote = await makePurse({ name: `Tote ${ref}`, price_cents: 5800 });
  const { lines } = await bagLines(db, parseBag(`${tote}:1`), settings());
  const order = await createOrder(db, settings(), lines, shopper, 'square', true, ship ? { ship: true, ship_address: '12 Oak St\nBay, AR 72411', shipping_cents: 1000 } : undefined);
  await markPaid(db, order, ref);
  return order.number;
}

describe('tracking numbers', () => {
  it('reads the carrier from a pasted number', () => {
    expect(trackingInfo(' 1z999aa1 0123456784 ')).toEqual({ number: '1Z999AA10123456784', carrier: 'UPS', url: 'https://www.ups.com/track?tracknum=1Z999AA10123456784' });
    expect(trackingInfo('9400 1000 0000 0000 0000 00')).toMatchObject({ carrier: 'USPS', url: 'https://tools.usps.com/go/TrackConfirmAction?tLabels=9400100000000000000000' });
    expect(trackingInfo('123456789012')).toMatchObject({ carrier: 'FedEx' });
    expect(trackingInfo('ABC-123')).toMatchObject({ number: 'ABC123', carrier: null });
    expect(trackingInfo('ABC-123')!.url).toContain('google.com/search');
    expect(trackingInfo('  ')).toBeNull();
    expect(trackingInfo('')).toBeNull();
  });

  it('saves on a shipped order, replaces and clears, and refuses pickup orders', async () => {
    const number = await paidOrder(true, 'sq-track-1');
    expect((await setTracking(db, number, '1Z999AA10123456784')).tracking).toBe('1Z999AA10123456784');
    expect((await setTracking(db, number, '9400 1000 0000 0000 0000 00')).tracking).toBe('9400100000000000000000');
    expect((await setTracking(db, number, '')).tracking).toBe('');
    const pickup = await paidOrder(false, 'sq-track-2');
    await expect(setTracking(db, pickup, '1Z999AA10123456784')).rejects.toThrow('not a shipped order');
    await expect(setTracking(db, 'TTL-99999', '1Z999AA10123456784')).rejects.toThrow('There is no order');
  });

  it('lets Muse mark it shipped with tracking, and add tracking afterward', async () => {
    const number = await paidOrder(true, 'sq-track-3');
    await moveOrder(db, number, 'ordered', '');
    const shipped = await tool('update_order', { number, status: 'picked_up', tracking: '1Z999AA10123456784' });
    expect(shipped).toMatchObject({ status: 'picked_up', tracking: { carrier: 'UPS', number: '1Z999AA10123456784' } });
    const fixed = await tool('update_order', { number, status: 'picked_up', tracking: '123456789012' });
    expect(fixed.tracking).toMatchObject({ carrier: 'FedEx', number: '123456789012' });
    expect((await ownerOrder(db, number))!.tracking).toBe('123456789012');
    const pickup = await paidOrder(false, 'sq-track-4');
    expect((await tool('update_order', { number: pickup, status: 'ordered', tracking: '1Z999AA10123456784' })).error).toMatch(/not a shipped order/);
    expect((await ownerOrder(db, pickup))!.status).toBe('paid');
  });
});
