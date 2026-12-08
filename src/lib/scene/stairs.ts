import type { StairShape } from '@/lib/scene/sceneReadSchema';
import { levelAt, riserCount, type PlanLevel } from '@/lib/scene/levels';

export { MAX_RISER_MM, riserCount } from '@/lib/scene/levels';

export const STAIR_DEFAULT_WIDTH_MM = 900;
export const STAIR_DEFAULT_GOING_MM = 250;
const TREAD_MM = 40;
const U_GAP_MM = 100;
const SPIRAL_COLUMN_MM = 100;

export interface StairBlock { cx: number; cz: number; y0: number; y1: number; sx: number; sz: number; rot: number; kind: 'tread' | 'landing' | 'riser' | 'column' }
export interface StairPathPoint { x: number; z: number; h: number }
export interface StairLayout {
  risers: number;
  riserMm: number;
  goingMm: number;
  widthMm: number;
  riseMm: number;
  footprint: { w: number; d: number };
  blocks: StairBlock[];
  path: StairPathPoint[];
}

export interface StairObject {
  kind: string; level_index?: number; stair_shape?: StairShape | null; stair_to_level?: number | null; stair_going_mm?: number | null;
  width_mm: number; height_mm: number;
}

export const isLevelStair = (o: StairObject): boolean => o.kind === 'stairs' && !!o.stair_shape && o.stair_to_level != null;

export function stairRise(o: StairObject, levels: PlanLevel[]): number {
  if (!isLevelStair(o)) return o.height_mm;
  const from = levelAt(levels, o.level_index ?? 0);
  const to = levelAt(levels, o.stair_to_level!);
  return Math.abs(to.elevation_mm - from.elevation_mm);
}

function flight(x0: number, z0: number, dir: [number, number], count: number, startStep: number, riser: number, going: number, width: number): StairBlock[] {
  const out: StairBlock[] = [];
  const along = dir[0] !== 0;
  for (let i = 0; i < count; i++) {
    const step = startStep + i + 1;
    const top = step * riser;
    const cx = x0 + dir[0] * going * (i + 0.5);
    const cz = z0 + dir[1] * going * (i + 0.5);
    out.push({ cx, cz, y0: top - TREAD_MM, y1: top, sx: along ? going : width, sz: along ? width : going, rot: 0, kind: 'tread' });
    const fx = x0 + dir[0] * going * i;
    const fz = z0 + dir[1] * going * i;
    out.push({ cx: along ? fx + dir[0] * 9 : cx, cz: along ? cz : fz + dir[1] * 9, y0: top - riser, y1: top - TREAD_MM, sx: along ? 18 : width, sz: along ? width : 18, rot: 0, kind: 'riser' });
  }
  return out;
}

function recentre(blocks: StairBlock[], path: StairPathPoint[], min: [number, number], max: [number, number]) {
  const cx = (min[0] + max[0]) / 2;
  const cz = (min[1] + max[1]) / 2;
  for (const b of blocks) { b.cx -= cx; b.cz -= cz; }
  for (const p of path) { p.x -= cx; p.z -= cz; }
  return { w: max[0] - min[0], d: max[1] - min[1] };
}

