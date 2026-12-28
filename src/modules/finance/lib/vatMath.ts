/** VAT / currency math — the pure, hermetic core of the finance module. */

/**
 * Round to 2 decimals (currency). Canonical implementation lives in `@/utils/decimal` — money is
 * rounded outside finance too (quotes, blueprints, warehouse pricing), so the function cannot live
 * in a finance-only module. Imported AND re-exported here because `extractVat` below needs it in
 * scope, and because `financeService` re-exports it from this file for components that reach it
 * through that chain. `@/utils/decimal` is itself pure, so the no-I/O guarantee above still holds.
 */
import { parseDecimalOr, round2 } from '@/utils/decimal';

export { round2 };

/** Net value of a VAT-inclusive gross amount at the given percentage. Unrounded. */
export function extractNet(gross: number, pct: number): number {
  return (Number(gross) || 0) / (1 + (Number(pct) || 0) / 100);
}

/**
 * VAT ON a VAT-EXCLUSIVE net, unrounded. The opposite direction to {@link extractVat}, which pulls
 * VAT out of a gross figure — confusing the two is a silent 24%-of-24% error, which is why both
 * live here side by side instead of being written out at each call site.
 *
 * Unrounded because some totals deliberately accumulate every line and round ONCE at the end
 * (NewInvoiceDialog does); rounding per line first shifts a multi-line invoice by a cent.
 */
export function vatOfRaw(net: number, pct: number): number {
  return (Number(net) || 0) * (Number(pct) || 0) / 100;
}

/**
 * VAT on a VAT-exclusive net, rounded to cents — what a STORED line carries in `vat_amount`.
 * This one line of arithmetic was open-coded in nine places.
 */
export function vatOf(net: number, pct: number): number {
  return round2(vatOfRaw(net, pct));
}

/**
 * A stored line's VAT, the TS twin of SQL `quote_line_vat`: on a VAT-inclusive line it is
 * gross − net, so the line still foots to the price the customer was shown.
 */
export function lineVat(net: number, gross: number | null, pct: number, inclusive: boolean): number {
  if (inclusive && gross != null) return round2(round2(gross) - round2(net));
  return vatOf(net, pct);
}

/** VAT portion of a VAT-inclusive gross amount at the given percentage, rounded to cents. */
export function extractVat(gross: number, pct: number): number {
  return round2((Number(gross) || 0) - extractNet(gross, pct));
}

/**
 * EXACT Greek VAT rate → myDATA category map.
 *   24→1, 13→2, 6→3, and the reduced-ISLAND rates 17→4, 9→5, 4→6, and 0→7.
 *
 * This MUST be an exact lookup, not a `>=` ladder: an ordered `pct >= 17 ? 4 : …`
 * ladder mislabels the island rates (a 9% line lands in the 13% band), which is a
 * real fiscal-transmission bug the credit-note path shipped once already.
 */
export const VAT_PCT_TO_CATEGORY: Readonly<Record<number, number>> = Object.freeze({
  24: 1, 13: 2, 6: 3, 17: 4, 9: 5, 4: 6, 0: 7,
});

/**
 * myDATA VAT category for a rate percentage. Unknown / non-standard rates fall back to
 * category 7 (0% / exempt) — the safe default the credit-note path uses, since emitting a
 * standard-rate category for an unrecognised percent would contradict the line's own rate.
 */
export function vatCategory(pct: number): number {
  return VAT_PCT_TO_CATEGORY[Math.round(Number(pct) || 0)] ?? 7;
}

export type LineDiscountMode = 'percent' | 'amount';

interface DiscountLine { description: string; discount: string; discount_mode: LineDiscountMode }
const isDiscounted = (l: DiscountLine) => parseDecimalOr(l.discount, 0) > 0;

/** Offer a discount to the other lines only when it is the first on the document and there are lines to take it. */
export function isFirstLineDiscount(lines: DiscountLine[], idx: number): boolean {
  const others = lines.filter((_, i) => i !== idx);
  return !!lines[idx] && isDiscounted(lines[idx]) && !others.some(isDiscounted) && others.some((l) => l.description.trim());
}

export function applyDiscountToAll<T extends DiscountLine>(lines: T[], from: DiscountLine): T[] {
  return lines.map((l) => (l.description.trim() ? { ...l, discount: from.discount, discount_mode: from.discount_mode } : l));
}

/** A line's discount in currency, to the cent: the figure `invoice_items.discounted_price` stores. */
export function lineDiscountAmount(quantity: number, unitPrice: number, discount: number, mode: LineDiscountMode): number {
  return round2(mode === 'percent' ? (quantity * unitPrice * discount) / 100 : discount);
}
