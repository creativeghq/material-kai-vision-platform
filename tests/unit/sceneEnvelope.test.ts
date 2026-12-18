import { describe, expect, it } from 'vitest';
import { facadeAreaM2, outdoorAreas, plotAround, roofPlan, wallRunsOf, zoneBeside } from '@/lib/scene/envelope';
import { pickMaterial, type SceneMaterial } from '@/lib/scene/sceneMaterials';
import { levelSummaries } from '@/lib/scene/levels';

type Pt = [number, number];
const rect = (x0: number, y0: number, x1: number, y1: number): Pt[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const levels = [
  { level_index: 0, elevation_mm: 0, height_mm: 2700 },
  { level_index: 1, elevation_mm: 3000, height_mm: 2600 },
];
const ground = { id: 'g', outline: rect(0, 0, 10000, 8000), level_index: 0, height_mm: null };
const garage = { id: 'gar', outline: rect(10000, 0, 14000, 6000), level_index: 0, height_mm: null };
const upper = { id: 'u', outline: rect(0, 0, 10000, 8000), level_index: 1, height_mm: null };
const lawn = { id: 'l', outline: rect(0, 8000, 10000, 12000), level_index: 0, height_mm: null, outdoor_kind: 'lawn' };
const wall = (id: string, x1: number, y1: number, x2: number, y2: number, extra: Record<string, unknown> = {}) => ({ id, x1_mm: x1, y1_mm: y1, x2_mm: x2, y2_mm: y2, thickness_mm: 200, height_mm: null, level_index: 0, ...extra });
const roof = (level_index: number, shape: string, extra: Record<string, unknown> = {}) => ({ level_index, shape, pitch_deg: 30, overhang_mm: 400, ridge_axis: null, parapet_mm: 0, outline: null, ...extra });

describe('roof plan', () => {
  it('covers only what has no storey above it', () => {
    const plan = roofPlan(roof(0, 'flat'), levels, [ground, garage, upper]);
    expect(plan?.covers).toEqual([garage.outline]);
    expect(plan?.planAreaM2).toBeCloseTo(24);
    expect(plan?.baseMm).toBe(2700);
  });

  it('a gable is measured on its overhang and its slope', () => {
    const plan = roofPlan(roof(1, 'gable'), levels, [ground, upper])!;
    expect(plan.axis).toBe('x');
    expect(plan.baseMm).toBe(5600);
    expect(plan.planAreaM2).toBeCloseTo((10.8 * 8.8));
    expect(plan.slopeAreaM2).toBeCloseTo(plan.planAreaM2 / Math.cos(Math.PI / 6));
    expect(plan.riseMm).toBeCloseTo(4400 * Math.tan(Math.PI / 6));
  });

  it('a mono-pitch rises over the whole span, a flat roof never overhangs', () => {
    expect(roofPlan(roof(1, 'shed'), levels, [upper])!.riseMm).toBeCloseTo(8800 * Math.tan(Math.PI / 6));
    const flat = roofPlan(roof(1, 'flat', { parapet_mm: 600 }), levels, [upper])!;
    expect(flat.rect).toEqual({ x0: 0, y0: 0, x1: 10000, y1: 8000 });
    expect(flat.parapetMm).toBe(600);
  });

  it('a garden zone is never roofed', () => {
    expect(roofPlan(roof(0, 'gable'), levels, [lawn])).toBeNull();
  });
});

describe('outside walls', () => {
  it('a wall onto the garden is a facade; a fence has no sides', () => {
    expect(wallRunsOf(wall('s', 0, 8000, 10000, 8000), [ground, lawn])).toEqual([{ from: 0, to: 10000, plus: null, minus: 'g', exterior: 'plus' }]);
    expect(wallRunsOf(wall('f', 0, 12000, 10000, 12000, { wall_kind: 'fence' }), [ground, lawn])).toEqual([{ from: 0, to: 10000, plus: null, minus: null, exterior: null }]);
  });

  it('a wall running past a crossing wall shows each room its own stretch, and the crossing wall leaves no gap', () => {
    const inner = (id: string, x0: number, x1: number) => ({ id, outline: rect(x0, 100, x1, 4000), level_index: 0, height_mm: null });
    const rooms = [inner('a', 100, 5900), inner('b', 6100, 9900)];
    const runs = wallRunsOf(wall('n', 0, 0, 10000, 0), rooms);
    expect(runs.map((r) => [r.from, r.to, r.plus, r.exterior])).toEqual([[0, 6000, 'a', 'minus'], [6000, 10000, 'b', 'minus']]);
    const long = wallRunsOf(wall('n', 0, 0, 14000, 0), rooms);
    expect(long.map((r) => [r.plus, Math.round(r.to)])).toEqual([['a', 6000], ['b', 9900], [null, 14000]]);
  });

  it('the facade is measured net of its openings', () => {
    const m2 = facadeAreaM2([wall('s', 0, 8000, 10000, 8000)], [{ wall_id: 's', offset_mm: 2000, width_mm: 1000, sill_mm: 0, head_mm: 2100 }], [ground], levels);
    expect(m2).toBeCloseTo(10 * 2.7 - 2.1);
  });
});

describe('garden', () => {
  it('zones sum by kind and stay out of the interior area', () => {
    expect(outdoorAreas([ground, lawn])).toEqual([{ kind: 'lawn', areaM2: 40, zones: 1 }]);
    const [g] = levelSummaries([{ id: null, level_index: 0, name: 'Ground Floor', elevation_mm: 0, height_mm: 2700 }], [ground, lawn]);
    expect(g.areaM2).toBeCloseTo(80);
    expect(g.outdoorM2).toBeCloseTo(40);
  });

  it('a zone runs along the side asked for, and the plot clears the house', () => {
    expect(zoneBeside([ground], [], 'front', 3000)).toEqual(rect(0, 8000, 10000, 11000));
    expect(zoneBeside([ground], [], 'left', 2000)).toEqual(rect(-2000, 0, 0, 8000));
    expect(plotAround([ground, lawn], [], 5000)).toEqual(rect(-5000, -5000, 15000, 13000));
    expect(zoneBeside([lawn], [], 'front', 3000)).toBeNull();
  });
});

describe('library materials', () => {
  const mat = (key: string, roles: string[], words: string[] = []): SceneMaterial => ({
    key, label: key, kind: 'stone', roles, words, albedoUrl: '', normalUrl: '', roughnessUrl: '', tileM: 1, mean: [0.5, 0.5, 0.5], tintOnly: false, normalScale: 1, roughnessFactor: 1, priority: 1,
  });
  const library = [mat('facade_stone', ['surface:facade'], ['stone']), mat('marble', ['surface:floor'], ['marble'])];

  it('an outside material never answers an indoor want, however its words match', () => {
    expect(pickMaterial(library, { role: 'surface:floor', text: 'Grey stone tile' })?.key).not.toBe('facade_stone');
    expect(pickMaterial(library, { role: 'surface:wall', text: 'Grey stone tile' })).toBeNull();
    expect(pickMaterial(library, { role: 'surface:facade', text: 'Grey stone cladding' })?.key).toBe('facade_stone');
  });
});
