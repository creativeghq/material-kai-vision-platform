import type { Object3D } from 'three';

/** Long enough for an eased door leaf to finish swinging shut. */
export const DOORS_SETTLE_MS = 1200;

/** Holds every door shut while light is baked or traced, so a bake, a Photo Mode picture and a 360° view see the home the same way. */
export function shutDoors(scene: Object3D): () => void {
  scene.userData.doorsShut = (scene.userData.doorsShut ?? 0) + 1;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    scene.userData.doorsShut -= 1;
    if (scene.userData.doorsShut <= 0) delete scene.userData.doorsShut;
  };
}

export const doorsShut = (scene: Object3D): boolean => (scene.userData.doorsShut ?? 0) > 0;

export const settleDoors = () => new Promise((r) => setTimeout(r, DOORS_SETTLE_MS));
