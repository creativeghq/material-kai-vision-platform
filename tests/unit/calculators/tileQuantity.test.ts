import { describe, expect, it } from 'vitest';
import { computeTileQuantity, layoutsForSize, parseTileSizes, tilePriceBand } from '@/lib/calculators/tileQuantity';

const size = { widthCm: 60, lengthCm: 120 };

describe('computeTileQuantity', () => {
  it('adds the overage and rounds up to whole tiles', () => {
    const r = computeTileQuantity({ size, areaM2: 20, overagePct: 10 });
    expect(r?.pieces).toBe(31);
    expect(r?.orderM2).toBeCloseTo(22.32);
  });

  it('does not add a tile for floating point noise', () => {
    expect(computeTileQuantity({ size: { widthCm: 20, lengthCm: 20 }, areaM2: 1, overagePct: 0 })?.pieces).toBe(25);
    expect(computeTileQuantity({ size: { widthCm: 20, lengthCm: 20 }, areaM2: 10, overagePct: 10 })?.pieces).toBe(275);
  });

  it('reads a tile count as the net quantity', () => {
    const r = computeTileQuantity({ size: { widthCm: 20, lengthCm: 20 }, pieces: 100, overagePct: 10 });
    expect(r?.netM2).toBeCloseTo(4);
    expect(r?.pieces).toBe(110);
  });

  it('counts a hexagon as three quarters of its box', () => {
    const box = computeTileQuantity({ size: { widthCm: 20, lengthCm: 20 }, areaM2: 3, overagePct: 0 });
    const hex = computeTileQuantity({ size: { widthCm: 20, lengthCm: 20, hexagon: true }, areaM2: 3, overagePct: 0 });
    expect([box?.pieces, hex?.pieces]).toEqual([75, 100]);
  });

  it('prices the ordered area, not the net one, and gives no total without a price', () => {
    const r = computeTileQuantity({ size, areaM2: 20, overagePct: 10, price: tilePriceBand(10, 20) });
    expect([r?.totalLow, r?.totalHigh]).toEqual([223, 446]);
    expect(computeTileQuantity({ size, areaM2: 20, overagePct: 10, price: tilePriceBand(0) })?.totalLow).toBeNull();
  });

  it('gives nothing for a missing quantity or an impossible overage', () => {
    expect(computeTileQuantity({ size, overagePct: 10 })).toBeNull();
    expect(computeTileQuantity({ size, areaM2: 5, overagePct: -1 })).toBeNull();
    expect(computeTileQuantity({ size, areaM2: 5, overagePct: NaN })).toBeNull();
  });
});

describe('sizes and layouts', () => {
  it('reads a size list, hexagons included, and skips what it cannot read', () => {
    expect(parseTileSizes('60x120, 7.5x30,14x16hex,slab')).toEqual([
      { widthCm: 60, lengthCm: 120 }, { widthCm: 7.5, lengthCm: 30 }, { widthCm: 14, lengthCm: 16, hexagon: true },
    ]);
  });

  it('offers only layouts the shape can be laid in', () => {
    expect(layoutsForSize({ widthCm: 20, lengthCm: 20 })).not.toContain('herringbone');
    expect(layoutsForSize({ widthCm: 10, lengthCm: 20 })).toContain('herringbone');
    expect(layoutsForSize({ widthCm: 20, lengthCm: 120 })).not.toContain('diagonal');
    expect(layoutsForSize({ widthCm: 120, lengthCm: 280 })).toEqual(['straight', 'none']);
  });
});
