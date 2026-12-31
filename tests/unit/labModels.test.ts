import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { dewPoint, estimateEer, floorFactor, LAB_MODELS, LOSS_PER_M2, luxBelow, pipeLoss, plainNumber, readAdhesive, runLabModel } from '../../src/lib/labs/labModels';
import { heatLossWPerK, INSULATION_OPTIONS } from '../../src/lib/calculators/heatPumpSizing';
import { LAB_KEYS } from '../../src/lib/labs/labSpec';

const near = (got: number, want: number, share: number) => expect(Math.abs(got / want - 1), `${got} against ${want}`).toBeLessThanOrEqual(share);
const row = (out: ReturnType<typeof runLabModel>, label: RegExp) => out.readouts.find((r) => label.test(r.label));

it('has one model for every lab key that is not a lab of its own', () => {
  expect([...Object.keys(LAB_MODELS), 'heat_pump', 'tile'].sort()).toEqual([...LAB_KEYS].sort());
});

it('keeps performance physics and rating tables in src/lib/labs only', () => {
  const physics = /carnot|273\.15|17\.62|\b(RSI|RSE)\s*=|\b(SLIP|WEAR)_CLASSES\s*[:=]|heatPumpCop\s*[:=]\s*\d/i;
  const found = ['src/lib/calculators', 'src/pages/Tools', 'src/components/features/labs', 'supabase/functions/_shared/tools', 'supabase/functions/_shared/calculators']
    .flatMap((dir) => readdirSync(dir).filter((f) => /\.tsx?$/.test(f)).map((f) => join(dir, f)))
    .filter((file) => physics.test(readFileSync(file, 'utf8')));
  expect(found).toEqual([]);
});

it('cools the same building the heat pump heats', () => {
  for (const { value } of INSULATION_OPTIONS) near(LOSS_PER_M2[value], heatLossWPerK({ floorAreaM2: 1, insulationLevel: value }), 0.05);
});

describe('radiator', () => {
  const at = (flow: number, stated: Record<string, unknown> | null = null) => runLabModel('radiator', { flow, room: 20, size: 1000 }, {}, stated);
  it('follows EN 442: about 51% at 55/45/20', () => {
    expect(at(75).value).toBe('1000 W');
    near(parseFloat(at(55).value), 515, 0.01);
  });
  it('prints the maker\'s figure at the maker\'s temperatures and fits the curve between two of them', () => {
    const stated = { w75: '1840 W', w55: 960 };
    expect(at(55, stated).value).toBe('960 W');
    expect(row(at(55, stated), /55\/45/)).toMatchObject({ source: 'manufacturer' });
    expect(row(at(65, stated), /65\/55/)).toMatchObject({ source: 'model_estimate' });
    expect(at(65, stated).hide).toContain('size');
  });
  it('labels an unstated product as an example', () => {
    expect(at(55, {}).label).toMatch(/^Example: /);
    expect(row(at(55, {}), /75\/65/)?.source).toBe('not_stated');
  });
  it('gives nothing when the water is no warmer than the room', () => expect(at(25).value).toBe('0 W'));
});

describe('wall and window', () => {
  it('has the textbook dew point: 20 °C at 50% is 9.3 °C', () => near(dewPoint(20, 50), 9.3, 0.01));
  const wall = (o: Record<string, number>, stated: Record<string, unknown> | null = null) =>
    runLabModel('wall_insulation', { outdoor: 0, room: 20, humidity: 50, thickness: 10, ...o }, {}, stated);
  it('adds the layers as ISO 6946 does', () => {
    near(parseFloat(wall({ thickness: 0 }).value), 1 / 0.62, 0.01);
    near(parseFloat(wall({}).value), 1 / (0.62 + 0.1 / 0.036), 0.02);
  });
  it('uses the stated R before the stated conductivity, and warns when the wall is wet', () => {
    near(parseFloat(wall({}, { r: 3, lambda: 0.05 }).value), 1 / 3.62, 0.02);
    expect(wall({ outdoor: -10, thickness: 0, humidity: 75 }).text).toMatch(/below the dew point/);
  });
  it('reads a window by its own Ug and keeps the others unstated', () => {
    const out = runLabModel('window', { outdoor: 0, room: 20, humidity: 50, area: 2 }, {}, { ug: 1 });
    expect(out.value).toBe('17.4 °C');
    expect(row(out, /Uw/)).toMatchObject({ value: '—', source: 'not_stated' });
  });
});

