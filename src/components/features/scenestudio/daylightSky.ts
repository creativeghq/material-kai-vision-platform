import { DataTexture, EquirectangularReflectionMapping, FloatType, LinearFilter, RGBAFormat, type Texture } from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { GradientEquirectTexture } from 'three-gpu-pathtracer';

import { DAYLIGHT_SKY_URL, tameSky } from '@/lib/scene/photoFinish';

let pixels: Promise<{ data: Float32Array; width: number; height: number } | null> | null = null;

/** The gradient sky the traced pictures used before the daylight sky; still the answer when that cannot be loaded. */
export function gradientSky(): Texture {
  const g = new GradientEquirectTexture(256);
  g.topColor.set('#cfe3ff');
  g.bottomColor.set('#b9ab98');
  g.exponent = 1.6;
  g.update();
  return g;
}

/** A fresh texture of the daylight sky for a tracer to own and dispose; the pixels are loaded and tamed once per page. */
export async function daylightSky(): Promise<Texture> {
  pixels ??= new HDRLoader().setDataType(FloatType).loadAsync(DAYLIGHT_SKY_URL).then((hdr) => {
    const { data, width, height } = hdr.image as { data: Float32Array; width: number; height: number };
    tameSky(data, width, height);
    hdr.dispose();
    return { data, width, height };
  }).catch(() => null);
  const p = await pixels;
  if (!p) { pixels = null; return gradientSky(); }
  const t = new DataTexture(p.data, p.width, p.height, RGBAFormat, FloatType);
  t.mapping = EquirectangularReflectionMapping;
  t.minFilter = LinearFilter;
  t.magFilter = LinearFilter;
  t.flipY = true;
  t.needsUpdate = true;
  return t;
}
