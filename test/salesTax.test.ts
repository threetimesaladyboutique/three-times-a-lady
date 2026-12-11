import { afterEach, describe, expect, it, vi } from 'vitest';
import zip72401 from '../static/tax/ar/72401.json';
import zip72411 from '../static/tax/ar/72411.json';
import rates from '../static/tax/ar/rates.json';
import { bagLines, parseBag } from '$lib/server/bag';
import { createOrder, findOrder, setPaymentLink } from '$lib/server/orders';
import { createPaymentLink, squarePercent } from '$lib/server/square';
import { arkansasRate, combinedRate, splitStreet, TaxAddressProblem, taxCents, type RateTable, type TaxTables, type ZipTable } from '$lib/server/tax/arkansas';
import { newOrderEmail } from '$lib/server/orderEmail';
import { db, makePurse, settings, store } from './helpers';

const real: TaxTables = {
  zip: async (zip) => ({ '72401': zip72401, '72411': zip72411 } as unknown as Record<string, ZipTable>)[zip] ?? null,
  rates: async () => rates as unknown as RateTable,
};
const shopper = { customer_name: 'Dana Smith', email: 'dana@example.com', phone: '870-555-0100', customer_note: '' };
const day = '2027-01-15';

afterEach(() => vi.restoreAllMocks());

describe('Arkansas sales tax by address', () => {
  it('finds 8.5% for the shop on Race Street in Jonesboro, however the street is typed', async () => {
    for (const line1 of ['2111 Race Street', '2111 Race St Suite 4', '2111 race st., #4', '2111 RACE STREET STE 4']) {
      expect(await arkansasRate(real, { line1, city: 'Jonesboro', state: 'AR', zip: '72401' }, day)).toMatchObject({ rate: 0.085, how: 'street', county: '031', city: '35710' });
    }
  });

  it('charges the highest rate in the ZIP when the street is not on the state list', async () => {
    const found = await arkansasRate(real, { line1: '1 Nowhere Lane', city: 'Jonesboro', state: 'AR', zip: '72401' }, day);
    expect(found.how).toBe('zip_highest');
    expect(found.rate).toBeGreaterThanOrEqual(0.085);
  });

  it('adds no tax outside Arkansas and refuses a ZIP that is not in Arkansas', async () => {
    expect(await arkansasRate(real, { line1: '1 Main St', city: 'Memphis', state: 'tn', zip: '38103' }, day)).toMatchObject({ rate: 0, how: 'out_of_state' });
    await expect(arkansasRate(real, { line1: '1 Main St', city: 'Memphis', state: 'AR', zip: '38103' }, day)).rejects.toBeInstanceOf(TaxAddressProblem);
    await expect(arkansasRate(real, { line1: '2111 Race St', city: 'Jonesboro', state: 'TX', zip: '72401' }, day)).rejects.toBeInstanceOf(TaxAddressProblem);
  });

  it('uses each rate only between its start and end dates', () => {
    const t: RateTable = {
      built: '20270101',
      rates: [
        { kind: 'state', code: '05', rate: 0.065, from: '20260101', to: '29991231' },
        { kind: 'county', code: '009', rate: 0.0125, from: '20230101', to: '20261231' },
        { kind: 'county', code: '009', rate: 0.01, from: '20270101', to: '29991231' },
      ],
    };
    expect(combinedRate(t, '009', '', '2026-12-31')).toBe(0.0775);
    expect(combinedRate(t, '009', '', '2027-01-01')).toBe(0.075);
  });

  it('reads the house number and street from what shoppers type', () => {
    expect(splitStreet('2111 Race Street, Suite 4')).toEqual({ number: 2111, core: 'race' });
    expect(splitStreet('12B North Main St Apt 3')).toEqual({ number: 12, core: 'main' });
    expect(splitStreet('PO Box 44')).toEqual({ number: null, core: 'po box 44' });
  });

  it('rounds tax to the cent on items plus shipping', () => {
    expect(taxCents(14000 + 1000, 0.085)).toBe(1275);
    expect(taxCents(4599, 0.0925)).toBe(425);
    expect(squarePercent(0.085)).toBe('8.5');
    expect(squarePercent(0.09625)).toBe('9.625');
  });
});

