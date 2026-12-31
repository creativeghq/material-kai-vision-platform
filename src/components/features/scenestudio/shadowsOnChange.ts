import type { BufferAttribute, Camera, Light, Material, Mesh, InstancedMesh, Object3D, Scene, WebGLRenderer } from 'three';

type ShadowLight = Light & { distance?: number; angle?: number; target?: Object3D; shadow?: { map: unknown; mapSize: { x: number }; camera: Camera & { right?: number; far?: number } } };

const floats = new Float32Array(16);
const bits = new Uint32Array(floats.buffer);
const mix = (h: number, n: number) => Math.imul(h ^ n, 16777619);
const mixAll = (h: number, values: ArrayLike<number>) => {
  floats.set(values);
  for (let i = 0; i < values.length; i++) h = mix(h, bits[i]);
  return h;
};
const single: Material[] = [];

export function shadowSignature(lights: readonly Light[], scene: Object3D, camera: Camera): number {
  let h = mix(2166136261, camera.layers.mask);
  for (const l of lights as readonly ShadowLight[]) {
    h = mixAll(h, l.matrixWorld.elements);
    if (l.target) h = mixAll(h, l.target.matrixWorld.elements);
    h = mixAll(h, [l.distance ?? 0, l.angle ?? 0, l.shadow?.mapSize.x ?? 0, l.shadow?.camera.right ?? 0, l.shadow?.camera.far ?? 0]);
  }
  const visit = (o: Object3D) => {
    if (!o.visible) return;
    const m = o as Mesh;
    if (m.castShadow && m.geometry) {
      h = mix(mix(mix(h, m.id), m.geometry.id), (m.geometry.attributes.position as BufferAttribute | undefined)?.version ?? 0);
      h = mixAll(mix(h, m.layers.mask), m.matrixWorld.elements);
      const many = o as InstancedMesh;
      if (many.isInstancedMesh) h = mix(mix(h, many.count), many.instanceMatrix.version);
      single[0] = m.material as Material;
      for (const mat of Array.isArray(m.material) ? m.material : single) h = mix(h, (mat.visible ? 1 : 0) + mat.side * 2 + mat.alphaTest * 1000);
    }
    for (const c of o.children) visit(c);
  };
  visit(scene);
  return h;
}

/** Orbiting redrew every shadow each frame, half the cost of a room; now only a change does. Sits inside the renderer, so a probe or a capture that hides things still gets its own shadows. */
export function shadowsOnChange(gl: WebGLRenderer, changed: () => void): () => void {
  const map = gl.shadowMap;
  const draw = map.render;
  let last: number | null = null;
  const forget = () => { last = null; };
  map.render = (lights: Light[], scene: Scene, camera: Camera) => {
    if (!map.enabled || !lights.length || (!map.autoUpdate && !map.needsUpdate)) return;
    const now = shadowSignature(lights, scene, camera);
    if (now === last && !map.needsUpdate && (lights as ShadowLight[]).every((l) => l.shadow?.map)) return;
    draw.call(map, lights, scene, camera);
    last = now;
    changed();
  };
  gl.domElement.addEventListener('webglcontextrestored', forget);
  return () => {
    map.render = draw;
    gl.domElement.removeEventListener('webglcontextrestored', forget);
  };
}
