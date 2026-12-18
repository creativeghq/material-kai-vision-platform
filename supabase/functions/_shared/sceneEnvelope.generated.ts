// GENERATED MIRROR of src/lib/scene/envelope.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.

type Pt = [number, number];

export interface EnvLevel { level_index: number; elevation_mm: number; height_mm: number }
export interface EnvRoom { id: string; outline: Pt[]; level_index?: number; floor_void?: boolean; outdoor_kind?: string | null; height_mm: number | null }
export interface EnvWall {
  id: string; x1_mm: number; y1_mm: number; x2_mm: number; y2_mm: number; thickness_mm: number;
  level_index?: number; wall_kind?: string | null; height_mm: number | null;
}
export interface EnvOpening { wall_id: string; offset_mm: number; width_mm: number; sill_mm: number; head_mm: number }
export interface EnvRoof {
  level_index: number; shape: string; pitch_deg: number; overhang_mm: number;
  ridge_axis: 'x' | 'y' | null; parapet_mm: number; outline: Pt[] | null;
}

export interface WallSides { plus: string | null; minus: string | null; exterior: 'plus' | 'minus' | null }

export interface RoofPlan {
  shape: string;
  covers: Pt[][];
  rect: { x0: number; y0: number; x1: number; y1: number };
  axis: 'x' | 'y';
  baseMm: number;
  overhangMm: number;
  riseMm: number;
  pitchDeg: number;
  parapetMm: number;
  planAreaM2: number;
  slopeAreaM2: number;
}

export const isOutdoor = (r: { outdoor_kind?: string | null }) => !!r.outdoor_kind;
export const isBuildingWall = (w: { wall_kind?: string | null }) => (w.wall_kind ?? 'wall') === 'wall';