describe('sales tax on the order', () => {
  it('adds tax to the total, sends it to Square as a tax, and keeps the cents Square works out', async () => {
    const tote = await makePurse({ name: 'Taxed Tote', price_cents: 14000 });
    const { lines } = await bagLines(db, parseBag(`${tote}:1`), settings());
    const order = await createOrder(db, settings(), lines, shopper, 'square', true, { ship: true, ship_address: '2111 Race St\nJonesboro, AR 72401', shipping_cents: 1000 }, { tax_cents: 1275, tax_rate: 0.085, tax_how: 'street' });
    expect(order.total_cents).toBe(16275);
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json({ payment_link: { url: 'https://square.link/u/t', order_id: 'SQT' }, related_resources: { orders: [{ id: 'SQT', total_money: { amount: 16274 }, total_tax_money: { amount: 1274 } }] } }),
    );
    const sq = { ...store, SQUARE_ACCESS_TOKEN: 't', SQUARE_LOCATION_ID: 'LOC1', SQUARE_WEBHOOK_SIGNATURE_KEY: 'k', SQUARE_ENVIRONMENT: 'sandbox' };
    const link = await createPaymentLink(sq, order, 'https://shop.example/o');
    const sent = JSON.parse(String(fetch.mock.calls[0][1]?.body));
    expect(sent.order.taxes).toEqual([{ uid: 'sales-tax', name: 'Sales tax', percentage: '8.5', scope: 'ORDER' }]);
    expect(link).toMatchObject({ totalCents: 16274, taxCents: 1274 });
    await setPaymentLink(db, order, link.orderId, link.url, link.taxCents!);
    const saved = (await findOrder(db, order.number, order.access_key))!;
    expect([saved.tax_cents, saved.total_cents]).toEqual([1274, 16274]);
    expect(newOrderEmail(settings(), saved, 'https://shop.example').text).toContain('Sales tax (8.5%): $12.74');
  });

  it('sends no tax to Square when the order has none', async () => {
    const tote = await makePurse({ name: 'Untaxed Tote', price_cents: 5000 });
    const { lines } = await bagLines(db, parseBag(`${tote}:1`), settings());
    const order = await createOrder(db, settings(), lines, shopper, 'square', true);
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ payment_link: { url: 'u', order_id: 'o' } }));
    const sq = { ...store, SQUARE_ACCESS_TOKEN: 't', SQUARE_LOCATION_ID: 'LOC1', SQUARE_WEBHOOK_SIGNATURE_KEY: 'k', SQUARE_ENVIRONMENT: 'sandbox' };
    const link = await createPaymentLink(sq, order, 'https://shop.example/o');
    expect(JSON.parse(String(fetch.mock.calls[0][1]?.body)).order.taxes).toBeUndefined();
    expect(link.totalCents).toBeNull();
    expect(order.tax_cents).toBe(0);
  });
});

describe('when Square leaves the order out of its answer', () => {
  it('asks Square for the order to read the tax it worked out', async () => {
    const tote = await makePurse({ name: 'Asked Tote', price_cents: 10000 });
    const { lines } = await bagLines(db, parseBag(`${tote}:1`), settings());
    const order = await createOrder(db, settings(), lines, shopper, 'square', true, { ship: false, ship_address: '', shipping_cents: 0 }, { tax_cents: 850, tax_rate: 0.085, tax_how: 'street' });
    const fetch = vi.spyOn(globalThis, 'fetch');
    fetch.mockResolvedValueOnce(Response.json({ payment_link: { url: 'u', order_id: 'SQA' } }));
    fetch.mockResolvedValueOnce(Response.json({ order: { id: 'SQA', total_money: { amount: 10850 }, total_tax_money: { amount: 850 } } }));
    const sq = { ...store, SQUARE_ACCESS_TOKEN: 't', SQUARE_LOCATION_ID: 'LOC1', SQUARE_WEBHOOK_SIGNATURE_KEY: 'k', SQUARE_ENVIRONMENT: 'sandbox' };
    expect(await createPaymentLink(sq, order, 'https://shop.example/o')).toMatchObject({ totalCents: 10850, taxCents: 850 });
    expect(String(fetch.mock.calls[1][0])).toContain('/v2/orders/SQA');
  });
});
