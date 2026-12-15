import { planBounds, type Bounds, type PlanOpening, type PlanRoom, type PlanWall } from '@/lib/scene/sceneGeometry';

export type Pt = [number, number];

export interface PlanObjectInput {
  id: string; label: string; kind: string; x_mm: number; y_mm: number; rotation_deg: number;
  width_mm: number; depth_mm: number; level_index?: number; removed_at?: string | null;
}

export interface PlanDrawingInput {
  rooms: PlanRoom[];
  walls: PlanWall[];
  openings: PlanOpening[];
  objects: PlanObjectInput[];
  level: number;
}

export type WallStyle = 'wall' | 'fence' | 'hedge' | 'railing' | 'low_wall';

export const WALL_STYLE_LABEL: Record<WallStyle, string> = {
  wall: 'Wall', fence: 'Fence', hedge: 'Hedge', railing: 'Railing', low_wall: 'Low Wall',
};

export interface DrawnRoom { id: string; name: string; outline: Pt[]; label_at: Pt; area_m2: number; outdoor: boolean }
export interface DrawnWall { id: string; style: WallStyle; polygon: Pt[]; length_mm: number; thickness_mm: number }
export interface DrawnOpening {
  id: string; kind: PlanOpening['kind']; wall_id: string; a: Pt; b: Pt; width_mm: number; thickness_mm: number;
  swing: { hinge: Pt; leaf: Pt; end: Pt; radius_mm: number } | null;
  cut: Pt[];
}
export interface DrawnObject { id: string; label: string; kind: string; corners: Pt[]; center: Pt }

export interface PlanDrawing {
  level: number;
  bounds: Bounds;
  rooms: DrawnRoom[];
  walls: DrawnWall[];
  openings: DrawnOpening[];
  objects: DrawnObject[];
  scale_bar_mm: number;
  total_area_m2: number;
}

const finite = (n: number) => (Number.isFinite(n) ? n : 0);

export function polygonArea(p: Pt[]): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) { const [x1, y1] = p[i]; const [x2, y2] = p[(i + 1) % p.length]; a += x1 * y2 - x2 * y1; }
  return Math.abs(a) / 2;
}

