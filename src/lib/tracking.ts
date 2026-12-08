export type Tracking = { number: string; carrier: string | null; url: string | null };

export function cleanTracking(raw: string): string {
  return raw.replace(/\s+/g, '').replace(/[^0-9A-Za-z]/g, '').toUpperCase().slice(0, 40);
}

export function trackingInfo(raw: string): Tracking | null {
  const n = cleanTracking(raw);
  if (!n) return null;
  if (/^1Z[0-9A-Z]{16}$/.test(n)) return { number: n, carrier: 'UPS', url: `https://www.ups.com/track?tracknum=${n}` };
  if (/^(9[1-5]\d{18,24}|420\d{27,31}|[A-Z]{2}\d{9}US)$/.test(n)) return { number: n, carrier: 'USPS', url: `https://tools.usps.com/go/TrackConfirmAction?tLabels=${n}` };
  if (/^(\d{12}|\d{15}|\d{20})$/.test(n)) return { number: n, carrier: 'FedEx', url: `https://www.fedex.com/fedextrack/?trknbr=${n}` };
  return { number: n, carrier: null, url: `https://www.google.com/search?q=${encodeURIComponent(`track package ${n}`)}` };
}
