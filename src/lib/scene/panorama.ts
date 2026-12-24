import { levelAt, type PlanLevel } from '@/lib/scene/levels';
import type { PlanFrame, PlanOpening, PlanWall } from '@/lib/scene/sceneGeometry';

type Vec = [number, number, number];

export const PANORAMA_WIDTH = 3072;
export const PANORAMA_HEIGHT = 1536;
export const FACE_SIZE = 768;
export const FACE_MARGIN = 4;

export interface CubeFace { name: string; forward: Vec; up: Vec }

export const CUBE_FACES: readonly CubeFace[] = [
  { name: 'px', forward: [1, 0, 0], up: [0, 1, 0] },
  { name: 'nx', forward: [-1, 0, 0], up: [0, 1, 0] },
  { name: 'py', forward: [0, 1, 0], up: [0, 0, -1] },
  { name: 'ny', forward: [0, -1, 0], up: [0, 0, 1] },
  { name: 'pz', forward: [0, 0, 1], up: [0, 1, 0] },
  { name: 'nz', forward: [0, 0, -1], up: [0, 1, 0] },
];

const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

export function faceBasis(face: CubeFace): { f: Vec; r: Vec; u: Vec } {
  const r = cross(face.forward, face.up);
  return { f: face.forward, r, u: cross(r, face.forward) };
}

export function faceFovDeg(size = FACE_SIZE, margin = FACE_MARGIN): number {
  return (2 * Math.atan((size / 2) / (size / 2 - margin)) * 180) / Math.PI;
}

export function equirectDirection(s: number, t: number): Vec {
  const theta = (s - 0.5) * 2 * Math.PI;
  const phi = t * Math.PI;
  return [Math.sin(phi) * Math.cos(theta), Math.cos(phi), Math.sin(phi) * Math.sin(theta)];
}

export function directionToEquirect([x, y, z]: Vec): [number, number] {
  const len = Math.hypot(x, y, z) || 1;
  return [Math.atan2(z, x) / (2 * Math.PI) + 0.5, Math.acos(Math.max(-1, Math.min(1, y / len))) / Math.PI];
}

export interface FaceImage { data: Uint8ClampedArray | Uint8Array; size: number }

export function stitchEquirect(faces: FaceImage[], width = PANORAMA_WIDTH, height = PANORAMA_HEIGHT, margin = FACE_MARGIN): Uint8ClampedArray {
  if (faces.length !== CUBE_FACES.length) throw new Error('A panorama needs six faces.');
  const bases = CUBE_FACES.map(faceBasis);
  const out = new Uint8ClampedArray(width * height * 4);
  for (let row = 0; row < height; row++) {
    const t = (row + 0.5) / height;
    for (let col = 0; col < width; col++) {
      const d = equirectDirection((col + 0.5) / width, t);
      let best = 0; let along = -Infinity;
      for (let i = 0; i < 6; i++) { const k = dot(d, bases[i].f); if (k > along) { along = k; best = i; } }
      const { r, u } = bases[best];
      const { data, size } = faces[best];
      const scale = (size / 2 - margin) / (size / 2);
      const xn = (dot(d, r) / along) * scale;
      const yn = (dot(d, u) / along) * scale;
      const fx = Math.min(size - 1, Math.max(0, ((xn + 1) / 2) * size - 0.5));
      const fy = Math.min(size - 1, Math.max(0, ((1 - yn) / 2) * size - 0.5));
      const x0 = Math.floor(fx); const y0 = Math.floor(fy);
      const x1 = Math.min(size - 1, x0 + 1); const y1 = Math.min(size - 1, y0 + 1);
      const ax = fx - x0; const ay = fy - y0;
      const o = (row * width + col) * 4;
      const i00 = (y0 * size + x0) * 4; const i10 = (y0 * size + x1) * 4; const i01 = (y1 * size + x0) * 4; const i11 = (y1 * size + x1) * 4;
      for (let c = 0; c < 4; c++) {
        const top = data[i00 + c] + (data[i10 + c] - data[i00 + c]) * ax;
        const bottom = data[i01 + c] + (data[i11 + c] - data[i01 + c]) * ax;
        out[o + c] = top + (bottom - top) * ay;
      }
    }
  }
  return out;
}

export function compositeOver(base: Uint8ClampedArray, over: Uint8ClampedArray): void {
  for (let i = 0; i < base.length; i += 4) {
    const a = over[i + 3] / 255;
    if (a <= 0) continue;
    for (let c = 0; c < 3; c++) base[i + c] = over[i + c] + base[i + c] * (1 - a);
  }
}

export interface PanoramaPose { position: Vec; target: Vec; fov?: number }

const fnv = (text: string) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16);
};

