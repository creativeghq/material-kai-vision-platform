async function load(src: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = src;
  await img.decode();
  return img;
}

function draw(img: HTMLImageElement, width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d')!.drawImage(img, 0, 0, width, height);
  return canvas;
}

export async function svgToPng(file: Blob): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = await load(url);
    const [w, h] = [img.naturalWidth || 300, img.naturalHeight || 150];
    const scale = 1200 / Math.max(w, h);
    const canvas = draw(img, Math.round(w * scale), Math.round(h * scale));
    return await new Promise((done, fail) => canvas.toBlob((b) => (b ? done(b) : fail(new Error('This SVG could not be read. Save it as a PNG.'))), 'image/png'));
  } catch {
    throw new Error('This SVG could not be read. Save it as a PNG.');
  } finally { URL.revokeObjectURL(url); }
}

/** The two colours a logo uses most, strongest first; greys, black and white are not brand colours. */
export function mainColours(pixels: ArrayLike<number>): string[] {
  const groups = new Map<number, { n: number; rgb: [number, number, number] }>();
  for (let i = 0; i < pixels.length; i += 4) {
    const [r, g, b, a] = [pixels[i], pixels[i + 1], pixels[i + 2], pixels[i + 3]];
    if (a < 200 || Math.max(r, g, b) - Math.min(r, g, b) < 36) continue;
    const key = (r >> 5) * 64 + (g >> 5) * 8 + (b >> 5);
    const seen = groups.get(key) ?? { n: 0, rgb: [0, 0, 0] };
    groups.set(key, { n: seen.n + 1, rgb: [seen.rgb[0] + r, seen.rgb[1] + g, seen.rgb[2] + b] });
  }
  const ranked = [...groups.values()].sort((x, y) => y.n - x.n).map((c) => c.rgb.map((v) => Math.round(v / c.n)));
  const far = ranked.find((c) => c.reduce((d, v, k) => d + Math.abs(v - ranked[0][k]), 0) > 120);
  return [ranked[0], far].filter((c): c is number[] => Boolean(c)).map((c) => `#${c.map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase()}`);
}

export async function logoColours(url: string): Promise<string[]> {
  const canvas = draw(await load(url), 120, 120);
  return mainColours(canvas.getContext('2d')!.getImageData(0, 0, 120, 120).data);
}
