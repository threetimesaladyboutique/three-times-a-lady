import { afterEach, describe, expect, it, vi } from 'vitest';
import { bagLines, parseBag } from '$lib/server/bag';
import { createOrder, markPaid, moveOrder, moveOrderBack, ownerOrder, setTracking } from '$lib/server/orders';
import { ownerToolCall } from '$lib/server/mcp/webmcp';
import type { ResendEnv } from '$lib/server/resend';
import { shippedEmail, tellShopperItShipped } from '$lib/server/shopperEmail';
import { db, makePurse, settings, store } from './helpers';

const origin = 'https://shop.example';
const shopper = { customer_name: 'Dana Smith', email: 'dana@example.com', phone: '870-555-0100', customer_note: '' };
const s = (() => {
  const base = settings();
  return { ...base, store: { ...base.store, name: 'Three Times a Lady Boutique', order_email_from: 'orders@shop.example', notify_emails: ['pam@example.com'] } };
})();
const env: ResendEnv = { RESEND_API_KEY: 're_test_key', PUBLIC_URL: origin };

type Sent = { to: string[]; subject: string; html: string; text: string; headers?: Record<string, string> };

function resend(status = 200) {
  const sent: Sent[] = [];
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!String(input).startsWith('https://api.resend.com/emails')) throw new Error(`a test tried to reach ${String(input)}`);
    if (status !== 200) return Response.json({ message: 'The domain is not verified.' }, { status });
    sent.push(JSON.parse(String(init!.body)));
    return Response.json({ id: 'm1' });
  }) as unknown as typeof fetch;
  return { sent, fetcher };
}

async function paidOrder(ship: boolean, ref: string) {
  const tote = await makePurse({ name: `Camel Tote ${ref}`, price_cents: 5800 });
  const { lines } = await bagLines(db, parseBag(`${tote}:1`), settings());
  const order = await createOrder(db, settings(), lines, shopper, 'square', false, ship ? { ship: true, ship_address: '12 Oak St\nBay, AR 72411', shipping_cents: 1000 } : undefined);
  await markPaid(db, order, ref);
  return order.number;
}

