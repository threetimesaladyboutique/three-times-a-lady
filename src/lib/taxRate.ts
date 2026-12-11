export function ratePercent(rate: number): string {
  return `${Number((rate * 100).toFixed(4))}%`;
}
