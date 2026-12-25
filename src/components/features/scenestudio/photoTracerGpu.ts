import { Engine, Render, getRecommendedDeviceDescriptor } from '@meimu/mutracer';
import { THREESync, fromTHREECamera } from '@meimu/mutracer/three';
import { PerspectiveCamera, Quaternion, Vector3, type OrthographicCamera, type Scene } from 'three';

import { withTraceVisibility } from '@/components/features/scenestudio/traceView';
import { PHOTO_EXPOSURE_GAIN, PHOTO_LENS, PHOTO_LOOK } from '@/lib/scene/photoFinish';

const PIXEL_BUDGET = 1_500_000;
const STILL_FOR_MS = 250;

export interface GpuTracer {
  step(width: number, height: number, deadline: number): boolean;
  present(): boolean;
  samples(): number;
  status(): string;
  exposure(value: number): void;
  hdr(): Promise<Float32Array>;
  picture(): Promise<Blob>;
  dispose(): void;
}

const at = new Vector3();
const facing = new Quaternion();
const size1 = new Vector3();
type Lens = PerspectiveCamera | OrthographicCamera;

/** Damping nudges the camera invisibly for seconds; each nudge would restart the picture. */
function follow(traced: Lens, camera: Lens) {
  camera.updateMatrixWorld();
  camera.matrixWorld.decompose(at, facing, size1);
  const fov = (c: Lens) => ('fov' in c ? `${c.fov}:${c.aspect}` : '') + c.zoom;
  if (traced.position.distanceTo(at) < 1e-4 && traced.quaternion.angleTo(facing) < 2e-5 && fov(traced) === fov(camera)) return;
  traced.copy(camera as PerspectiveCamera & OrthographicCamera, false);
  traced.position.copy(at);
  traced.quaternion.copy(facing);
  traced.updateMatrixWorld();
  traced.updateProjectionMatrix();
}

export async function createGpuTracer(canvas: HTMLCanvasElement, scene: Scene, camera: Lens, maxSamples: number, onLost: () => void): Promise<GpuTracer> {
  const gpu = (navigator as Navigator & { gpu?: GPU }).gpu;
  const adapter = await gpu?.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) throw new Error('No WebGPU adapter.');
  const device = await adapter.requestDevice(getRecommendedDeviceDescriptor(adapter));
  const engine = new Engine({ canvas, device });
  try {
    await engine.init();
  } catch (e) {
    engine.dispose();
    device.destroy();
    throw e;
  }
  const offLost = engine.on('devicelost', onLost);
  const traced = camera.clone();
  const sync = new THREESync(engine, { scene, camera: traced });
  const render = new Render(engine, { maxSamples, bounces: 6, batchSamples: true });
  render.setDenoiser({ type: 'oidn', schedule: 'progressive' }).catch(() => render.setDenoiser({ type: 'jnlm' }).catch(() => undefined));
  Object.assign(engine.display, PHOTO_LOOK, PHOTO_LENS);
  let size = '';
  let refill: AbortController | null = null;
  let disposed = false;
  let movedAt = 0;
  let shown = false;

  return {
    step(width, height, deadline) {
      if (`${width}x${height}` !== size) {
        size = `${width}x${height}`;
        engine.display.setSize(width, height);
        render.resolutionScale = Math.min(1, Math.sqrt(PIXEL_BUDGET / Math.max(1, width * height)));
      }
      refill?.abort();
      follow(traced, camera);
      withTraceVisibility(scene, () => sync.update());
      const changed = engine.update();
      const now = performance.now();
      if (changed) movedAt = now;
      if (now - movedAt < STILL_FOR_MS) return changed;
      refill = new AbortController();
      void render.refineUntil(deadline, { signal: refill.signal });
      return changed;
    },
    present() {
      if (render.samples === 0) shown = false;
      else if (!shown) shown = render.samples > 1 && !render.denoising;
      return shown && engine.display.present(render) === render;
    },
    samples: () => render.samples,
    status: () => render.status,
    exposure(value) { engine.display.toneMappingExposure = value * PHOTO_EXPOSURE_GAIN; },
    hdr: () => render.readPixels('hdr').then((r) => r.data),
    picture: () => engine.display.toBlob(render, { type: 'image/png' }),
    dispose() {
      if (disposed) return;
      disposed = true;
      refill?.abort();
      offLost();
      sync.dispose();
      render.dispose();
      engine.dispose();
      device.destroy();
    },
  };
}

