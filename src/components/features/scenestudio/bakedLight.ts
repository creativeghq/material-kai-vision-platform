/** Baked light (#604 phase 6): the path tracer lights every wall, floor and ceiling once; walking reads it back. */
import {
  BufferAttribute, Color, DataTexture, FloatType, Matrix3, MeshBasicMaterial, MeshLambertMaterial, ShaderChunk, NearestFilter, PerspectiveCamera, RGBAFormat, SRGBColorSpace, ShaderMaterial,
  Texture, Vector3, WebGLRenderTarget, type Material, type Mesh, type Object3D, type Scene, type WebGLRenderer,
} from 'three';
import { WebGLPathTracer } from 'three-gpu-pathtracer';

import { denoise, denoiserNet, exposureOf, readFloatPixels } from '@/components/features/scenestudio/photoDenoiser';
import { withTraceView } from '@/components/features/scenestudio/traceView';
import { daylightSky } from '@/components/features/scenestudio/daylightSky';
import { SKY_INTENSITY } from '@/lib/scene/photoFinish';
import { disposeTracer } from '@/components/features/scenestudio/PhotoMode';
import { atlasFromLayout, layoutOf, packCharts, type Atlas, type AtlasLayout } from '@/lib/scene/lightmapAtlas';
import { pointInPolygon } from '@/lib/scene/sceneGeometry';
import { settleDoors, shutDoors } from '@/components/features/scenestudio/doorsShut';

export const BAKED_SURFACES = new Set(['floor', 'ceiling', 'walls', 'zone']);
const BAKE_SAMPLES = 384;
/** Finish zones, splashbacks and their panels stand up to ~2cm proud of a wall or floor; a bake ray starts in front of them, or every bounce hits their back. */
const RAY_START_M = '0.03';
/** Texels each side a cleaned texel may borrow from, on its own plane only. */
const SMOOTH_RADIUS = 4;

interface Chart { key: string; mesh: Mesh; verts: number[]; u: number[]; v: number[]; w: number; h: number }

const q = (n: number, k = 100) => Math.round(n * k) / k;

/** Every flat face of every baked surface, measured in metres in the world. */
export function surfaceCharts(scene: Object3D): Chart[] {
  scene.updateMatrixWorld(true);
  const out: Chart[] = [];
  const a = new Vector3(); const b = new Vector3(); const c = new Vector3(); const n = new Vector3();
  scene.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh || !BAKED_SURFACES.has(mesh.userData?.surface)) return;
    const g = mesh.geometry;
    const pos = g.getAttribute('position');
    if (!pos) return;
    const index = g.index;
    const count = index ? index.count : pos.count;
    const at = (i: number) => (index ? index.getX(i) : i);
    const owner = new Map<number, string>();
    const charts = new Map<string, { verts: Set<number>; n: Vector3 }>();
    let broken = false;
    for (let t = 0; t < count; t += 3) {
      const ids = [at(t), at(t + 1), at(t + 2)];
      a.fromBufferAttribute(pos, ids[0]).applyMatrix4(mesh.matrixWorld);
      b.fromBufferAttribute(pos, ids[1]).applyMatrix4(mesh.matrixWorld);
      c.fromBufferAttribute(pos, ids[2]).applyMatrix4(mesh.matrixWorld);
      n.subVectors(b, a).cross(c.clone().sub(a));
      if (n.lengthSq() < 1e-12) continue;
      n.normalize();
      const id = `${q(n.x)},${q(n.y)},${q(n.z)}|${q(a.dot(n))}`;
      let chart = charts.get(id);
      if (!chart) { chart = { verts: new Set(), n: n.clone() }; charts.set(id, chart); }
      for (const v of ids) {
        const was = owner.get(v);
        if (was && was !== id) broken = true;
        owner.set(v, id);
        chart.verts.add(v);
      }
    }
    if (broken) return;
    const box = g.boundingBox ?? (g.computeBoundingBox(), g.boundingBox!);
    const centre = box.getCenter(new Vector3()).applyMatrix4(mesh.matrixWorld);
    const whose = mesh.userData.roomId ?? mesh.userData.wallId ?? '';
    for (const [id, chart] of charts) {
      const t = Math.abs(chart.n.y) > 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0).cross(chart.n).normalize();
      const s = chart.n.clone().cross(t).normalize();
      const verts = [...chart.verts].sort((x, y) => x - y);
      const u: number[] = []; const v: number[] = [];
      for (const i of verts) {
        a.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
        u.push(a.dot(t)); v.push(a.dot(s));
      }
      const u0 = Math.min(...u); const v0 = Math.min(...v);
      out.push({
        key: `${mesh.userData.surface}|${whose}|${q(centre.x)},${q(centre.y)},${q(centre.z)}|${id}`,
        mesh, verts, u: u.map((x) => x - u0), v: v.map((x) => x - v0), w: Math.max(...u) - u0, h: Math.max(...v) - v0,
      });
    }
  });
  return out;
}

