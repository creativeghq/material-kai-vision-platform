import { KITCHEN_KINDS } from '@/lib/scene/kitchenComposition';
import { pointInPolygon, polygonCentroid, toPlan, toScene, type PlanFrame, type PlanRoom, type PlanWall } from '@/lib/scene/sceneGeometry';
import type { Pose } from '@/lib/scene/walkthroughTimeline';

export type TourMode = 'home' | 'walk' | 'plan';
export type TourPlace = { kind: 'home' } | { kind: 'room'; id: string } | { kind: 'view'; id: string };
export interface TourState { mode: TourMode; place: TourPlace }
export interface TourView { id: string; name: string; caption: string | null; sort_order: number; camera: Pose; panorama?: { url: string; sig: string } | null }

export type TourAction =
  | { type: 'mode'; mode: TourMode }
  | { type: 'room'; id: string }
  | { type: 'view'; id: string }
  | { type: 'home' };

export const TOUR_START: TourState = { mode: 'home', place: { kind: 'home' } };

export interface TourHome { rooms: PlanRoom[]; views: TourView[]; frame: PlanFrame }

export function roomOfView(view: TourView | undefined, { rooms, frame }: TourHome): string | undefined {
  if (!view) return undefined;
  const [x, y] = toPlan(view.camera.position[0], view.camera.position[2], frame);
  return rooms.find((r) => pointInPolygon(x, y, r.outline))?.id;
}

export function tourStep(state: TourState, action: TourAction, home: TourHome): TourState {
  if (action.type === 'home') return state.mode === 'plan' ? { mode: 'plan', place: { kind: 'home' } } : TOUR_START;
  if (action.type === 'room') return { mode: state.mode, place: { kind: 'room', id: action.id } };
  if (action.type === 'view') return { mode: 'home', place: { kind: 'view', id: action.id } };
  if (action.mode === state.mode) return state;
  const { place } = state;
  const here = place.kind === 'room' ? place.id : place.kind === 'view' ? roomOfView(home.views.find((v) => v.id === place.id), home) : undefined;
  const room = here ?? (action.mode === 'walk' ? (home.rooms.find((r) => !r.outdoor_kind) ?? home.rooms[0])?.id : undefined);
  if (action.mode === 'walk' && !room) return state;
  return { mode: action.mode, place: room ? { kind: 'room', id: room } : { kind: 'home' } };
}

export const atStart = (s: TourState) => s.mode === 'home' && s.place.kind === 'home';

type Vec = [number, number, number];
export interface Box { min: Vec; max: Vec }

export function boxOf(outlines: Array<Array<[number, number]>>, frame: PlanFrame, baseM: number, topM: number): Box {
  const pts = outlines.flat().map(([x, y]) => toScene(x, y, frame));
  const xs = pts.map((p) => p[0]); const zs = pts.map((p) => p[1]);
  return { min: [Math.min(...xs), baseM, Math.min(...zs)], max: [Math.max(...xs), topM, Math.max(...zs)] };
}

const FOV = 32;
const ELEVATION = (58 * Math.PI) / 180;

export const endOn = ({ min, max }: Box, aspect: number) => (max[0] - min[0] >= max[2] - min[2]) !== (aspect >= 1);

export function poseToFit({ min, max }: Box, aspect: number, fromEnd: boolean, fill = { w: 0.72, h: 0.68 }): Pose {
  const target: Vec = [(min[0] + max[0]) / 2, min[1] + (max[1] - min[1]) * 0.35, (min[2] + max[2]) / 2];
  const az = fromEnd ? Math.PI / 2 : 0;
  const [sa, ca, se, ce] = [Math.sin(az), Math.cos(az), Math.sin(ELEVATION), Math.cos(ELEVATION)];
  const tan = Math.tan((FOV * Math.PI) / 360);
  let distance = 1;
  for (const x of [min[0], max[0]]) for (const y of [min[1], max[1]]) for (const z of [min[2], max[2]]) {
    const [dx, dy, dz] = [x - target[0], y - target[1], z - target[2]];
    const along = dx * sa + dz * ca;
    const toward = along * ce + dy * se;
    const across = Math.abs(dx * ca - dz * sa);
    const up = Math.abs(dy * ce - along * se);
    distance = Math.max(distance, toward + across / (tan * aspect * fill.w), toward + up / (tan * fill.h));
  }
  return { position: [target[0] + distance * ce * sa, target[1] + distance * se, target[2] + distance * ce * ca], target, fov: FOV };
}

export interface TourObject { kind: string; room_id?: string | null; x_mm: number; y_mm: number; width_mm: number; depth_mm: number; height_mm: number; elevation_mm?: number; removed_at?: string | null; model_url?: string | null }
export interface Stand { start: [number, number]; facing: [number, number] }

export const inRoom = (o: TourObject, room: PlanRoom) => !o.removed_at && (o.room_id ? o.room_id === room.id : pointInPolygon(o.x_mm, o.y_mm, room.outline));

export function standIn(room: PlanRoom, objects: TourObject[], frame: PlanFrame, shot?: Pose | null): Stand {
  if (shot) return { start: [shot.position[0], shot.position[2]], facing: [shot.target[0], shot.target[2]] };
  const [cx, cy] = polygonCentroid(room.outline);
  const things = objects.filter((o) => inRoom(o, room) && (o.elevation_mm ?? 0) < 1200 && o.kind !== 'rug');
  let best = { score: -Infinity, at: room.outline[0] };
  for (const [vx, vy] of room.outline) {
    const at: [number, number] = [cx + (vx - cx) * 0.7, cy + (vy - cy) * 0.7];
    const [fx, fy] = [cx - at[0], cy - at[1]];
    const reach = Math.hypot(fx, fy) || 1;
    let score = 0;
    for (const o of things) {
      const [dx, dy] = [o.x_mm - at[0], o.y_mm - at[1]];
      const dist = Math.hypot(dx, dy) || 1;
      const size = Math.sqrt(o.width_mm * o.depth_mm) / 1000;
      if (Math.abs(dx) < Math.max(o.width_mm, o.depth_mm) / 2 + 200 && Math.abs(dy) < Math.max(o.width_mm, o.depth_mm) / 2 + 200) score -= 4;
      else if ((dx * fx + dy * fy) / (dist * reach) > 0.75) score += size;
    }
    if (score > best.score) best = { score, at };
  }
  return { start: toScene(best.at[0], best.at[1], frame), facing: toScene(cx, cy, frame) };
}

export const hasFronts = (objects: TourObject[]) => objects.some((o) => !o.removed_at && KITCHEN_KINDS.has(o.kind) && o.kind !== 'sink' && !o.model_url);

const HUNG_MM = 300;

export function wallBehind(o: TourObject, walls: PlanWall[]): string | null {
  if ((o.elevation_mm ?? 0) < HUNG_MM && o.kind !== 'curtain') return null;
  const reach = Math.min(o.width_mm, o.depth_mm) / 2 + 60;
  for (const w of walls) {
    const [dx, dy] = [w.x2_mm - w.x1_mm, w.y2_mm - w.y1_mm];
    const len2 = dx * dx + dy * dy || 1;
    const t = ((o.x_mm - w.x1_mm) * dx + (o.y_mm - w.y1_mm) * dy) / len2;
    if (t < 0 || t > 1) continue;
    const away = Math.hypot(o.x_mm - w.x1_mm - t * dx, o.y_mm - w.y1_mm - t * dy);
    if (away <= w.thickness_mm / 2 + reach) return w.id;
  }
  return null;
}