export function stairLayout(shape: StairShape, widthMm: number, goingMm: number, riseMm: number): StairLayout {
  const width = Math.max(500, widthMm);
  const going = Math.max(200, goingMm);
  const rise = Math.max(300, riseMm);
  const n = riserCount(rise);
  const riser = rise / n;
  const blocks: StairBlock[] = [];
  let path: StairPathPoint[];
  let footprint: { w: number; d: number };

  if (shape === 'straight') {
    blocks.push(...flight(0, 0, [0, 1], n, 0, riser, going, width).map((b) => ({ ...b, cx: b.cx + width / 2 })));
    path = [{ x: width / 2, z: 0, h: 0 }, { x: width / 2, z: n * going, h: rise }];
    footprint = recentre(blocks, path, [0, 0], [width, n * going]);
  } else if (shape === 'l_shape' || shape === 'u_shape') {
    const n1 = Math.max(1, Math.floor((n - 1) / 2));
    const n2 = Math.max(0, n - n1 - 1);
    const z1 = n1 * going;
    const landingTop = (n1 + 1) * riser;
    blocks.push(...flight(width / 2 - width / 2, 0, [0, 1], n1, 0, riser, going, width).map((b) => ({ ...b, cx: b.cx + width / 2 })));
    if (shape === 'l_shape') {
      blocks.push({ cx: width / 2, cz: z1 + width / 2, y0: landingTop - TREAD_MM, y1: landingTop, sx: width, sz: width, rot: 0, kind: 'landing' });
      blocks.push({ cx: width / 2, cz: z1 + width / 2, y0: 0, y1: landingTop - TREAD_MM, sx: width, sz: width, rot: 0, kind: 'riser' });
      blocks.push(...flight(width, z1, [1, 0], n2, n1 + 1, riser, going, width).map((b) => ({ ...b, cz: b.cz + width / 2 })));
      path = [
        { x: width / 2, z: 0, h: 0 },
        { x: width / 2, z: z1 + width / 2, h: landingTop },
        { x: width + n2 * going, z: z1 + width / 2, h: rise },
      ];
      footprint = recentre(blocks, path, [0, 0], [width + n2 * going, z1 + width]);
    } else {
      const span = width * 2 + U_GAP_MM;
      const x2 = width + U_GAP_MM + width / 2;
      blocks.push({ cx: span / 2, cz: z1 + width / 2, y0: landingTop - TREAD_MM, y1: landingTop, sx: span, sz: width, rot: 0, kind: 'landing' });
      blocks.push({ cx: span / 2, cz: z1 + width / 2, y0: 0, y1: landingTop - TREAD_MM, sx: span, sz: width, rot: 0, kind: 'riser' });
      blocks.push(...flight(x2, z1, [0, -1], n2, n1 + 1, riser, going, width));
      path = [
        { x: width / 2, z: 0, h: 0 },
        { x: width / 2, z: z1 + width / 2, h: landingTop },
        { x: x2, z: z1 + width / 2, h: landingTop },
        { x: x2, z: z1 - n2 * going, h: rise },
      ];
      footprint = recentre(blocks, path, [0, Math.min(0, z1 - n2 * going)], [span, z1 + width]);
    }
  } else {
    const outer = SPIRAL_COLUMN_MM + width;
    const walkR = SPIRAL_COLUMN_MM + width * 0.6;
    const step = Math.min(Math.PI / 6, going / walkR);
    const start = -Math.PI / 2;
    for (let i = 0; i < n; i++) {
      const a = start + step * (i + 0.5);
      const rMid = SPIRAL_COLUMN_MM + width / 2;
      const top = (i + 1) * riser;
      blocks.push({ cx: Math.cos(a) * rMid, cz: Math.sin(a) * rMid, y0: top - TREAD_MM, y1: top, sx: width, sz: Math.max(120, step * (SPIRAL_COLUMN_MM + width) * 0.95), rot: -a, kind: 'tread' });
    }
    blocks.push({ cx: 0, cz: 0, y0: 0, y1: rise, sx: SPIRAL_COLUMN_MM * 2, sz: SPIRAL_COLUMN_MM * 2, rot: 0, kind: 'column' });
    path = [];
    const samples = Math.max(8, n * 2);
    for (let i = 0; i <= samples; i++) {
      const a = start + step * n * (i / samples);
      path.push({ x: Math.cos(a) * walkR, z: Math.sin(a) * walkR, h: rise * (i / samples) });
    }
    footprint = { w: outer * 2, d: outer * 2 };
  }
  return { risers: n, riserMm: riser, goingMm: going, widthMm: width, riseMm: rise, footprint, blocks, path };
}

export function stairHeightAt(layout: StairLayout, x: number, z: number): { h: number; t: number } | null {
  const reach = layout.widthMm / 2 + 60;
  let best: { d: number; h: number; t: number } | null = null;
  let walked = 0;
  const total = layout.path.reduce((s, p, i) => (i ? s + Math.hypot(p.x - layout.path[i - 1].x, p.z - layout.path[i - 1].z) : 0), 0) || 1;
  for (let i = 1; i < layout.path.length; i++) {
    const a = layout.path[i - 1];
    const b = layout.path[i];
    const dx = b.x - a.x; const dz = b.z - a.z;
    const len2 = dx * dx + dz * dz;
    const seg = Math.sqrt(len2);
    const u = len2 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / len2)) : 0;
    const d = Math.hypot(x - (a.x + dx * u), z - (a.z + dz * u));
    if (d <= reach && (!best || d < best.d)) best = { d, h: a.h + (b.h - a.h) * u, t: (walked + seg * u) / total };
    walked += seg;
  }
  return best ? { h: best.h, t: best.t } : null;
}

export function toStairLocal(xMm: number, yMm: number, o: { x_mm: number; y_mm: number; rotation_deg: number }): [number, number] {
  const phi = (-o.rotation_deg * Math.PI) / 180;
  const dx = xMm - o.x_mm; const dz = yMm - o.y_mm;
  return [dx * Math.cos(phi) - dz * Math.sin(phi), dx * Math.sin(phi) + dz * Math.cos(phi)];
}

export function fromStairLocal(lx: number, lz: number, o: { x_mm: number; y_mm: number; rotation_deg: number }): [number, number] {
  const phi = (-o.rotation_deg * Math.PI) / 180;
  return [o.x_mm + lx * Math.cos(phi) + lz * Math.sin(phi), o.y_mm - lx * Math.sin(phi) + lz * Math.cos(phi)];
}

export function stairFootprintPlan(o: { x_mm: number; y_mm: number; rotation_deg: number }, layout: StairLayout): Array<[number, number]> {
  const hw = layout.footprint.w / 2; const hd = layout.footprint.d / 2;
  return ([[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]] as const).map(([lx, lz]) => fromStairLocal(lx, lz, o));
}

export function stairReport(layout: StairLayout): { risers: number; riserMm: number; goingMm: number; steep: boolean; pitchDeg: number } {
  const pitch = (Math.atan2(layout.riserMm, layout.goingMm) * 180) / Math.PI;
  return { risers: layout.risers, riserMm: Math.round(layout.riserMm), goingMm: layout.goingMm, steep: pitch > 42 || layout.goingMm < 220, pitchDeg: Math.round(pitch) };
}