export function atlasOf(charts: Chart[]): Atlas | null {
  return packCharts(charts.map((c) => ({ key: c.key, w: c.w, h: c.h })));
}

/** Writes each surface's place in the atlas as its second UV set (three's `uv1`, read by a light map). */
export function applyAtlasUvs(charts: Chart[], atlas: Atlas): void {
  const byMesh = new Map<Mesh, Chart[]>();
  for (const c of charts) byMesh.set(c.mesh, [...(byMesh.get(c.mesh) ?? []), c]);
  for (const [mesh, list] of byMesh) {
    const pos = mesh.geometry.getAttribute('position');
    const uv1 = new Float32Array(pos.count * 2);
    for (const c of list) {
      const r = atlas.rects.get(c.key);
      if (!r) continue;
      c.verts.forEach((vi, k) => {
        uv1[vi * 2] = (r.x + atlas.pad + c.u[k] * atlas.density) / atlas.side;
        uv1[vi * 2 + 1] = (r.y + atlas.pad + c.v[k] * atlas.density) / atlas.side;
      });
    }
    mesh.geometry.setAttribute('uv1', new BufferAttribute(uv1, 2));
    mesh.geometry.userData.lightAtlas = atlas.sig || 'layout';
  }
}

const atlasVertex = /* glsl */`
  attribute vec2 uv1;
  varying vec3 vPos; varying vec3 vNor; varying vec2 vUv;
  uniform mat3 uvTransform;
  void main() {
    vPos = (modelMatrix * vec4(position, 1.0)).xyz;
    vNor = normalize(mat3(modelMatrix) * normal);
    vUv = (uvTransform * vec3(uv, 1.0)).xy;
    gl_Position = vec4(uv1 * 2.0 - 1.0, 0.0, 1.0);
  }`;

function atlasMaterial(kind: 'position' | 'normal' | 'albedo', from?: Material): ShaderMaterial {
  const m = from as (Material & { map?: Texture | null; color?: Color }) | undefined;
  const map = kind === 'albedo' ? m?.map ?? null : null;
  map?.updateMatrix();
  return new ShaderMaterial({
    vertexShader: atlasVertex,
    fragmentShader: /* glsl */`
      varying vec3 vPos; varying vec3 vNor; varying vec2 vUv;
      uniform sampler2D map; uniform vec3 color; uniform bool hasMap;
      void main() {
        ${kind === 'position' ? 'gl_FragColor = vec4(vPos, 1.0);'
    : kind === 'normal' ? 'gl_FragColor = vec4(normalize(vNor), 1.0);'
      : 'vec3 c = color; if (hasMap) c *= texture2D(map, vUv).rgb; gl_FragColor = vec4(c, 1.0);'}
      }`,
    uniforms: {
      map: { value: map }, hasMap: { value: !!map }, color: { value: (m?.color ?? new Color(1, 1, 1)).clone() },
      uvTransform: { value: map ? map.matrix.clone() : new Matrix3() },
    },
    side: 2,
  });
}

