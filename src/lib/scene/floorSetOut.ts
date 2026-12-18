import type { PlanRoom } from '@/lib/scene/sceneGeometry';
import { resolveFinish } from '@/lib/scene/sceneSurfaces';
import type { SceneProduct, SceneSurface } from '@/services/sceneStudioService';

export interface FloorSetOutGroup {
  product_id: string;
  tileLabel: string;
  tileLengthMm: number;
  tileWidthMm: number;
  rooms: Array<{ label: string; width_m: number; depth_m: number; stated: boolean }>;
}

function polygonArea(pts: ReadonlyArray<readonly [number, number]>): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a) / 2;
}

export function floorSetOutGroups(rooms: PlanRoom[], surfaces: SceneSurface[], products: Record<string, SceneProduct>): FloorSetOutGroup[] {
  const groups = new Map<string, FloorSetOutGroup>();
  for (const s of surfaces) {
    if (s.surface !== 'floor' || !s.product_id) continue;
    const product = products[s.product_id];
    const room = rooms.find((r) => r.id === s.room_id);
    const finish = product ? resolveFinish(s, product) : null;
    if (!room || room.floor_void || room.outline.length < 3 || !finish?.jointed) continue;
    const xs = room.outline.map((p) => p[0]);
    const ys = room.outline.map((p) => p[1]);
    const w = Math.max(...xs) - Math.min(...xs);
    const d = Math.max(...ys) - Math.min(...ys);
    if (w < 300 || d < 300) continue;
    const rectangular = Math.abs(polygonArea(room.outline) - w * d) <= 0.01 * w * d;
    const g = groups.get(product.id) ?? {
      product_id: product.id, tileLabel: finish.label ?? product.name,
      tileLengthMm: Math.round(Math.max(finish.tileW, finish.tileL) * 1000), tileWidthMm: Math.round(Math.min(finish.tileW, finish.tileL) * 1000), rooms: [],
    };
    g.rooms.push({ label: rectangular ? room.name : `${room.name} (not a rectangle; its outer box)`, width_m: w / 1000, depth_m: d / 1000, stated: rectangular });
    groups.set(product.id, g);
  }
  return [...groups.values()];
}
