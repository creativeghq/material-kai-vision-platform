/** A path-traced 360° panorama from one spot: MuTracer cube faces stitched to a 2:1 equirect, or three-gpu-pathtracer's EquirectCamera without WebGPU. */
import { Color, MeshBasicMaterial, PerspectiveCamera, SRGBColorSpace, WebGLRenderTarget, type Object3D, type Scene, type Vector3, type WebGLRenderer } from 'three';
import { EquirectCamera, WebGLPathTracer } from 'three-gpu-pathtracer';

import { disposeTracer, hasWebGPU } from '@/components/features/scenestudio/PhotoMode';
import { daylightSky } from '@/components/features/scenestudio/daylightSky';
import { SKY_INTENSITY } from '@/lib/scene/photoFinish';
import { photoExposure, readFloatPixels } from '@/components/features/scenestudio/photoDenoiser';
import { drawOutdoorsOver } from '@/components/features/scenestudio/outdoorsOverlay';
import { withTraceView } from '@/components/features/scenestudio/traceView';
import { settleDoors, shutDoors } from '@/components/features/scenestudio/doorsShut';
import {
  CUBE_FACES, FACE_MARGIN, FACE_SIZE, PANORAMA_HEIGHT, PANORAMA_WIDTH, compositeOver, faceFovDeg, stitchEquirect, type FaceImage,
} from '@/lib/scene/panorama';

const GPU_SAMPLES = 96;
const WEBGL_SAMPLES = 128;
const JPEG_QUALITY = 0.86;

export interface Panorama { blob: Blob; engine: 'mutracer' | 'three-gpu-pathtracer'; width: number; height: number; ms: number }

interface Options { indoor: boolean; onProgress(done: number): void; stop(): boolean; samples?: number }

function faceCamera(position: Vector3, size: number): { cam: PerspectiveCamera; aim(i: number): PerspectiveCamera } {
  const cam = new PerspectiveCamera(faceFovDeg(size, FACE_MARGIN), 1, 0.05, 500);
  return {
    cam,
    aim(i) {
      const f = CUBE_FACES[i];
      cam.position.copy(position);
      cam.up.set(...f.up);
      cam.lookAt(position.x + f.forward[0], position.y + f.forward[1], position.z + f.forward[2]);
      cam.updateMatrixWorld();
      cam.updateProjectionMatrix();
      return cam;
    },
  };
}

const hasOutdoors = (scene: Object3D) => {
  let found = false;
  scene.traverse((o) => { if (o.userData?.outdoors && o.userData.helper && o.parent?.visible) found = true; });
  return found;
};

/** The view outside each window, rasterised per face like Photo Mode draws it; transparent everywhere else. */
function outdoorFaces(gl: WebGLRenderer, scene: Scene, position: Vector3, size: number): FaceImage[] | null {
  if (!hasOutdoors(scene)) return null;
  const rt = new WebGLRenderTarget(size, size, { depthBuffer: true });
  rt.texture.colorSpace = SRGBColorSpace;
  const depthOnly = new MeshBasicMaterial({ colorWrite: false });
  const { aim } = faceCamera(position, size);
  const before = { target: gl.getRenderTarget(), alpha: gl.getClearAlpha(), colour: gl.getClearColor(new Color()) };
  const row = new Uint8Array(size * 4);
  try {
    return CUBE_FACES.map((_, i) => {
      gl.setRenderTarget(rt);
      gl.setClearColor(0x000000, 0);
      gl.clear(true, true, true);
      drawOutdoorsOver(gl, scene, aim(i), depthOnly);
      const data = new Uint8Array(size * size * 4);
      gl.readRenderTargetPixels(rt, 0, 0, size, size, data);
      for (let y = 0; y < size / 2; y++) {
        const a = y * size * 4; const b = (size - 1 - y) * size * 4;
        row.set(data.subarray(a, a + size * 4)); data.copyWithin(a, b, b + size * 4); data.set(row, b);
      }
      return { data, size };
    });
  } finally {
    gl.setRenderTarget(before.target);
    gl.setClearColor(before.colour, before.alpha);
    rt.dispose();
    depthOnly.dispose();
  }
}

const aces = (v: number) => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081);
const srgb = (x: number) => Math.round(255 * Math.min(1, Math.max(0, x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055)));

/** three's ACESFilmicToneMapping, so the WebGL fallback looks like the live Photo Mode picture. */
function toneMap(hdr: Float32Array, width: number, height: number, exposure: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  const k = exposure / 0.6;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4; const o = ((height - 1 - y) * width + x) * 4;
    const r = hdr[i] * k; const g = hdr[i + 1] * k; const b = hdr[i + 2] * k;
    const a0 = aces(0.59719 * r + 0.35458 * g + 0.04823 * b);
    const a1 = aces(0.076 * r + 0.90834 * g + 0.01566 * b);
    const a2 = aces(0.0284 * r + 0.13383 * g + 0.83777 * b);
    out[o] = srgb(1.60475 * a0 - 0.53108 * a1 - 0.07367 * a2);
    out[o + 1] = srgb(-0.10208 * a0 + 1.10813 * a1 - 0.00605 * a2);
    out[o + 2] = srgb(-0.00327 * a0 - 0.07276 * a1 + 1.07602 * a2);
    out[o + 3] = 255;
  }
  return out;
}

