/** Cover is stored in months and spoken about in years. */
export const yearsFromMonths = (months: number | null | undefined): string => (months ? String(Math.round((months / 12) * 100) / 100) : '');

/** Null when the text is not a usable number of years (one month to 39 years). */
export function monthsFromYears(text: string): number | null {
  const months = Math.round(Number(text.trim().replace(',', '.')) * 12);
  return Number.isFinite(months) && months >= 1 && months <= 468 ? months : null;
}
