import { Engine, Render, getRecommendedDeviceDescriptor } from '@meimu/mutracer';
import { THREESync } from '@meimu/mutracer/three';
import { Quaternion, Vector3, type OrthographicCamera, type PerspectiveCamera, type Scene } from 'three';

import { withTraceVisibility } from '@/components/features/scenestudio/traceView';

const PIXEL_BUDGET = 1_500_000;
const STILL_FOR_MS = 250;

export interface GpuTracer {
  step(width: number, height: number, deadline: number): boolean;
  present(): boolean;
  samples(): number;
  status(): string;
  exposure(value: number): void;
  hdr(): Promise<Float32Array>;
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
  engine.display.toneMapping = 'aces';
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
    exposure(value) { engine.display.toneMappingExposure = value; },
    hdr: () => render.readPixels('hdr').then((r) => r.data),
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
