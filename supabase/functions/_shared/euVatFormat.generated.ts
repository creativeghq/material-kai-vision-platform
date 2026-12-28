// GENERATED MIRROR of src/lib/euVatFormat.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.

/** EU VAT number shapes and check digits, by VAT prefix. Import-free: mirrored to Deno. */
export const EU_VAT_FORMAT: Readonly<Record<string, RegExp>> = {
  AT: /^U\d{8}$/, BE: /^[01]\d{9}$/, BG: /^\d{9,10}$/, CY: /^\d{8}[A-Z]$/, CZ: /^\d{8,10}$/, DE: /^\d{9}$/,
  DK: /^\d{8}$/, EE: /^\d{9}$/, EL: /^\d{9}$/, ES: /^(?=.*[A-Z])[A-Z0-9]\d{7}[A-Z0-9]$/, FI: /^\d{8}$/,
  FR: /^[0-9A-Z]{2}\d{9}$/, HR: /^\d{11}$/, HU: /^\d{8}$/, IE: /^(\d{7}[A-Z]{1,2}|\d[A-Z+*]\d{5}[A-Z])$/,
  IT: /^\d{11}$/, LT: /^(\d{9}|\d{12})$/, LU: /^\d{8}$/, LV: /^\d{11}$/, MT: /^\d{8}$/, NL: /^\d{9}B\d{2}$/,
  PL: /^\d{10}$/, PT: /^\d{9}$/, RO: /^\d{2,10}$/, SE: /^\d{12}$/, SI: /^\d{8}$/, SK: /^\d{10}$/,
};

const digitsOf = (n: string) => [...n].map(Number);

function iso7064(n: string): boolean {
  const d = digitsOf(n);
  const last = d.pop();
  let p = 10;
  for (const x of d) p = (((x + p) % 10 || 10) * 2) % 11;
  return (11 - p) % 10 === last;
}

function luhn(n: string): boolean {
  const sum = digitsOf(n).reverse().reduce((s, x, i) => s + (i % 2 ? (x * 2 > 9 ? x * 2 - 9 : x * 2) : x), 0);
  return sum % 10 === 0;
}

function weighted(n: string, weights: number[]): number {
  const d = digitsOf(n);
  return weights.reduce((s, w, i) => s + w * d[i], 0);
}

/** A company's CIF, the only Spanish shape distinctive enough to recognise without its prefix. */
function spanishCif(n: string): boolean {
  const m = /^([A-HJNP-SUVW])(\d{7})([0-9A-J])$/.exec(n);
  if (!m) return false;
  const sum = digitsOf(m[2]).reduce((s, x, i) => s + (i % 2 ? x : (x * 2 > 9 ? x * 2 - 9 : x * 2)), 0);
  const check = (10 - (sum % 10)) % 10;
  return m[3] === String(check) || m[3] === 'JABCDEFGHI'[check];
}

/** Countries whose number proves itself, so it can be recognised when typed without a prefix. */
const CHECK_DIGIT: Readonly<Record<string, (n: string) => boolean>> = {
  EL: (n) => (weighted(n, [256, 128, 64, 32, 16, 8, 4, 2]) % 11) % 10 === Number(n[8]),
  IT: luhn,
  DE: iso7064,
  ES: spanishCif,
  PT: (n) => { const r = 11 - (weighted(n, [9, 8, 7, 6, 5, 4, 3, 2]) % 11); return (r > 9 ? 0 : r) === Number(n[8]); },
  BG: (n) => {
    if (n.length !== 9) return false;
    let r = weighted(n, [1, 2, 3, 4, 5, 6, 7, 8]) % 11;
    if (r === 10) r = (weighted(n, [3, 4, 5, 6, 7, 8, 9, 10]) % 11) % 10;
    return r === Number(n[8]);
  },
  PL: (n) => weighted(n, [6, 5, 7, 2, 3, 4, 5, 6, 7]) % 11 === Number(n[9]),
  HR: iso7064,
};

export const euVatCheckDigitOk = (cc: string, n: string): boolean =>
  !!EU_VAT_FORMAT[cc]?.test(n) && !!CHECK_DIGIT[cc]?.(n);

/** Countries an unprefixed number is provably valid in. Greece alone when it qualifies. */
export function euVatCountriesFor(n: string): string[] {
  if (/^0+$/.test(n)) return [];
  const hits = Object.keys(CHECK_DIGIT).filter((cc) => euVatCheckDigitOk(cc, n));
  return hits.includes('EL') ? ['EL'] : hits;
}
