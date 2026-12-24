import { cameraInRoom } from '@/lib/scene/cameraRoom';
import { planBounds, toPlan, type Bounds, type PlanFrame, type PlanRoom, type PlanWall } from '@/lib/scene/sceneGeometry';
import type { PlanLevel } from '@/lib/scene/levels';

export interface InsetLevel { level: number; rooms: PlanRoom[]; walls: PlanWall[]; box: Bounds }

export function insetLevel(rooms: PlanRoom[], walls: PlanWall[], level: number): InsetLevel {
  const on = rooms.filter((r) => (r.level_index ?? 0) === level && r.outline.length >= 3 && !r.floor_void);
  const ws = walls.filter((w) => (w.level_index ?? 0) === level);
  const b = planBounds(on.length ? on : rooms, ws);
  const pad = Math.max(b.maxX - b.minX, b.maxY - b.minY) * 0.06 + 200;
  return { level, rooms: on, walls: ws, box: { minX: b.minX - pad, minY: b.minY - pad, maxX: b.maxX + pad, maxY: b.maxY + pad } };
}

export interface InsetMarker { x: number; y: number; deg: number; roomId: string | null; level: number | null }

export function insetMarker(
  position: readonly number[], heading: readonly [number, number], rooms: PlanRoom[], levels: PlanLevel[], frame: PlanFrame,
): InsetMarker {
  const [x, y] = toPlan(position[0], position[2], frame);
  const room = rooms.find((r) => cameraInRoom(position, r, levels, frame)) ?? null;
  const deg = (Math.atan2(heading[1], heading[0]) * 180) / Math.PI;
  return { x, y, deg, roomId: room?.id ?? null, level: room ? room.level_index ?? 0 : null };
}

export const insideBox = (m: { x: number; y: number }, b: Bounds) => m.x >= b.minX && m.x <= b.maxX && m.y >= b.minY && m.y <= b.maxY;
