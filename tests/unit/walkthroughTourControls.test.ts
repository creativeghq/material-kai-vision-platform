import { describe, expect, it } from 'vitest';

import { TOUR_SHORTCUTS, tourKey, typingInto } from '../../src/lib/scene/tourShortcuts';
import { insetLevel, insetMarker } from '../../src/lib/scene/planInset';
import { galleryShots } from '../../src/lib/scene/clientGallery';
import { walkthroughStage, walkthroughStops, type Pose, type WalkRoom } from '../../src/lib/scene/walkthroughTimeline';
import { planFrame, type PlanRoom, type PlanWall } from '../../src/lib/scene/sceneGeometry';
import { blankedSource } from '../helpers/sourceIndex';

const key = (k: string, extra: Partial<KeyboardEvent> = {}) => ({ key: k, ctrlKey: false, metaKey: false, altKey: false, target: null, ...extra }) as KeyboardEvent;
const square = (id: string, x: number, level = 0) => ({ id, name: id, outline: [[x, 0], [x + 4000, 0], [x + 4000, 4000], [x, 4000]], height_mm: 2700, level_index: level }) as PlanRoom;
const rooms = [square('Kitchen', 0), square('Bedroom', 4000), square('Loft', 0, 1)];
const walls: PlanWall[] = [{ id: 'w', x1_mm: 0, y1_mm: 0, x2_mm: 8000, y2_mm: 0, thickness_mm: 100, height_mm: null, level_index: 0 }];
const levels = [{ id: null, level_index: 0, name: 'Ground Floor', elevation_mm: 0, height_mm: 2700 }, { id: null, level_index: 1, name: 'First Floor', elevation_mm: 3000, height_mm: 2700 }];
const frame = planFrame({ minX: 0, minY: 0, maxX: 8000, maxY: 4000 });

