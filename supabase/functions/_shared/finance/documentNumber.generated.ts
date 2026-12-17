// GENERATED MIRROR of src/modules/finance/documentNumber.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.

/**
 * The one number an invoice is shown by: series + aa as transmitted to AADE, or the draft number
 * before issue. Twin of SQL `_mydata_doc_number` / `invoices.display_number`; `legal_number` is a
 * legacy counter and is never displayed.
 */

export function mydataDocNumber(series: string | null | undefined, aa: string | number | null | undefined): string | null {
  const s = String(series ?? '').trim();
  const a = String(aa ?? '').trim();
  let out: string;
  if (s === '' || s === '0') out = a;
  else if (/[-/ ]$/.test(s)) out = s + a;
  else out = `${s}-${a}`;
  return out === '' ? null : out;
}

export interface InvoiceNumberFields {
  display_number?: string | null;
  internal_number?: string | null;
}

export function invoiceDisplayNumber(inv: InvoiceNumberFields | null | undefined): string {
  return inv?.display_number || inv?.internal_number || '';
}
