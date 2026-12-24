import { describe, expect, it } from 'vitest';

import {
  checkRenderFidelity, fidelityAllowance, fidelityRegionMask, flaggedRegions, maskOnRender, type FidelityTarget, type Rgba,
} from '@/lib/scene/renderFidelity';

const W = 480;
const H = 360;
type RGB = [number, number, number];
interface Rect { x0: number; y0: number; x1: number; y1: number }

const SOFA: Rect = { x0: 0.08, y0: 0.55, x1: 0.42, y1: 0.8 };
const WARDROBE: Rect = { x0: 0.62, y0: 0.12, x1: 0.88, y1: 0.75 };
const TV: Rect = { x0: 0.3, y0: 0.18, x1: 0.5, y1: 0.36 };
const IDS = { sofa: '#ff0000', wardrobe: '#00ff00', tv: '#0000ff' };

function raster(paint: (u: number, v: number) => RGB): Rgba {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const [r, g, b] = paint((x + 0.5) / W, (y + 0.5) / H);
      const i = (y * W + x) * 4;
      data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
    }
  }
  return { data, width: W, height: H };
}

const inRect = (u: number, v: number, r: Rect) => u >= r.x0 && u < r.x1 && v >= r.y0 && v < r.y1;
const hex = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

function room(u: number, v: number): RGB {
  if (inRect(u, v, TV)) return [30, 30, 34];
  if (inRect(u, v, SOFA)) return [140, 160, 130];
  if (inRect(u, v, WARDROBE)) return [205, 200, 192];
  if (v < 0.6) return [228 - Math.round(u * 20), 220 - Math.round(u * 20), 205];
  return [150, 110, 80];
}

const stripes = (u: number, period = 0.02) => Math.floor(u / period) % 2 === 0;

const capture = raster(room);
const idPass = raster((u, v) => (inRect(u, v, TV) ? hex(IDS.tv) : inRect(u, v, SOFA) ? hex(IDS.sofa) : inRect(u, v, WARDROBE) ? hex(IDS.wardrobe) : [0, 0, 0]));
const targets: FidelityTarget[] = [
  { hex: IDS.sofa, key: 'sofa', label: 'Sofa', kind: 'object', allow: fidelityAllowance('sofa') },
  { hex: IDS.wardrobe, key: 'wardrobe', label: 'Wardrobe', kind: 'object', allow: fidelityAllowance('wardrobe') },
  { hex: IDS.tv, key: 'tv', label: 'TV', kind: 'object', allow: fidelityAllowance('tv') },
];
const check = (render: Rgba) => checkRenderFidelity(capture, render, idPass, targets, new Date('2026-12-24T00:00:00Z'));
const flaggedKeys = (render: Rgba) => flaggedRegions(check(render)).map((r) => r.key);

describe('renderFidelity', () => {
  it('passes a render that is the design', () => {
    const v = check(capture);
    expect(v.verdict).toBe('faithful');
    expect(v.align.scale).toBeCloseTo(1, 1);
    expect(v.regions.map((r) => r.key)).toEqual(expect.arrayContaining(['sofa', 'wardrobe', 'tv']));
  });

  it('flags panelling added to a plain wall as new detail in that area', () => {
    const v = check(raster((u, v) => (v > 0.1 && v < 0.5 && u > 0.04 && u < 0.28 && stripes(u) ? [150, 140, 120] : room(u, v))));
    expect(v.verdict).toBe('differs');
    const areas = flaggedRegions(v).filter((r) => r.kind === 'area');
    expect(areas.length).toBeGreaterThan(0);
    expect(areas[0].reasons).toContain('detail');
    expect(areas[0].label).toMatch(/^Walls and Floor, .*Left/);
    expect(flaggedKeys(capture)).toEqual([]);
  });

  it('flags fluting on a flat wardrobe front', () => {
    const fluted = raster((u, v) => (inRect(u, v, WARDROBE) && stripes(u, 0.012) ? [150, 146, 140] : room(u, v)));
    const wardrobe = flaggedRegions(check(fluted)).find((r) => r.key === 'wardrobe');
    expect(wardrobe?.reasons).toContain('detail');
  });

  it('flags a recoloured object as colour', () => {
    const v = check(raster((u, v) => (inRect(u, v, WARDROBE) ? [40, 70, 160] : room(u, v))));
    expect(flaggedRegions(v).find((r) => r.key === 'wardrobe')?.reasons).toContain('colour');
  });

  it('lets a screen show a picture, and a sofa its creases', () => {
    const v = check(raster((u, v) => {
      if (inRect(u, v, TV) && stripes(u, 0.015)) return [80, 80, 90];
      if (inRect(u, v, SOFA) && stripes(v, 0.03)) return [125, 145, 115];
      return room(u, v);
    }));
    expect(flaggedRegions(v).map((r) => r.key)).not.toContain('tv');
    expect(flaggedRegions(v).map((r) => r.key)).not.toContain('sofa');
  });

  it('refuses to judge when the ID pass is not the capture', () => {
    const small: Rgba = { data: new Uint8ClampedArray(4 * 10 * 10), width: 10, height: 10 };
    expect(checkRenderFidelity(capture, capture, small, targets).verdict).toBe('unchecked');
  });

  it('masks a region by its own colour, and an area by the untagged pixels in its cells', () => {
    const own = fidelityRegionMask(idPass, { hex: IDS.wardrobe });
    const x = Math.round(0.7 * W); const y = Math.round(0.4 * H);
    expect(own[y * W + x]).toBe(1);
    expect(own[Math.round(0.4 * H) * W + Math.round(0.1 * W)]).toBe(0);
    const area = fidelityRegionMask(idPass, { cells: [[0, 0, 0.5, 0.5]] });
    expect(area[Math.round(0.1 * H) * W + Math.round(0.1 * W)]).toBe(1);
    expect(area[Math.round(0.25 * H) * W + Math.round(0.4 * W)]).toBe(0);
    expect(area[Math.round(0.1 * H) * W + Math.round(0.7 * W)]).toBe(0);
  });

  it('lays a capture mask onto a render of another size through the alignment', () => {
    const own = fidelityRegionMask(idPass, { hex: IDS.wardrobe });
    const onRender = maskOnRender(own, W, H, { scale: 1, dx: 0, dy: 0, score: 1 }, W * 2, H * 2);
    expect(onRender[Math.round(0.4 * H * 2) * W * 2 + Math.round(0.7 * W * 2)]).toBe(1);
    const shifted = maskOnRender(own, W, H, { scale: 1, dx: 0.1, dy: 0, score: 1 }, W, H);
    expect(shifted[Math.round(0.4 * H) * W + Math.round(0.95 * W)]).toBe(1);
    expect(shifted[Math.round(0.4 * H) * W + Math.round(0.65 * W)]).toBe(0);
  });
});
