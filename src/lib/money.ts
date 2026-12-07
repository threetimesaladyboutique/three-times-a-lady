export function money(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

export function moneyShort(cents: number): string {
  return cents % 100 === 0 ? `$${cents / 100}` : money(cents);
}

export function dollarsText(cents: number | null | undefined): string {
  if (cents === null || cents === undefined || cents === 0) return '';
  return cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2);
}
