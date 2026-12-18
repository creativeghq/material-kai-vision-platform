// GENERATED MIRROR of src/modules/presentation-catalogs/sourcePrices.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.

/** A price read off a supplier PDF may be a BUY price: readers see it only with `show_source_prices`. Mirrored to Deno. */

export const SOURCE_PDF_PRICE_SOURCE = 'source_pdf';

export interface CatalogMaterialPriceFacts {
  price?: number | null;
  price_source?: string | null;
  price_edited_at?: string | null;
  provenance?: { source_pdf_id?: string | null } | null;
  specs?: Record<string, unknown> | null;
}

/** Money spec keys (`net_value`, `discount_value` …) on a PDF-sourced material are withheld even after a re-typed price. */
const MONEY_SPEC_KEY = /price|value|discount|total|amount|cost|vat/i;

export function isFromSourcePdf(m: CatalogMaterialPriceFacts | null | undefined): boolean {
  return m?.price_source === SOURCE_PDF_PRICE_SOURCE || !!m?.provenance?.source_pdf_id;
}

/** Legacy rows stamped `manual` with a source PDF and never re-typed are source prices too. */
export function isSourcePdfPrice(m: CatalogMaterialPriceFacts | null | undefined): boolean {
  if (!m || m.price == null) return false;
  if (m.price_source === SOURCE_PDF_PRICE_SOURCE) return true;
  const fromPdf = !!m.provenance?.source_pdf_id;
  const untouched = !m.price_edited_at;
  return fromPdf && untouched && (m.price_source == null || m.price_source === 'manual');
}

export function readerVisiblePrice(
  m: CatalogMaterialPriceFacts | null | undefined,
  showSourcePrices: boolean,
): number | null {
  if (!m || m.price == null) return null;
  return isSourcePdfPrice(m) && !showSourcePrices ? null : m.price;
}

export function readerVisibleSpecs(
  m: CatalogMaterialPriceFacts | null | undefined,
  showSourcePrices: boolean,
): Record<string, unknown> {
  const specs = m?.specs && typeof m.specs === 'object' ? m.specs : {};
  if (showSourcePrices || !isFromSourcePdf(m)) return specs;
  return Object.fromEntries(Object.entries(specs).filter(([k]) => !MONEY_SPEC_KEY.test(k)));
}

export function hasSourcePdfMoney(sections: Array<{ materials?: CatalogMaterialPriceFacts[] | null }> | null | undefined): boolean {
  return (sections ?? []).some((s) => (s?.materials ?? []).some((m) => isFromSourcePdf(m)));
}