/** Renders the surfaces flat into the atlas: where each texel is, which way it faces, what colour it is. */
function renderAtlas(gl: WebGLRenderer, scene: Scene, charts: Chart[], atlas: Atlas, kind: 'position' | 'normal' | 'albedo'): Float32Array {
  const meshes = [...new Set(charts.map((c) => c.mesh))];
  const target = new WebGLRenderTarget(atlas.side, atlas.side, { type: FloatType, format: RGBAFormat, minFilter: NearestFilter, magFilter: NearestFilter });
  const hidden: Object3D[] = [];
  const lifted: Object3D[] = [];
  const swapped: Array<[Mesh, Material | Material[], boolean]> = [];
  const made: Material[] = [];
  const before = { target: gl.getRenderTarget(), colour: gl.getClearColor(new Color()), alpha: gl.getClearAlpha(), background: scene.background };
  try {
    scene.traverse((o) => { if (o.visible && (o as Mesh).isMesh && !meshes.includes(o as Mesh)) { o.visible = false; hidden.push(o); } });
    for (const mesh of meshes) {
      const one = (m: Material) => { const x = atlasMaterial(kind, m); made.push(x); return x; };
      swapped.push([mesh, mesh.material, mesh.frustumCulled]);
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(one) : one(mesh.material);
      mesh.frustumCulled = false;
    }
    for (const mesh of meshes) for (let p: Object3D | null = mesh; p; p = p.parent) if (!p.visible) { p.visible = true; lifted.push(p); }
    scene.background = null;
    gl.setRenderTarget(target);
    gl.setClearColor(0x000000, 0);
    gl.clear();
    gl.render(scene, new PerspectiveCamera());
    const out = new Float32Array(atlas.side * atlas.side * 4);
    gl.readRenderTargetPixels(target, 0, 0, atlas.side, atlas.side, out);
    return out;
  } finally {
    for (const [mesh, m, culled] of swapped) { mesh.material = m; mesh.frustumCulled = culled; }
    lifted.forEach((p) => { p.visible = false; });
    hidden.forEach((o) => { o.visible = true; });
    made.forEach((m) => m.dispose());
    scene.background = before.background;
    gl.setRenderTarget(before.target);
    gl.setClearColor(before.colour, before.alpha);
    target.dispose();
  }
}

/** Spreads each chart's edge texels into its padding, so filtering at a seam never reads black. */
function dilate(rgb: Float32Array, mask: Float32Array, side: number, rounds: number) {
  const filled = new Uint8Array(side * side);
  for (let i = 0; i < side * side; i++) filled[i] = mask[i * 4 + 3] > 0.5 ? 1 : 0;
  for (let r = 0; r < rounds; r++) {
    const next = filled.slice();
    for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
      const i = y * side + x;
      if (filled[i]) continue;
      let n = 0; let s0 = 0; let s1 = 0; let s2 = 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const xx = x + dx; const yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= side || yy >= side) continue;
        const j = yy * side + xx;
        if (!filled[j]) continue;
        n++; s0 += rgb[j * 4]; s1 += rgb[j * 4 + 1]; s2 += rgb[j * 4 + 2];
      }
      if (!n) continue;
      rgb[i * 4] = s0 / n; rgb[i * 4 + 1] = s1 / n; rgb[i * 4 + 2] = s2 / n; rgb[i * 4 + 3] = 1;
      next[i] = 1;
    }
    filled.set(next);
  }
}

