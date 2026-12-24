import { describe, expect, it } from 'vitest';

import { TRIM, trimFaces, wallTrim, worktopPlates, type TrimBox } from '../../src/lib/scene/archTrim';
import { roundedBoxGeometry } from '../../src/lib/scene/partGeometry';
import { SKY_CLAMP, SKY_UPPER_MEAN, tameSky } from '../../src/lib/scene/photoFinish';
import type { PlanOpening, PlanWall } from '../../src/lib/scene/sceneGeometry';

const frame = { cx: 0, cy: 0 };
const wall: PlanWall = { id: 'w', x1_mm: 0, y1_mm: 0, x2_mm: 5000, y2_mm: 0, thickness_mm: 100, height_mm: 2700 };
const door: PlanOpening = { id: 'd', wall_id: 'w', kind: 'door', offset_mm: 1000, width_mm: 800, sill_mm: 0, head_mm: 2100 };
const window_: PlanOpening = { id: 'k', wall_id: 'w', kind: 'window', offset_mm: 3000, width_mm: 1200, sill_mm: 900, head_mm: 2100 };
const run = { from: 0, to: 5000 };
const both = [{ side: 1 as const, sockets: true }, { side: -1 as const, sockets: true }];

const of = (boxes: TrimBox[], kind: TrimBox['kind']) => boxes.filter((b) => b.kind === kind);
const alongMm = (b: TrimBox) => [Math.round((b.center[0] - b.size[0] / 2) * 1000), Math.round((b.center[0] + b.size[0] / 2) * 1000)];

describe('trim is derived from the walls and openings', () => {
  const boxes = wallTrim(wall, [door, window_], frame, 2700, run, both);

  it('runs skirting along each room face and stops it at the door, not at the window', () => {
    const sk = of(boxes, 'skirting');
    expect(sk).toHaveLength(4);
    expect(sk.filter((b) => b.center[2] > 0).map(alongMm)).toEqual([[0, 1000], [1800, 5000]]);
    for (const b of sk) {
      expect(b.size[1]).toBeCloseTo(TRIM.skirting.height_mm / 1000);
      expect(Math.abs(b.center[2]) - b.size[2] / 2).toBeCloseTo(0.05);
    }
  });

  it('cases the door with two legs and a head on both faces, standing proud of the skirting', () => {
    const ar = of(boxes, 'architrave');
    expect(ar).toHaveLength(6);
    expect(TRIM.architrave.depth_mm).toBeGreaterThan(TRIM.skirting.depth_mm);
    const legs = ar.filter((b) => b.center[2] > 0 && b.size[1] > 2);
    expect(legs.map(alongMm)).toEqual([[940, 1010], [1790, 1860]]);
  });

  it('puts a window board under the window, inside only', () => {
    const inside = wallTrim(wall, [window_], frame, 2700, run, [{ side: -1, sockets: false }]);
    const [board] = of(inside, 'board');
    expect(alongMm(board)).toEqual([2960, 4240]);
    expect(board.center[2]).toBeLessThan(0);
    expect(board.center[1] - board.size[1] / 2).toBeCloseTo(0.9);
  });

  it('puts a switch on the latch side of the door at switch height, on each face', () => {
    const plates = of(boxes, 'plate').filter((b) => Math.abs(b.center[1] - TRIM.switch.height_mm / 1000) < 1e-6);
    expect(plates).toHaveLength(2);
    expect(plates.every((b) => b.center[0] > 1.8 + 0.06)).toBe(true);
  });

  it('falls back to the hinge side when the latch side has no wall', () => {
    const tight: PlanOpening = { ...door, offset_mm: 4100 };
    const plates = of(wallTrim(wall, [tight], frame, 2700, run, [{ side: 1, sockets: false }]), 'plate');
    expect(plates).toHaveLength(1);
    expect(plates[0].center[0]).toBeLessThan(4.1);
  });

  it('puts a floor socket on long runs only, and none where the face says no', () => {
    const low = (bs: TrimBox[]) => of(bs, 'plate').filter((b) => Math.abs(b.center[1] - TRIM.socket.height_mm / 1000) < 1e-6);
    expect(low(boxes)).toHaveLength(2);
    expect(low(wallTrim(wall, [door, window_], frame, 2700, run, [{ side: 1, sockets: false }]))).toHaveLength(0);
    const short: PlanWall = { ...wall, x2_mm: 1400 };
    expect(low(wallTrim(short, [], frame, 2700, { from: 0, to: 1400 }, both))).toHaveLength(0);
  });

  it('gives every plate an insert, and keeps boxes inside the run', () => {
    expect(of(boxes, 'insert')).toHaveLength(of(boxes, 'plate').length);
    for (const b of boxes) {
      const [a0, a1] = alongMm(b);
      expect(a0).toBeGreaterThanOrEqual(run.from - TRIM.architrave.width_mm);
      expect(a1).toBeLessThanOrEqual(run.to);
    }
  });

  it('follows a wall that is turned', () => {
    const turned: PlanWall = { ...wall, x2_mm: 0, y2_mm: 5000 };
    const sk = of(wallTrim(turned, [], frame, 2700, run, [{ side: 1, sockets: false }]), 'skirting');
    expect(sk).toHaveLength(1);
    expect(sk[0].center[0]).toBeCloseTo(-0.057);
    expect(sk[0].center[2]).toBeCloseTo(2.5);
    expect(sk[0].rotationY).toBeCloseTo(-Math.PI / 2);
  });
});

