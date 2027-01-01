import { edgesOf, project, type Edge } from '@/lib/scene/furnishCheck';
import { planBounds, pointInPolygon } from '@/lib/scene/sceneGeometry';

export interface Placed { id: string; kind: string; label: string; x_mm: number; y_mm: number; rotation_deg: number; width_mm: number; depth_mm: number; height_mm: number; elevation_mm: number }
export interface Gap { from: [number, number]; to: [number, number]; mm: number }
type Pt = [number, number];

export const SNAP_MM = 120;
const WALL_GAP_MM = 10;
const PASSES_THROUGH = new Set(['rug', 'pendant', 'curtain']);
const TABLES = new Set(['dining_table', 'island', 'desk', 'kitchen_base', 'coffee_table']);
const SEATS = new Set(['chair', 'stool']);
const KITCHEN = new Set(['kitchen_base', 'kitchen_tall', 'kitchen_wall', 'sink', 'appliance', 'island']);

const axes = (deg: number): { w: Pt; d: Pt } => {
  const r = (deg * Math.PI) / 180;
  return { w: [Math.cos(r), Math.sin(r)], d: [-Math.sin(r), Math.cos(r)] };
};
const dot = (a: Pt, b: Pt) => a[0] * b[0] + a[1] * b[1];
const reach = (i: Placed, n: Pt) => {
  const a = axes(i.rotation_deg);
  return Math.abs(dot(a.w, n)) * i.width_mm / 2 + Math.abs(dot(a.d, n)) * i.depth_mm / 2;
};
const corners = (i: Placed): Pt[] => {
  const { w, d } = axes(i.rotation_deg);
  return ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as Pt[]).map(([s, t]) => [
    i.x_mm + w[0] * s * i.width_mm / 2 + d[0] * t * i.depth_mm / 2, i.y_mm + w[1] * s * i.width_mm / 2 + d[1] * t * i.depth_mm / 2]);
};
const sidesOf = (i: Placed): Edge[] => corners(i).map((p, k, all) => {
  const q = all[(k + 1) % 4];
  const len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
  const ux = (q[0] - p[0]) / len; const uy = (q[1] - p[1]) / len;
  return { ax: p[0], ay: p[1], bx: q[0], by: q[1], len, ux, uy, nx: uy, ny: -ux };
});

export const neighboursOf = (i: Placed, others: Placed[]) => (PASSES_THROUGH.has(i.kind) ? [] : others.filter((o) => o.id !== i.id && !PASSES_THROUGH.has(o.kind)
  && Math.min(i.elevation_mm + i.height_mm, o.elevation_mm + o.height_mm) - Math.max(i.elevation_mm, o.elevation_mm) > 20));

/** Pulls an object flush to a wall or a neighbour it is dragged close to, and back out of a wall it was pushed into; two directions at most, so a corner works. */
export function snapPlace(item: Placed, outline: number[][], others: Placed[], within = SNAP_MM): { x_mm: number; y_mm: number } {
  const at = { ...item };
  const walls = edgesOf(outline).map((e) => ({ e, gap: WALL_GAP_MM, wall: true }));
  const things = neighboursOf(item, others).flatMap((o) => sidesOf(o).map((e) => ({ e, gap: 0, wall: false })));
  const used: Pt[] = [];
  for (let pass = 0; pass < 2; pass++) {
    let best: { n: Pt; by: number } | null = null;
    for (const { e, gap, wall } of [...walls, ...things]) {
      const n: Pt = [e.nx, e.ny];
      if (used.some((u) => Math.abs(dot(u, n)) > 0.9)) continue;
      const p = project(e, at.x_mm, at.y_mm);
      const along = reach(at, [e.ux, e.uy]);
      if (p.d <= 0 || p.t + along <= 0 || p.t - along >= e.len) continue;
      const off = p.d - reach(at, n) - gap;
      if (off > within || (!wall && off < -within)) continue;
      if (!best || Math.abs(off) < Math.abs(best.by)) best = { n, by: off };
    }
    if (!best) break;
    used.push(best.n);
    at.x_mm -= best.n[0] * best.by; at.y_mm -= best.n[1] * best.by;
  }
  return { x_mm: Math.round(at.x_mm), y_mm: Math.round(at.y_mm) };
}

