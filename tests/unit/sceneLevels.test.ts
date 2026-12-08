import { describe, expect, it } from 'vitest';

import { DEFAULT_SLAB_MM, levelSummaries, nextLevelAbove, resolveLevels, slabUnder, type PlanLevel } from '@/lib/scene/levels';
import { fromStairLocal, riserCount, stairHeightAt, stairLayout, stairReport, toStairLocal } from '@/lib/scene/stairs';
import { STAIR_SHAPES } from '@/lib/scene/sceneReadSchema';

const row = (level_index: number, elevation_mm: number, height_mm = 2700): PlanLevel => ({ id: `l${level_index}`, level_index, name: `L${level_index}`, elevation_mm, height_mm });

describe('scene levels', () => {
  it('a scene with no stored level is one ground floor at 0', () => {
    expect(resolveLevels([], [0, 0], 2600)).toEqual([{ id: null, level_index: 0, name: 'Ground Floor', elevation_mm: 0, height_mm: 2600 }]);
  });

  it('an index used without a row stacks on the one below, slab included', () => {
    const levels = resolveLevels([row(0, 0, 2800)], [1, 2], 2700);
    expect(levels.map((l) => l.elevation_mm)).toEqual([0, 2800 + DEFAULT_SLAB_MM, 2800 + DEFAULT_SLAB_MM + 2700 + DEFAULT_SLAB_MM]);
    expect(levels[1].name).toBe('First Floor');
  });

  it('a basement sits under the ground floor', () => {
    const [basement] = resolveLevels([], [-1], 2700);
    expect(basement.elevation_mm).toBe(-(2700 + DEFAULT_SLAB_MM));
    expect(basement.name).toBe('Basement');
  });

  it('a new storey goes on top of the highest', () => {
    const next = nextLevelAbove([row(0, 0, 3000), row(1, 3300, 2600)], 2700);
    expect(next).toEqual({ level_index: 2, name: 'Second Floor', elevation_mm: 3300 + 2600 + DEFAULT_SLAB_MM, height_mm: 2600 });
  });

  it('the slab is the gap between a ceiling and the floor above', () => {
    const levels = [row(0, 0, 3000), row(1, 3300)];
    expect(slabUnder(levels, 1)).toBe(300);
    expect(slabUnder(levels, 0)).toBeNull();
  });

  it('a space open to below is not floor area on its own storey', () => {
    const sq = (s: number): Array<[number, number]> => [[0, 0], [s, 0], [s, s], [0, s]];
    const [ground, first] = levelSummaries([row(0, 0), row(1, 2950)], [
      { outline: sq(4000), level_index: 0, height_mm: 5650 },
      { outline: sq(3000), level_index: 1, height_mm: null },
      { outline: sq(2000), level_index: 1, floor_void: true, height_mm: null },
    ]);
    expect(ground.areaM2).toBeCloseTo(16);
    expect(ground.ceilingM).toBeCloseTo(5.65);
    expect(first.areaM2).toBeCloseTo(9);
    expect(first.openToBelowM2).toBeCloseTo(4);
    expect(first.spaces).toBe(1);
  });
});

describe('stairs', () => {
  it('no riser is taller than a home stair allows', () => {
    for (const rise of [2400, 2950, 3200, 4100]) expect(rise / riserCount(rise)).toBeLessThanOrEqual(190);
  });

  it.each(STAIR_SHAPES)('a %s stair climbs the whole rise from foot to top', (shape) => {
    const l = stairLayout(shape, 900, 250, 2950);
    const foot = l.path[0];
    const top = l.path[l.path.length - 1];
    expect(stairHeightAt(l, foot.x, foot.z)?.h).toBeCloseTo(0);
    expect(stairHeightAt(l, top.x, top.z)?.h).toBeCloseTo(2950);
    const treads = l.blocks.filter((b) => b.kind === 'tread' || b.kind === 'landing');
    expect(Math.max(...treads.map((b) => b.y1))).toBeCloseTo(2950);
    for (const b of l.blocks) {
      expect(Math.abs(b.cx)).toBeLessThanOrEqual(l.footprint.w / 2 + 1);
      expect(Math.abs(b.cz)).toBeLessThanOrEqual(l.footprint.d / 2 + 1);
    }
  });

  it('a straight stair is one going per riser long', () => {
    const l = stairLayout('straight', 1000, 260, 2850);
    expect(l.footprint).toEqual({ w: 1000, d: l.risers * 260 });
  });

  it('a point beside the stair is not on it', () => {
    const l = stairLayout('straight', 900, 250, 2800);
    expect(stairHeightAt(l, 900, 0)).toBeNull();
  });

  it('plan and stair frames round-trip at any rotation', () => {
    const o = { x_mm: 1200, y_mm: -400, rotation_deg: 37 };
    const [lx, lz] = toStairLocal(2500, 900, o);
    const [x, y] = fromStairLocal(lx, lz, o);
    expect(x).toBeCloseTo(2500);
    expect(y).toBeCloseTo(900);
  });

  it('a short going is reported steep', () => {
    expect(stairReport(stairLayout('straight', 900, 200, 2800)).steep).toBe(true);
    expect(stairReport(stairLayout('straight', 900, 260, 2800)).steep).toBe(false);
  });
});
