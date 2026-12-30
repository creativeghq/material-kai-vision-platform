export interface SeriesActivity {
  doc_code: string;
  is_active: boolean;
}

/**
 * A type with no series at all is issuable: `_mark_invoice_issued_core` creates its range on the
 * first document. A type whose every series was switched off is not — `ensure_document_series`
 * would hand back that inactive range and number from it.
 */
export function issuableDocTypeCodes(enabledCodes: Iterable<string>, series: readonly SeriesActivity[]): Set<string> {
  const issuable = new Set<string>();
  for (const code of enabledCodes) {
    const own = series.filter((s) => s.doc_code === code);
    if (own.length === 0 || own.some((s) => s.is_active)) issuable.add(code);
  }
  return issuable;
}

const DOMESTIC_TWIN: Record<string, string> = { '1.2': '1.1', '1.3': '1.1', '2.2': '2.1', '2.3': '2.1' };

/** A cross-border type nobody has configured follows its domestic twin: the form proposes it by the buyer's country. */
export function docTypeEnabled(code: string, settings: Record<string, { enabled: boolean }>): boolean {
  return settings[code]?.enabled ?? settings[DOMESTIC_TWIN[code]]?.enabled ?? false;
}

/** Can this type go to a buyer there? 1.1 and 2.1 stay for everyone: goods collected, or work on a property, in Greece. */
export function docTypeFitsBuyer(code: string, place: 'greece' | 'eu' | 'non_eu' | null): boolean {
  if (!place) return true;
  if (code === '1.2' || code === '2.2') return place === 'eu';
  if (code === '1.3' || code === '2.3') return place === 'non_eu';
  return true;
}

/** 1.1 or 2.1 to a buyer abroad is a supply made in Greece, so a 0% reason for foreign sales contradicts it. */
export function domesticTypeWithForeignCause(code: string, place: 'greece' | 'eu' | 'non_eu' | null, causes: readonly string[]): boolean {
  return (code === '1.1' || code === '2.1') && !!place && place !== 'greece' && causes.some((c) => ['4', '8', '14'].includes(c));
}

/** An invoice or receipt for services: nothing leaves the warehouse and nothing is shipped. */
export const isServiceDocType = (code: string): boolean => code.startsWith('2.') || code === '11.2';
