import { levelAt, type PlanLevel } from '@/lib/scene/levels';
import { pointInPolygon, type PlanFrame, type PlanRoom } from '@/lib/scene/sceneGeometry';

export function cameraInRoom(position: readonly number[] | null | undefined, room: PlanRoom, levels: PlanLevel[], frame: PlanFrame): boolean {
  if (!position || room.outline.length < 3 || room.floor_void) return false;
  const storey = levelAt(levels, room.level_index ?? 0);
  const base = storey.elevation_mm / 1000;
  if (levels.length && (position[1] < base || position[1] >= base + Math.max(storey.height_mm, room.height_mm ?? 0) / 1000)) return false;
  return pointInPolygon(position[0] * 1000 + frame.cx, position[2] * 1000 + frame.cy, room.outline);
}

export const walkableRooms = <T extends PlanRoom>(rooms: T[]): T[] => rooms.filter((r) => r.outline.length >= 3 && !r.floor_void && !r.outdoor_kind);