/** Objects the item really runs into, more than 2 cm deep. A chair under its table and the parts of one kitchen run are meant to. */
export function overlapping(item: Placed, others: Placed[]): Placed[] {
  return neighboursOf(item, others).filter((o) => {
    if ((SEATS.has(item.kind) && TABLES.has(o.kind)) || (SEATS.has(o.kind) && TABLES.has(item.kind)) || (KITCHEN.has(item.kind) && KITCHEN.has(o.kind))) return false;
    const a = axes(item.rotation_deg); const b = axes(o.rotation_deg);
    const apart: Pt = [o.x_mm - item.x_mm, o.y_mm - item.y_mm];
    return [a.w, a.d, b.w, b.d].every((n) => reach(item, n) + reach(o, n) - Math.abs(dot(apart, n)) > 20);
  });
}

function meets(from: Pt, dir: Pt, a: Pt, b: Pt): number | null {
  const e: Pt = [b[0] - a[0], b[1] - a[1]];
  const den = dir[0] * e[1] - dir[1] * e[0];
  if (Math.abs(den) < 1e-6) return null;
  const s: Pt = [a[0] - from[0], a[1] - from[1]];
  const t = (s[0] * e[1] - s[1] * e[0]) / den; const u = (s[0] * dir[1] - s[1] * dir[0]) / den;
  return t > 0 && u >= 0 && u <= 1 ? t : null;
}

export function freeSpot(item: Placed, outline: Array<[number, number]>, others: Placed[]): { x_mm: number; y_mm: number } {
  const b = planBounds([{ outline }], []);
  const [hw, hd] = [item.width_mm / 2, item.depth_mm / 2];
  const spots: Array<{ x_mm: number; y_mm: number; far: number }> = [];
  for (let x = b.minX + hw; x <= b.maxX - hw; x += 150) {
    for (let y = b.minY + hd; y <= b.maxY - hd; y += 150) spots.push({ x_mm: Math.round(x), y_mm: Math.round(y), far: Math.hypot(x - item.x_mm, y - item.y_mm) });
  }
  spots.sort((p, q) => p.far - q.far);
  const clear = [{ x_mm: item.x_mm, y_mm: item.y_mm }, ...spots].find(({ x_mm, y_mm }) =>
    corners({ ...item, x_mm, y_mm, width_mm: item.width_mm * 0.98, depth_mm: item.depth_mm * 0.98 }).every(([x, y]) => pointInPolygon(x, y, outline))
    && !overlapping({ ...item, x_mm, y_mm }, others).length);
  return clear ? { x_mm: clear.x_mm, y_mm: clear.y_mm } : { x_mm: item.x_mm, y_mm: item.y_mm };
}

export function gapsAround(item: Placed, outline: number[][], others: Placed[]): Gap[] {
  const { w, d } = axes(item.rotation_deg);
  const lines = [outline as Pt[], ...neighboursOf(item, others).map(corners)].flatMap((poly) => poly.map((p, i) => [p, poly[(i + 1) % poly.length]] as [Pt, Pt]));
  const sides: Array<[Pt, Pt, number, number]> = [
    [w, d, item.width_mm / 2, item.depth_mm / 2], [[-w[0], -w[1]], d, item.width_mm / 2, item.depth_mm / 2],
    [d, w, item.depth_mm / 2, item.width_mm / 2], [[-d[0], -d[1]], w, item.depth_mm / 2, item.width_mm / 2],
  ];
  return sides.flatMap(([dir, across, half, wide]) => {
    let best: Gap | null = null;
    for (const k of [0, -0.9, 0.9]) {
      const from: Pt = [item.x_mm + across[0] * wide * k, item.y_mm + across[1] * wide * k];
      const hits = lines.map(([a, b]) => meets(from, dir, a, b)).filter((t): t is number => t !== null && t > half - 20);
      if (!hits.length) continue;
      const far = Math.min(...hits); const mm = Math.max(0, Math.round(far - half));
      if (!best || mm < best.mm - 1) best = { mm, from: [from[0] + dir[0] * half, from[1] + dir[1] * half], to: [from[0] + dir[0] * far, from[1] + dir[1] * far] };
    }
    return best && best.mm > 20 ? [best] : [];
  });
}

export function straighten(a: [number, number, number], b: [number, number, number]): [number, number, number] {
  const by = b.map((v, i) => v - a[i]);
  const len = Math.hypot(...by);
  return b.map((v, i) => (Math.abs(by[i]) < len * 0.03 ? a[i] : v)) as [number, number, number];
}

export const metres = (mm: number) => (mm < 1000 ? `${Math.round(mm / 10)} cm` : `${(mm / 1000).toFixed(2)} m`);
