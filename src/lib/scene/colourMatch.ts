import { hexToRgb } from '@/lib/scene/sceneGeometry';
import { rgbToLab } from '@/lib/surfaceRenderer/fidelity';

type Lab = [number, number, number];

const GRID = 33;
const REACH = 24;
const SOFT = 8;
const LIGHTNESS_WEIGHT = 0.35;
const MIN_SHARE = 0.03;
const HELD = 3;

export interface PartColour { from: string; to: string }

export const WHOLE = '*';
const PATTERN_KEPT = 0.22;
const DETAIL_KEPT = 0.9;
const DETAIL_CAP = 8;

const fInv = (t: number) => (t > 6 / 29 ? t ** 3 : 3 * (6 / 29) ** 2 * (t - 4 / 29));
const gamma = (c: number) => 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.max(0, c) ** (1 / 2.4) - 0.055);

function labToRgb([L, a, b]: Lab): Lab {
  const y = (L + 16) / 116;
  const X = 0.95047 * fInv(y + a / 500); const Y = fInv(y); const Z = 1.08883 * fInv(y - b / 200);
  return [
    gamma(3.2404542 * X - 1.5371385 * Y - 0.4985314 * Z),
    gamma(-0.969266 * X + 1.8760108 * Y + 0.041556 * Z),
    gamma(0.0556434 * X - 0.2040259 * Y + 1.0572252 * Z),
  ];
}

const gap = (p: Lab, t: Lab) => Math.hypot(p[1] - t[1], p[2] - t[2]) + LIGHTNESS_WEIGHT * Math.abs(p[0] - t[0]);

function wholeLut(pixels: ArrayLike<number>, to: Lab): Uint8ClampedArray | null {
  let sum = 0; let n = 0;
  for (let i = 0; i < pixels.length; i += 4) if (pixels[i] + pixels[i + 1] + pixels[i + 2] >= 12) { sum += rgbToLab([pixels[i], pixels[i + 1], pixels[i + 2]])[0]; n++; }
  if (!n) return null;
  const mean = sum / n;
  const lut = new Uint8ClampedArray(GRID ** 3 * 3);
  const step = 255 / (GRID - 1);
  let at = 0;
  for (let b = 0; b < GRID; b++) for (let g = 0; g < GRID; g++) for (let r = 0; r < GRID; r++) {
    const L = rgbToLab([r * step, g * step, b * step])[0];
    const rgb = labToRgb([Math.max(0, Math.min(100, to[0] + (L - mean) * PATTERN_KEPT)), to[1], to[2]]);
    lut[at++] = rgb[0]; lut[at++] = rgb[1]; lut[at++] = rgb[2];
  }
  return lut;
}

export function matchColours(pixels: ArrayLike<number>, colours: PartColour[]): Uint8ClampedArray | null {
  const whole = colours.find((c) => c.from === WHOLE);
  if (whole) { const to = hexToRgb(whole.to); return to ? wholeLut(pixels, rgbToLab(to)) : null; }
  const wanted = [...new Map(colours.map((c) => [c.from.toLowerCase(), c.to])).entries()].flatMap(([from, to]) => {
    const a = hexToRgb(from); const b = hexToRgb(to);
    return a && b ? [{ lab: rgbToLab(a), to: rgbToLab(b) }] : [];
  });
  if (!wanted.length) return null;
  const parts = wanted.map(() => [] as Lab[]);
  let seen = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i] + pixels[i + 1] + pixels[i + 2] < 12) continue;
    seen++;
    const p = rgbToLab([pixels[i], pixels[i + 1], pixels[i + 2]]);
    const d = wanted.map((w) => gap(p, w.lab));
    const k = d.indexOf(Math.min(...d));
    if (d[k] < REACH) parts[k].push(p);
  }
  const shifts = wanted.map(({ to }, k) => {
    const part = parts[k];
    if (part.length < seen * MIN_SHARE) return null;
    const lit = part.sort((a, b) => b[0] - a[0]).slice(0, Math.ceil(part.length / 2));
    const tone = [0, 1, 2].map((c) => lit.reduce((s, p) => s + p[c], 0) / lit.length) as Lab;
    return { tone, by: [to[0] - tone[0], to[1] - tone[1], to[2] - tone[2]] as Lab };
  });
  if (shifts.every((s) => !s || Math.hypot(...s.by) < HELD)) return null;

  const lut = new Uint8ClampedArray(GRID ** 3 * 3);
  let at = 0;
  for (let b = 0; b < GRID; b++) for (let g = 0; g < GRID; g++) for (let r = 0; r < GRID; r++) {
    const step = 255 / (GRID - 1);
    const p = rgbToLab([r * step, g * step, b * step]);
    const d = wanted.map((w, k) => (shifts[k] ? gap(p, w.lab) : Infinity));
    const near = Math.min(...d);
    const weights = d.map((x) => Math.max(0, 1 - (x - near) / SOFT) * Math.min(1, Math.max(0, (REACH - x) / SOFT)));
    const total = Math.max(1, weights.reduce((s, w) => s + w, 0));
    const out: Lab = [...p];
    weights.forEach((w, k) => {
      const s = shifts[k];
      if (!s || !w) return;
      const shade = (w / total) * Math.min(1, p[0] / Math.max(1, s.tone[0]));
      for (let c = 0; c < 3; c++) out[c] += shade * s.by[c];
    });
    const rgb = labToRgb(out);
    lut[at++] = rgb[0]; lut[at++] = rgb[1]; lut[at++] = rgb[2];
  }
  return lut;
}

export function keepDetail(px: Uint8ClampedArray, source: ArrayLike<number>, blurred: ArrayLike<number>, kept = DETAIL_KEPT): void {
  const y = (a: ArrayLike<number>, i: number) => 0.299 * a[i] + 0.587 * a[i + 1] + 0.114 * a[i + 2];
  for (let i = 0; i < px.length; i += 4) {
    const d = Math.max(-DETAIL_CAP, Math.min(DETAIL_CAP, (y(source, i) - y(blurred, i)) * kept));
    for (let c = 0; c < 3; c++) px[i + c] = px[i + c] + d;
  }
}

export function applyLut(px: Uint8ClampedArray, lut: Uint8ClampedArray): void {
  const k = (GRID - 1) / 255;
  const row = GRID * 3; const slab = GRID * GRID * 3;
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i] * k; const g = px[i + 1] * k; const b = px[i + 2] * k;
    const r0 = Math.min(GRID - 2, r | 0); const g0 = Math.min(GRID - 2, g | 0); const b0 = Math.min(GRID - 2, b | 0);
    const fr = r - r0; const fg = g - g0; const fb = b - b0;
    const o = r0 * 3 + g0 * row + b0 * slab;
    for (let c = 0; c < 3; c++) {
      const q = o + c;
      const x00 = lut[q] + (lut[q + 3] - lut[q]) * fr;
      const x10 = lut[q + row] + (lut[q + row + 3] - lut[q + row]) * fr;
      const x01 = lut[q + slab] + (lut[q + slab + 3] - lut[q + slab]) * fr;
      const x11 = lut[q + slab + row] + (lut[q + slab + row + 3] - lut[q + slab + row]) * fr;
      const y0 = x00 + (x10 - x00) * fg; const y1 = x01 + (x11 - x01) * fg;
      px[i + c] = y0 + (y1 - y0) * fb;
    }
  }
}
