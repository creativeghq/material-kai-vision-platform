import { WebIO, type Document, type Primitive } from 'npm:@gltf-transform/core@4.5.1';
import { EXTMeshoptCompression, EXTTextureWebP, KHRMeshQuantization, KHRTextureTransform } from 'npm:@gltf-transform/extensions@4.5.1';
import { MeshoptDecoder, MeshoptSimplifier } from 'npm:meshoptimizer@1.1.1';

const prims = (doc: Document) => doc.getRoot().listMeshes().flatMap((m) => m.listPrimitives()).filter((p) => p.getIndices() && p.getAttribute('POSITION'));
const tris = (p: Primitive) => Math.floor(p.getIndices()!.getCount() / 3);

function compact(doc: Document, p: Primitive, indices: Uint32Array) {
  const slot = new Map<number, number>();
  const next = indices.map((i) => { if (!slot.has(i)) slot.set(i, slot.size); return slot.get(i)!; });
  const used = [...slot.keys()];
  for (const name of p.listSemantics()) {
    const old = p.getAttribute(name)!;
    const from = old.getArray()!; const n = old.getElementSize();
    const to = new (from.constructor as new (length: number) => typeof from)(used.length * n);
    used.forEach((v, k) => { for (let c = 0; c < n; c++) to[k * n + c] = from[v * n + c]; });
    p.setAttribute(name, doc.createAccessor().setType(old.getType()).setNormalized(old.getNormalized()).setArray(to).setBuffer(old.getBuffer()));
    if (old.listParents().every((x) => x === doc.getRoot())) old.dispose();
  }
  const old = p.getIndices()!;
  p.setIndices(doc.createAccessor().setType('SCALAR').setArray(next).setBuffer(old.getBuffer()));
  if (old.listParents().every((x) => x === doc.getRoot())) old.dispose();
}

/** A GLB cut to about `budget` triangles, each primitive in proportion, and turned about its upright axis when its source faces another way. */
export async function simplifyGlb(glb: Uint8Array, budget: number, turnDeg = 0): Promise<{ glb: Uint8Array; before: number; after: number }> {
  await Promise.all([MeshoptDecoder.ready, MeshoptSimplifier.ready]);
  const io = new WebIO().registerExtensions([EXTMeshoptCompression, EXTTextureWebP, KHRMeshQuantization, KHRTextureTransform]).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const doc = await io.readBinary(glb);
  const list = prims(doc);
  const before = list.reduce((s, p) => s + tris(p), 0);
  if (before <= budget && !turnDeg) return { glb, before, after: before };
  let after = before;
  if (before > budget) {
    const share = budget / before;
    after = 0;
    for (const p of list) {
      const indices = Uint32Array.from(p.getIndices()!.getArray()!);
      const positions = Float32Array.from(p.getAttribute('POSITION')!.getArray()!);
      const target = Math.max(3, Math.floor((indices.length * share) / 3) * 3);
      let out = indices;
      for (let error = 0.01; error <= 0.16 && out.length > target; error *= 2) {
        out = Uint32Array.from(MeshoptSimplifier.simplify(indices, positions, 3, target, error, ['Permissive', 'Prune'])[0]);
      }
      compact(doc, p, out);
      after += out.length / 3;
    }
  }
  if (turnDeg) {
    const half = (turnDeg * Math.PI) / 360;
    for (const scene of doc.getRoot().listScenes()) {
      const turned = doc.createNode('turned').setRotation([0, Math.sin(half), 0, Math.cos(half)]);
      for (const child of scene.listChildren()) turned.addChild(child);
      scene.addChild(turned);
    }
  }
  doc.getRoot().listExtensionsUsed().find((e) => e.extensionName === 'EXT_meshopt_compression')?.dispose();
  return { glb: await io.writeBinary(doc), before, after };
}
