// GENERATED MIRROR of src/lib/calculators/interiorDesignCost.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.

export type InteriorPropertyType = 'apartment' | 'commercial' | 'house';
export type InteriorPackage = 'basic' | 'full' | 'supervised';

export const INTERIOR_CURRENCY = 'EUR';

export const INTERIOR_RATES: Record<Exclude<InteriorPropertyType, 'house'>, Record<InteriorPackage, number>> = {
  apartment: { basic: 35, full: 50, supervised: 90 },
  commercial: { basic: 30, full: 45, supervised: 80 },
};

export const INTERIOR_AREA_DISCOUNTS: ReadonlyArray<{ fromM2: number; pct: number }> = [
  { fromM2: 300, pct: 7 },
  { fromM2: 200, pct: 5 },
];

export const INTERIOR_PROPERTY_LABELS: Record<InteriorPropertyType, string> = {
  apartment: 'Apartment',
  commercial: 'Restaurant, Hotel or Office',
  house: 'House or Villa',
};

export const INTERIOR_PACKAGES: ReadonlyArray<{ key: InteriorPackage; label: string; includes: string }> = [
  { key: 'basic', label: 'Basic', includes: 'Layouts and visualizations' },
  { key: 'full', label: 'Full', includes: 'Layouts, visualizations, construction drawings and specification' },
  { key: 'supervised', label: 'Supervised', includes: 'Everything in Full, plus supervision of your contractor’s works' },
];

export interface InteriorCostInput {
  areaM2: number;
  propertyType: InteriorPropertyType;
  pkg: InteriorPackage;
}

export interface InteriorCostOption {
  key: InteriorPackage;
  label: string;
  includes: string;
  ratePerM2: number;
  total: number;
  weeksMin: number;
  weeksMax: number;
}

export interface InteriorCostResult {
  areaM2: number;
  propertyType: InteriorPropertyType;
  currency: string;
  quotedIndividually: boolean;
  discountPct: number;
  selected: InteriorCostOption | null;
  packages: InteriorCostOption[];
}

function designWeeks(pkg: InteriorPackage, areaM2: number): { weeksMin: number; weeksMax: number } {
  if (pkg === 'basic') return { weeksMin: 2, weeksMax: 4 };
  if (areaM2 < 80) return { weeksMin: 4, weeksMax: 7 };
  if (areaM2 < 300) return { weeksMin: 4, weeksMax: 10 };
  return { weeksMin: 7, weeksMax: 10 };
}

export function computeInteriorDesignCost({ areaM2, propertyType, pkg }: InteriorCostInput): InteriorCostResult {
  const base = { areaM2, propertyType, currency: INTERIOR_CURRENCY };
  if (propertyType === 'house') {
    return { ...base, quotedIndividually: true, discountPct: 0, selected: null, packages: [] };
  }
  const discountPct = INTERIOR_AREA_DISCOUNTS.find((d) => areaM2 >= d.fromM2)?.pct ?? 0;
  const packages = INTERIOR_PACKAGES.map((p) => {
    const ratePerM2 = INTERIOR_RATES[propertyType][p.key];
    return {
      ...p,
      ratePerM2,
      total: Math.round((areaM2 * ratePerM2 * (100 - discountPct)) / 100),
      ...designWeeks(p.key, areaM2),
    };
  });
  return {
    ...base,
    quotedIndividually: false,
    discountPct,
    selected: packages.find((p) => p.key === pkg) ?? null,
    packages,
  };
}