/** Edge-preserving clean-up of the bake: each texel averages with neighbours on the same plane and of similar light, so noise goes and shadow edges stay. */
function smooth(irr: Float32Array, position: Float32Array, normal: Float32Array, side: number, density: number): Float32Array {
  const out = irr.slice();
  const r = SMOOTH_RADIUS;
  const reach = ((r + 1.5) / density) * 1.5;
  const sigma2 = 2 * (r / 2) ** 2;
  const lumAt = (i: number) => 0.2126 * irr[i * 4] + 0.7152 * irr[i * 4 + 1] + 0.0722 * irr[i * 4 + 2];
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
    const i = y * side + x;
    if (position[i * 4 + 3] < 0.5) continue;
    const px = position[i * 4]; const py = position[i * 4 + 1]; const pz = position[i * 4 + 2];
    const nx = normal[i * 4]; const ny = normal[i * 4 + 1]; const nz = normal[i * 4 + 2];
    const li = lumAt(i);
    const band = 0.35 * li + 1e-3;
    let w = 0; let s0 = 0; let s1 = 0; let s2 = 0;
    for (let dy = -r; dy <= r; dy++) {
      const yy = y + dy;
      if (yy < 0 || yy >= side) continue;
      for (let dx = -r; dx <= r; dx++) {
        const xx = x + dx;
        if (xx < 0 || xx >= side) continue;
        const j = yy * side + xx;
        if (position[j * 4 + 3] < 0.5) continue;
        if (nx * normal[j * 4] + ny * normal[j * 4 + 1] + nz * normal[j * 4 + 2] < 0.95) continue;
        const ex = position[j * 4] - px; const ey = position[j * 4 + 1] - py; const ez = position[j * 4 + 2] - pz;
        if (Math.abs(ex * nx + ey * ny + ez * nz) > 0.01 || ex * ex + ey * ey + ez * ez > reach * reach) continue;
        const dl = (lumAt(j) - li) / band;
        const k = Math.exp(-(dx * dx + dy * dy) / sigma2 - dl * dl);
        w += k; s0 += k * irr[j * 4]; s1 += k * irr[j * 4 + 1]; s2 += k * irr[j * 4 + 2];
      }
    }
    if (w > 0) { out[i * 4] = s0 / w; out[i * 4 + 1] = s1 / w; out[i * 4 + 2] = s2 / w; }
  }
  return out;
}

/** `sunScale`: the bake holds no direct sun on the surface itself; the live sun draws it, shadow-mapped, at this exposure. */
export interface Bake { blob: Blob; intensity: number; atlasSig: string; layout: AtlasLayout; side: number; samples: number; roomGain: Record<string, number>; sunScale: number }

export interface BakeRoom { id: string; outline: Array<[number, number]>; floorY?: number; ceilingY?: number }

