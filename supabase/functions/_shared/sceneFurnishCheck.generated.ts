// GENERATED MIRROR of src/lib/scene/furnishCheck.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.

export interface FurnishRoom { id: string; name: string; outline: number[][] }
export interface FurnishOpening { kind: 'door' | 'window' | 'opening' | 'gate'; x1: number; y1: number; x2: number; y2: number; sill_mm: number }
export interface FurnishItem {
  room_id: string; kind: string; label: string; x_mm: number; y_mm: number; rotation_deg: number;
  width_mm: number; depth_mm: number; height_mm: number; elevation_mm: number; colour_hex?: string | null;
  fixed?: boolean;
}
export interface FurnishResult { items: FurnishItem[]; fixes: string[]; problems: string[] }
export interface LayoutProblems { outside: number; overlaps: number; facing_wall: number; off_wall: number; tight_gaps: number; door_blocked: number; window_blocked: number }

const WALL_BACKED = new Set(['bed', 'wardrobe', 'kitchen_base', 'kitchen_tall', 'sink', 'tv_unit', 'shelving', 'cabinet', 'desk', 'vanity', 'toilet', 'bathtub', 'fireplace', 'radiator', 'nightstand', 'appliance']);
const WALL_HUNG = new Set(['kitchen_wall', 'artwork', 'mirror', 'tv', 'curtain']);
const NEAR_WALL = new Set(['sofa']);
const LONG_SIDE_IS_WIDTH = new Set(['sofa', 'kitchen_base', 'kitchen_wall', 'tv_unit', 'wardrobe', 'shelving', 'sink', 'island', 'curtain', 'tv', 'desk', 'fireplace', 'radiator']);
const NO_COLLIDE = new Set(['rug', 'pendant', 'artwork', 'mirror', 'curtain', 'tv', 'kitchen_wall']);
const SEATS = new Set(['sofa', 'armchair']);
const PAIRED: Array<[Set<string>, Set<string>]> = [
  [new Set(['chair', 'stool']), new Set(['dining_table', 'island', 'desk', 'kitchen_base'])],
  [new Set(['sofa', 'armchair']), new Set(['coffee_table', 'side_table', 'lamp', 'plant'])],
  [new Set(['bed']), new Set(['nightstand', 'lamp'])],
  [new Set(['tv_unit']), new Set(['plant', 'lamp', 'shelving'])],
  [new Set(['kitchen_base', 'sink', 'kitchen_tall', 'appliance']), new Set(['kitchen_base', 'sink', 'kitchen_tall', 'appliance'])],
  [new Set(['nightstand', 'side_table']), new Set(['lamp', 'plant'])],
  [new Set(['stool', 'chair']), new Set(['stool', 'chair'])],
];
const WALKWAY_MM = 800;
const WALL_GAP_MM = 10;

const rad = (d: number) => (d * Math.PI) / 180;
const norm360 = (d: number) => ((Math.round(d) % 360) + 360) % 360;
const isPaired = (a: string, b: string) => PAIRED.some(([p, q]) => (p.has(a) && q.has(b)) || (p.has(b) && q.has(a)));
const onFloor = (i: FurnishItem) => i.elevation_mm < 300 && !NO_COLLIDE.has(i.kind);

export interface Edge { ax: number; ay: number; bx: number; by: number; len: number; ux: number; uy: number; nx: number; ny: number }

