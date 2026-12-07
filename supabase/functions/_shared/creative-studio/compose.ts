/** Branded creative renderer: background + brand kit + layout preset → PNG. Text is drawn as glyph paths, so no system font is involved. */

// deno-lint-ignore-file no-explicit-any
import { initWasm, Resvg } from 'npm:@resvg/resvg-wasm@2.6.2';
import { encodeBase64 } from 'https://deno.land/std@0.224.0/encoding/base64.ts';

import { loadBrandFontChain } from '../fonts/brand-fonts.ts';

const RESVG_WASM = 'https://cdn.jsdelivr.net/npm/@resvg/resvg-wasm@2.6.2/index_bg.wasm';

export interface BrandKit {
  color_primary?: string | null;
  color_secondary?: string | null;
  color_accent?: string | null;
  color_text?: string | null;
  font_family?: string | null;
  disclaimer?: string | null;
}

export interface CreativeCopy {
  headline?: string | null;
  subhead?: string | null;
  cta?: string | null;
  price?: string | null;
}

export interface Placement { x: number; y: number; w?: number; h?: number; align?: 'left' | 'center' | 'right'; size?: number }

export interface PresetLayout {
  scrim?: {
    kind: 'gradient' | 'panel' | 'band' | 'none';
    from?: 'top' | 'bottom' | 'left' | 'right';
    extent?: number;
    y?: number;
    h?: number;
    opacity?: number;
    color?: 'dark' | 'light' | 'primary' | 'secondary';
  };
  stack: { x: number; w: number; y: number; anchor: 'top' | 'middle' | 'bottom'; align: 'left' | 'center' | 'right'; gap?: number };
  headline?: { size: number; max_lines?: number };
  subhead?: { size: number; max_lines?: number };
  cta?: { size: number; style?: 'button' | 'text' };
  logo?: Placement | null;
  price?: Placement | null;
  disclaimer?: { size: number };
}

export interface ImageInput { bytes: Uint8Array; mime: string }

let wasmReady: Promise<void> | null = null;

function ensureWasm(): Promise<void> {
  wasmReady ??= initWasm(fetch(RESVG_WASM)).catch((e) => { wasmReady = null; throw e; });
  return wasmReady;
}

const glyphFont = (chain: any[], ch: string) => chain.find((f) => f.charToGlyphIndex(ch) > 0) ?? chain[0];

function advance(chain: any[], text: string, size: number): number {
  let w = 0;
  for (const ch of text) {
    const f = glyphFont(chain, ch);
    w += (f.charToGlyph(ch).advanceWidth ?? 0) * size / f.unitsPerEm;
  }
  return w;
}

function linePath(chain: any[], text: string, x: number, baseline: number, size: number): string {
  let cx = x;
  let d = '';
  for (const ch of text) {
    const f = glyphFont(chain, ch);
    d += f.getPath(ch, cx, baseline, size).toPathData(1);
    cx += (f.charToGlyph(ch).advanceWidth ?? 0) * size / f.unitsPerEm;
  }
  return d;
}