/** Lights the whole home with the path tracer and keeps what each surface receives, divided by its colour. */
export async function bakeLight(gl: WebGLRenderer, scene: Scene, rooms: BakeRoom[], onProgress: (done: number) => void, stop: () => boolean): Promise<Bake> {
  const openDoors = shutDoors(scene);
  await settleDoors();
  const charts = surfaceCharts(scene);
  const atlas = atlasOf(charts);
  if (!atlas) { openDoors(); throw new Error('This home is too large to bake in one go.'); }
  applyAtlasUvs(charts, atlas);
  const side = atlas.side;
  const position = renderAtlas(gl, scene, charts, atlas, 'position');
  const normal = renderAtlas(gl, scene, charts, atlas, 'normal');
  const albedo = renderAtlas(gl, scene, charts, atlas, 'albedo');

  const sky = await daylightSky();
  const prev = { env: scene.environment, k: scene.environmentIntensity };
  const ceilings: Object3D[] = [];
  scene.traverse((o) => { if (o.userData?.surface === 'ceiling' && !o.visible) { o.visible = true; ceilings.push(o); } });
  scene.environment = sky;
  scene.environmentIntensity = SKY_INTENSITY;
  const tracer = new WebGLPathTracer(gl);
  const inner = (tracer as unknown as { _pathTracer: { material: ShaderMaterial & { setDefine(k: string, v: number): void }; setSize(w: number, h: number): void; update(): void; samples: number; target: WebGLRenderTarget; tiles: { set(x: number, y: number): void }; isCompiling: boolean } })._pathTracer;
  try {
    tracer.bounces = 5;
    tracer.filterGlossyFactor = 0.5;
    withTraceView(scene, () => tracer.setScene(scene, new PerspectiveCamera()));
    const m = inner.material;
    m.setDefine('RANDOM_TYPE', 0);
    m.fragmentShader = m.fragmentShader
      .replace('void main() {\n\n\t\t\t\t\t// init', 'uniform sampler2D bakeSurface;\n\t\t\t\tvoid main() {\n\n\t\t\t\t\t// init')
      .replace('Ray ray = getCameraRay();', 'vec4 bakeP = texture2D( bakeSurface, vec2( vUv.x * 0.5, vUv.y ) ); vec3 bakeN = texture2D( bakeSurface, vec2( 0.5 + vUv.x * 0.5, vUv.y ) ).xyz; if ( bakeP.w < 0.5 ) { gl_FragColor = vec4( 0.0 ); return; } Ray ray; ray.origin = bakeP.xyz + bakeN * ' + RAY_START_M + '; ray.direction = - bakeN;');
    m.fragmentShader = m.fragmentShader.replace('result = attenuatedColor * lightRec.emission', 'if ( state.depth == 1u && lightRec.type == DIR_LIGHT_TYPE ) lightRec.emission = vec3( 0.0 );' + '\n' + 'result = attenuatedColor * lightRec.emission');
    if (!m.fragmentShader.includes('bakeSurface, vec2') || !m.fragmentShader.includes('state.depth == 1u')) throw new Error('The path tracer changed; baking needs updating.');
    const both = new Float32Array(side * 2 * side * 4);
    for (let y = 0; y < side; y++) {
      both.set(position.subarray(y * side * 4, (y + 1) * side * 4), y * side * 8);
      both.set(normal.subarray(y * side * 4, (y + 1) * side * 4), y * side * 8 + side * 4);
    }
    const surfaceTex = new DataTexture(both, side * 2, side, RGBAFormat, FloatType);
    surfaceTex.minFilter = NearestFilter; surfaceTex.magFilter = NearestFilter; surfaceTex.needsUpdate = true;
    m.uniforms.bakeSurface = { value: surfaceTex };
    m.needsUpdate = true;
    inner.tiles.set(3, 3);
    inner.setSize(side, side);
    while (inner.samples < BAKE_SAMPLES) {
      if (stop()) throw new Error('Stopped.');
      inner.update();
      await new Promise((r) => requestAnimationFrame(r));
      if (gl.getContext().isContextLost()) throw new Error('The graphics card reset during the bake. Close other 3D tabs and bake again.');
      onProgress(Math.min(0.95, inner.samples / BAKE_SAMPLES * 0.95));
    }
    let radiance = await readFloatPixels(gl, inner.target);
    const unet = await denoiserNet();
    if (unet) {
      const guide = { albedo: new Float32Array(albedo), normal: Float32Array.from(normal, (v, i) => (i % 4 === 3 ? 1 : v * 0.5 + 0.5)), width: side, height: side };
      const job = denoise(unet, radiance, guide);
      const clean = await Promise.race([job.result, new Promise<Float32Array>((r) => setTimeout(() => { job.abort(); r(radiance); }, 90_000))]);
      const lit = (x: Float32Array) => { let n = 0; for (let i = 0; i < side * side; i += 7) if (position[i * 4 + 3] >= 0.5 && x[i * 4] + x[i * 4 + 1] + x[i * 4 + 2] > 0) n++; return n; };
      if (lit(clean) >= lit(radiance) * 0.9) radiance = clean;
    }
    surfaceTex.dispose();
    let irr: Float32Array = new Float32Array(side * side * 4);
    const perRoom = new Map<string, number[]>();
    const inRoom = new Uint8Array(side * side);
    for (let i = 0; i < side * side; i++) {
      if (position[i * 4 + 3] < 0.5) continue;
      for (let k = 0; k < 3; k++) {
        const v = radiance[i * 4 + k];
        radiance[i * 4 + k] = Number.isFinite(v) && v > 0 ? v : 0;
        irr[i * 4 + k] = radiance[i * 4 + k] / Math.max(0.04, albedo[i * 4 + k]);
      }
      irr[i * 4 + 3] = 1;
      const x = position[i * 4] + normal[i * 4] * 0.15; const z = position[i * 4 + 2] + normal[i * 4 + 2] * 0.15;
      const y = position[i * 4 + 1] + normal[i * 4 + 1] * 0.15;
      const room = rooms.find((r) => (r.floorY === undefined || (y >= r.floorY - 0.05 && y <= (r.ceilingY ?? Infinity) + 0.05)) && pointInPolygon(x, z, r.outline));
      if (!room) continue;
      inRoom[i] = 1;
      let lums = perRoom.get(room.id);
      if (!lums) { lums = []; perRoom.set(room.id, lums); }
      lums.push(0.2126 * radiance[i * 4] + 0.7152 * radiance[i * 4 + 1] + 0.0722 * radiance[i * 4 + 2]);
    }
    irr = smooth(irr, position, normal, side, atlas.density);
    dilate(irr, position, side, atlas.pad * 2 + 2);
    const exposures = Object.fromEntries([...perRoom].map(([id, lum]) => [id, exposureOf(lum)]));
    const list = Object.values(exposures).sort((x, y) => x - y);
    const mid = list.length ? list[Math.floor(list.length / 2)] : 1;
    const roomGain = Object.fromEntries(Object.entries(exposures).map(([id, e]) => [id, Math.round((e / mid) * 1000) / 1000]));
    const peak = (() => { const all: number[] = []; for (let i = 0; i < side * side; i += 3) if (inRoom[i]) all.push(Math.max(irr[i * 4], irr[i * 4 + 1], irr[i * 4 + 2])); all.sort((x, y) => x - y); return all[Math.floor(all.length * 0.999)] || 1; })();
    const canvas = document.createElement('canvas');
    canvas.width = side; canvas.height = side;
    const ctx = canvas.getContext('2d')!;
    const img = ctx.createImageData(side, side);
    const enc = (x: number) => Math.round(255 * Math.min(1, Math.max(0, x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055)));
    for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
      const i = y * side + x; const o = ((side - 1 - y) * side + x) * 4;
      img.data[o] = enc(irr[i * 4] / peak); img.data[o + 1] = enc(irr[i * 4 + 1] / peak); img.data[o + 2] = enc(irr[i * 4 + 2] / peak); img.data[o + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    onProgress(1);
    const blob = await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('The light map could not be encoded.'))), 'image/png'));
    return { blob, intensity: Math.PI * peak * mid, atlasSig: atlas.sig, layout: layoutOf(atlas), side, samples: BAKE_SAMPLES, roomGain, sunScale: Math.round(mid * 1e4) / 1e4 };
  } finally {
    openDoors();
    scene.environment = prev.env;
    scene.environmentIntensity = prev.k;
    ceilings.forEach((o) => { o.visible = false; });
    disposeTracer(tracer);
    sky.dispose();
  }
}