async function tool(name: string, args: Record<string, unknown>, extra: Record<string, string> = {}) {
  const res = await ownerToolCall(
    new Request(`${origin}/admin/tools`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', origin },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    }),
    { ...store, ...extra },
    true,
  );
  const body = (await res.json()) as { result: { content: { text: string }[]; isError?: boolean } };
  const text = body.result.content[0].text;
  return body.result.isError ? { error: text } : JSON.parse(text);
}

afterEach(() => vi.unstubAllGlobals());

describe('the “it shipped” email to the shopper', () => {
  it('tells the shopper once, with the items, the tracking link and their order page', async () => {
    const number = await paidOrder(true, 'ship-1');
    await moveOrder(db, number, 'ordered', '');
    await moveOrder(db, number, 'picked_up', '');
    const order = await setTracking(db, number, '1Z999AA10123456784');
    const api = resend();
    expect(await tellShopperItShipped(env, s, db, order, api.fetcher)).toBe('Shipped email sent to dana@example.com.');
    expect(api.sent).toHaveLength(1);
    const mail = api.sent[0];
    expect(mail.to).toEqual(['dana@example.com']);
    expect(mail.subject).toBe(`Your order ${number} has shipped`);
    expect(mail.text).toContain('Hi Dana,');
    expect(mail.text).toContain('1 × Camel Tote ship-1: $58.00');
    expect(mail.text).toContain('UPS tracking number: 1Z999AA10123456784');
    expect(mail.text).toContain('https://www.ups.com/track?tracknum=1Z999AA10123456784');
    expect(mail.text).toContain(`${origin}/order/${number}?key=${order.access_key}`);
    expect(mail.html).toContain('href="https://www.ups.com/track?tracknum=1Z999AA10123456784"');
    expect(mail.html).toContain(`${origin}/order/${number}?key=${order.access_key}`);
    expect(mail.headers).toBeUndefined();
    expect(`${mail.text} ${mail.html}`).not.toMatch(/supplier|drop.?ship|ordered in|wholesale|warehouse/i);
    expect(await tellShopperItShipped(env, s, db, order, api.fetcher)).toBe('');
    expect(api.sent).toHaveLength(1);
  });

  it('leaves out tracking when there is none and links to the order page instead', async () => {
    const number = await paidOrder(true, 'ship-2');
    await moveOrder(db, number, 'ordered', '');
    const order = await moveOrder(db, number, 'picked_up', '');
    const mail = shippedEmail(s, order, origin);
    expect(mail.text).not.toContain('racking');
    expect(mail.html).toContain('See your order');
    expect(mail.html).not.toContain('Track your package');
  });

  it('stays quiet for pickup orders, orders not shipped yet and when sending isn’t connected', async () => {
    const api = resend();
    const pickup = await paidOrder(false, 'ship-3');
    await moveOrder(db, pickup, 'ready', '');
    expect(await tellShopperItShipped(env, s, db, await moveOrder(db, pickup, 'picked_up', ''), api.fetcher)).toBe('');
    const waiting = await paidOrder(true, 'ship-4');
    expect(await tellShopperItShipped(env, s, db, await moveOrder(db, waiting, 'ordered', ''), api.fetcher)).toBe('');
    const shipped = await moveOrder(db, waiting, 'picked_up', '');
    expect(await tellShopperItShipped({ PUBLIC_URL: origin }, s, db, shipped, api.fetcher)).toBe('');
    expect(await tellShopperItShipped(env, settings(), db, shipped, api.fetcher)).toBe('');
    expect(api.fetcher).not.toHaveBeenCalled();
    expect(await tellShopperItShipped(env, s, db, shipped, api.fetcher)).toContain('Shipped email sent');
  });

  it('never blocks the order when the email fails, and can try again later', async () => {
    const number = await paidOrder(true, 'ship-5');
    await moveOrder(db, number, 'ordered', '');
    const order = await moveOrder(db, number, 'picked_up', '');
    expect(await tellShopperItShipped(env, s, db, order, resend(403).fetcher)).toBe('The shipped email couldn’t be sent. Let them know yourself.');
    const broken = (async () => {
      throw new Error('network down');
    }) as unknown as typeof fetch;
    expect(await tellShopperItShipped(env, s, db, order, broken)).toContain('couldn’t be sent');
    expect((await ownerOrder(db, number))!.status).toBe('picked_up');
    await moveOrderBack(db, number, 'ordered', 'picked_up');
    const again = await moveOrder(db, number, 'picked_up', '');
    const api = resend();
    expect(await tellShopperItShipped(env, s, db, again, api.fetcher)).toContain('Shipped email sent');
    expect(api.sent).toHaveLength(1);
  });

  it('goes out when Muse marks the order shipped with tracking, and not again when tracking is fixed', async () => {
    const api = resend();
    vi.stubGlobal('fetch', api.fetcher);
    const connected = { RESEND_API_KEY: 're_test_key', ORDER_EMAIL_FROM: 'orders@shop.example' };
    const number = await paidOrder(true, 'ship-6');
    await moveOrder(db, number, 'ordered', '');
    const shipped = await tool('update_order', { number, status: 'picked_up', tracking: '1Z999AA10123456784' }, connected);
    expect(shipped).toMatchObject({ status: 'picked_up', customer_email: 'Shipped email sent to dana@example.com.' });
    expect(api.sent).toHaveLength(1);
    expect(api.sent[0].text).toContain('1Z999AA10123456784');
    const fixed = await tool('update_order', { number, status: 'picked_up', tracking: '123456789012' }, connected);
    expect(fixed.tracking).toMatchObject({ carrier: 'FedEx' });
    expect(fixed.customer_email).toBeUndefined();
    expect(api.sent).toHaveLength(1);

    const quiet = await paidOrder(true, 'ship-7');
    await moveOrder(db, quiet, 'ordered', '');
    const plain = await tool('update_order', { number: quiet, status: 'picked_up' });
    expect(plain.status).toBe('picked_up');
    expect(plain.customer_email).toBeUndefined();
    expect(api.sent).toHaveLength(1);
  });
});
