import { WebIO, type Document, type Primitive } from 'npm:@gltf-transform/core@4.5.1';
import { MeshoptSimplifier } from 'npm:meshoptimizer@1.1.1';

const prims = (doc: Document) => doc.getRoot().listMeshes().flatMap((m) => m.listPrimitives()).filter((p) => p.getIndices() && p.getAttribute('POSITION'));
const tris = (p: Primitive) => Math.floor(p.getIndices()!.getCount() / 3);

/** A GLB cut to about `budget` triangles, each primitive in proportion, with its triangle count before and after. */
export async function simplifyGlb(glb: Uint8Array, budget: number): Promise<{ glb: Uint8Array; before: number; after: number }> {
  const io = new WebIO();
  const doc = await io.readBinary(glb);
  const list = prims(doc);
  const before = list.reduce((s, p) => s + tris(p), 0);
  if (before <= budget) return { glb, before, after: before };
  await MeshoptSimplifier.ready;
  const share = budget / before;
  let after = 0;
  for (const p of list) {
    const indices = Uint32Array.from(p.getIndices()!.getArray()!);
    const positions = Float32Array.from(p.getAttribute('POSITION')!.getArray()!);
    const target = Math.max(3, Math.floor((indices.length * share) / 3) * 3);
    let out = indices;
    for (let error = 0.01; error <= 0.16 && out.length > target; error *= 2) {
      out = Uint32Array.from(MeshoptSimplifier.simplify(indices, positions, 3, target, error, ['Permissive', 'Prune'])[0]);
    }
    const old = p.getIndices()!;
    p.setIndices(doc.createAccessor().setType('SCALAR').setArray(out).setBuffer(old.getBuffer()));
    if (old.listParents().every((x) => x === doc.getRoot())) old.dispose();
    after += out.length / 3;
  }
  return { glb: await io.writeBinary(doc), before, after };
}