describe('underfloor', () => {
  it('matches EN 1264-2 for pipes at 15 cm under a bare floor, and a covering always costs heat', () => {
    near(floorFactor(0.15, 0), 5.76, 0.01);
    const byCover = [0, 0.01, 0.05, 0.1, 0.15].map((r) => floorFactor(0.15, r));
    expect(byCover).toEqual([...byCover].sort((a, b) => b - a));
    expect(floorFactor(0.1, 0.01)).toBeGreaterThan(floorFactor(0.3, 0.01));
  });
  it('agrees with the 69 and 92 W/m² Gaia publishes for a tiled screed, 20 cm apart, water 15 and 20 °C above the room', () => {
    near(floorFactor(0.2, 0.01) * 15, 69, 0.05);
    near(floorFactor(0.2, 0.01) * 20, 92, 0.05);
  });
  it('warns above 29 °C', () => {
    const at = (flow: number) => runLabModel('underfloor', { flow, room: 20, spacing: 15 }, {}, null);
    expect(at(35).text).toMatch(/below the 29/);
    expect(at(50).text).toMatch(/lower the water temperature/);
  });
});

describe('air and water', () => {
  it('puts a split unit in the usual range at 35 °C outside, and falls as it gets hotter', () => {
    expect(estimateEer(35, 27)).toBeGreaterThan(3.2);
    expect(estimateEer(35, 27)).toBeLessThan(4.5);
    expect(estimateEer(42, 27)).toBeLessThan(estimateEer(35, 27));
  });
  it('mixes nothing: the supply air is between outside and inside', () => {
    expect(runLabModel('heat_recovery', { outdoor: 0, room: 20, airflow: 100, efficiency: 80 }, {}, { efficiency: '90%' }).value).toBe('18.0 °C');
  });
  it('loses pressure within 1% of Blasius, an independent formula', () => {
    const { velocity, bar } = pipeLoss(12, 16, 10, 0.007);
    near(velocity, 0.995, 0.01);
    near(bar, 0.087, 0.01);
    expect(pipeLoss(12, 12, 10, 0.007).bar).toBeGreaterThan(3 * bar);
  });
  it('takes the bore from outside diameter and wall', () => {
    expect(row(runLabModel('pipe_flow', { flow: 12, bore: 30, length: 10 }, {}, { outside: 20, wall: 2 }), /Inside/)).toMatchObject({ value: '16.0 mm', source: 'manufacturer' });
  });
  it('counts showers and flushes', () => {
    const out = runLabModel('water_use', { flow: 10, minutes: 5, people: 2 }, {}, { full: 4.5, reduced: 3 });
    expect(out.value).toBe('133 L');
  });
});

describe('light, adhesive, vinyl and sauna', () => {
  it('follows the inverse square law and spreads a wider beam thinner', () => {
    near(luxBelow(800, 60, 1), 4 * luxBelow(800, 60, 2), 0.001);
    expect(luxBelow(800, 30, 2)).toBeGreaterThan(luxBelow(800, 60, 2));
    near(luxBelow(Math.PI, 120, 1), 1, 0.001);
  });
  it('reads an adhesive class with its letters', () => {
    expect(readAdhesive('C2 TE S1')).toEqual({ grade: 2, slip: true, open: true, fast: false, flex: 1 });
    expect(readAdhesive('C1')).toEqual({ grade: 1, slip: false, open: false, fast: false, flex: 0 });
    expect(readAdhesive('D2')).toBeNull();
    const on = (cls: string, place: string) => runLabModel('tile_adhesive', { size: 60 }, { class: cls, place }, null).value;
    expect([on('C1', 'floor'), on('C2TE', 'floor'), on('C2TE', 'heated'), on('C2TE S1', 'outdoor')]).toEqual(['Too Weak', 'Suits the Job', 'Too Weak', 'Suits the Job']);
  });
  it('never shows an example wear layer as the product\'s own', () => {
    const out = runLabModel('vinyl_layers', { wear: 0.3, traffic: 2, thickness: 4 }, {}, { thickness: 5 });
    expect(row(out, /^Wear/)).toMatchObject({ value: '—', source: 'not_stated' });
    expect(row(out, /^Total/)).toMatchObject({ value: '5.0 mm', source: 'manufacturer' });
    expect(out.label).toMatch(/^Example: /);
  });
  it('sizes a sauna heater as Harvia does', () => {
    expect(runLabModel('sauna', { volume: 8, glass: 2 }, {}, null).value).toBe('10.4 kW');
  });
  it('takes one number, never a range or a list', () => {
    expect(['1840 W', '0,035', '≤ 0.5', '3-5', '4.5/3', '', null, ['1']].map(plainNumber)).toEqual([1840, 0.035, 0.5, null, null, null, null, null]);
  });
});
