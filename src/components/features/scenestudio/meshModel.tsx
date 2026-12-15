import React, { useContext, useEffect, useId, useState } from 'react';
import { Box3, Group, Source, Vector3, type Material, type Mesh, type MeshStandardMaterial, type Object3D } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

import { AssetContext } from '@/components/features/scenestudio/assetContext';
import { applyLut, matchColours, type PartColour } from '@/lib/scene/colourMatch';
import { fitModel } from '@/lib/scene/modelFit';

const loaded = new Map<string, Promise<Object3D>>();

function load(url: string): Promise<Object3D> {
  const known = loaded.get(url);
  if (known) return known;
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const job = loader.loadAsync(url).then((g) => g.scene as Object3D);
  loaded.set(url, job);
  job.catch(() => loaded.delete(url));
  return job;
}

const recoloured = new Map<string, Material>();
const MAX_RECOLOURED = 60;
const SAMPLE_PX = 128;

const pixelsOf = (image: CanvasImageSource, w: number, h: number) => {
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(image, 0, 0, w, h);
  return { canvas, ctx, data: ctx.getImageData(0, 0, w, h) };
};

function inColours(material: MeshStandardMaterial, colours: PartColour[]): Material {
  const image = material.map?.image as (CanvasImageSource & { width: number; height: number }) | undefined;
  if (!image?.width) return material;
  const key = `${material.uuid}|${colours.map((c) => `${c.from}>${c.to}`).join()}`;
  const known = recoloured.get(key);
  if (known) return known;
  let out = material;
  const lut = matchColours(pixelsOf(image, SAMPLE_PX, SAMPLE_PX).data.data, colours);
  if (lut) {
    const full = pixelsOf(image, image.width, image.height);
    applyLut(full.data.data, lut);
    full.ctx.putImageData(full.data, 0, 0);
    out = material.clone();
    out.map = material.map!.clone();
    out.map.source = new Source(full.canvas);
    out.map.needsUpdate = true;
  }
  if (recoloured.size >= MAX_RECOLOURED) recoloured.delete(recoloured.keys().next().value!);
  recoloured.set(key, out);
  return out;
}

/** Stands a mesh in its true-size box: on the floor, centred, front to +Z. Null when there is nothing to draw. */
export function fitMesh(source: Object3D, w: number, d: number, h: number, userData: Record<string, unknown>, colours: PartColour[] = []): Group | null {
  const copy = source.clone(true);
  copy.updateMatrixWorld(true);
  const box = new Box3().setFromObject(copy);
  if (box.isEmpty()) return null;
  const size = box.getSize(new Vector3());
  const [kx, ky, kz] = fitModel(size, w, d, h);
  const c = box.getCenter(new Vector3());
  const out = new Group();
  out.add(copy);
  out.scale.set(kx, ky, kz);
  out.position.set(-c.x * kx, -box.min.y * ky, -c.z * kz);
  out.traverse((o) => {
    if (!(o as Mesh).isMesh) return;
    o.castShadow = true;
    o.receiveShadow = true;
    const mesh = o as Mesh;
    if (colours.length) mesh.material = Array.isArray(mesh.material) ? mesh.material.map((m) => inColours(m as MeshStandardMaterial, colours)) : inColours(mesh.material as MeshStandardMaterial, colours);
    o.userData = { ...o.userData, ...userData };
  });
  return out;
}

/** A real mesh for an object; `children` stand in while it loads and if it cannot. */
export const MeshModel: React.FC<React.PropsWithChildren<{ url: string; w: number; d: number; h: number; objectId: string; idHex: string; colours?: PartColour[] }>> = ({ url, w, d, h, objectId, idHex, colours, children }) => {
  const [model, setModel] = useState<Group | null>(null);
  const track = useContext(AssetContext);
  const key = useId();
  useEffect(() => {
    let live = true;
    track(key, true);
    load(url)
      .then((source) => { if (live) setModel(fitMesh(source, w, d, h, { objectId, idHex }, colours)); })
      .catch(() => { if (live) setModel(null); })
      .finally(() => { if (live) track(key, false); });
    return () => { live = false; track(key, false); };
  }, [url, w, d, h, objectId, idHex, colours, track, key]);
  return model ? <primitive object={model} /> : <>{children}</>;
};