function insidePoly(x: number, y: number, poly: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]; const [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function edgesOf(poly: number[][]): Edge[] {
  return poly.map((p, i) => {
    const q = poly[(i + 1) % poly.length];
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    const ux = (q[0] - p[0]) / len; const uy = (q[1] - p[1]) / len;
    let nx = -uy; let ny = ux;
    const mx = (p[0] + q[0]) / 2; const my = (p[1] + q[1]) / 2;
    if (!insidePoly(mx + nx * 20, my + ny * 20, poly)) { nx = -nx; ny = -ny; }
    return { ax: p[0], ay: p[1], bx: q[0], by: q[1], len, ux, uy, nx, ny };
  }).filter((e) => e.len > 300);
}

export const project = (e: Edge, x: number, y: number) => ({ t: (x - e.ax) * e.ux + (y - e.ay) * e.uy, d: (x - e.ax) * e.nx + (y - e.ay) * e.ny });

function box(i: FurnishItem) {
  const c = Math.abs(Math.cos(rad(i.rotation_deg))); const s = Math.abs(Math.sin(rad(i.rotation_deg)));
  const hx = (i.width_mm * c + i.depth_mm * s) / 2; const hy = (i.width_mm * s + i.depth_mm * c) / 2;
  return { x0: i.x_mm - hx, x1: i.x_mm + hx, y0: i.y_mm - hy, y1: i.y_mm + hy };
}
type Box = ReturnType<typeof box>;
const overlapArea = (a: Box, b: Box) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
const gapBetween = (a: Box, b: Box) => {
  const gx = Math.max(a.x0 - b.x1, b.x0 - a.x1); const gy = Math.max(a.y0 - b.y1, b.y0 - a.y1);
  if (gx > 0 && gy > 0) return Math.hypot(gx, gy);
  return Math.max(gx, gy);
};

const rotationFacing = (nx: number, ny: number) => norm360((Math.atan2(-nx, ny) * 180) / Math.PI);
const frontOf = (r: number) => ({ x: -Math.sin(rad(r)), y: Math.cos(rad(r)) });

interface Zone { box: Box; label: string; tallerThan: number; nx: number; ny: number }

function zonesOf(room: FurnishRoom, edges: Edge[], openings: FurnishOpening[]): Zone[] {
  const zones: Zone[] = [];
  for (const o of openings) {
    const mx = (o.x1 + o.x2) / 2; const my = (o.y1 + o.y2) / 2;
    const width = Math.hypot(o.x2 - o.x1, o.y2 - o.y1);
    const e = edges.find((ed) => { const p = project(ed, mx, my); return Math.abs(p.d) < 260 && p.t > -50 && p.t < ed.len + 50; });
    if (!e) continue;
    const p = project(e, mx, my);
    const reach = o.kind === 'window' ? 300 : Math.max(width, 700);
    const corners = [[p.t - width / 2 - 50, 0], [p.t + width / 2 + 50, 0], [p.t - width / 2 - 50, reach], [p.t + width / 2 + 50, reach]]
      .map(([t, d]) => [e.ax + e.ux * t + e.nx * d, e.ay + e.uy * t + e.ny * d]);
    const xs = corners.map((c) => c[0]); const ys = corners.map((c) => c[1]);
    zones.push({
      box: { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) },
      label: o.kind === 'window' ? `the window in ${room.name}` : `the ${o.kind === 'opening' ? 'opening' : 'door'} of ${room.name}`,
      tallerThan: o.kind === 'window' ? o.sill_mm : -1, nx: e.nx, ny: e.ny,
    });
  }
  return zones;
}

const blocks = (i: FurnishItem, z: Zone) => {
  if (z.tallerThan < 0) return onFloor(i);
  if (!onFloor(i) || i.kind === 'radiator' || i.elevation_mm + i.height_mm <= z.tallerThan + 20) return false;
  const f = frontOf(i.rotation_deg);
  return !(WALL_BACKED.has(i.kind) || NEAR_WALL.has(i.kind)) || f.x * z.nx + f.y * z.ny > 0.5;
};

function nearestEdge(edges: Edge[], i: FurnishItem): { e: Edge; t: number; d: number } {
  let best = { e: edges[0], t: 0, d: Infinity };
  for (const e of edges) {
    const p = project(e, i.x_mm, i.y_mm);
    const tc = Math.min(Math.max(p.t, 0), e.len);
    const dist = Math.hypot(p.t - tc, Math.abs(p.d - i.depth_mm / 2));
    if (p.d > -50 && dist < best.d) best = { e, t: p.t, d: dist };
  }
  return best;
}

function backOnto(i: FurnishItem, e: Edge, t: number) {
  const half = i.width_mm / 2;
  const tc = e.len >= i.width_mm ? Math.min(Math.max(t, half), e.len - half) : e.len / 2;
  const d = i.depth_mm / 2 + WALL_GAP_MM;
  i.x_mm = Math.round(e.ax + e.ux * tc + e.nx * d);
  i.y_mm = Math.round(e.ay + e.uy * tc + e.ny * d);
  i.rotation_deg = rotationFacing(e.nx, e.ny);
}

