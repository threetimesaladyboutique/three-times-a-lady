import { describe, expect, it } from 'vitest';
import { knownNumbers, newPaidOrders } from '$lib/newOrders';

describe('new order ding', () => {
  const before = [
    { number: 'TTL-1001', status: 'paid' },
    { number: 'TTL-1002', status: 'ordered' },
    { number: 'TTL-1005', status: 'pending_payment' },
  ];

  it('remembers every order past payment', () => {
    expect([...knownNumbers(before)]).toEqual(['TTL-1001', 'TTL-1002']);
  });

  it('finds a paid order it has not seen', () => {
    expect(newPaidOrders(knownNumbers(before), [...before, { number: 'TTL-1003', status: 'paid' }])).toEqual(['TTL-1003']);
  });

  it('stays quiet for orders still waiting on payment', () => {
    expect(newPaidOrders(knownNumbers(before), [...before, { number: 'TTL-1004', status: 'pending_payment' }])).toEqual([]);
  });

  it('dings once a waiting order gets paid', () => {
    expect(newPaidOrders(knownNumbers(before), [before[0], before[1], { number: 'TTL-1005', status: 'paid' }])).toEqual(['TTL-1005']);
  });

  it('stays quiet when an order is put back to paid', () => {
    expect(newPaidOrders(knownNumbers(before), [before[0], { number: 'TTL-1002', status: 'paid' }])).toEqual([]);
  });
});