export interface CubeTrace { faces: Array<{ data: Uint8ClampedArray; size: number }>; exposure: number }

const PROBE_SIDE = 192;

/** Six faces from one spot, one exposure for all of them, so the stitched panorama has no brightness step at a seam. */
export async function traceCubeFaces(scene: Scene, position: Vector3, opts: {
  size: number; fovDeg: number; samples: number; indoor: boolean; exposureOf(hdr: Float32Array): number;
  faces: ReadonlyArray<{ forward: [number, number, number]; up: [number, number, number] }>;
  onProgress(done: number): void; stop(): boolean;
}): Promise<CubeTrace> {
  const gpu = (navigator as Navigator & { gpu?: GPU }).gpu;
  const adapter = await gpu?.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) throw new Error('No WebGPU adapter.');
  const device = await adapter.requestDevice(getRecommendedDeviceDescriptor(adapter));
  const engine = new Engine({ canvas: document.createElement('canvas'), device });
  const cam = new PerspectiveCamera(opts.fovDeg, 1, 0.05, 500);
  const aim = (f: { forward: [number, number, number]; up: [number, number, number] }) => {
    cam.position.copy(position);
    cam.up.set(...f.up);
    cam.lookAt(position.x + f.forward[0], position.y + f.forward[1], position.z + f.forward[2]);
    cam.updateMatrixWorld();
    cam.updateProjectionMatrix();
    return fromTHREECamera(cam);
  };
  const abort = new AbortController();
  const check = () => { if (opts.stop()) { abort.abort(); throw new Error('Stopped.'); } };
  let sync: THREESync | null = null;
  const renders: Render[] = [];
  try {
    await engine.init();
    aim(opts.faces[0]);
    sync = new THREESync(engine, { scene, camera: cam });
    withTraceVisibility(scene, () => sync!.update());
    engine.update();
    const probe = new Render(engine, { width: PROBE_SIDE, height: PROBE_SIDE, maxSamples: 8, bounces: 4 });
    const render = new Render(engine, { width: opts.size, height: opts.size, maxSamples: opts.samples, bounces: 6 });
    renders.push(probe, render);
    await render.setDenoiser({ type: 'oidn' }).catch(() => render.setDenoiser({ type: 'jnlm' }).catch(() => undefined));
    Object.assign(engine.display, PHOTO_LOOK);
    let exposure = 0.85;
    if (opts.indoor) {
      const all = new Float32Array(PROBE_SIDE * PROBE_SIDE * 4 * opts.faces.length);
      for (const [i, f] of opts.faces.entries()) {
        check();
        await probe.converge({ samples: 8, camera: aim(f), signal: abort.signal });
        all.set((await probe.readPixels('hdr')).data, i * PROBE_SIDE * PROBE_SIDE * 4);
      }
      exposure = opts.exposureOf(all);
    }
    engine.display.toneMappingExposure = exposure * PHOTO_EXPOSURE_GAIN;
    const flat = document.createElement('canvas');
    flat.width = opts.size; flat.height = opts.size;
    const ctx = flat.getContext('2d', { willReadFrequently: true })!;
    const faces: CubeTrace['faces'] = [];
    for (const [i, f] of opts.faces.entries()) {
      check();
      await render.converge({
        samples: opts.samples, camera: aim(f), signal: abort.signal,
        onProgress: (p) => opts.onProgress((i + Math.min(1, p.samples / Math.max(1, p.targetSamples)) * 0.95) / opts.faces.length),
      });
      const bitmap = await createImageBitmap(await engine.display.toBlob(render, { type: 'image/png' }));
      ctx.clearRect(0, 0, opts.size, opts.size);
      ctx.drawImage(bitmap, 0, 0, opts.size, opts.size);
      bitmap.close();
      faces.push({ data: ctx.getImageData(0, 0, opts.size, opts.size).data, size: opts.size });
      opts.onProgress((i + 1) / opts.faces.length);
    }
    return { faces, exposure };
  } finally {
    abort.abort();
    sync?.dispose();
    for (const r of renders) r.dispose();
    engine.dispose();
    device.destroy();
  }
}
