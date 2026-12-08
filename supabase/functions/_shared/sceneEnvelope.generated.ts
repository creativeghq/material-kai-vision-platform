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
export interface EnvOpening { wall_id: string; width_mm: number; sill_mm: number; head_mm: number }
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

export function wallSidesOf(walls: EnvWall[], rooms: EnvRoom[]): Map<string, WallSides> {
  const out = new Map<string, WallSides>();
  const indoor = rooms.filter((r) => !isOutdoor(r) && r.outline.length > 2);
  for (const w of walls) {
    if (!isBuildingWall(w)) { out.set(w.id, { plus: null, minus: null, exterior: null }); continue; }
    const len = Math.hypot(w.x2_mm - w.x1_mm, w.y2_mm - w.y1_mm) || 1;
    const nx = -(w.y2_mm - w.y1_mm) / len;
    const ny = (w.x2_mm - w.x1_mm) / len;
    const mx = (w.x1_mm + w.x2_mm) / 2;
    const my = (w.y1_mm + w.y2_mm) / 2;
    const off = w.thickness_mm / 2 + 60;
    const li = w.level_index ?? 0;
    const at = (sx: number, sy: number) => indoor.find((r) => (r.level_index ?? 0) === li && pointInOutline(sx, sy, r.outline))?.id ?? null;
    const plus = at(mx + nx * off, my + ny * off);
    const minus = at(mx - nx * off, my - ny * off);
    out.set(w.id, { plus, minus, exterior: plus && !minus ? 'minus' : minus && !plus ? 'plus' : null });
  }
  return out;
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
  const sides = wallSidesOf(walls, rooms);
  let total = 0;
  for (const w of walls) {
    if (!sides.get(w.id)?.exterior) continue;
    const level = levels.find((l) => l.level_index === (w.level_index ?? 0));
    const h = w.height_mm ?? level?.height_mm ?? 2700;
    const len = Math.hypot(w.x2_mm - w.x1_mm, w.y2_mm - w.y1_mm);
    const holes = openings.filter((o) => o.wall_id === w.id).reduce((s, o) => s + o.width_mm * Math.max(0, o.head_mm - o.sill_mm), 0);
    total += Math.max(0, len * h - holes);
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
