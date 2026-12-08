/**
 * Canonical totals breakdown shown on every "final" customer-facing document
 * (quotes, invoices, exports). Five explicit lines so VAT + discount are never hidden:
 */
export interface TotalsBreakdown {
  price: number;
  discount: number;
  priceAfterDiscount: number;
  vat: number;
  vatRate: number;
  final: number;
  hasDiscount: boolean;
}

import { round2 as r2 } from '@/utils/decimal';
import { vatOf } from '@/modules/finance/lib/vatMath';

/** Preview of the totals for prices the operator is still typing. */
export function previewTotalsBreakdown(input: {
  subtotal: number | null | undefined;
  cashDiscountPct: number | null | undefined;
  extrasTotal?: number | null | undefined;
  vatRate: number | null | undefined;
  vatByLine?: number;
}): TotalsBreakdown {
  const price = Number(input.subtotal) || 0;
  const cashPct = Number(input.cashDiscountPct) || 0;
  const vatRate = Number(input.vatRate) || 0;
  const extras = Number(input.extrasTotal) || 0;

  const discount = r2(price * cashPct / 100);
  const priceAfterDiscount = r2(price - discount);
  const taxableBase = r2(priceAfterDiscount + extras);
  const vat = input.vatByLine != null && cashPct === 0 ? r2(input.vatByLine) : vatOf(taxableBase, vatRate);

  return {
    price,
    discount,
    priceAfterDiscount,
    vat,
    vatRate,
    final: r2(taxableBase + vat),
    hasDiscount: discount > 0,
  };
}

export function computeTotalsBreakdown(input: {
  subtotal: number | null | undefined;        // pre-discount net subtotal
  cashDiscountPct: number | null | undefined;  // order-level paid-upfront %
  vatAmount: number | null | undefined;
  vatRate: number | null | undefined;
  grandTotal: number | null | undefined;
}): TotalsBreakdown {
  const price = Number(input.subtotal) || 0;
  const cashPct = Number(input.cashDiscountPct) || 0;
  const discount = r2(price * cashPct / 100);
  const priceAfterDiscount = r2(price - discount);
  const vat = Number(input.vatAmount) || 0;
  const final = Number(input.grandTotal) || 0;
  return {
    price,
    discount,
    priceAfterDiscount,
    vat,
    vatRate: Number(input.vatRate) || 0,
    final,
    hasDiscount: discount > 0,
  };
}

/** Ordered rows for rendering. Discount + "after discount" rows are omitted when there's no
 *  order-level discount (they'd just repeat Price). Extras (fees/stamp/etc.) are caller-supplied
 *  and slotted before VAT. */
export interface TotalsRow { label: string; value: number; kind: 'price' | 'discount' | 'subtotal' | 'extra' | 'vat' | 'final'; negative?: boolean; muted?: boolean; }

export function totalsRows(
  b: TotalsBreakdown,
  opts?: { extras?: Array<{ label: string; value: number; negative?: boolean }> },
): TotalsRow[] {
  const rows: TotalsRow[] = [{ label: 'Price', value: b.price, kind: 'price' }];
  if (b.hasDiscount) {
    rows.push({ label: 'Discount', value: b.discount, kind: 'discount', negative: true });
    rows.push({ label: 'Price After Discount', value: b.priceAfterDiscount, kind: 'subtotal' });
  }
  for (const e of opts?.extras ?? []) {
    rows.push({ label: e.label, value: e.value, kind: 'extra', negative: e.negative });
  }
  rows.push({ label: b.vatRate ? `VAT (${b.vatRate}%)` : 'VAT', value: b.vat, kind: 'vat' });
  rows.push({ label: 'Final', value: b.final, kind: 'final' });
  return rows;
}
