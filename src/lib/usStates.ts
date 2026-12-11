export const US_STATES: [string, string][] = [
  ['AL', 'Alabama'], ['AK', 'Alaska'], ['AZ', 'Arizona'], ['AR', 'Arkansas'], ['CA', 'California'], ['CO', 'Colorado'], ['CT', 'Connecticut'], ['DE', 'Delaware'], ['DC', 'District of Columbia'], ['FL', 'Florida'],
  ['GA', 'Georgia'], ['HI', 'Hawaii'], ['ID', 'Idaho'], ['IL', 'Illinois'], ['IN', 'Indiana'], ['IA', 'Iowa'], ['KS', 'Kansas'], ['KY', 'Kentucky'], ['LA', 'Louisiana'], ['ME', 'Maine'],
  ['MD', 'Maryland'], ['MA', 'Massachusetts'], ['MI', 'Michigan'], ['MN', 'Minnesota'], ['MS', 'Mississippi'], ['MO', 'Missouri'], ['MT', 'Montana'], ['NE', 'Nebraska'], ['NV', 'Nevada'], ['NH', 'New Hampshire'],
  ['NJ', 'New Jersey'], ['NM', 'New Mexico'], ['NY', 'New York'], ['NC', 'North Carolina'], ['ND', 'North Dakota'], ['OH', 'Ohio'], ['OK', 'Oklahoma'], ['OR', 'Oregon'], ['PA', 'Pennsylvania'], ['RI', 'Rhode Island'],
  ['SC', 'South Carolina'], ['SD', 'South Dakota'], ['TN', 'Tennessee'], ['TX', 'Texas'], ['UT', 'Utah'], ['VT', 'Vermont'], ['VA', 'Virginia'], ['WA', 'Washington'], ['WV', 'West Virginia'], ['WI', 'Wisconsin'],
  ['WY', 'Wyoming'],
];

const BY_NAME = new Map<string, string>([...US_STATES.map(([code, name]) => [name.toLowerCase().replace(/[^a-z]/g, ''), code] as [string, string]), ['ark', 'AR']]);

export function stateCode(raw: string): string {
  const bare = raw.toLowerCase().replace(/[^a-z]/g, '');
  if (bare.length === 2) return bare.toUpperCase();
  return BY_NAME.get(bare) ?? raw.trim().toUpperCase();
}

export function shipToState(shipAddress: string): string {
  return /,\s*([A-Z]{2})\s+\d{5}(-\d{4})?\s*$/.exec(shipAddress)?.[1] ?? '';
}

export function shippedOutsideArkansas(order: { ship: boolean | number; ship_address: string; tax_cents: number; kind?: string }, collectsTax: boolean): boolean {
  const state = shipToState(order.ship_address);
  return collectsTax && Boolean(order.ship) && order.kind !== 'gift_card' && order.tax_cents === 0 && state !== '' && state !== 'AR';
}
