import { polygonAreaM2 } from '@/lib/scene/levels';
import { outdoorAreas } from '@/lib/scene/envelope';
import { describeObject, effectiveSize, polygonCentroid } from '@/lib/scene/sceneGeometry';
import { OUTDOOR_KIND_LABELS, ROOF_SHAPE_LABELS, WALL_KIND_LABELS, slotsForKind, type OutdoorKind, type WallKind } from '@/lib/scene/sceneReadSchema';
import { DEFAULT_SPLASH, describeObjectFinishes, describeTarget, finishSignature, objectSlotFinishes, resolveFinish, type SurfaceTarget } from '@/lib/scene/sceneSurfaces';
import type { LayoutEntry, SceneData, SceneObject, SceneObjectFinish, SceneProduct, SceneSurface } from '@/services/sceneStudioService';

export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const areaLabel = (outline: Array<[number, number]>) => `${polygonAreaM2(outline).toFixed(1)} m²`;

export interface RoomContents { objects: SceneObject[]; surfaces: SceneSurface[]; finishes: SceneObjectFinish[]; products: Record<string, SceneProduct> }

export const layoutOf = (objects: SceneObject[], finishes: SceneObjectFinish[]): Record<string, LayoutEntry> =>
  Object.fromEntries(objects.map((o) => [o.id, {
    colour_hex: o.colour_hex, product_id: o.product_id, x_mm: o.x_mm, y_mm: o.y_mm, rotation_deg: o.rotation_deg, removed: !!o.removed_at,
    finishes: finishSignature(o.id, finishes),
  }]));

export const targetOf = (s: SceneSurface): SurfaceTarget =>
  s.surface === 'zone' ? { roomId: s.room_id, surface: 'zone', wallId: s.wall_id ?? null, zoneKey: s.zone_key ?? '', u0: s.zone_u0_mm ?? 0, u1: s.zone_u1_mm ?? 0, v0: s.zone_v0_mm ?? 0, v1: s.zone_v1_mm ?? 0 }
    : s.surface === 'wall' ? { roomId: s.room_id, surface: 'wall', wallId: s.wall_id ?? '' }
    : s.surface === 'splash' ? { roomId: s.room_id, surface: 'splash', wallId: s.wall_id ?? '', fromMm: s.band_from_mm ?? DEFAULT_SPLASH.fromMm, toMm: s.band_to_mm ?? DEFAULT_SPLASH.toMm }
      : { roomId: s.room_id, surface: s.surface };


export const finishImage = (o: SceneObject, { finishes, products }: RoomContents): string | undefined => {
  const slots = objectSlotFinishes(o, finishes, products);
  return slotsForKind(o.kind).map((slot) => slots[slot]?.imageUrl).find((u): u is string => !!u && u.startsWith('https://'));
};

function wallLabel(data: SceneData, wallId: string | null, roomId: string): string | undefined {
  const wall = data.walls.find((w) => w.id === wallId);
  const room = data.rooms.find((r) => r.id === roomId);
  if (!wall || !room) return undefined;
  const [cx, cy] = polygonCentroid(room.outline);
  const mx = (wall.x1_mm + wall.x2_mm) / 2 - cx;
  const my = (wall.y1_mm + wall.y2_mm) / 2 - cy;
  const side = Math.abs(mx) > Math.abs(my) ? (mx > 0 ? 'right-hand' : 'left-hand') : (my > 0 ? 'bottom' : 'top');
  const len = Math.hypot(wall.x2_mm - wall.x1_mm, wall.y2_mm - wall.y1_mm) / 1000;
  return `the ${side} wall (${len.toFixed(1)} m, as drawn on the plan)`;
}

const objectLines = ({ objects, finishes, products }: RoomContents) => objects.filter((o) => !o.removed_at).map((o) => {
  const p = o.product_id ? products[o.product_id] : undefined;
  const base = describeObject(o.label, o.kind, effectiveSize(o, p), o.colour_hex, p?.name ?? null);
  const fin = describeObjectFinishes(o, finishes, products);
  return fin ? `${base}; ${fin}` : base;
});