type SigWall = Pick<PlanWall, 'id' | 'x1_mm' | 'y1_mm' | 'x2_mm' | 'y2_mm' | 'thickness_mm' | 'height_mm' | 'level_index' | 'wall_kind'>;
type SigOpening = Pick<PlanOpening, 'id' | 'wall_id' | 'kind' | 'offset_mm' | 'width_mm' | 'sill_mm' | 'head_mm'>;

export function panoramaHomeSignature(homeSig: string, walls: SigWall[], openings: SigOpening[]): string {
  const r = (n: number | null | undefined) => Math.round(Number(n ?? -1));
  const rows = [
    ...walls.map((w) => `w|${w.id}|${[w.x1_mm, w.y1_mm, w.x2_mm, w.y2_mm, w.thickness_mm, w.height_mm, w.level_index ?? 0].map(r).join(',')}|${w.wall_kind ?? ''}`),
    ...openings.map((o) => `o|${o.id}|${o.wall_id}|${o.kind}|${[o.offset_mm, o.width_mm, o.sill_mm, o.head_mm].map(r).join(',')}`),
  ].sort().join('\n');
  return `${homeSig}+${fnv(rows)}`;
}

export function panoramaSignature(homeSig: string, pose: PanoramaPose): string {
  return `${homeSig}@${pose.position.map((v) => Math.round(v * 100)).join(',')}`;
}

export interface PanoramaRef { url: string; sig: string }
export interface PanoramaStop { id: string; name: string; camera: PanoramaPose; panorama?: PanoramaRef | null }

export function currentPanoramas<T extends PanoramaStop>(views: T[], homeSig: string): T[] {
  return views.map((v) => (v.panorama && v.panorama.sig === panoramaSignature(homeSig, v.camera) ? v : { ...v, panorama: null }));
}

export interface Hotspot { id: string; name: string; direction: Vec; distance: number }

const EYE_M = 1.5;
const MAX_HOTSPOT_M = 12;

export interface SightPlan { walls: PlanWall[]; openings: PlanOpening[]; levels: PlanLevel[]; frame: PlanFrame }

export function wallBetween(from: Vec, to: Vec, plan: SightPlan): boolean {
  const ax = from[0] * 1000 + plan.frame.cx; const ay = from[2] * 1000 + plan.frame.cy;
  const bx = to[0] * 1000 + plan.frame.cx; const by = to[2] * 1000 + plan.frame.cy;
  const dx = bx - ax; const dy = by - ay;
  for (const w of plan.walls) {
    const ex = w.x2_mm - w.x1_mm; const ey = w.y2_mm - w.y1_mm;
    const len = Math.hypot(ex, ey);
    const den = dx * ey - dy * ex;
    if (!(len > 0) || Math.abs(den) < 1e-9) continue;
    const t = ((w.x1_mm - ax) * ey - (w.y1_mm - ay) * ex) / den;
    const u = ((w.x1_mm - ax) * dy - (w.y1_mm - ay) * dx) / den;
    if (t <= 1e-6 || t >= 1 - 1e-6 || u < 0 || u > 1) continue;
    const storey = levelAt(plan.levels, w.level_index ?? 0);
    const above = (from[1] + (to[1] - from[1]) * t) * 1000 - storey.elevation_mm;
    if (above < 0 || above > (w.height_mm ?? storey.height_mm)) continue;
    const along = u * len;
    const through = plan.openings.some((o) => o.wall_id === w.id && along >= o.offset_mm && along <= o.offset_mm + o.width_mm && above >= o.sill_mm && above <= o.head_mm);
    if (!through) return true;
  }
  return false;
}

export function panoramaHotspots(here: PanoramaStop, stops: PanoramaStop[], plan?: SightPlan | null): Hotspot[] {
  const [hx, hy, hz] = here.camera.position;
  return stops.filter((s) => s.id !== here.id && s.panorama).flatMap((s) => {
    const [x, y, z] = s.camera.position;
    const flat = Math.hypot(x - hx, z - hz);
    if (flat < 0.3 || flat > MAX_HOTSPOT_M) return [];
    const floor = y - EYE_M;
    const dy = Math.abs(floor - (hy - EYE_M)) < 1 ? floor - hy : y - hy;
    if (plan && wallBetween(here.camera.position, [x, hy + dy, z], plan)) return [];
    const len = Math.hypot(x - hx, dy, z - hz);
    return [{ id: s.id, name: s.name, direction: [(x - hx) / len, dy / len, (z - hz) / len] as Vec, distance: flat }];
  });
}

export function lookOf(pose: PanoramaPose): { yaw: number; pitch: number } {
  const d: Vec = [pose.target[0] - pose.position[0], pose.target[1] - pose.position[1], pose.target[2] - pose.position[2]];
  const flat = Math.hypot(d[0], d[2]);
  return { yaw: Math.atan2(d[2], d[0]), pitch: Math.atan2(d[1], flat || 1e-6) };
}