/** Counts WebGL context resets. A restored context re-uploads data textures but not the tracer's texture array (a render target it caches by hash), so every textured surface traces black. */
function contextResets(gl: WebGLRenderer): { count(): number; lost(): boolean; restored(ms: number): Promise<boolean>; off(): void } {
  const el = gl.domElement;
  let resets = 0; let down = false;
  const onLost = () => { down = true; resets += 1; };
  const onRestored = () => { down = false; };
  el.addEventListener('webglcontextlost', onLost);
  el.addEventListener('webglcontextrestored', onRestored);
  return {
    count: () => resets,
    lost: () => down || gl.getContext().isContextLost(),
    async restored(ms) {
      for (const until = performance.now() + ms; performance.now() < until;) {
        if (!down && !gl.getContext().isContextLost()) return true;
        await new Promise((r) => setTimeout(r, 100));
      }
      return false;
    },
    off() { el.removeEventListener('webglcontextlost', onLost); el.removeEventListener('webglcontextrestored', onRestored); },
  };
}

async function traceOnce(gl: WebGLRenderer, scene: Scene, position: Vector3, opts: Options, gone: () => boolean): Promise<Uint8ClampedArray | null> {
  const tracer = new WebGLPathTracer(gl);
  const inner = (tracer as unknown as { _pathTracer: { setSize(w: number, h: number): void; update(): void; samples: number; target: WebGLRenderTarget; tiles: { set(x: number, y: number): void }; isCompiling: boolean } })._pathTracer;
  const samples = opts.samples ?? WEBGL_SAMPLES;
  try {
    tracer.bounces = 6;
    tracer.filterGlossyFactor = 0.5;
    const cam = new EquirectCamera();
    cam.position.copy(position);
    cam.updateMatrixWorld();
    withTraceView(scene, () => tracer.setScene(scene, cam));
    inner.tiles.set(2, 2);
    inner.setSize(PANORAMA_WIDTH, PANORAMA_HEIGHT);
    for (let guard = 0; inner.samples < samples; guard++) {
      if (opts.stop()) throw new Error('Stopped.');
      if (gone()) return null;
      inner.update();
      if (inner.isCompiling || guard % 2 === 0) await new Promise((r) => requestAnimationFrame(r));
      opts.onProgress(Math.min(0.97, inner.samples / samples * 0.97));
    }
    const hdr = await readFloatPixels(gl, inner.target);
    if (gone()) return null;
    return toneMap(hdr, PANORAMA_WIDTH, PANORAMA_HEIGHT, opts.indoor ? photoExposure(hdr) : 0.85);
  } finally {
    disposeTracer(tracer);
  }
}

async function equirectOnWebGL(gl: WebGLRenderer, scene: Scene, position: Vector3, opts: Options): Promise<Uint8ClampedArray> {
  const resets = contextResets(gl);
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      const at = resets.count();
      const image = await traceOnce(gl, scene, position, opts, () => resets.count() !== at || resets.lost());
      if (image) return image;
      console.warn('[panorama] the WebGL context was reset mid-trace; starting again with a fresh tracer');
      if (!(await resets.restored(10_000))) break;
    }
    throw new Error('The graphics card reset while rendering the 360° view. Close other 3D tabs and try again.');
  } finally {
    resets.off();
  }
}

async function encode(rgba: Uint8ClampedArray, width: number, height: number): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  canvas.getContext('2d')!.putImageData(new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The panorama could not be encoded.'))), 'image/jpeg', JPEG_QUALITY));
}

export async function renderPanorama(gl: WebGLRenderer, scene: Scene, position: Vector3, opts: Options): Promise<Panorama> {
  const started = performance.now();
  const openDoors = shutDoors(scene);
  await settleDoors();
  const sky = await daylightSky().catch((e) => { openDoors(); throw e; });
  const prev = { env: scene.environment, k: scene.environmentIntensity };
  scene.environment = sky;
  scene.environmentIntensity = SKY_INTENSITY;
  try {
    scene.updateMatrixWorld(true);
    const outside = outdoorFaces(gl, scene, position, FACE_SIZE);
    let image: Uint8ClampedArray | null = null;
    let engine: Panorama['engine'] = 'mutracer';
    if (await hasWebGPU()) {
      try {
        const { traceCubeFaces } = await import('@/components/features/scenestudio/photoTracerGpu');
        const { faces } = await traceCubeFaces(scene, position, {
          size: FACE_SIZE, fovDeg: faceFovDeg(FACE_SIZE, FACE_MARGIN), samples: opts.samples ?? GPU_SAMPLES, indoor: opts.indoor,
          exposureOf: photoExposure, faces: CUBE_FACES, onProgress: (d) => opts.onProgress(d * 0.95), stop: opts.stop,
        });
        image = stitchEquirect(faces);
      } catch (e) {
        if (opts.stop()) throw e;
        console.warn('[panorama] WebGPU trace failed, using the WebGL tracer', e);
      }
    }
    if (!image) {
      engine = 'three-gpu-pathtracer';
      image = await equirectOnWebGL(gl, scene, position, opts);
    }
    if (outside) compositeOver(image, stitchEquirect(outside));
    const blob = await encode(image, PANORAMA_WIDTH, PANORAMA_HEIGHT);
    opts.onProgress(1);
    return { blob, engine, width: PANORAMA_WIDTH, height: PANORAMA_HEIGHT, ms: Math.round(performance.now() - started) };
  } finally {
    openDoors();
    scene.environment = prev.env;
    scene.environmentIntensity = prev.k;
    sky.dispose();
  }
}
