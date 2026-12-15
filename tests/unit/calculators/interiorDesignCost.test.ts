import { describe, expect, it } from 'vitest';
import { computeInteriorDesignCost, type InteriorPackage } from '@/lib/calculators/interiorDesignCost';

const total = (areaM2: number, pkg: InteriorPackage, propertyType: 'apartment' | 'commercial' = 'apartment') =>
  computeInteriorDesignCost({ areaM2, propertyType, pkg }).selected?.total;

describe('computeInteriorDesignCost', () => {
  it('is area times the package rate', () => {
    expect(total(80, 'basic')).toBe(2800);
    expect(total(80, 'full')).toBe(4000);
    expect(total(80, 'supervised')).toBe(7200);
    expect(total(100, 'full', 'commercial')).toBe(4500);
  });

  it('discounts the whole area from each threshold', () => {
    expect(total(199, 'full')).toBe(9950);
    expect(total(200, 'full')).toBe(9500);
    expect(total(300, 'full')).toBe(13950);
  });

  it('prices a small area as it is, never rounded up to a minimum', () => {
    expect(total(25, 'basic')).toBe(875);
  });

  it('gives a house no number at all', () => {
    const r = computeInteriorDesignCost({ areaM2: 200, propertyType: 'house', pkg: 'full' });
    expect(r).toMatchObject({ quotedIndividually: true, selected: null, packages: [] });
  });
});