describe('tour shortcuts', () => {
  it('never fire while typing or as part of a browser chord', () => {
    expect(tourKey(key('p', { target: { tagName: 'INPUT' } as unknown as EventTarget }), false)).toBeNull();
    expect(tourKey(key('h', { target: { tagName: 'DIV', isContentEditable: true } as unknown as EventTarget }), false)).toBeNull();
    expect(tourKey(key('f', { ctrlKey: true }), false)).toBeNull();
    expect(typingInto({ tagName: 'BUTTON' } as unknown as EventTarget)).toBe(false);
  });
  it('leave moving and turning to the walk itself, and turn or zoom the model otherwise', () => {
    for (const k of ['w', 'a', 's', 'd', 'q', 'e', 'ArrowUp', 'ArrowLeft']) expect(tourKey(key(k), true), k).toBeNull();
    expect(tourKey(key('q'), false)).toEqual({ kind: 'turn', step: 1 });
    expect(tourKey(key('ArrowRight'), false)).toEqual({ kind: 'turn', step: -1 });
    expect(tourKey(key('ArrowUp'), false)).toEqual({ kind: 'zoom', step: 1 });
  });
  it('a digit goes to that room, in the order the rooms are listed', () => {
    expect(tourKey(key('3'), true)).toEqual({ kind: 'room', index: 2 });
    expect(tourKey(key('0'), true)).toBeNull();
  });
  it('every letter on the sheet does something, and none is listed twice', () => {
    const letters = TOUR_SHORTCUTS.flatMap((s) => s.keys).filter((k) => /^[A-Z?]$/.test(k) && !'WASD'.includes(k));
    for (const k of letters) expect(tourKey(key(k === '?' ? k : k.toLowerCase()), false), k).not.toBeNull();
    const labels = TOUR_SHORTCUTS.map((s) => s.label);
    expect(new Set(labels).size).toBe(labels.length);
  });
  it('the walk turns on Q and E, read in the same frame as the move keys', () => {
    const canvas = blankedSource('src/components/features/scenestudio/SceneCanvas.tsx');
    expect(canvas).toMatch(/\['w', 'a', 's', 'd', 'q', 'e',/);
    expect(canvas).toMatch(/facing\(\) \{ return camera\.getWorldDirection/);
  });
});

describe('the mini plan', () => {
  it('shows one storey, padded so the outer walls are not cut', () => {
    const g = insetLevel(rooms, walls, 0);
    expect(g.rooms.map((r) => r.id)).toEqual(['Kitchen', 'Bedroom']);
    expect(g.box.minX).toBeLessThan(0);
    expect(g.box.maxX).toBeGreaterThan(8000);
  });
  it('places the visitor in the room they stand in, on its storey, facing where the camera looks', () => {
    const m = insetMarker([2, 1.6, 0], [0, 1], rooms, levels, frame);
    expect(m.roomId).toBe('Bedroom');
    expect(m.level).toBe(0);
    expect(m.deg).toBeCloseTo(90);
    expect(insetMarker([-2, 4.6, 0], [1, 0], rooms, levels, frame)).toMatchObject({ roomId: 'Loft', level: 1, deg: 0 });
  });
  it('an overview camera above the home stands in no room, so the storey on show is left alone', () => {
    expect(insetMarker([0, 30, 0], [0, 1], rooms, levels, frame)).toMatchObject({ roomId: null, level: null });
  });
});

describe('the guided walk scrubber', () => {
  const pose: Pose = { position: [1, 1.5, 1], target: [0, 1, 0], fov: 55 };
  const room: WalkRoom = { centre: [0, 0], far: [2, 2], corners: [[-2, -2], [2, -2], [2, 2], [-2, 2]], shot: pose };
  const plan = { span: 6, walk: [room, room, room], names: ['Living Room', 'Kitchen', 'Kitchen'], finalPose: pose };
  it('has a stop for every room, in order, even two rooms of the same name', () => {
    const stops = walkthroughStops(plan);
    expect(stops.map((s) => s.label)).toEqual(['The plan', 'Your rooms, to scale', 'Living Room', 'Kitchen', 'Kitchen', 'The finished design']);
    expect(stops.every((s, i) => i === 0 || s.at > stops[i - 1].at)).toBe(true);
  });
  it('a stop lands on its own room, past the dip to black', () => {
    for (const s of walkthroughStops(plan)) {
      const st = walkthroughStage(s.to, plan);
      expect(st.caption).toBe(s.label);
      if (st.frame.room >= 0 && st.frame.room < plan.walk.length) expect(st.dip).toBeLessThan(0.5);
    }
  });
  it('drives the page scroll, so the scroll walk and the scrubber are one clock', () => {
    const page = blankedSource('src/components/features/scenestudio/ScrollWalkthrough.tsx');
    expect(page).toMatch(/window\.scrollTo\(\{ top: top \+ p \*/);
    expect(page).toMatch(/scrub\.current\?\.set\(p, st\.caption\)/);
  });
});

describe('the client gallery', () => {
  const at = (x: number): { position: number[] } => ({ position: [x, 1.5, 0] });
  it('pairs a render with a before only when it was made from the photo the design was read from', () => {
    const shots = galleryShots([
      { image_url: 'a', camera: at(-2), from_photo: true },
      { image_url: 'b', camera: at(2) },
      { image_url: 'a', camera: at(-2), from_photo: true },
    ], rooms, walls, levels, 'photo.jpg');
    expect(shots).toEqual([{ url: 'a', name: 'Kitchen', before: 'photo.jpg' }, { url: 'b', name: 'Bedroom', before: null }]);
  });
  it('never invents a before when the design was not read from a photo', () => {
    expect(galleryShots([{ image_url: 'a', camera: at(-2), from_photo: true }], rooms, walls, levels, null)[0].before).toBeNull();
  });
  it('the source photo is sent only to the client view, and only when the design was read from a photo', () => {
    const builder = blankedSource('supabase/functions/_shared/scene-walkthrough.ts');
    expect(builder).toMatch(/\.\.\.\(clientView \? \{[\s\S]{0,80}floor_plan_id: plan\.id,[\s\S]{0,40}source_photo_url: plan\.source_kind === 'photo' && plan\.source_storage_path/);
    expect(builder).toMatch(/from_photo: r\.camera\?\.from_photo === true/);
    expect(blankedSource('supabase/functions/real-estate-public/index.ts')).not.toMatch(/buildSceneWalkthrough\([^)]*, true\)/);
  });
  it('a save-view button appears only for someone the views table would let insert', () => {
    const page = blankedSource('src/components/features/scenestudio/ScrollWalkthrough.tsx');
    expect(page).toMatch(/supabase\.from\('floor_plans'\)\.select\('id'\)\.eq\('id', floorPlanId\)\.maybeSingle\(\)/);
    expect(page).toMatch(/sceneStudioService\.addView\(floorPlanId/);
  });
});
