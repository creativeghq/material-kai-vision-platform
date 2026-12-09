/**
 * A surface renders at the product's REAL format, read where the pipeline writes it, and says so
 * when it had to assume one (#404 Phase 0.4).
 */
import { describe, it, expect } from 'vitest';

import {
  tileFormatM, tileFormatLabel, parseFormatText, DEFAULT_TILE_M, type SurfaceTexture,
} from '../../src/components/features/visualizer/surfaceFormat';

const recorded = (w: number, l: number) => ({ tileWidthM: w, tileLengthM: l, formatSource: 'recorded' });
const assumed = { tileWidthM: DEFAULT_TILE_M, tileLengthM: DEFAULT_TILE_M, formatSource: 'default' };

describe('one piece of a surface product, in metres', () => {
  it('reads the registry tile fields in millimetres, the unit their names carry', () => {
    expect(tileFormatM({ attributes: { width_mm: 600, length_mm: 600 } })).toEqual(recorded(0.6, 0.6));
    expect(tileFormatM({ attributes: { width_mm: '1200', length_mm: '600' } })).toEqual(recorded(1.2, 0.6));
    // The retired unitless keys are no longer a format source.
    expect(tileFormatM({ attributes: { width: 60, length: 60, dimension_unit: 'cm' } })).toEqual(assumed);
  });

  it('reads a comma decimal the way the supplier wrote it', () => {
    expect(tileFormatM({ attributes: { width_mm: '605,5', length_mm: '1200' } })).toEqual(recorded(0.6055, 1.2));
  });

  it('reads the metadata dimensions section the extractors write, and the flat metadata keys', () => {
    expect(tileFormatM({ metadata: { dimensions: { width_mm: 300, length_mm: 600 } } })).toEqual(recorded(0.3, 0.6));
    expect(tileFormatM({ metadata: { width_mm: 450, length_mm: 900 } })).toEqual(recorded(0.45, 0.9));
    expect(tileFormatM({ attributes: { width_mm: 600, length_mm: 600 }, metadata: { width_mm: 300, length_mm: 300 } })).toEqual(recorded(0.6, 0.6));
  });

  it('reads wallpaper rolls and wood planks, whose unit is in the field name', () => {
    expect(tileFormatM({ attributes: { roll_width_mm: 530, roll_length_m: 10.05 } })).toEqual(recorded(0.53, 10.05));
    expect(tileFormatM({ metadata: { plank_width_mm: 190, plank_length_mm: 1900 } })).toEqual(recorded(0.19, 1.9));
  });

  it('reads structured sizes and the "60x60" strings the extractors emit', () => {
    expect(tileFormatM({ metadata: { available_sizes: [{ width: 30, height: 60, unit: 'cm' }] } })).toEqual(recorded(0.3, 0.6));
    expect(tileFormatM({ metadata: { dimensions: ['60x120 cm', '30x60 cm'] } })).toEqual(recorded(0.6, 1.2));
    expect(tileFormatM({ metadata: { dimensions_cm_from_vision: '60x120' } })).toEqual(recorded(0.6, 1.2));
    expect(tileFormatM({ attributes: { slab_size: '320x160 cm' } })).toEqual(recorded(3.2, 1.6));
    expect(parseFormatText('12 x 24 in')?.tileWidthM).toBeCloseTo(0.3048, 6);
    expect(parseFormatText('large format')).toBeNull();
    expect(parseFormatText('2750×119×16 mm')).toEqual(recorded(0.119, 2.75));
    expect(tileFormatM({ metadata: { available_sizes: ['2750×119×16 mm', '2750×77×16 mm'] } })).toEqual(recorded(0.119, 2.75));
    expect(parseFormatText(60)).toBeNull();
  });

  it('assumes, and SAYS it assumed, when the product carries no format', () => {
    for (const row of [
      {}, { attributes: null }, { attributes: { width_mm: 600 } }, { attributes: { width_mm: 0, length_mm: 600 } },
      { attributes: { width_mm: 'big', length_mm: 'huge' } }, { attributes: 'not-an-object' },
      { metadata: { dimensions: [] } },
    ]) {
      expect(tileFormatM(row as { attributes?: unknown; metadata?: unknown })).toEqual(assumed);
    }
  });

  it('labels the format, and says assumed / photo / no image when that is the case', () => {
    const base: SurfaceTexture = { url: 'u', source: 'albedo', tileWidthM: 0.6, tileLengthM: 1.205, formatSource: 'recorded', packM2: null };
    expect(tileFormatLabel(base)).toBe('60 × 120.5 cm');
    expect(tileFormatLabel({ ...base, formatSource: 'default' })).toBe('60 × 120.5 cm · assumed');
    expect(tileFormatLabel({ ...base, source: 'photo' })).toBe('60 × 120.5 cm · photo');
    expect(tileFormatLabel({ ...base, url: null, source: 'none', formatSource: 'default' })).toBe('60 × 120.5 cm · assumed · no image');
  });
});