function wrap(chain: any[], text: string, size: number, maxWidth: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.trim().split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (advance(chain, next, size) <= maxWidth || !line) {
      line = next;
    } else {
      lines.push(line);
      line = word;
    }
    while (advance(chain, line, size) > maxWidth && line.length > 1) {
      let cut = line.length - 1;
      while (cut > 1 && advance(chain, line.slice(0, cut), size) > maxWidth) cut--;
      lines.push(line.slice(0, cut));
      line = line.slice(cut);
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** Shrinks the size until the text fits in maxLines, down to 60%; past that the last line is ellipsised. */
function fit(chain: any[], text: string, size: number, maxWidth: number, maxLines: number): { lines: string[]; size: number } {
  let s = size;
  let lines = wrap(chain, text, s, maxWidth);
  while (lines.length > maxLines && s > size * 0.6) {
    s *= 0.92;
    lines = wrap(chain, text, s, maxWidth);
  }
  if (lines.length > maxLines) {
    lines = lines.slice(0, maxLines);
    let last = lines[maxLines - 1];
    while (last.length > 1 && advance(chain, `${last}…`, s) > maxWidth) last = last.slice(0, -1);
    lines[maxLines - 1] = `${last.trimEnd()}…`;
  }
  return { lines, size: s };
}

function rgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
}

function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

const isHex = (v: unknown): v is string => typeof v === 'string' && /^#[0-9A-Fa-f]{6}$/.test(v);
const DARK = '#111111';
const LIGHT = '#FFFFFF';
const readableOn = (bg: string, preferred?: string | null) =>
  isHex(preferred) && contrast(preferred, bg) >= 4.5 ? preferred : (contrast(LIGHT, bg) >= contrast(DARK, bg) ? LIGHT : DARK);

function scrimColour(kit: BrandKit, c: NonNullable<PresetLayout['scrim']>['color']): string {
  if (c === 'primary' && isHex(kit.color_primary)) return kit.color_primary;
  if (c === 'secondary' && isHex(kit.color_secondary)) return kit.color_secondary;
  if (c === 'light') return LIGHT;
  return '#000000';
}

const dataUri = (img: ImageInput) => `data:${img.mime};base64,${encodeBase64(img.bytes)}`;
const ALIGN_X: Record<string, string> = { left: 'xMin', center: 'xMid', right: 'xMax' };

function alignedX(align: string, x: number, w: number, lineW: number): number {
  if (align === 'center') return x + (w - lineW) / 2;
  if (align === 'right') return x + w - lineW;
  return x;
}

export async function renderCreative(opts: {
  width: number;
  height: number;
  background: ImageInput;
  logo?: { light?: ImageInput | null; dark?: ImageInput | null } | null;
  kit: BrandKit;
  copy: CreativeCopy;
  layout: PresetLayout;
}): Promise<Uint8Array> {
  const { width: W, height: H, kit, copy, layout } = opts;
  const S = Math.min(W, H);
  const [bold, regular] = await Promise.all([loadBrandFontChain(kit.font_family, 700), loadBrandFontChain(kit.font_family, 400)]);
  const parts: string[] = [];
  const defs: string[] = [];

  parts.push(`<image href="${dataUri(opts.background)}" x="0" y="0" width="${W}" height="${H}" preserveAspectRatio="xMidYMid slice"/>`);

  const scrim = layout.scrim ?? { kind: 'none' as const };
  const base = scrimColour(kit, scrim.color);
  const opacity = scrim.opacity ?? 0.8;
  if (scrim.kind === 'gradient') {
    const from = scrim.from ?? 'bottom';
    const ext = scrim.extent ?? 0.55;
    const vertical = from === 'top' || from === 'bottom';
    const [x1, y1, x2, y2] = from === 'bottom' ? [0, 1, 0, 0] : from === 'top' ? [0, 0, 0, 1] : from === 'left' ? [0, 0, 1, 0] : [1, 0, 0, 0];
    defs.push(`<linearGradient id="scrim" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"><stop offset="0" stop-color="${base}" stop-opacity="${opacity}"/><stop offset="0.55" stop-color="${base}" stop-opacity="${opacity * 0.6}"/><stop offset="1" stop-color="${base}" stop-opacity="0"/></linearGradient>`);
    const box = vertical
      ? { x: 0, y: from === 'bottom' ? H * (1 - ext) : 0, w: W, h: H * ext }
      : { x: from === 'right' ? W * (1 - ext) : 0, y: 0, w: W * ext, h: H };
    parts.push(`<rect x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}" fill="url(#scrim)"/>`);
  } else if (scrim.kind === 'panel') {
    const from = scrim.from ?? 'left';
    const ext = scrim.extent ?? 0.45;
    const box = from === 'left' ? [0, 0, W * ext, H] : from === 'right' ? [W * (1 - ext), 0, W * ext, H]
      : from === 'top' ? [0, 0, W, H * ext] : [0, H * (1 - ext), W, H * ext];
    parts.push(`<rect x="${box[0]}" y="${box[1]}" width="${box[2]}" height="${box[3]}" fill="${base}" fill-opacity="${opacity}"/>`);
  } else if (scrim.kind === 'band') {
    parts.push(`<rect x="0" y="${H * (scrim.y ?? 0.35)}" width="${W}" height="${H * (scrim.h ?? 0.3)}" fill="${base}" fill-opacity="${opacity}"/>`);
  }

  const onScrim = scrim.kind === 'none' ? LIGHT : readableOn(base, kit.color_text);
  const shadow = scrim.kind === 'none';
  defs.push('<filter id="lift" x="-10%" y="-10%" width="120%" height="140%"><feDropShadow dx="0" dy="2" stdDeviation="6" flood-color="#000" flood-opacity="0.55"/></filter>');
  const textAttrs = `fill="${onScrim}"${shadow ? ' filter="url(#lift)"' : ''}`;

  const st = layout.stack;
  const x = st.x * W;
  const w = st.w * W;
  const gap = (st.gap ?? 0.022) * S;
  type Block = { height: number; draw: (top: number) => string };
  const blocks: Block[] = [];

  const textBlock = (text: string, chain: any[], spec: { size: number; max_lines?: number }) => {
    const { lines, size } = fit(chain, text, spec.size * S, w, spec.max_lines ?? 3);
    const lh = size * 1.18;
    blocks.push({
      height: lh * lines.length,
      draw: (top) => lines.map((ln, i) => {
        const lw = advance(chain, ln, size);
        return `<path d="${linePath(chain, ln, alignedX(st.align, x, w, lw), top + lh * i + size * 0.92, size)}" ${textAttrs}/>`;
      }).join(''),
    });
  };

  if (copy.headline?.trim()) textBlock(copy.headline.trim(), bold, layout.headline ?? { size: 0.072, max_lines: 3 });
  if (copy.subhead?.trim()) textBlock(copy.subhead.trim(), regular, layout.subhead ?? { size: 0.034, max_lines: 3 });
  if (copy.cta?.trim()) {
    const spec = layout.cta ?? { size: 0.032, style: 'button' as const };
    const size = spec.size * S;
    const label = copy.cta.trim();
    const lw = advance(bold, label, size);
    if (spec.style === 'text') {
      blocks.push({ height: size * 1.2, draw: (top) => `<path d="${linePath(bold, label, alignedX(st.align, x, w, lw), top + size, size)}" ${textAttrs}/>` });
    } else {
      const fill = isHex(kit.color_accent) ? kit.color_accent : isHex(kit.color_primary) ? kit.color_primary : LIGHT;
      const padX = size * 0.9;
      const bh = size * 2.1;
      const bw = lw + padX * 2;
      blocks.push({
        height: bh,
        draw: (top) => {
          const bx = alignedX(st.align, x, w, bw);
          return `<rect x="${bx}" y="${top}" width="${bw}" height="${bh}" rx="${size * 0.25}" fill="${fill}"/>`
            + `<path d="${linePath(bold, label, bx + padX, top + bh / 2 + size * 0.36, size)}" fill="${readableOn(fill)}"/>`;
        },
      });
    }
  }

  const total = blocks.reduce((s, b) => s + b.height, 0) + gap * Math.max(0, blocks.length - 1);
  let top = st.anchor === 'top' ? st.y * H : st.anchor === 'middle' ? st.y * H - total / 2 : st.y * H - total;
  for (const b of blocks) {
    parts.push(b.draw(top));
    top += b.height + gap;
  }

  const disclaimer = kit.disclaimer?.trim();
  if (disclaimer) {
    const size = (layout.disclaimer?.size ?? 0.016) * S;
    const { lines } = fit(regular, disclaimer, size, w, 2);
    const lh = size * 1.25;
    const covered = (scrim.kind === 'gradient' && scrim.from === 'bottom') || (scrim.kind === 'panel' && scrim.from !== 'top');
    const attrs = covered ? textAttrs : `fill="${LIGHT}" filter="url(#lift)"`;
    lines.forEach((ln, i) => {
      const lw = advance(regular, ln, size);
      const baseline = H - S * 0.025 - lh * (lines.length - 1 - i);
      parts.push(`<path d="${linePath(regular, ln, alignedX(st.align, x, w, lw), baseline, size)}" ${attrs} fill-opacity="0.85"/>`);
    });
  }

  if (copy.price?.trim() && layout.price) {
    const p = layout.price;
    const size = (p.size ?? 0.046) * S;
    const label = copy.price.trim();
    const lw = advance(bold, label, size);
    const fill = isHex(kit.color_accent) ? kit.color_accent : isHex(kit.color_primary) ? kit.color_primary : LIGHT;
    const padX = size * 0.55;
    const bh = size * 1.7;
    const bw = lw + padX * 2;
    const bx = p.align === 'right' ? p.x * W - bw : p.align === 'center' ? p.x * W - bw / 2 : p.x * W;
    const by = p.y * H;
    parts.push(`<rect x="${bx}" y="${by}" width="${bw}" height="${bh}" rx="${size * 0.22}" fill="${fill}"/>`
      + `<path d="${linePath(bold, label, bx + padX, by + bh / 2 + size * 0.36, size)}" fill="${readableOn(fill)}"/>`);
  }

  if (layout.logo && opts.logo) {
    const l = layout.logo;
    const bgDark = scrim.kind === 'none' ? true : luminance(base) < 0.4;
    const img = (bgDark ? opts.logo.dark ?? opts.logo.light : opts.logo.light ?? opts.logo.dark) ?? null;
    if (img) {
      const lw = (l.w ?? 0.24) * W;
      const lh = (l.h ?? 0.07) * H;
      const lx = l.align === 'right' ? l.x * W - lw : l.align === 'center' ? l.x * W - lw / 2 : l.x * W;
      parts.push(`<image href="${dataUri(img)}" x="${lx}" y="${l.y * H}" width="${lw}" height="${lh}" preserveAspectRatio="${ALIGN_X[l.align ?? 'left']}YMid meet"/>`);
    }
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><defs>${defs.join('')}</defs>${parts.join('')}</svg>`;
  await ensureWasm();
  const resvg = new Resvg(svg, { fitTo: { mode: 'original' }, font: { loadSystemFonts: false } });
  const png = resvg.render().asPng();
  resvg.free();
  return png;
}

