
export type PhotoToneMapping = 'agx' | 'aces';

export const PHOTO_LOOK = { toneMapping: 'agx' as PhotoToneMapping, contrast: 1.14, saturation: 1.1, temperature: 0.04 };
export const PHOTO_EXPOSURE_GAIN = 1.15;

/** Lens effects for a single still only: on a panorama each face would carry its own vignette and the seams would show. */
export const PHOTO_LENS = { vignette: 0.3, bloomIntensity: 0.3, bloomThreshold: 1.1, bloomRadius: 0.6 };

export const LIVE_FINISH = { outdoorGain: 1.7, bloom: { intensity: 0.45, threshold: 1.3, smoothing: 0.15, levels: 5, radius: 0.7 }, vignette: { offset: 0.35, darkness: 0.42 } };

export const DAYLIGHT_SKY_URL = '/env/sky.hdr';
export const SKY_INTENSITY = 1.3;

export const SKY_UPPER_MEAN = 0.633;
/** Anything brighter than this many times the sky's median is a sun; the scene's own sun light stands in for it. */
export const SKY_CLAMP = 8;

export function tameSky(data: Float32Array, width: number, height: number): void {
  const lum = (i: number) => 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
  const upper: number[] = [];
  for (let y = 0; y < height / 2; y += 2) for (let x = 0; x < width; x += 2) upper.push(lum((y * width + x) * 4));
  upper.sort((a, b) => a - b);
  const median = upper[Math.floor(upper.length / 2)] || 1;
  const cap = median * SKY_CLAMP;
  let sum = 0; let weight = 0;
  for (let y = 0; y < height; y++) {
    const w = Math.cos(Math.PI / 2 - (Math.PI * (y + 0.5)) / height);
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const l = lum(i);
      if (l > cap) { const k = cap / l; data[i] *= k; data[i + 1] *= k; data[i + 2] *= k; }
      if (y < height / 2) { sum += Math.min(l, cap) * w; weight += w; }
    }
  }
  const scale = weight > 0 && sum > 0 ? SKY_UPPER_MEAN / (sum / weight) : 1;
  for (let i = 0; i < data.length; i += 4) { data[i] *= scale; data[i + 1] *= scale; data[i + 2] *= scale; }
}
