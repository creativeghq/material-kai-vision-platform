// GENERATED MIRROR of src/lib/scene/roomLayout.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.

export interface PlacedItem { object_id: string; x_mm: number; y_mm: number; rotation_deg: number; elevation_mm: number }

interface Placeable { id: string; kind: string; room_id?: string | null; x_mm: number; y_mm: number; rotation_deg: number; elevation_mm?: number; removed_at?: string | null }

export const FIXED_KINDS: ReadonlySet<string> = new Set(['kitchen_base', 'sink', 'kitchen_wall', 'kitchen_tall', 'island', 'stairs']);

const near = (a: number, b: number, by: number) => Math.abs(a - b) < by;
const sameAngle = (a: number, b: number) => { const d = Math.abs(a - b) % 360; return Math.min(d, 360 - d) < 0.5; };

export const furnitureLayout = (objects: Placeable[], roomId: string): PlacedItem[] => objects
  .filter((o) => !o.removed_at && o.room_id === roomId && !FIXED_KINDS.has(o.kind))
  .map((o) => ({ object_id: o.id, x_mm: Number(o.x_mm), y_mm: Number(o.y_mm), rotation_deg: Number(o.rotation_deg), elevation_mm: Number(o.elevation_mm ?? 0) }));

export function layoutFits(layout: PlacedItem[], now: PlacedItem[]): boolean {
  const ids = new Set(now.map((p) => p.object_id));
  return layout.length === now.length && layout.every((p) => ids.has(p.object_id));
}

export function sameLayout(a: PlacedItem[], b: PlacedItem[]): boolean {
  const other = new Map(b.map((p) => [p.object_id, p]));
  return layoutFits(a, b) && a.every((p) => {
    const q = other.get(p.object_id)!;
    return near(p.x_mm, q.x_mm, 1) && near(p.y_mm, q.y_mm, 1) && near(p.elevation_mm, q.elevation_mm, 1) && sameAngle(p.rotation_deg, q.rotation_deg);
  });
}

export function placeLayout<T extends Placeable>(objects: T[], layout: PlacedItem[], roomId: string): T[] {
  const places = new Map(layout.map(({ object_id, ...at }) => [object_id, at]));
  return objects.map((o) => (o.room_id === roomId && places.has(o.id) ? { ...o, ...places.get(o.id)! } : o));
}
