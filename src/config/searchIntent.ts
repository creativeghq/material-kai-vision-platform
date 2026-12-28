import { splitPartyQuery } from '@/components/business/crm/companyIdentity';
import { EU_VAT_FORMAT, euVatCheckDigitOk, euVatCountriesFor } from '@/lib/euVatFormat';
import { countryName } from '@/lib/vatCountries';
import { countryFromPhone } from '@/utils/phoneCountry';
import type { GlobalSearchHit } from '@/config/searchKinds';

export type SearchIntent =
  | { type: 'vat'; vatNumber: string; countryCode: string; country: string; checkFailed: boolean }
  | { type: 'phone'; phone: string; country: string | null }
  | { type: 'email'; email: string }
  | { type: 'name'; name: string };

const vat = (countryCode: string, vatNumber: string, checkFailed = false): SearchIntent => ({
  type: 'vat', vatNumber, countryCode, country: countryName(countryCode) ?? countryCode, checkFailed,
});

function phoneIntent(text: string): SearchIntent | null {
  if (!/^[+(]?\d[\d\s()./-]*$/.test(text)) return null;
  const digits = text.replace(/\D/g, '');
  let phone: string | null = null;
  if (text.startsWith('+')) phone = `+${digits}`;
  else if (digits.startsWith('00') && digits.length >= 12) phone = `+${digits.slice(2)}`;
  else if (/^30(2|69)\d+$/.test(digits) && digits.length === 12) phone = `+${digits}`;
  else if (/^(2|69)\d+$/.test(digits) && digits.length === 10) phone = `+30${digits}`;
  if (!phone || phone.length < 9 || phone.length > 16) return null;
  return { type: 'phone', phone, country: countryName(countryFromPhone(phone)) };
}

/** Several answers only when an unprefixed VAT number is valid in more than one country. */
export function detectSearchIntents(raw: string): SearchIntent[] {
  const text = raw.trim();
  if (/^[^@\s]+@[^@\s]+\.[^@\s.]{2,}$/.test(text)) return [{ type: 'email', email: text.toLowerCase() }];

  const phone = phoneIntent(text);
  if (phone) return [phone];

  const compact = text.replace(/[\s.\-/]/g, '').toUpperCase();
  const split = splitPartyQuery(text);
  if (split.countryCode && compact !== split.vatNumber) {
    const { countryCode: cc, vatNumber: n } = split;
    // "CN-2026-0004" is a credit note, not a Chinese company.
    const plausible = EU_VAT_FORMAT[cc] ? EU_VAT_FORMAT[cc].test(n) : n.replace(/\D/g, '').length >= 9;
    return plausible ? [vat(cc, n, cc === 'EL' && !euVatCheckDigitOk('EL', n))] : [];
  }
  const countries = euVatCountriesFor(compact);
  if (countries.length) return countries.map((cc) => vat(cc, compact));
  if (split.countryCode) return [vat('EL', split.vatNumber, true)];

  const letters = (text.match(/\p{L}/gu) ?? []).length;
  const digits = (text.match(/\d/g) ?? []).length;
  const isName = letters >= 3 && letters > digits && text.length <= 80
    && text.split(/\s+/).length <= 6 && !/[?@]|:\/\//.test(text);
  return isName ? [{ type: 'name', name: text }] : [];
}

const CRM_KINDS = new Set(['company', 'contact', 'lead']);

/** The CRM already holds this party. An identifier must match exactly: a note mentioning it does not count. */
export function alreadyInCrm(intent: SearchIntent, hits: readonly GlobalSearchHit[]): boolean {
  if (intent.type === 'name') return hits.some((h) => CRM_KINDS.has(h.kind) || h.kind === 'person');
  return hits.some((h) => CRM_KINDS.has(h.kind) && h.matchRank === 0);
}
