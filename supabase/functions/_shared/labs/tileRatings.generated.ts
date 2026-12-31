// GENERATED MIRROR of src/lib/labs/tileRatings.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.

/** Tile ratings as makers write them. Import-free: `vocab:mirror` copies it to the edge.
 *  DIN 51130, DIN 51097 and UNE-EN 16165 are different tests: never convert one into another. */

/** DIN 51130: the ramp angles, in degrees, at which a person in work boots on oil starts to slip. */
export const SLIP_CLASSES = {
  R9: { from: 6, to: 10, use: 'Dry indoor floors' },
  R10: { from: 10, to: 19, use: 'Kitchens, bathrooms and covered terraces' },
  R11: { from: 19, to: 27, use: 'Open terraces, entrances and wet areas' },
  R12: { from: 27, to: 35, use: 'Commercial kitchens and ramps' },
  R13: { from: 35, to: null, use: 'Floors with grease or heavy water' },
} as const;
export type SlipClass = keyof typeof SLIP_CLASSES;

/** ISO 10545-7, glazed tiles. Makers' guidance on where each class fits differs a little. */
export const WEAR_CLASSES = [
  { pei: 1, use: 'Very light wear, in soft footwear' },
  { pei: 2, use: 'Light wear, such as bathrooms and bedrooms' },
  { pei: 3, use: 'Normal wear in a home' },
  { pei: 4, use: 'Busy areas of a home and medium commercial use' },
  { pei: 5, use: 'Heavy wear, such as shops, hotels and entrance halls' },
] as const;

export const ABSORPTION_GROUPS = [
  { group: 'BIa', maxPct: 0.5 },
  { group: 'BIb', maxPct: 3 },
  { group: 'BIIa', maxPct: 6 },
  { group: 'BIIb', maxPct: 10 },
  { group: 'BIII', maxPct: Infinity },
] as const;
export type AbsorptionGroup = (typeof ABSORPTION_GROUPS)[number]['group'];

export interface SlipRating {
  version: string | null;
  /** An anti-slip version sold beside the standard tile. */
  optional: boolean;
  /** Null when the text states no DIN 51130 class. */
  ramp: SlipClass | null;
  printed: string;
}

const OTHER_TEST = /51097|16165/;
const OPTIONAL = /^\s*anti-?slip version:\s*/i;

function slipFromText(text: string, version: string | null): SlipRating[] {
  const optional = OPTIONAL.test(text);
  const printed = text.replace(OPTIONAL, '').trim();
  if (!printed) return [];
  const found = printed.split(';').filter((part) => !OTHER_TEST.test(part))
    .flatMap((part) => [...part.matchAll(/\bR(9|1[0-3])[A-C]?\b/gi)]);
  if (found.length === 0) return [{ version, optional, ramp: null, printed }];
  return found.map((m) => ({ version, optional, ramp: `R${m[1]}` as SlipClass, printed: found.length > 1 || m[0].length === printed.length ? m[0].toUpperCase() : printed }));
}

/** Every slip rating a product states. Versions with the same rating are joined, never averaged or ranked. */
export function readSlip(raw: unknown): SlipRating[] {
  const all = Array.isArray(raw)
    ? raw.flatMap((v) => slipFromText(String(v ?? ''), null))
    : typeof raw === 'object' && raw !== null
      ? Object.entries(raw).flatMap(([k, v]) => (OTHER_TEST.test(k) ? slipFromText(`${k} ${v}`, null) : slipFromText(String(v ?? ''), k)))
      : typeof raw === 'string' ? slipFromText(raw, null) : [];
  const joined: SlipRating[] = [];
  for (const r of all) {
    const same = joined.find((j) => j.printed === r.printed && j.optional === r.optional);
    if (!same) joined.push({ ...r });
    else if (r.version && same.version && same.version !== r.version) same.version += `, ${r.version}`;
  }
  return joined;
}

const sizesIn = (text: string) => [...text.toLowerCase().matchAll(/(\d+(?:[.,]\d+)?)\s*[x×]\s*(\d+(?:[.,]\d+)?)/g)].map((m) => `${m[1]}x${m[2]}`);

export function slipForSize(ratings: SlipRating[], size: string | null | undefined): number {
  const wanted = sizesIn(size ?? '')[0];
  return wanted ? ratings.findIndex((r) => sizesIn(r.version ?? '').includes(wanted)) : -1;
}

const ROMAN: Record<string, number> = { I: 1, II: 2, III: 3, IV: 4, V: 5 };
const PEI = '(III|II|IV|I|V|[0-5])\\b';
const PEI_RANGE = `${PEI}(?:\\s*(?:to|-|–|÷)\\s*${PEI})?`;
const peiNumber = (s: string) => ROMAN[s] ?? Number(s);

export function readWear(raw: unknown): number[] {
  const classes = new Set<number>();
  for (const value of Array.isArray(raw) ? raw : [raw]) {
    const text = String(value ?? '').trim();
    const whole = text.match(new RegExp(`^${PEI_RANGE}$`));
    for (const m of whole ? [whole] : [...text.matchAll(new RegExp(`PEI\\s*${PEI_RANGE}`, 'g'))]) {
      for (let n = peiNumber(m[1]); n <= peiNumber(m[2] ?? m[1]); n += 1) classes.add(n);
    }
  }
  return [...classes].sort((a, b) => a - b);
}

export function readFrost(raw: unknown): boolean | null {
  if (typeof raw === 'boolean') return raw;
  const text = String(raw ?? '').trim().toLowerCase();
  return text === 'yes' || text === 'true' ? true : text === 'no' || text === 'false' ? false : null;
}

export function readAbsorption(raw: unknown): { group: AbsorptionGroup; printed: string } | null {
  const text = String(raw ?? '').trim();
  const named = ABSORPTION_GROUPS.find((g) => g.group.toLowerCase() === text.toLowerCase());
  if (named) return { group: named.group, printed: named.group };
  const m = text.match(/^([<≤]?)\s*(\d+(?:[.,]\d+)?)\s*%?$/);
  if (!m) return null;
  const pct = Number(m[2].replace(',', '.'));
  return { group: ABSORPTION_GROUPS.find((g) => pct <= g.maxPct)!.group, printed: `${m[1] ? `${m[1]} ` : ''}${pct}%` };
}

export type SlipVerdict = 'holds' | 'limit' | 'slips';
export function slipAt(cls: SlipClass, angle: number): SlipVerdict {
  const { from, to } = SLIP_CLASSES[cls];
  return angle <= from ? 'holds' : to === null || angle <= to ? 'limit' : 'slips';
}

export type WearVerdict = 'suits' | 'some' | 'wears';
export function wearAt(classes: number[], needed: number): WearVerdict {
  return needed <= Math.min(...classes) ? 'suits' : needed <= Math.max(...classes) ? 'some' : 'wears';
}
