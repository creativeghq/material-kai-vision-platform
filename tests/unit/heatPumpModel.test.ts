import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { computeHeatPumpLab, estimateCop, seasonalCop } from '../../src/lib/labs/heatPump';
import { computeHeatPumpSizing, EMITTER_OPTIONS, emitterFlowTempC, heatLossWPerK } from '../../src/lib/calculators/heatPumpSizing';
import { labFitsProduct, labInputsFrom, labSourceLabel, parseLabSpec, statedNumber } from '../../src/lib/labs/labSpec';
import { blankComments } from '../helpers/stripComments';

const TOLERANCE = 0.2;

/** [outdoor °C, water °C, COPs]: Panasonic PIR_AQ_J_GEN_MONOBLOC_HP_20, Vaillant 0020297938. HELD_OUT is Econset PASRW020, never used to fit. */
const FITTED: Array<[number, number, number[]]> = [
  [7, 35, [5.08, 4.76, 4.48, 4.6, 4.4, 4.7, 4.4]],
  [7, 45, [3.6]],
  [7, 55, [3.01, 2.82, 2.78, 2.8, 2.9]],
  [7, 65, [2.3]],
  [2, 35, [3.57, 3.4, 3.13, 3.7, 4.1]],
  [2, 55, [2.27, 2.16, 2.12]],
  [-7, 35, [2.78, 2.81, 2.63, 2.9, 2.4, 3.0, 2.5]],
  [-7, 55, [1.85, 1.86, 1.8]],
];

const OUTDOOR = [-20, -15, -10, -7, -5, 0, 2, 7, 10, 15, 20];
const HELD_OUT: Record<number, number[]> = {
  35: [2.17, 2.34, 2.49, 2.51, 2.57, 2.97, 3.05, 4.08, 4.22, 4.78, 5.24],
  45: [1.73, 1.87, 1.99, 2.07, 2.09, 2.53, 2.59, 3.22, 3.33, 3.77, 4.18],
  55: [1.44, 1.55, 1.65, 1.72, 1.74, 2.05, 2.11, 2.71, 2.8, 3.16, 3.51],
};

describe('the COP model', () => {
  it.each(FITTED)('matches the sheets at A%i/W%i', (outdoor, flow, published) => {
    for (const cop of published) expect(Math.abs(estimateCop(outdoor, flow) / cop - 1)).toBeLessThan(TOLERANCE);
  });

  it('matches a maker it was not fitted on', () => {
    for (const [flow, cops] of Object.entries(HELD_OUT)) {
      cops.forEach((cop, i) => expect(Math.abs(estimateCop(OUTDOOR[i], Number(flow)) / cop - 1), `A${OUTDOOR[i]}/W${flow}`).toBeLessThan(TOLERANCE));
    }
  });

  it('never improves when it gets colder outside or the water gets hotter', () => {
    for (let flow = 30; flow <= 65; flow += 1) {
      for (let out = -20; out < 20; out += 1) {
        expect(estimateCop(out, flow)).toBeLessThanOrEqual(estimateCop(out + 1, flow) + 1e-9);
        if (flow - out >= 28) expect(estimateCop(out, flow + 1)).toBeLessThan(estimateCop(out, flow));
      }
    }
  });

  it('gives a seasonal COP per heating system, best with underfloor', () => {
    const cops = EMITTER_OPTIONS.map((o) => seasonalCop(emitterFlowTempC(o.value)));
    expect(cops).toEqual([...cops].sort((a, b) => b - a));
    expect(cops[0]).toBe(4.7);
  });

  it('balances heat, electricity and air, and needs none when it is as warm outside', () => {
    const r = computeHeatPumpLab({ outdoorC: -5, roomC: 20, flowC: 50, heatLossWPerK: 200 });
    expect(r.heatKW).toBe(5);
    expect(r.electricKW + r.airKW).toBeCloseTo(r.heatKW, 5);
    expect(computeHeatPumpLab({ outdoorC: 20, roomC: 20, flowC: 35, heatLossWPerK: 200 }).heatKW).toBe(0);
  });

  it('uses the same house as the sizing tool', () => {
    const house = { floorAreaM2: 120, insulationLevel: 'medium', emitter: 'fan_coil', designOutdoorTempC: -2 } as const;
    expect((heatLossWPerK(house) * 22) / 1000).toBeCloseTo(computeHeatPumpSizing(house).spaceHeatingKW, 1);
  });
});

describe('a lab article', () => {
  const control = { label: 'Outdoor', unit: '°C', min: -20, max: 20, step: 1, default: 2 };
  const doc = (lab: object) => ({ doc_kind: 'product_lab', lab: { key: 'heat_pump', controls: { outdoor: control }, ...lab } });

  it('is refused whole when a control or the key is unusable', () => {
    expect(parseLabSpec(doc({}))).not.toBeNull();
    expect(parseLabSpec(doc({ key: 'nuclear' }))).toBeNull();
    expect(parseLabSpec(doc({ controls: { outdoor: { ...control, default: 90 } } }))).toBeNull();
    expect(parseLabSpec({ lab: {} })).toBeNull();
    expect(parseLabSpec(null)).toBeNull();
  });

  it('keeps address values inside the range and stays off other product types', () => {
    const spec = parseLabSpec(doc({ product_types: ['heat pump'], field_map: { scop: ['scop'] } }))!;
    expect(labInputsFrom(spec, new URLSearchParams('outdoor=-400')).outdoor).toBe(-20);
    expect(labInputsFrom(spec, new URLSearchParams('outdoor=abc')).outdoor).toBe(2);
    expect(labFitsProduct(spec, 'Air-to-water heat pump')).toBe(true);
    expect(labFitsProduct(spec, 'radiator')).toBe(false);
    expect(labFitsProduct(spec, undefined)).toBe(false);
    expect(statedNumber(spec, 'scop', { scop: '4.6' })).toBe(4.6);
    expect(statedNumber(spec, 'scop', { scop: '' })).toBeNull();
  });

  it('calls an unrecognised source unknown', () => {
    expect(labSourceLabel('manufacturer')).toBe('Manufacturer');
    expect(labSourceLabel('toString')).toBe('Unknown');
  });
});

describe('one COP', () => {
  it('no calculator, page or tool keeps a heat-pump COP of its own', () => {
    for (const file of ['src/lib/calculators/heatingCostComparison.ts', 'src/pages/Tools/HeatingCostPage.tsx', 'supabase/functions/_shared/tools/calculator-tools.ts']) {
      const src = blankComments(readFileSync(file, 'utf8'));
      expect(src, file).not.toMatch(/heatPumpCop\s*:\s*\d|heatPumpCop\s*(\|\||\?\?)\s*\d|273\.15/);
    }
    expect(blankComments(readFileSync('src/pages/Tools/HeatingCostPage.tsx', 'utf8'))).toContain('seasonalCop(');
    expect(blankComments(readFileSync('supabase/functions/_shared/tools/calculator-tools.ts', 'utf8'))).toContain('seasonalCop(');
  });
});