export function labelPoint(p: Pt[]): Pt {
  if (!p.length) return [0, 0];
  let a = 0; let cx = 0; let cy = 0;
  for (let i = 0; i < p.length; i++) {
    const [x1, y1] = p[i]; const [x2, y2] = p[(i + 1) % p.length];
    const f = x1 * y2 - x2 * y1; a += f; cx += (x1 + x2) * f; cy += (y1 + y2) * f;
  }
  if (Math.abs(a) < 1e-6) return [p.reduce((s, q) => s + q[0], 0) / p.length, p.reduce((s, q) => s + q[1], 0) / p.length];
  const c: Pt = [cx / (3 * a), cy / (3 * a)];
  if (inside(c, p)) return c;
  const xs = p.map((q) => q[0]); const ys = p.map((q) => q[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
}

function inside(pt: Pt, poly: Pt[]): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]; const [xj, yj] = poly[j];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

const NICE = [100, 200, 500, 1000, 2000, 5000, 10000, 20000];
export function niceScaleBar(widthMm: number): number {
  const target = Math.max(widthMm, 1) / 5;
  return NICE.reduce((best, n) => (Math.abs(n - target) < Math.abs(best - target) ? n : best), NICE[0]);
}

const wallStyle = (k: string | undefined): WallStyle => (k === 'fence' || k === 'hedge' || k === 'railing' || k === 'low_wall' ? k : 'wall');

function rotate([x, y]: Pt, [cx, cy]: Pt, deg: number): Pt {
  const r = (deg * Math.PI) / 180; const c = Math.cos(r); const s = Math.sin(r);
  return [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c];
}

export function levelPlan(input: PlanDrawingInput): PlanDrawing {
  const { level } = input;
  const rooms = input.rooms.filter((r) => (r.level_index ?? 0) === level && !r.floor_void);
  const walls = input.walls.filter((w) => (w.level_index ?? 0) === level);
  const wallIds = new Set(walls.map((w) => w.id));

  const drawnWalls: DrawnWall[] = walls.map((w) => {
    const dx = finite(w.x2_mm) - finite(w.x1_mm); const dy = finite(w.y2_mm) - finite(w.y1_mm);
    const len = Math.hypot(dx, dy) || 1; const t = Math.max(w.thickness_mm, 20) / 2;
    const nx = (-dy / len) * t; const ny = (dx / len) * t;
    const style = wallStyle(w.wall_kind); const e = style === 'wall' ? t : 0;
    const ux = (dx / len) * e; const uy = (dy / len) * e;
    const [ax, ay, bx, by] = [w.x1_mm - ux, w.y1_mm - uy, w.x2_mm + ux, w.y2_mm + uy];
    return {
      id: w.id, style, length_mm: Math.hypot(dx, dy), thickness_mm: w.thickness_mm,
      polygon: [[ax + nx, ay + ny], [bx + nx, by + ny], [bx - nx, by - ny], [ax - nx, ay - ny]],
    };
  });

  const byId = new Map(walls.map((w) => [w.id, w]));
  const openings: DrawnOpening[] = input.openings.filter((o) => wallIds.has(o.wall_id)).map((o) => {
    const w = byId.get(o.wall_id)!;
    const dx = w.x2_mm - w.x1_mm; const dy = w.y2_mm - w.y1_mm; const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len; const uy = dy / len;
    const off = Math.min(Math.max(o.offset_mm, 0), len); const end = Math.min(off + o.width_mm, len);
    const a: Pt = [w.x1_mm + ux * off, w.y1_mm + uy * off];
    const b: Pt = [w.x1_mm + ux * end, w.y1_mm + uy * end];
    const t = Math.max(w.thickness_mm, 20) / 2; const nx = -uy * t; const ny = ux * t;
    const width = end - off;
    return {
      id: o.id, kind: o.kind, wall_id: o.wall_id, a, b, width_mm: width, thickness_mm: w.thickness_mm,
      cut: [[a[0] + nx, a[1] + ny], [b[0] + nx, b[1] + ny], [b[0] - nx, b[1] - ny], [a[0] - nx, a[1] - ny]],
      swing: o.kind === 'door'
        ? { hinge: a, leaf: [a[0] + -uy * width, a[1] + ux * width], end: b, radius_mm: width }
        : null,
    };
  });

  const objects: DrawnObject[] = input.objects
    .filter((o) => !o.removed_at && (o.level_index ?? 0) === level && o.width_mm > 0 && o.depth_mm > 0)
    .map((o) => {
      const c: Pt = [o.x_mm, o.y_mm]; const hw = o.width_mm / 2; const hd = o.depth_mm / 2;
      const raw: Pt[] = [[o.x_mm - hw, o.y_mm - hd], [o.x_mm + hw, o.y_mm - hd], [o.x_mm + hw, o.y_mm + hd], [o.x_mm - hw, o.y_mm + hd]];
      return { id: o.id, label: o.label, kind: o.kind, center: c, corners: raw.map((p) => rotate(p, c, o.rotation_deg)) };
    });

  const drawnRooms: DrawnRoom[] = rooms.map((r) => ({
    id: r.id, name: r.name, outline: r.outline, label_at: labelPoint(r.outline),
    area_m2: polygonArea(r.outline) / 1_000_000, outdoor: !!r.outdoor_kind,
  }));

  const bounds = planBounds(rooms, walls);
  return {
    level, bounds, rooms: drawnRooms, walls: drawnWalls, openings, objects,
    scale_bar_mm: niceScaleBar(bounds.maxX - bounds.minX),
    total_area_m2: drawnRooms.filter((r) => !r.outdoor).reduce((s, r) => s + r.area_m2, 0),
  };
}

export function legendOf(d: PlanDrawing): Array<{ key: string; label: string }> {
  const out: Array<{ key: string; label: string }> = [];
  const styles = new Set(d.walls.map((w) => w.style));
  for (const s of ['wall', 'low_wall', 'fence', 'hedge', 'railing'] as WallStyle[]) if (styles.has(s)) out.push({ key: `wall:${s}`, label: WALL_STYLE_LABEL[s] });
  if (d.openings.some((o) => o.kind === 'door' || o.kind === 'gate')) out.push({ key: 'door', label: 'Door and Swing' });
  if (d.openings.some((o) => o.kind === 'window')) out.push({ key: 'window', label: 'Window' });
  if (d.openings.some((o) => o.kind === 'opening')) out.push({ key: 'opening', label: 'Opening' });
  if (d.objects.length) out.push({ key: 'object', label: 'Furniture and Fittings' });
  return out;
}
