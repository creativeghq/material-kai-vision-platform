import { runServicePoints, type KitchenLayout } from '@/lib/scene/kitchenComposition';
import { toScene, type PlanFrame, type PlanOpening, type PlanWall } from '@/lib/scene/sceneGeometry';

export type TrimKind = 'skirting' | 'architrave' | 'board' | 'plate' | 'insert';

export interface TrimBox { kind: TrimKind; center: [number, number, number]; size: [number, number, number]; rotationY: number; round: number }

export interface TrimFace { side: 1 | -1; sockets: boolean }

export const TRIM = {
  skirting: { height_mm: 80, depth_mm: 14, round_mm: 3 },
  architrave: { width_mm: 70, depth_mm: 18, round_mm: 4, overlap_mm: 10 },
  board: { thick_mm: 25, proud_mm: 45, ends_mm: 40, round_mm: 4, min_sill_mm: 100 },
  plate: { side_mm: 86, depth_mm: 9, round_mm: 3, insert_mm: 56, insert_depth_mm: 3 },
  switch: { height_mm: 1100, from_opening_mm: 150 },
  socket: { height_mm: 300, min_run_mm: 1500, inset_mm: 400, width_mm: 150 },
} as const;

interface Span { from: number; to: number }

const FLOOR_CUT_MM = 10;
/** A wall's length runs to the centre of the walls it meets; a plate keeps this far from either end. */
const END_CLEAR_MM = 150;

function cutsOf(wall: PlanWall, openings: PlanOpening[], len: number, height: number) {
  return openings
    .filter((o) => o.wall_id === wall.id)
    .map((o) => ({ o, from: Math.max(0, o.offset_mm), to: Math.min(len, o.offset_mm + o.width_mm), sill: Math.max(0, o.sill_mm), head: Math.min(height, o.head_mm) }))
    .filter((c) => c.to > c.from && c.head > c.sill);
}

function freeSpans(span: Span, blocked: Span[]): Span[] {
  const out: Span[] = [];
  let at = span.from;
  for (const b of [...blocked].sort((x, y) => x.from - y.from)) {
    if (b.to <= at) continue;
    if (b.from >= span.to) break;
    if (b.from > at) out.push({ from: at, to: Math.min(b.from, span.to) });
    at = Math.max(at, b.to);
  }
  if (at < span.to) out.push({ from: at, to: span.to });
  return out.filter((s) => s.to - s.from > 1);
}

