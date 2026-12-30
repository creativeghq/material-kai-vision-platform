export interface ParsedAddress {
  street: string | null;
  street_number: string | null;
  postal_code: string | null;
  city: string | null;
  /** State / province where the local address convention carries one (e.g. IT province code). NULL otherwise. */
  state: string | null;
}

/** The Bulgarian register writes "УЛИЦА №2 обл.ОБЛАСТ, гр.ГРАД 2850": the city sits before the postal code. */
function parseBulgarianAddress(text: string): ParsedAddress | null {
  const place = text.match(/(?:^|[\s,])(?:гр|с)\.\s*([^,\d]+?)[\s,]*(\d{4})?(?=$|[\s,])/iu);
  if (!place) return null;
  const state = text.match(/обл\.\s*([^,]+)/iu)?.[1].trim() ?? null;
  const rest = text.replace(place[0], ' ').replace(/обл\.\s*[^,]+/iu, ' ').replace(/общ\.\s*[^,]+/iu, ' ')
    .replace(/[\s,]+/g, ' ').trim();
  const line = rest.match(/^(.+?)\s*№\s*(\S+)$/u);
  return {
    street: (line ? line[1] : rest) || null,
    street_number: line?.[2] ?? null,
    postal_code: place[2] ?? text.match(/\b(\d{4})\b/)?.[1] ?? null,
    city: place[1].trim(),
    state,
  };
}

export function parseEuAddress(country: string, raw: string | null | undefined): ParsedAddress | null {
  if (!raw || raw === '---') return null;
  // Collapse whitespace (VIES often pads with many spaces or newlines) but preserve "12B" style numbers
  const text = raw.replace(/\s+/g, ' ').trim();
  if (!text) return null;

  if (country === 'BG') {
    const bg = parseBulgarianAddress(text);
    if (bg) return bg;
  }

  const postalRegex: Record<string, RegExp> = {
    EL: /\b(\d{3}\s?\d{2})\b/,    // 12345 or 123 45
    DE: /\b(\d{5})\b/,
    FR: /\b(\d{5})\b/,
    IT: /\b(\d{5})\b/,
    ES: /\b(\d{5})\b/,
    NL: /\b(\d{4}\s?[A-Z]{2})\b/,  // 1234 AB
    AT: /\b(\d{4})\b/,
    BE: /\b(\d{4})\b/,
    PT: /\b(\d{4}-\d{3})\b/,
  };
  // Countries where the house number typically appears BEFORE the street name
  const numberFirstCountries = new Set(['FR', 'BE']);

  const regex = postalRegex[country] ?? /\b(\d{4,5})\b/;
  const match = text.match(regex);

  if (!match) {
    // Fall back: dump the raw string into street, leave the rest blank
    return { street: text, street_number: null, postal_code: null, city: null, state: null };
  }

  const postalCode = match[1].replace(/\s+/g, ' ').trim();
  const beforePostal = text.slice(0, match.index!).trim().replace(/[,\s-]+$/, '');
  const afterPostal = text.slice(match.index! + match[0].length).trim().replace(/^[,\s-]+/, '');

  // City is everything after the postal code. Some countries append a province/state
  // code to the city line (Italy: "20121 MILANO MI") — peel it off into `state`.
  let city = afterPostal || null;
  let state: string | null = null;
  // Countries that suffix a 2-letter province code after the city.
  const provinceSuffixCountries = new Set(['IT']);
  if (city && provinceSuffixCountries.has(country)) {
    const pm = city.match(/^(.+?)[,\s]+\(?([A-Z]{2})\)?$/);
    if (pm) { city = pm[1].trim() || null; state = pm[2]; }
  }

  // Try to peel a house number off the street block
  let street = beforePostal || null;
  let streetNumber: string | null = null;

  if (street) {
    if (numberFirstCountries.has(country)) {
      const m = street.match(/^(\d+[A-Za-z]?(?:[\-/]\d+[A-Za-z]?)?)\s+(.+)$/);
      if (m) { streetNumber = m[1]; street = m[2]; }
    } else {
      const m = street.match(/^(.+?)\s+(\d+[A-Za-z]?(?:[\-/]\d+[A-Za-z]?)?)\s*[,]?$/);
      if (m) { street = m[1]; streetNumber = m[2]; }
    }
  }

  return {
    street: street ?? null,
    street_number: streetNumber,
    postal_code: postalCode,
    city,
    state,
  };
}

/** A register answer fills an empty address field; it never replaces what somebody typed. */
export function fillBlanks(row: Record<string, unknown>, found: Record<string, string | null | undefined>): Record<string, string> {
  return Object.fromEntries(Object.entries(found).filter(([k, v]) => !!v?.trim() && !String(row[k] ?? '').trim())) as Record<string, string>;
}
