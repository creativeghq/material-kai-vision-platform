/** The public tools and the zones editor: no leaked margin, no short order, no reference left behind. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { foldItemPricingForAnon, foldOverheadsForAnon, overheadIds } from '../../supabase/functions/_shared/blueprint/anon-pricing';
import { matchByLabel } from '../../supabase/functions/_shared/blueprint/compute';
import { seedPlanItems, subtotalOf } from '../../src/utils/blueprintCompute';
import {
  changeGlobalType, keyify, removeModule, removeZone, renameAnswer, renameGlobal, renameModule, renameOptionValue,
  renameZone, setRateSource, uniqueKey,
} from '../../src/components/features/blueprint/compositionSchemaEdits';
import { buildTileFloorPlan, DEFAULT_TILE_FLOOR } from '../../src/lib/installation/tileFloorTemplate';
import { computeCoverage, normalizeFormat, PATTERNS } from '../../src/lib/surfaceRenderer';
import { computeHeatPumpSizing } from '../../src/lib/calculators/heatPumpSizing';
import { stockStatus } from '../../src/pages/Tools/stockStatus';
import { liftAnonItems, type ZoneDef } from '../../src/utils/blueprintComposition';
import { blankComments } from '../helpers/stripComments';

const read = (p: string) => blankComments(readFileSync(join(__dirname, '..', '..', p), 'utf8'));

const sec = (id: string, label: string, sort_order: number) => ({ id, kind: 'section', label, sort_order, parent_id: null });
const task = (id: string, parent_id: string, p: Record<string, unknown>) => ({
  id, parent_id, kind: 'task', label: id, sort_order: 0, unit: 'job', line_kind: 'labor', default_quantity: 1, margin_pct: 0,
  is_allowance: false, default_selected: true, ...p,
});
const lump = (amount: number, p = {}) => ({ is_allowance: true, allowance_amount: amount, ...p });
const home = [
  sec('s1', 'General works', 0), task('contingency', 's1', lump(0)),
  sec('s2', 'Tiling', 1), task('tiles', 's2', { labor_rate: 33.33, default_quantity: 7 }),
  sec('s3', 'Waterproofing', 2), task('waterproofing', 's3', lump(800, { line_kind: 'both' })),
  sec('s4', 'Lighting', 3), task('lamps', 's4', lump(250, { line_kind: 'materials' })), task('fit', 's4', { labor_rate: 40 }),
  sec('s5', 'Supervision', 4), task('Site supervision', 's5', lump(500.1)),
  sec('s6', 'Profit', 5), task('Profit margin', 's6', lump(2000.2)),
  sec('s7', 'Commission', 6), task('Commission fee', 's7', lump(900, { default_selected: false })),
];
const total = (rows: unknown[]) => subtotalOf(seedPlanItems(liftAnonItems(rows as never) as never, {}));

describe('what a visitor is sent', () => {
  it('folds the overheads into one line and keeps the total to the cent', () => {
    const sent = foldOverheadsForAnon(home).map(foldItemPricingForAnon);
    expect(JSON.stringify(sent.map(({ id: _id, parent_id: _p, ...rest }) => rest))).not.toMatch(/profit|commission|supervision|contingency|2000/i);
    expect(sent.filter((i) => i.label === 'Project Management and Other Costs')).toHaveLength(1);
    expect(total(sent)).toBe(total(home.map(foldItemPricingForAnon)));
    expect(total(sent)).toBe(3823.61);
  });

  it('leaves work, and a blueprint with no overheads, alone', () => {
    expect([...overheadIds(home)]).toEqual(['contingency', 'Site supervision', 'Profit margin', 'Commission fee']);
    const work = home.slice(2, 9);
    expect(foldOverheadsForAnon(work)).toBe(work);
  });

  it('folds before pricing on every anonymous surface, and limits the read first', () => {
    const src = read('supabase/functions/public-project-plan/index.ts');
    expect(src).toMatch(/foldOverheadsForAnon\([^\n]*\)\.map\(foldItemPricingForAnon\)/);
    expect(read('supabase/functions/products-3d-api/index.ts')).toMatch(/foldOverheadsForAnon\([^\n]*\)\.map\(foldItemPricingForAnon\)/);
    expect(read('supabase/functions/_shared/tools/calculator-tools.ts')).toMatch(/const rows = foldOverheadsForAnon\(/);
    const starters = src.slice(src.indexOf("action === 'starters'"));
    expect(starters.indexOf('startersAllowed(')).toBeGreaterThan(0);
    expect(starters.indexOf('startersAllowed(')).toBeLessThan(starters.indexOf(".from('blueprints')"));
    expect(read('src/pages/Tools/ProjectPlanPage.tsx')).toMatch(/<SectionLibraryPicker[^>]*sections=\{library\}/);
  });

  it('matches a Greek choice by its own name', () => {
    const options = [{ label: 'Μελαμίνη' }, { label: 'Λάκα ματ' }];
    expect(matchByLabel(options, 'ΛΑΚΑ')?.label).toBe('Λάκα ματ');
    expect(matchByLabel(options, 'γρανίτης')).toBeNull();
    expect(matchByLabel([{ label: '—' }], 'λάκα')).toBeNull();
  });
});

const schema = [
  {
    key: 'tall', label: 'Tall', kind: 'units',
    globals: [{ key: 'height', label: 'H', type: 'number', default: 210 }, { key: 'a', label: 'A', type: 'option', is_rate_source: true }, { key: 'b', label: 'B', type: 'option' }],
    modules: [{ key: 'oven', label: 'Oven', default_width_cm: 60, price_mode: 'per_m', options: [{ key: 'run', label: 'R', default: 'blum', choices: [{ value: 'blum', label: 'Blum' }] }] }],
    default_modules: [{ type: 'oven', options: { run: 'blum' } }],
  },
  { key: 'top', label: 'Top', kind: 'surface', length_from: 'tall', globals: [], modules: [] },
  {
    key: 'apps', label: 'Apps', kind: 'appliances', modules: [],
    globals: [{ key: 'energy', label: 'E', type: 'choice', multi: true, default: ['gas'], choices: [{ value: 'gas', label: 'Gas' }] }],
    appliances: [{ key: 'hob', label: 'Hob', energy: 'gas', placements: [{ value: 'p1', label: 'In', housing: { zone: 'tall', module: 'oven' } }] }],
  },
] as ZoneDef[];

describe('zones editor', () => {
  it('carries every reference along with a rename', () => {
    const z = renameZone(schema, 0, 'high');
    expect(z[1].length_from).toBe('high');
    expect(z[2].appliances![0].placements![0].housing).toEqual({ zone: 'high', module: 'oven' });
    const m = renameModule(schema, 0, 0, 'oven_unit');
    expect(m[0].default_modules![0].type).toBe('oven_unit');
    expect(m[2].appliances![0].placements![0].housing!.module).toBe('oven_unit');
    expect(renameGlobal(schema[0], 0, 'door_h').door_height_global).toBe('door_h');
    const e = renameAnswer(schema[2], 0, 0, 'natural_gas');
    expect([e.globals[0].default, e.appliances![0].energy]).toEqual([['natural_gas'], 'natural_gas']);
    const o = renameOptionValue(schema[0], 0, 0, 0, 'hettich');
    expect([o.modules[0].options![0].default, o.default_modules![0].options]).toEqual(['hettich', { run: 'hettich' }]);
  });

  it('leaves no dangling reference after a removal', () => {
    const z = removeZone(schema, 0);
    expect(z[0].length_from).toBeUndefined();
    expect(z[1].appliances![0].placements![0].housing).toBeUndefined();
    expect(removeModule(schema, 0, 0)[0].default_modules).toEqual([]);
  });

  it('never reuses a key, reads Greek, and keeps one rate source', () => {
    expect(uniqueKey('m_', ['m_1', 'm_3'])).toBe('m_4');
    expect(keyify('Νησίδα')).toMatch(/^[a-z]+$/);
    expect(keyify('2 doors')).toBe('_2_doors');
    expect(setRateSource(schema[0], 2, true).globals.map((g) => !!g.is_rate_source)).toEqual([false, false, true]);
    expect(changeGlobalType(schema[0], 1, 'number').globals[1]).toEqual({ key: 'a', label: 'A', type: 'number', default: 0 });
  });
});

describe('tile order', () => {
  it('orders at least every piece the drawing lays', () => {
    for (const pattern of PATTERNS) {
      for (const [l, w] of [[600, 600], [600, 300], [1200, 200], [2400, 1200]]) {
        for (const rotationDeg of [0, 45]) {
          const plan = buildTileFloorPlan({ ...DEFAULT_TILE_FLOOR, areaWidthM: 3.2, areaDepthM: 2.1, tileLengthMm: l, tileWidthMm: w, pattern, rotationDeg });
          if (plan.issues.some((i) => i.level === 'error')) continue;
          const c = computeCoverage({
            surfaceWidthCm: 320, surfaceDepthCm: 210, format: normalizeFormat(w / 10, l / 10), formatAssumed: false,
            groutCm: plan.params.jointMm / 10, pattern, rotationDeg, laidPieces: plan.quantities.pieces, wastagePercent: 0, m2PerBox: null,
          });
          expect(c.piecesGross!, `${pattern} ${l}x${w} ${rotationDeg}`).toBeGreaterThanOrEqual(plan.quantities.pieces);
          expect(c.piecesGross! * l * w).toBeGreaterThanOrEqual(3200 * 2100);
        }
      }
    }
    expect(read('src/pages/Tools/TileInstallationPage.tsx')).toMatch(/laidPieces: q\.pieces/);
    expect(read('src/components/features/installation/TileInstallStudioDialog.tsx')).toMatch(/laidPieces: plan\.quantities\.pieces/);
  });
});

describe('heat pump and scans', () => {
  const base = { floorAreaM2: 100, insulationLevel: 'medium', emitter: 'underfloor' } as const;
  it('refuses a design temperature that is not a winter one', () => {
    expect(computeHeatPumpSizing({ ...base, designOutdoorTempC: -2 }).spaceHeatingKW).toBe(7);
    expect(computeHeatPumpSizing({ ...base, climateZone: 'D' }).assumptions.zoneFactor).toBe(1.15);
    for (const t of [25, -60, NaN]) expect(() => computeHeatPumpSizing({ ...base, designOutdoorTempC: t })).toThrow(RangeError);
    expect(read('supabase/functions/_shared/tools/calculator-tools.ts')).toMatch(/design_outdoor_temp_c: z\.number\(\)\.min\(-30\)\.max\(10\)/);
  });

  it('never calls an unavailable product in stock', () => {
    for (const s of ['unavailable', 'out_of_stock', 'OutOfStock', 'Not available', 'Μη διαθέσιμο', 'Εκτός αποθέματος', 'Εξαντλήθηκε']) expect(stockStatus(s), s).toBe('out');
    for (const s of ['in_stock', 'InStock', 'In stock', 'Available', 'Διαθέσιμο']) expect(stockStatus(s), s).toBe('in');
    for (const s of [null, 'unknown', 'limited']) expect(stockStatus(s)).toBeNull();
  });

  it('says so when a scan found nothing', () => {
    const src = read('src/pages/Tools/toolsShared.tsx');
    expect(src.match(/data\.results\.length === 0/g)).toHaveLength(2);
    expect(src).not.toMatch(/\{data\.stats\.count\} retailer/);
  });
});