function clampInside(i: FurnishItem, room: FurnishRoom) {
  const xs = room.outline.map((p) => p[0]); const ys = room.outline.map((p) => p[1]);
  const b = box(i);
  const dx = b.x0 < Math.min(...xs) ? Math.min(...xs) - b.x0 : b.x1 > Math.max(...xs) ? Math.max(...xs) - b.x1 : 0;
  const dy = b.y0 < Math.min(...ys) ? Math.min(...ys) - b.y0 : b.y1 > Math.max(...ys) ? Math.max(...ys) - b.y1 : 0;
  i.x_mm = Math.round(i.x_mm + dx); i.y_mm = Math.round(i.y_mm + dy);
  return Math.abs(dx) + Math.abs(dy);
}

const fitsInside = (b: Box, room: FurnishRoom) =>
  [[b.x0 + 5, b.y0 + 5], [b.x1 - 5, b.y0 + 5], [b.x0 + 5, b.y1 - 5], [b.x1 - 5, b.y1 - 5]].every(([x, y]) => insidePoly(x, y, room.outline));

const priority = (i: FurnishItem) => (i.fixed ? 1e12 : 0) + (WALL_BACKED.has(i.kind) ? 1e9 : i.kind === 'island' ? 5e8 : 0) + i.width_mm * i.depth_mm;

function pushOut(m: FurnishItem, fixed: Box, room: FurnishRoom, others: Box[], clearance: number, riders: Map<FurnishItem, FurnishItem[]>): boolean {
  const b = box(m);
  const cands: Array<[number, number]> = [
    [fixed.x1 + clearance - b.x0, 0], [fixed.x0 - clearance - b.x1, 0], [0, fixed.y1 + clearance - b.y0], [0, fixed.y0 - clearance - b.y1],
  ];
  const backed = WALL_BACKED.has(m.kind) || WALL_HUNG.has(m.kind);
  const along = backed ? frontOf(m.rotation_deg) : null;
  const options = cands
    .filter(([dx, dy]) => !along || Math.abs(dx * along.x + dy * along.y) < 1)
    .map(([dx, dy]) => ({ dx, dy, b: { x0: b.x0 + dx, x1: b.x1 + dx, y0: b.y0 + dy, y1: b.y1 + dy } }))
    .filter((o) => fitsInside(o.b, room) && (riders.get(m) ?? []).every((r) => {
      const rb = box(r);
      return fitsInside({ x0: rb.x0 + o.dx, x1: rb.x1 + o.dx, y0: rb.y0 + o.dy, y1: rb.y1 + o.dy }, room);
    }))
    .sort((p, q) => {
      const hits = (o: typeof p) => others.filter((x) => overlapArea(o.b, x) > 0).length;
      return hits(p) - hits(q) || Math.hypot(p.dx, p.dy) - Math.hypot(q.dx, q.dy);
    });
  const pick = options[0];
  if (!pick) return false;
  for (const it of [m, ...(riders.get(m) ?? [])]) { it.x_mm = Math.round(it.x_mm + pick.dx); it.y_mm = Math.round(it.y_mm + pick.dy); }
  return true;
}