const baked = new WeakMap<Material, MeshBasicMaterial | MeshLambertMaterial>();

/** Only the sun's direct light, shadow-mapped; everything else on a baked surface comes from the light map. Three writes light counts into the source, so the blocks are cut, not undefined. */
const ONLY_SUN = (() => {
  const cuts: Array<[string, string]> = [
    ['#if ( NUM_POINT_LIGHTS > 0 ) && defined( RE_Direct )', '#if 0'],
    ['#if ( NUM_SPOT_LIGHTS > 0 ) && defined( RE_Direct )', '#if 0'],
    ['#if ( NUM_RECT_AREA_LIGHTS > 0 ) && defined( RE_Direct_RectArea )', '#if 0'],
    ['#if ( NUM_HEMI_LIGHTS > 0 )', '#if 0'],
    ['getAmbientLightIrradiance( ambientLightColor )', 'vec3( 0.0 )'],
  ];
  let chunk = ShaderChunk.lights_fragment_begin;
  for (const [from, to] of cuts) {
    if (!chunk.includes(from)) return null;
    chunk = chunk.replace(from, to);
  }
  return chunk;
})();

function sunLitBaked(src: Material & { map?: Texture | null; color?: Color; side?: number }, map: Texture, intensity: number, sunScale: number, level: number): MeshLambertMaterial {
  const sun = { value: sunScale * level };
  const out = new MeshLambertMaterial({ map: src.map ?? null, color: src.color?.clone() ?? new Color(1, 1, 1), side: src.side, lightMap: map, lightMapIntensity: intensity });
  out.userData.sunScale = sun;
  out.userData.sunBase = sunScale;
  out.customProgramCacheKey = () => 'baked-sun';
  out.onBeforeCompile = (shader) => {
    shader.uniforms.sunScale = sun;
    shader.fragmentShader = '#undef USE_ENVMAP\nuniform float sunScale;\n' + shader.fragmentShader
      .replace('#include <lights_fragment_begin>', ONLY_SUN ?? '#include <lights_fragment_begin>')
      .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.directDiffuse *= sunScale;');
  };
  return out;
}

