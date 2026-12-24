import { BoxGeometry, Box3, Group, Mesh, MeshStandardMaterial, Texture, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';

import { fitMesh, notMetal } from '@/components/features/scenestudio/meshModel';
import { fixtureLight } from '@/components/features/scenestudio/fixtures';
import { unstatedMetal } from '@/lib/scene/gltfMetalness';
import { readFileSync } from 'node:fs';

describe('mesh models in the 3D room', () => {
  it('stands in its true-size box, on the floor and centred, and answers to its object', () => {
    const source = new Group();
    const mesh = new Mesh(new BoxGeometry(2, 1, 0.5), new MeshStandardMaterial());
    mesh.position.set(7, 3, -2);
    source.add(mesh);
    const out = fitMesh(source, 1.8, 0.45, 0.9, { objectId: 'o1', idHex: '#010203' })!;
    const box = new Box3().setFromObject(out);
    const size = box.getSize(new Vector3());
    expect([size.x, size.y, size.z].map((v) => Number(v.toFixed(3)))).toEqual([1.8, 0.9, 0.45]);
    expect(box.min.y).toBeCloseTo(0, 5);
    expect(box.getCenter(new Vector3()).x).toBeCloseTo(0, 5);
    out.traverse((o) => { if ((o as Mesh).isMesh) { expect(o.userData.objectId).toBe('o1'); expect(o.castShadow).toBe(true); } });
    expect(mesh.userData.objectId).toBeUndefined();
    expect(fitMesh(new Group(), 1, 1, 1, {})).toBeNull();
  });

  it('a generated file that never says it is metal is drawn as not metal; a stated value or a map is kept', () => {
    const scene = new Group();
    const unstated = new MeshStandardMaterial({ metalness: 1 });
    const stated = new MeshStandardMaterial({ metalness: 1 });
    const mapped = new MeshStandardMaterial({ metalness: 1 });
    const orphan = new MeshStandardMaterial({ metalness: 1 });
    mapped.metalnessMap = new Texture();
    for (const m of [unstated, stated, mapped, orphan]) scene.add(new Mesh(new BoxGeometry(), m));
    const associations = new Map<unknown, { materials: number }>([[unstated, { materials: 0 }], [stated, { materials: 1 }], [mapped, { materials: 2 }]]);
    const json = { materials: [{ pbrMetallicRoughness: {} }, { pbrMetallicRoughness: { metallicFactor: 1 } }, { pbrMetallicRoughness: { metallicRoughnessTexture: { index: 0 } } }] };
    notMetal({ scene, parser: { json, associations } } as never);
    expect([unstated.metalness, stated.metalness, mapped.metalness, orphan.metalness]).toEqual([0, 1, 1, 0]);
    expect(unstatedMetal(undefined, { metalness: 0.4 })).toBe(false);
  });

  it('a lamp or pendant drawn as a mesh keeps its light', () => {
    expect(fixtureLight('lamp', 0.38, 1.6)?.intensity).toBe(3);
    expect(fixtureLight('lamp', 0.26, 0.43)?.intensity).toBe(2);
    expect(fixtureLight('pendant', 0.4, 0.6)?.intensity).toBe(5);
    expect(fixtureLight('sofa', 2, 0.8)).toBeNull();
    const canvas = readFileSync('src/components/features/scenestudio/SceneCanvas.tsx', 'utf8');
    expect(canvas).toMatch(/<MeshModel [^>]*keep=\{<FixtureGlow kind=\{obj\.kind\}/);
  });
});