function surfaceLines(data: SceneData, { surfaces, products }: RoomContents): string[] {
  const lines: string[] = [];
  for (const s of surfaces) {
    const room = data.rooms.find((r) => r.id === s.room_id);
    const f = resolveFinish(s, s.product_id ? products[s.product_id] : undefined);
    const what = f?.label ? `the product "${f.label}"${f.jointed ? `, laid as ${Math.round(f.tileW * 100)} × ${Math.round(f.tileL * 100)} cm pieces` : ''}` : s.colour_hex ? `colour ${s.colour_hex}` : null;
    if (!what) continue;
    const band = s.surface === 'splash' ? ` from ${Math.round((s.band_from_mm ?? 0) / 10)} to ${Math.round((s.band_to_mm ?? 0) / 10)} cm above the floor` : '';
    lines.push(`${describeTarget(s, room?.name ?? 'the room', wallLabel(data, s.wall_id, s.room_id))}${band}: ${what}`);
  }
  return lines;
}

function exteriorLines(data: SceneData, { products }: RoomContents): string[] {
  const finishWords = (productId: string | null, hex: string | null) =>
    (productId && products[productId]?.name ? `the product "${products[productId].name}"` : hex ? `colour ${hex}` : null);
  const lines: string[] = [];
  for (const r of data.roofs) {
    const what = finishWords(r.product_id, r.colour_hex);
    lines.push(`Roof over ${data.levels.find((l) => l.level_index === r.level_index)?.name ?? 'the house'}: ${ROOF_SHAPE_LABELS[r.shape].toLowerCase()}${r.shape === 'flat' ? '' : `, ${r.pitch_deg}° pitch`}${what ? `, covered in ${what}` : ''}`);
  }
  const whole = data.facades.find((f) => !f.wall_id);
  const wholeWhat = whole ? finishWords(whole.product_id, whole.colour_hex) : null;
  if (wholeWhat) lines.push(`Outside walls: ${wholeWhat}`);
  for (const z of outdoorAreas(data.rooms)) lines.push(`${OUTDOOR_KIND_LABELS[z.kind as OutdoorKind] ?? z.kind}: about ${z.areaM2.toFixed(0)} m²`);
  const runs = new Map<string, number>();
  for (const w of data.walls) if (w.wall_kind && w.wall_kind !== 'wall') runs.set(w.wall_kind, (runs.get(w.wall_kind) ?? 0) + Math.hypot(w.x2_mm - w.x1_mm, w.y2_mm - w.y1_mm) / 1000);
  for (const [k, m] of runs) lines.push(`${WALL_KIND_LABELS[k as WallKind]} round the plot: ${m.toFixed(0)} m`);
  return lines;
}

export const sceneLines = (data: SceneData, room: RoomContents, exterior: boolean): string[] =>
  [...objectLines(room), ...surfaceLines(data, room), ...(exterior ? exteriorLines(data, room) : [])];

export function materialImages(data: SceneData, room: RoomContents, exterior: boolean): string[] {
  const { objects, surfaces, products } = room;
  const urls: string[] = [];
  for (const o of objects) if (!o.removed_at && o.product_id && products[o.product_id]?.imageUrl) urls.push(products[o.product_id].imageUrl!);
  for (const o of objects) { const img = !o.removed_at ? finishImage(o, room) : undefined; if (img) urls.push(img); }
  for (const s of surfaces) {
    const f = resolveFinish(s, s.product_id ? products[s.product_id] : undefined);
    if (s.product_id && f?.imageUrl) urls.push(f.imageUrl);
  }
  if (exterior) for (const pid of [...data.roofs.map((r) => r.product_id), ...data.facades.map((f) => f.product_id)]) if (pid && products[pid]?.imageUrl) urls.unshift(products[pid].imageUrl!);
  return [...new Set(urls)].filter((u) => u.startsWith('https://')).slice(0, 6);
}
