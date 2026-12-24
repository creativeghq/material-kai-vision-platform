import { describe, expect, it } from 'vitest';
import { PerspectiveCamera, Vector3 } from 'three';

import {
  CUBE_FACES, compositeOver, currentPanoramas, directionToEquirect, equirectDirection, faceBasis, faceFovDeg, lookOf, panoramaHotspots, panoramaSignature, stitchEquirect,
} from '@/lib/scene/panorama';

const colourOf = (d: number[]) => [128 + 120 * d[0], 128 + 120 * d[1], 128 + 120 * d[2], 255];

function syntheticFace(i: number, size: number, margin: number) {
  const { f, r, u } = faceBasis(CUBE_FACES[i]);
  const tan = (size / 2) / (size / 2 - margin);
  const data = new Uint8ClampedArray(size * size * 4);
  for (let row = 0; row < size; row++) for (let col = 0; col < size; col++) {
    const x = ((col + 0.5) / size * 2 - 1) * tan;
    const y = (1 - (row + 0.5) / size * 2) * tan;
    const d = [0, 1, 2].map((k) => f[k] + r[k] * x + u[k] * y);
    const len = Math.hypot(d[0], d[1], d[2]);
    data.set(colourOf(d.map((v) => v / len)), (row * size + col) * 4);
  }
  return { data, size };
}

describe('360° panoramas', () => {
  it('each face basis is the one a three.js camera aimed the same way really has', () => {
    for (const face of CUBE_FACES) {
      const cam = new PerspectiveCamera(90, 1);
      cam.up.set(...face.up);
      cam.lookAt(...face.forward);
      cam.updateMatrixWorld();
      const { f, r, u } = faceBasis(face);
      const x = new Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
      const y = new Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
      const z = new Vector3().setFromMatrixColumn(cam.matrixWorld, 2);
      expect(x.toArray().map((v, k) => v - r[k]).every((v) => Math.abs(v) < 1e-6)).toBe(true);
      expect(y.toArray().map((v, k) => v - u[k]).every((v) => Math.abs(v) < 1e-6)).toBe(true);
      expect(z.toArray().map((v, k) => v + f[k]).every((v) => Math.abs(v) < 1e-6)).toBe(true);
    }
  });

  it('the stitched equirect shows every direction as the faces saw it, across every seam', () => {
    const size = 64; const margin = 4; const w = 256; const h = 128;
    const out = stitchEquirect(CUBE_FACES.map((_, i) => syntheticFace(i, size, margin)), w, h, margin);
    let worst = 0;
    for (let row = 0; row < h; row++) for (let col = 0; col < w; col++) {
      const want = colourOf(equirectDirection((col + 0.5) / w, (row + 0.5) / h));
      for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(out[(row * w + col) * 4 + c] - want[c]));
    }
    expect(worst).toBeLessThanOrEqual(3);
  });

  it('the margin widens the traced face past 90°', () => {
    expect(faceFovDeg(1024, 0)).toBeCloseTo(90, 6);
    expect(faceFovDeg(1024, 4)).toBeGreaterThan(90.4);
  });

  it('direction and equirect position are inverses, with +X at the middle column and +Y on the top row', () => {
    expect(equirectDirection(0.5, 0.5).map((v) => Math.round(v * 1e6) / 1e6)).toEqual([1, 0, 0]);
    expect(equirectDirection(0.3, 0)[1]).toBeCloseTo(1, 6);
    for (const [s, t] of [[0.1, 0.2], [0.7, 0.6], [0.95, 0.9]]) {
      const [s2, t2] = directionToEquirect(equirectDirection(s, t));
      expect(s2).toBeCloseTo(s, 6); expect(t2).toBeCloseTo(t, 6);
    }
  });

  it('a panorama goes stale when the home or the spot changes, and a stale one is never offered', () => {
    const camera = { position: [1, 1.6, 2] as [number, number, number], target: [0, 1.2, 0] as [number, number, number], fov: 60 };
    const sig = panoramaSignature('abc', camera);
    const views = [{ id: 'a', name: 'A', camera, panorama: { url: 'u', sig } }];
    expect(currentPanoramas(views, 'abc')[0].panorama).not.toBeNull();
    expect(currentPanoramas(views, 'abd')[0].panorama).toBeNull();
    expect(currentPanoramas([{ ...views[0], camera: { ...camera, position: [1.2, 1.6, 2] as [number, number, number] } }], 'abc')[0].panorama).toBeNull();
    expect(panoramaSignature('abc', { ...camera, target: [5, 5, 5] })).toBe(sig);
  });

  it('a hotspot points at the other panorama, on its floor, and skips views with none or too far', () => {
    const at = (id: string, x: number, z: number, pano = true) => ({ id, name: id, camera: { position: [x, 1.6, z] as [number, number, number], target: [x + 1, 1.6, z] as [number, number, number] }, panorama: pano ? { url: id, sig: id } : null });
    const here = at('a', 0, 0);
    const spots = panoramaHotspots(here, [here, at('b', 3, 0), at('c', 0, 3, false), at('d', 40, 0)]);
    expect(spots.map((s) => s.id)).toEqual(['b']);
    expect(spots[0].direction[0]).toBeGreaterThan(0.85);
    expect(spots[0].direction[1]).toBeLessThan(-0.3);
    expect(lookOf(here.camera).yaw).toBeCloseTo(0, 6);
  });

  it('the view outside lands only where it covers', () => {
    const base = new Uint8ClampedArray([10, 10, 10, 255, 10, 10, 10, 255]);
    compositeOver(base, new Uint8ClampedArray([200, 100, 50, 255, 0, 0, 0, 0]));
    expect([...base]).toEqual([200, 100, 50, 255, 10, 10, 10, 255]);
  });
});
