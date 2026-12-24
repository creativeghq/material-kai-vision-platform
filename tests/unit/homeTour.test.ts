import { describe, expect, it } from 'vitest';
import { TOUR_START, atStart, boxOf, endOn, hasFronts, poseToFit, standIn, tourStep, wallBehind, type TourHome, type TourObject } from '../../src/lib/scene/homeTour';
import { planFrame, type PlanRoom, type PlanWall } from '../../src/lib/scene/sceneGeometry';
import { blankedSource } from '../helpers/sourceIndex';

const square = (id: string, x: number, extra: Partial<PlanRoom> = {}) => ({ id, name: id, outline: [[x, 0], [x + 4000, 0], [x + 4000, 4000], [x, 4000]], ...extra }) as PlanRoom;
const rooms = [square('garden', 0, { outdoor_kind: 'lawn' } as Partial<PlanRoom>), square('kitchen', 4000), square('bed', 8000)];
const frame = planFrame({ minX: 0, minY: 0, maxX: 12000, maxY: 4000 });
const camera = { position: [4, 1.5, 0], target: [5, 1, 0], fov: 60 } as TourHome['views'][number]['camera'];
const home: TourHome = { rooms, frame, views: [{ id: 'v', name: 'Bed', caption: null, sort_order: 0, camera }] };
const thing = (o: Partial<TourObject>): TourObject => ({ kind: 'sofa', room_id: 'bed', x_mm: 10000, y_mm: 2000, width_mm: 1000, depth_mm: 1000, height_mm: 800, ...o });

describe('moving through the tour', () => {
  it('a room opens in the mode already chosen', () => {
    for (const mode of ['home', 'walk', 'plan'] as const) expect(tourStep({ mode, place: { kind: 'home' } }, { type: 'room', id: 'bed' }, home)).toEqual({ mode, place: { kind: 'room', id: 'bed' } });
  });
  it('walking from the overview starts indoors, and from a saved view in the room it was taken in', () => {
    expect(tourStep(TOUR_START, { type: 'mode', mode: 'walk' }, home).place).toEqual({ kind: 'room', id: 'kitchen' });
    const view = tourStep({ mode: 'plan', place: { kind: 'home' } }, { type: 'view', id: 'v' }, home);
    expect(view).toEqual({ mode: 'home', place: { kind: 'view', id: 'v' } });
    expect(tourStep(view, { type: 'mode', mode: 'walk' }, home).place).toEqual({ kind: 'room', id: 'bed' });
  });
  it('a home with no rooms cannot be walked, and Whole Home leaves walking', () => {
    expect(tourStep(TOUR_START, { type: 'mode', mode: 'walk' }, { ...home, rooms: [] })).toBe(TOUR_START);
    expect(atStart(tourStep({ mode: 'walk', place: { kind: 'room', id: 'bed' } }, { type: 'home' }, home))).toBe(true);
  });
});

describe('the overview camera', () => {
  it.each([[1.6], [0.46]])('holds every corner of the home on a screen of aspect %s', (aspect) => {
    const box = boxOf(rooms.map((r) => r.outline), frame, 0, 2.7);
    const p = poseToFit(box, aspect, endOn(box, aspect));
    const f = p.target.map((v, i) => v - p.position[i]); const fl = Math.hypot(...f); const fwd = f.map((v) => v / fl);
    const rl = Math.hypot(fwd[0], fwd[2]); const right = [-fwd[2] / rl, 0, fwd[0] / rl];
    const up = [right[1] * fwd[2] - right[2] * fwd[1], right[2] * fwd[0] - right[0] * fwd[2], right[0] * fwd[1] - right[1] * fwd[0]];
    const tan = Math.tan((p.fov * Math.PI) / 360);
    const dot = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i], 0);
    for (const x of [box.min[0], box.max[0]]) for (const y of [box.min[1], box.max[1]]) for (const z of [box.min[2], box.max[2]]) {
      const d = [x - p.position[0], y - p.position[1], z - p.position[2]]; const depth = dot(d, fwd);
      expect(Math.abs(dot(d, right)) / (depth * tan * aspect)).toBeLessThanOrEqual(0.721);
      expect(Math.abs(dot(d, up)) / (depth * tan)).toBeLessThanOrEqual(0.681);
    }
  });
});

describe('what the home offers', () => {
  it('starts a walk at the finished picture, else facing the furniture', () => {
    expect(standIn(rooms[2], [], frame, camera)).toEqual({ start: [4, 0], facing: [5, 0] });
    const s = standIn(rooms[2], [thing({ x_mm: 11300, y_mm: 3300 })], frame);
    expect(s.start[0]).toBeLessThan(s.facing[0]);
    expect(s.start[1]).toBeLessThan(s.facing[1]);
  });
  it('offers the cabinets only where a drawn front can open', () => {
    expect(hasFronts([thing({ kind: 'kitchen_base' })])).toBe(true);
    for (const o of [thing({}), thing({ kind: 'sink' }), thing({ kind: 'island', model_url: 'a.glb' }), thing({ kind: 'island', removed_at: 'x' })]) expect(hasFronts([o])).toBe(false);
  });
  it('what hangs on a wall belongs to it; what stands beside it does not', () => {
    const wall = { id: 'w', x1_mm: 8000, y1_mm: 0, x2_mm: 12000, y2_mm: 0, thickness_mm: 200 } as PlanWall;
    expect(wallBehind(thing({ kind: 'artwork', y_mm: 115, depth_mm: 30, elevation_mm: 1200 }), [wall])).toBe('w');
    expect(wallBehind(thing({ y_mm: 600, depth_mm: 1000 }), [wall])).toBeNull();
    expect(wallBehind(thing({ kind: 'pendant', y_mm: 2000, elevation_mm: 1900 }), [wall])).toBeNull();
  });
  it('the public payload sends the saved views in order and nothing else about them', () => {
    expect(blankedSource('supabase/functions/_shared/scene-walkthrough.ts')).toMatch(/from\('floor_plan_views'\)\.select\('id, name, caption, sort_order, camera, panorama_path, panorama_sig'\)[^\n]*order\('sort_order'\)/);
  });
});