export function wallTrim(wall: PlanWall, openings: PlanOpening[], f: PlanFrame, heightMm: number, run: Span, faces: TrimFace[]): TrimBox[] {
  const dx = wall.x2_mm - wall.x1_mm;
  const dy = wall.y2_mm - wall.y1_mm;
  const len = Math.hypot(dx, dy);
  if (!(len > 0) || !faces.length) return [];
  const ux = dx / len; const uy = dy / len;
  const half = Math.max(wall.thickness_mm, 20) / 2;
  const height = wall.height_mm ?? heightMm;
  const rotationY = -Math.atan2(dy, dx);
  const span = { from: Math.max(0, run.from), to: Math.min(len, run.to) };
  const cuts = cutsOf(wall, openings, len, height).filter((c) => (c.from + c.to) / 2 >= span.from && (c.from + c.to) / 2 < span.to);
  const out: TrimBox[] = [];
  const box = (kind: TrimKind, side: 1 | -1, a0: number, a1: number, y0: number, y1: number, z0: number, z1: number, roundMm: number) => {
    if (a1 - a0 < 1 || y1 - y0 < 1 || z1 - z0 < 0.5) return;
    const a = (a0 + a1) / 2; const z = side * (z0 + z1) / 2;
    const [x, sz] = toScene(wall.x1_mm + ux * a - uy * z, wall.y1_mm + uy * a + ux * z, f);
    out.push({ kind, center: [x, (y0 + y1) / 2000, sz], size: [(a1 - a0) / 1000, (y1 - y0) / 1000, (z1 - z0) / 1000], rotationY, round: roundMm / 1000 });
  };
  const blockedAt = (y: number, pad = 0) => cuts.filter((c) => c.sill <= y && c.head >= y).map((c) => ({ from: c.from - pad, to: c.to + pad }));
  const plate = (side: 1 | -1, a: number, y: number, w: number) => {
    const p = TRIM.plate;
    box('plate', side, a - w / 2, a + w / 2, y - p.side_mm / 2, y + p.side_mm / 2, half, half + p.depth_mm, p.round_mm);
    const gap = (p.side_mm - p.insert_mm) / 2;
    box('insert', side, a - w / 2 + gap, a + w / 2 - gap, y - p.insert_mm / 2, y + p.insert_mm / 2, half + p.depth_mm - 0.5, half + p.depth_mm + p.insert_depth_mm, 1.5);
  };
  const fits = (a: number, w: number, y: number) => {
    const p = { from: a - w / 2, to: a + w / 2 };
    return p.from >= span.from + END_CLEAR_MM && p.to <= span.to - END_CLEAR_MM && !blockedAt(y, TRIM.architrave.width_mm).some((b) => b.from < p.to && b.to > p.from);
  };

  for (const { side, sockets } of faces) {
    const sk = TRIM.skirting;
    const floorCuts = cuts.filter((c) => c.sill <= FLOOR_CUT_MM).map((c) => ({ from: c.from, to: c.to }));
    for (const s of freeSpans(span, floorCuts)) box('skirting', side, s.from, s.to, 0, sk.height_mm, half, half + sk.depth_mm, sk.round_mm);

    for (const c of cuts) {
      const kind = c.o.kind;
      if (kind === 'door' || kind === 'opening') {
        const ar = TRIM.architrave;
        const top = Math.min(height - 5, c.head + ar.width_mm - ar.overlap_mm);
        const z1 = half + ar.depth_mm;
        box('architrave', side, c.from - ar.width_mm + ar.overlap_mm, c.from + ar.overlap_mm, 0, top, half, z1, ar.round_mm);
        box('architrave', side, c.to - ar.overlap_mm, c.to + ar.width_mm - ar.overlap_mm, 0, top, half, z1, ar.round_mm);
        if (top > c.head) box('architrave', side, c.from + ar.overlap_mm, c.to - ar.overlap_mm, c.head - ar.overlap_mm, top, half, z1 - 1, ar.round_mm);
        if (kind === 'door') {
          const sw = TRIM.switch;
          const reach = ar.width_mm - ar.overlap_mm + sw.from_opening_mm;
          const at = [c.to + reach, c.from - reach].find((a) => fits(a, TRIM.plate.side_mm, sw.height_mm));
          if (at !== undefined) plate(side, at, sw.height_mm, TRIM.plate.side_mm);
        }
      } else if (kind === 'window' && c.sill >= TRIM.board.min_sill_mm) {
        const b = TRIM.board;
        box('board', side, c.from - b.ends_mm, c.to + b.ends_mm, c.sill, c.sill + b.thick_mm, 0, half + b.proud_mm, b.round_mm);
      }
    }

    if (sockets) {
      const so = TRIM.socket;
      for (const s of freeSpans(span, blockedAt(so.height_mm))) {
        if (s.to - s.from < so.min_run_mm) continue;
        const afterDoor = cuts.some((c) => Math.abs(c.to - s.from) < 1);
        const a = afterDoor ? s.to - so.inset_mm : s.from + so.inset_mm;
        if (fits(a, so.width_mm, so.height_mm)) plate(side, a, so.height_mm, so.width_mm);
      }
    }
  }
  return out;
}

export function trimFaces(sides: { plus: string | null; minus: string | null; exterior: 'plus' | 'minus' | null }, wetRooms: ReadonlySet<string>): TrimFace[] {
  const out: TrimFace[] = [];
  if (sides.plus && sides.exterior !== 'plus') out.push({ side: 1, sockets: !wetRooms.has(sides.plus) });
  if (sides.minus && sides.exterior !== 'minus') out.push({ side: -1, sockets: !wetRooms.has(sides.minus) });
  return out;
}

export const WET_KINDS: ReadonlySet<string> = new Set(['toilet', 'bathtub', 'shower']);

export function worktopPlates(kind: string, wMm: number, dMm: number, hMm: number, layout: KitchenLayout | null | undefined): TrimBox[] {
  if (kind !== 'kitchen_base' && kind !== 'sink') return [];
  const p = TRIM.plate;
  const z0 = -dMm / 2;
  return runServicePoints({ kind, width_mm: wMm, height_mm: hMm, kitchen_layout: layout ?? null, label: '' })
    .filter((s) => (s.key === 'socket' || s.key === 'socket_dedicated') && s.height_mm - p.side_mm / 2 > hMm)
    .flatMap((s) => {
      const w = s.key === 'socket' && s.serves === 'Worktop' ? TRIM.socket.width_mm : p.side_mm;
      const x = -wMm / 2 + s.x_mm;
      const gap = (p.side_mm - p.insert_mm) / 2;
      const m = (v: number) => v / 1000;
      return [
        { kind: 'plate' as const, center: [m(x), m(s.height_mm), m(z0 + p.depth_mm / 2)] as [number, number, number], size: [m(w), m(p.side_mm), m(p.depth_mm)] as [number, number, number], rotationY: 0, round: m(p.round_mm) },
        { kind: 'insert' as const, center: [m(x), m(s.height_mm), m(z0 + p.depth_mm + p.insert_depth_mm / 2 - 0.5)] as [number, number, number], size: [m(w - gap * 2), m(p.insert_mm), m(p.insert_depth_mm)] as [number, number, number], rotationY: 0, round: 0.0015 },
      ];
    });
}