export function checkLayout(rooms: FurnishRoom[], openings: FurnishOpening[], proposed: FurnishItem[]): FurnishResult {
  const fixes: string[] = [];
  const problems: string[] = [];
  const items = proposed.map((p) => ({ ...p }));
  for (const room of rooms) {
    const edges = edgesOf(room.outline);
    if (!edges.length) continue;
    const zones = zonesOf(room, edges, openings);
    const mine = items.filter((i) => i.room_id === room.id);

    for (const i of mine.filter((m) => !m.fixed)) {
      const snapped = Math.round(i.rotation_deg / 90) * 90;
      if (Math.abs(snapped - i.rotation_deg) <= 20) i.rotation_deg = norm360(snapped);
      if (LONG_SIDE_IS_WIDTH.has(i.kind) && i.depth_mm > i.width_mm * 1.2) {
        [i.width_mm, i.depth_mm] = [i.depth_mm, i.width_mm];
        fixes.push(`${i.label}: its width and depth were swapped; corrected.`);
      }
      const wallKind = WALL_BACKED.has(i.kind) || WALL_HUNG.has(i.kind);
      const near = nearestEdge(edges, i);
      if (wallKind || (NEAR_WALL.has(i.kind) && near.d < 700)) {
        const before = { x: i.x_mm, y: i.y_mm, r: i.rotation_deg };
        backOnto(i, near.e, near.t);
        const moved = Math.hypot(i.x_mm - before.x, i.y_mm - before.y);
        if (moved > 60 || before.r !== i.rotation_deg) {
          fixes.push(`${i.label}: set back against the wall${before.r !== i.rotation_deg ? ', facing into the room' : ''} (moved ${Math.round(moved)} mm).`);
        }
      } else if (clampInside(i, room) > 20) {
        fixes.push(`${i.label}: pulled back inside ${room.name}.`);
      }
    }

    const riders = new Map<FurnishItem, FurnishItem[]>();
    for (const host of mine.filter((h) => onFloor(h) && h.kind !== 'rug')) {
      const hb = box(host);
      const on = mine.filter((r) => r !== host && !onFloor(r) && r.elevation_mm >= 300 && r.elevation_mm <= host.height_mm + 50
        && r.x_mm > hb.x0 && r.x_mm < hb.x1 && r.y_mm > hb.y0 && r.y_mm < hb.y1);
      const beside = host.kind === 'bed' ? mine.filter((n) => n.kind === 'nightstand' && gapBetween(hb, box(n)) < 150) : [];
      const all = [...on, ...beside];
      for (const b of beside) {
        const bb = box(b);
        all.push(...mine.filter((r) => !onFloor(r) && r.elevation_mm >= 300 && r.x_mm > bb.x0 && r.x_mm < bb.x1 && r.y_mm > bb.y0 && r.y_mm < bb.y1));
      }
      if (all.length) riders.set(host, [...new Set(all)]);
    }
    const riding = new Set([...riders.values()].flat());

    const tv = mine.find((i) => i.kind === 'tv' || i.kind === 'tv_unit');
    for (const i of mine.filter((m) => !m.fixed)) {
      let target: { x: number; y: number } | null = null;
      if (SEATS.has(i.kind) && tv && !WALL_BACKED.has(i.kind)) target = { x: tv.x_mm, y: tv.y_mm };
      if (i.kind === 'stool' || i.kind === 'chair') {
        const table = mine.filter((t) => t.kind === 'island' || t.kind === 'dining_table' || t.kind === 'desk')
          .sort((a, b) => Math.hypot(a.x_mm - i.x_mm, a.y_mm - i.y_mm) - Math.hypot(b.x_mm - i.x_mm, b.y_mm - i.y_mm))[0];
        if (table) target = { x: table.x_mm, y: table.y_mm };
      }
      if (!target) continue;
      const want = rotationFacing(target.x - i.x_mm, target.y - i.y_mm);
      const quarter = norm360(Math.round(want / 90) * 90);
      const front = frontOf(i.rotation_deg);
      if (front.x * (target.x - i.x_mm) + front.y * (target.y - i.y_mm) <= 0) {
        i.rotation_deg = quarter;
        fixes.push(`${i.label}: turned to face the ${tv && SEATS.has(i.kind) ? 'TV' : 'table'}.`);
      }
    }

    for (let pass = 0; pass < 40; pass++) {
      let changed = false;
      const floor = mine.filter(onFloor).sort((a, b) => priority(b) - priority(a) || Number(riding.has(a)) - Number(riding.has(b)));
      for (const z of zones) {
        for (const i of mine.filter((m) => !m.fixed && blocks(m, z))) {
          if (overlapArea(box(i), z.box) <= 0) continue;
          const others = floor.filter((o) => o !== i).map(box);
          if (pushOut(i, z.box, room, others, 20, riders)) { fixes.push(`${i.label}: moved clear of ${z.label}.`); changed = true; }
        }
      }
      for (let a = 0; a < floor.length; a++) {
        for (let b = a + 1; b < floor.length; b++) {
          const [keep, move] = riding.has(floor[a]) && !riding.has(floor[b]) ? [floor[b], floor[a]] : [floor[a], floor[b]];
          const ov = overlapArea(box(keep), box(move));
          if (ov <= 0 || move.fixed) continue;
          if (isPaired(keep.kind, move.kind) && ov < 0.35 * Math.min(keep.width_mm * keep.depth_mm, move.width_mm * move.depth_mm)) continue;
          const others = floor.filter((o) => o !== move && o !== keep).map(box).concat(zones.filter((z) => blocks(move, z)).map((z) => z.box));
          if (pushOut(move, box(keep), room, others, 20, riders)) { fixes.push(`${move.label}: moved off ${keep.label}.`); changed = true; }
        }
      }
      if (!changed) break;
    }

    const floor = mine.filter(onFloor);
    for (let a = 0; a < floor.length; a++) {
      for (let b = a + 1; b < floor.length; b++) {
        const [p, q] = priority(floor[a]) >= priority(floor[b]) ? [floor[a], floor[b]] : [floor[b], floor[a]];
        if (isPaired(p.kind, q.kind)) continue;
        const g = gapBetween(box(p), box(q));
        if (g <= 60 || g >= 600) continue;
        if (WALL_BACKED.has(q.kind) && WALL_BACKED.has(p.kind)) continue;
        if (riding.has(q) || q.fixed) continue;
        const others = floor.filter((o) => o !== p && o !== q && !(riders.get(q) ?? []).includes(o)).map(box)
          .concat(zones.filter((z) => blocks(q, z)).map((z) => z.box));
        const moved = [q, ...(riders.get(q) ?? [])];
        const before = moved.map((m) => ({ m, x: m.x_mm, y: m.y_mm }));
        if (pushOut(q, box(p), room, others, WALKWAY_MM, riders) && !others.some((o) => overlapArea(box(q), o) > 0)) {
          fixes.push(`${q.label}: moved to leave an ${WALKWAY_MM} mm walkway from ${p.label}.`);
        } else {
          for (const b of before) { b.m.x_mm = b.x; b.m.y_mm = b.y; }
        }
      }
    }
  }
  for (const room of rooms) {
    const report = layoutProblems([room], openings, items, true) as unknown as string[];
    problems.push(...report);
  }
  return { items, fixes: [...new Set(fixes)], problems };
}

