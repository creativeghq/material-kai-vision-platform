import { cameraInRoom } from '@/lib/scene/cameraRoom';
import { planBounds, planFrame, type PlanRoom, type PlanWall } from '@/lib/scene/sceneGeometry';
import type { PlanLevel } from '@/lib/scene/levels';

export interface GalleryShot { url: string; name: string; before: string | null }
export interface GalleryRender { image_url: string; camera: { position: readonly number[] } | null; from_photo?: boolean }

/** A "before" is only ever the photo the design was read from, and only for a render made from that photo's camera. */
export function galleryShots(renders: GalleryRender[], rooms: PlanRoom[], walls: PlanWall[], levels: PlanLevel[], sourcePhoto: string | null): GalleryShot[] {
  const frame = planFrame(planBounds(rooms, walls));
  const seen = new Set<string>();
  return renders.flatMap((r) => {
    if (seen.has(r.image_url)) return [];
    seen.add(r.image_url);
    const room = rooms.find((q) => cameraInRoom(r.camera?.position, q, levels, frame));
    return [{ url: r.image_url, name: room?.name ?? 'Your Home', before: r.from_photo && sourcePhoto ? sourcePhoto : null }];
  });
}