export function pointInOutline(x: number, y: number, outline: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const [xi, yi] = outline[i];
    const [xj, yj] = outline[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

const centroid = (outline: Pt[]): Pt => [
  outline.reduce((s, p) => s + p[0], 0) / outline.length,
  outline.reduce((s, p) => s + p[1], 0) / outline.length,
];

function areaM2(outline: Pt[]): number {
  let a = 0;
  for (let i = 0; i < outline.length; i++) {
    const [x1, y1] = outline[i];
    const [x2, y2] = outline[(i + 1) % outline.length];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a) / 2 / 1e6;
}

export interface WallRun extends WallSides { from: number; to: number }
interface SideRun { from: number; to: number; room: string | null }

const MIN_ROOM_RUN_MM = 150;
const MIN_OPEN_RUN_MM = 1000;

const joined = (runs: SideRun[]): SideRun[] => runs.reduce<SideRun[]>((out, r) => {
  const last = out[out.length - 1];
  if (last && last.room === r.room) last.to = r.to; else out.push({ ...r });
  return out;
}, []);

function closedGaps(runs: SideRun[]): SideRun[] {
  const all = joined(runs.length > 1 ? runs.map((r) => (r.room && r.to - r.from < MIN_ROOM_RUN_MM ? { ...r, room: null } : r)) : runs);
  const kept = all.filter((r) => r.room || r.to - r.from >= MIN_OPEN_RUN_MM);
  if (!kept.length) return all.length ? [{ from: all[0].from, to: all[all.length - 1].to, room: null }] : [];
  const out = kept.map((r) => ({ ...r }));
  out[0].from = all[0].from;
  out[out.length - 1].to = all[all.length - 1].to;
  for (let i = 1; i < out.length; i++) {
    const meet = (out[i - 1].to + out[i].from) / 2;
    out[i - 1].to = meet;
    out[i].from = meet;
  }
  return joined(out);
}

/** The stretches of one wall, in mm from its start, each with the room on either face. Its SQL twin is `_scene_wall_runs`. */
export function wallRunsOf(w: EnvWall, rooms: EnvRoom[]): WallRun[] {
  const len = Math.hypot(w.x2_mm - w.x1_mm, w.y2_mm - w.y1_mm) || 1;
  if (!isBuildingWall(w)) return [{ from: 0, to: len, plus: null, minus: null, exterior: null }];
  const ux = (w.x2_mm - w.x1_mm) / len;
  const uy = (w.y2_mm - w.y1_mm) / len;
  const off = w.thickness_mm / 2 + 60;
  const beside = rooms.filter((r) => !isOutdoor(r) && r.outline.length > 2 && (r.level_index ?? 0) === (w.level_index ?? 0));
  const side = (dir: 1 | -1): SideRun[] => {
    const ox = w.x1_mm - uy * off * dir;
    const oy = w.y1_mm + ux * off * dir;
    const cuts = [0, len];
    for (const r of beside) {
      r.outline.forEach(([ax, ay], i) => {
        const [bx, by] = r.outline[(i + 1) % r.outline.length];
        const da = ux * (ay - oy) - uy * (ax - ox);
        const db = ux * (by - oy) - uy * (bx - ox);
        if ((da > 0) === (db > 0)) return;
        const s = da / (da - db);
        const at = ux * (ax + s * (bx - ax) - ox) + uy * (ay + s * (by - ay) - oy);
        if (at > 0 && at < len) cuts.push(at);
      });
    }
    cuts.sort((a, b) => a - b);
    const runs: SideRun[] = [];
    for (let i = 1; i < cuts.length; i++) {
      if (cuts[i] - cuts[i - 1] < 0.01) continue;
      const mid = (cuts[i] + cuts[i - 1]) / 2;
      runs.push({ from: cuts[i - 1], to: cuts[i], room: beside.find((r) => pointInOutline(ox + ux * mid, oy + uy * mid, r.outline))?.id ?? null });
    }
    return closedGaps(runs);
  };
  const plus = side(1);
  const minus = side(-1);
  const ends = [...new Set([...plus, ...minus].map((r) => r.to))].sort((a, b) => a - b);
  let from = 0;
  return ends.flatMap((to) => {
    if (to - from < 0.01) return [];
    const mid = (from + to) / 2;
    const at = (runs: SideRun[]) => runs.find((r) => mid >= r.from && mid <= r.to)?.room ?? null;
    const run = { from, to, plus: at(plus), minus: at(minus) };
    from = to;
    return [{ ...run, exterior: run.plus && !run.minus ? 'minus' as const : run.minus && !run.plus ? 'plus' as const : null }];
  });
}

/** A wall with no height of its own stands to its storey's ceiling, or to a taller space beside it (a double-height room). */
export function wallHeightOf(w: EnvWall, runs: WallRun[], rooms: EnvRoom[], storeyMm: number): number {
  if (w.height_mm != null) return w.height_mm;
  const beside = new Set(runs.flatMap((r) => [r.plus, r.minus]));
  return Math.max(storeyMm, ...rooms.filter((r) => beside.has(r.id)).map((r) => r.height_mm ?? 0));
}

export function roofPlan(roof: EnvRoof, levels: EnvLevel[], rooms: EnvRoom[]): RoofPlan | null {
  const level = levels.find((l) => l.level_index === roof.level_index);
  if (!level) return null;
  const indoor = rooms.filter((r) => !isOutdoor(r) && r.outline.length > 2);
  const above = indoor.filter((r) => (r.level_index ?? 0) === roof.level_index + 1);
  const covers = roof.outline && roof.outline.length > 2
    ? [roof.outline]
    : indoor.filter((r) => (r.level_index ?? 0) === roof.level_index)
      .filter((r) => { const [cx, cy] = centroid(r.outline); return !above.some((a) => pointInOutline(cx, cy, a.outline)); })
      .map((r) => r.outline);
  if (!covers.length) return null;
  const xs = covers.flat().map((p) => p[0]);
  const ys = covers.flat().map((p) => p[1]);
  const flat = roof.shape === 'flat';
  const o = flat ? 0 : roof.overhang_mm;
  const rect = { x0: Math.min(...xs) - o, y0: Math.min(...ys) - o, x1: Math.max(...xs) + o, y1: Math.max(...ys) + o };
  const lx = rect.x1 - rect.x0;
  const ly = rect.y1 - rect.y0;
  const axis = roof.ridge_axis ?? (lx >= ly ? 'x' : 'y');
  const span = axis === 'x' ? ly : lx;
  const pitch = flat ? 0 : Math.min(Math.max(roof.pitch_deg, 5), 60);
  const tan = Math.tan((pitch * Math.PI) / 180);
  const riseMm = flat ? 0 : roof.shape === 'shed' ? span * tan : (span / 2) * tan;
  const planAreaM2 = flat ? covers.reduce((s, c) => s + areaM2(c), 0) : (lx * ly) / 1e6;
  return {
    shape: roof.shape, covers, rect, axis, riseMm, overhangMm: o, pitchDeg: pitch, parapetMm: flat ? roof.parapet_mm : 0,
    baseMm: level.elevation_mm + level.height_mm,
    planAreaM2,
    slopeAreaM2: flat ? planAreaM2 : planAreaM2 / Math.cos((pitch * Math.PI) / 180),
  };
}

export function facadeAreaM2(walls: EnvWall[], openings: EnvOpening[], rooms: EnvRoom[], levels: EnvLevel[]): number {
  let total = 0;
  for (const w of walls) {
    const runs = wallRunsOf(w, rooms);
    const h = wallHeightOf(w, runs, rooms, levels.find((l) => l.level_index === (w.level_index ?? 0))?.height_mm ?? 2700);
    for (const run of runs) {
      if (!run.exterior) continue;
      const holes = openings.filter((o) => o.wall_id === w.id).reduce((s, o) => s
        + Math.max(0, Math.min(run.to, o.offset_mm + o.width_mm) - Math.max(run.from, o.offset_mm)) * Math.max(0, Math.min(h, o.head_mm) - o.sill_mm), 0);
      total += Math.max(0, (run.to - run.from) * h - holes);
    }
  }
  return total / 1e6;
}

export function outdoorAreas(rooms: EnvRoom[]): Array<{ kind: string; areaM2: number; zones: number }> {
  const byKind = new Map<string, { areaM2: number; zones: number }>();
  for (const r of rooms) {
    if (!r.outdoor_kind || r.outline.length < 3) continue;
    const cur = byKind.get(r.outdoor_kind) ?? { areaM2: 0, zones: 0 };
    byKind.set(r.outdoor_kind, { areaM2: cur.areaM2 + areaM2(r.outline), zones: cur.zones + 1 });
  }
  return [...byKind.entries()].map(([kind, v]) => ({ kind, ...v }));
}

export type HouseSide = typeof HOUSE_SIDES[number];
export const HOUSE_SIDES = ['front', 'back', 'left', 'right'] as const;
export const HOUSE_SIDE_LABELS: Record<HouseSide, string> = { front: 'Front', back: 'Back', left: 'Left', right: 'Right' };

export function houseBounds(rooms: EnvRoom[], walls: Array<EnvWall & { level_index?: number }>): { x0: number; y0: number; x1: number; y1: number } | null {
  const pts: Pt[] = [
    ...rooms.filter((r) => !isOutdoor(r) && (r.level_index ?? 0) === 0).flatMap((r) => r.outline),
    ...walls.filter((w) => isBuildingWall(w) && (w.level_index ?? 0) === 0).flatMap((w) => [[w.x1_mm, w.y1_mm], [w.x2_mm, w.y2_mm]] as Pt[]),
  ];
  if (!pts.length) return null;
  const xs = pts.map((p) => p[0]); const ys = pts.map((p) => p[1]);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

export function boundaryAlong<K extends string>(outline: Pt[], walls: Array<EnvWall & { wall_kind?: K | null }>): K | null {
  const near = (a: number, b: number) => Math.abs(a - b) <= 10;
  const at = (x: number, y: number, p: Pt) => near(x, p[0]) && near(y, p[1]);
  const hit = walls.find((w) => !isBuildingWall(w) && outline.some((a, i) => {
    const b = outline[(i + 1) % outline.length];
    return (at(w.x1_mm, w.y1_mm, a) && at(w.x2_mm, w.y2_mm, b)) || (at(w.x1_mm, w.y1_mm, b) && at(w.x2_mm, w.y2_mm, a));
  }));
  return hit?.wall_kind ?? null;
}

/** A strip `depthMm` deep along one side of the house, as wide as the house; front is the plan's bottom edge. */
export function zoneBeside(rooms: EnvRoom[], walls: EnvWall[], side: HouseSide, depthMm: number): Pt[] | null {
  const b = houseBounds(rooms, walls);
  if (!b || !(depthMm > 0)) return null;
  const [x0, y0, x1, y1] = {
    front: [b.x0, b.y1, b.x1, b.y1 + depthMm], back: [b.x0, b.y0 - depthMm, b.x1, b.y0],
    left: [b.x0 - depthMm, b.y0, b.x0, b.y1], right: [b.x1, b.y0, b.x1 + depthMm, b.y1],
  }[side];
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
}

export function plotAround(rooms: EnvRoom[], walls: EnvWall[], marginMm: number): Pt[] | null {
  const b = houseBounds(rooms, walls);
  if (!b) return null;
  const m = Math.max(0, marginMm);
  return [[b.x0 - m, b.y0 - m], [b.x1 + m, b.y0 - m], [b.x1 + m, b.y1 + m], [b.x0 - m, b.y1 + m]];
}