export function layoutProblems(rooms: FurnishRoom[], openings: FurnishOpening[], items: FurnishItem[], describe = false): LayoutProblems | string[] {
  const n: LayoutProblems = { outside: 0, overlaps: 0, facing_wall: 0, off_wall: 0, tight_gaps: 0, door_blocked: 0, window_blocked: 0 };
  const said: string[] = [];
  for (const room of rooms) {
    const edges = edgesOf(room.outline);
    if (!edges.length) continue;
    const zones = zonesOf(room, edges, openings);
    const mine = items.filter((i) => i.room_id === room.id);
    for (const i of mine) {
      if (i.kind !== 'rug' && !fitsInside(box(i), room)) { n.outside++; said.push(`${i.label} goes through a wall of ${room.name}.`); }
      if (WALL_BACKED.has(i.kind)) {
        const f = frontOf(i.rotation_deg);
        const gapTo = (aligned: (e: Edge) => boolean) => Math.min(Infinity, ...edges.filter(aligned).map((e) => {
          const p = project(e, i.x_mm, i.y_mm);
          return p.t > 0 && p.t < e.len && p.d > 0 ? Math.abs(p.d - i.depth_mm / 2) : Infinity;
        }));
        const back = gapTo((e) => f.x * e.nx + f.y * e.ny > 0.5);
        const front = gapTo((e) => f.x * e.nx + f.y * e.ny < -0.5);
        if (front <= 150 && back > 150) { n.facing_wall++; said.push(`${i.label} faces the wall.`); }
        else if (back > 150) { n.off_wall++; said.push(`${i.label} stands ${back === Infinity ? 'away from any wall' : `${Math.round(back)} mm off its wall`}.`); }
      }
      for (const z of zones) if (blocks(i, z) && overlapArea(box(i), z.box) > 0) {
        if (z.tallerThan < 0) n.door_blocked++; else n.window_blocked++;
        said.push(`${i.label} blocks ${z.label}.`);
      }
    }
    const floor = mine.filter(onFloor);
    for (let a = 0; a < floor.length; a++) {
      for (let b = a + 1; b < floor.length; b++) {
        const p = floor[a]; const q = floor[b];
        const ov = overlapArea(box(p), box(q));
        const paired = isPaired(p.kind, q.kind);
        if (ov > 0 && !(paired && ov < 0.35 * Math.min(p.width_mm * p.depth_mm, q.width_mm * q.depth_mm))) { n.overlaps++; said.push(`${p.label} and ${q.label} overlap.`); continue; }
        const g = gapBetween(box(p), box(q));
        if (!paired && g > 60 && g < 600 && !(WALL_BACKED.has(p.kind) && WALL_BACKED.has(q.kind))) { n.tight_gaps++; said.push(`Only ${Math.round(g)} mm between ${p.label} and ${q.label}.`); }
      }
    }
  }
  return describe ? said : n;
}
