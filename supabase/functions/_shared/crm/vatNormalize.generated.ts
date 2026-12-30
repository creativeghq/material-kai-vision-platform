// GENERATED MIRROR of src/services/crm/vatNormalize.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.

/** The single normalised form of a VAT number (#353 CRM-4). */

/** The column `normalizeVat` is matched against. Same name on both CRM tables. */
export const CRM_VAT_COLUMN = 'vat_norm';

export const normalizeVat = (vat: string | null | undefined): string | null => {
  const compact = (vat ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  // The digit lookahead is what stops a name like "GREECE" losing its first two letters.
  return compact.replace(/^(EL|GR)(?=[0-9])/, '') || null;
};

/** The key a validation receipt is stored and found under: the number WITH its country, Greek ones bare. */
export const vatReceiptKey = (
  countryCode: string | null | undefined,
  vat: string | null | undefined,
): string | null => {
  const norm = normalizeVat(vat);
  const cc = (countryCode ?? '').trim().toUpperCase();
  if (!norm || !/^[A-Z]{2}$/.test(cc) || norm.startsWith(cc)) return norm;
  return normalizeVat(`${cc}${norm}`);
};