/** Sets a baked surface's light level: the map's, and the live sun's at the same exposure (`sun` 0 from above, where no ceiling stands in its way). */
export function setBakedLevel(m: Material, intensity: number, gain: number, sun = 1): void {
  const b = m as MeshBasicMaterial;
  if (!b.lightMap) return;
  b.lightMapIntensity = intensity * gain;
  const level = m.userData.sunScale as { value: number } | undefined;
  if (level) level.value = (m.userData.sunBase as number) * gain * sun;
}

/** Swaps every baked surface that still matches the bake to a material that reads the light map; a surface that changed shape keeps its live material. */
export function showBakedLight(scene: Object3D, map: Texture, intensity: number, atlasSig: string, layout?: AtlasLayout | null, sun?: { scale: number; level: number } | null): Map<Mesh, Material | Material[]> | null {
  const charts = surfaceCharts(scene);
  const packed = atlasOf(charts);
  let atlas: Atlas;
  let matched: Set<string> | null = null;
  if (packed && packed.sig === atlasSig) atlas = packed;
  else if (layout) ({ atlas, matched } = atlasFromLayout(layout, charts));
  else return null;
  const byMesh = new Map<Mesh, Chart[]>();
  for (const c of charts) byMesh.set(c.mesh, [...(byMesh.get(c.mesh) ?? []), c]);
  const usable = [...byMesh].filter(([mesh, list]) => !isBaked(mesh.material) && (!matched || list.every((c) => matched.has(c.key))));
  if (!usable.length) return new Map();
  applyAtlasUvs(usable.flatMap(([, list]) => list), atlas);
  const originals = new Map<Mesh, Material | Material[]>();
  const sunLit = !!sun && sun.scale > 0 && ONLY_SUN !== null;
  const swap = (m: Material): Material => {
    const src = m as Material & { map?: Texture | null; color?: Color; side?: number };
    let out = baked.get(m);
    if (out && (out.lightMap !== map || !!out.userData.sunScale !== sunLit)) { out.dispose(); out = undefined; }
    if (!out) {
      out = sunLit ? sunLitBaked(src, map, intensity, sun!.scale, sun!.level) : new MeshBasicMaterial({ map: src.map ?? null, color: src.color?.clone() ?? new Color(1, 1, 1), side: src.side, lightMap: map, lightMapIntensity: intensity });
      out.userData.bakedFrom = m;
      baked.set(m, out);
    }
    return out;
  };
  for (const [mesh] of usable) {
    originals.set(mesh, mesh.material);
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(swap) : swap(mesh.material);
  }
  return originals;
}

export const isBaked = (m: Material | Material[]) => (Array.isArray(m) ? m.some((x) => x.userData?.bakedFrom) : !!m.userData?.bakedFrom);

export function loadLightMap(url: string): Promise<Texture> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const t = new Texture(img);
      t.colorSpace = SRGBColorSpace;
      t.channel = 1;
      t.needsUpdate = true;
      resolve(t);
    };
    img.onerror = () => reject(new Error('The light map could not be loaded.'));
    img.src = url;
  });
}