describe('trim faces', () => {
  it('never trims the facade, and leaves sockets out of a wet room', () => {
    expect(trimFaces({ plus: 'a', minus: 'b', exterior: null }, new Set(['b']))).toEqual([{ side: 1, sockets: true }, { side: -1, sockets: false }]);
    expect(trimFaces({ plus: 'a', minus: null, exterior: 'minus' }, new Set())).toEqual([{ side: 1, sockets: true }]);
    expect(trimFaces({ plus: 'a', minus: null, exterior: 'plus' }, new Set())).toEqual([]);
  });
});

describe('worktop sockets come from the run electrical drawing', () => {
  it('draws the sockets above the worktop of a base run, on its back', () => {
    const plates = worktopPlates('kitchen_base', 2400, 600, 900, null).filter((b) => b.kind === 'plate');
    expect(plates.length).toBeGreaterThan(0);
    for (const p of plates) {
      expect(p.center[1]).toBeGreaterThan(0.9);
      expect(p.center[2]).toBeLessThan(-0.29);
    }
  });

  it('draws none for a wall run or a tall run', () => {
    expect(worktopPlates('kitchen_wall', 2400, 350, 700, null)).toEqual([]);
    expect(worktopPlates('kitchen_tall', 600, 600, 2200, null)).toEqual([]);
  });
});

describe('rounded boxes', () => {
  it('keep their size and stay closed', () => {
    const g = roundedBoxGeometry([0.07, 2.1, 0.018], 0.004, 2);
    g.computeBoundingBox();
    const s = g.boundingBox!.max.clone().sub(g.boundingBox!.min);
    expect(s.x).toBeCloseTo(0.07, 5);
    expect(s.y).toBeCloseTo(2.1, 5);
    expect(s.z).toBeCloseTo(0.018, 5);
    expect(g.index!.count / 3).toBe(6 * 5 * 5 * 2);
  });
});

describe('the daylight sky', () => {
  const sky = (w: number, h: number, sun: number) => {
    const d = new Float32Array(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const v = y < h / 2 ? 2 : 0.5;
      d[i] = v; d[i + 1] = v; d[i + 2] = v; d[i + 3] = 1;
    }
    d.set([sun, sun, sun], (2 * w + 3) * 4);
    return d;
  };

  it('loses its sun and lands at the sky brightness the gradient had', () => {
    const d = sky(64, 32, 5000);
    tameSky(d, 64, 32);
    const top = d[0];
    expect(top).toBeCloseTo(SKY_UPPER_MEAN, 2);
    expect(d[(2 * 64 + 3) * 4]).toBeLessThanOrEqual(top * SKY_CLAMP + 1e-6);
  });
});
