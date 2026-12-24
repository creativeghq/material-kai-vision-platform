export interface Rgba { data: ArrayLike<number>; width: number; height: number }

export type FidelityAllowance = 'none' | 'folds' | 'glow' | 'anything';

export interface FidelityTarget { hex: string; key: string; label: string; kind: 'object' | 'surface'; allow?: FidelityAllowance }

const FOLDS = new Set(['bed', 'sofa', 'armchair', 'rug']);
const GLOW = new Set(['tv', 'mirror', 'lamp', 'pendant', 'garden_light']);
const ANYTHING = new Set(['plant', 'tree', 'shrub', 'planter']);

export function fidelityAllowance(kind: string): FidelityAllowance {
  return FOLDS.has(kind) ? 'folds' : GLOW.has(kind) ? 'glow' : ANYTHING.has(kind) ? 'anything' : 'none';
}

export type FidelityReason = 'colour' | 'detail';

export interface FidelityRegion {
  key: string;
  label: string;
  kind: 'object' | 'surface' | 'area';
  hex?: string;
  box?: [number, number, number, number];
  cells?: Array<[number, number, number, number]>;
  share: number;
  de: number;
  detail_capture: number;
  detail_render: number;
  chroma: number;
  added: number;
  reasons: FidelityReason[];
}

export interface FidelityVerdict {
  v: 1;
  verdict: 'faithful' | 'differs' | 'unchecked';
  note?: string;
  align: { scale: number; dx: number; dy: number; score: number };
  relight?: Relight;
  regions: FidelityRegion[];
  checked_at: string;
}

export const FIDELITY_LIMITS = {
  workWidth: 384,
  minShare: 0.004,
  minAlignScore: 0.3,
  shiftReach: 0.02,
  erode: 4,
  gridCols: 4,
  gridRows: 3,
  colourDe: 25,
  hueDe: 10,
  hueShare: 0.12,
  chromaDe: 10,
  chromaReach: 2,
  edge: 4,
  edgeReach: 2,
  addedShare: 0.15,
  detailGain: 1.2,
  detailRatio: 1.8,
};

const ID_TOLERANCE = 6;

function hexRgb(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
  return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : null;
}

function resizeArea(src: Rgba, w: number, h: number): Float32Array {
  const out = new Float32Array(w * h * 3);
  const sx = src.width / w; const sy = src.height / h;
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y * sy); const y1 = Math.max(y0 + 1, Math.floor((y + 1) * sy));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x * sx); const x1 = Math.max(x0 + 1, Math.floor((x + 1) * sx));
      let r = 0; let g = 0; let b = 0; let n = 0;
      for (let yy = y0; yy < y1 && yy < src.height; yy++) {
        for (let xx = x0; xx < x1 && xx < src.width; xx++) {
          const i = (yy * src.width + xx) * 4;
          r += src.data[i]; g += src.data[i + 1]; b += src.data[i + 2]; n++;
        }
      }
      const o = (y * w + x) * 3;
      out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n;
    }
  }
  return out;
}

const lin = (c: number) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const fLab = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);

function toLab(rgb: Float32Array): Float32Array {
  const out = new Float32Array(rgb.length);
  for (let i = 0; i < rgb.length; i += 3) {
    const r = lin(rgb[i]); const g = lin(rgb[i + 1]); const b = lin(rgb[i + 2]);
    const fx = fLab((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047);
    const fy = fLab(0.2126 * r + 0.7152 * g + 0.0722 * b);
    const fz = fLab((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
    out[i] = 116 * fy - 16; out[i + 1] = 500 * (fx - fy); out[i + 2] = 200 * (fy - fz);
  }
  return out;
}

function gradient(lab: Float32Array, w: number, h: number): Float32Array {
  const g = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const gx = lab[(y * w + x + 1) * 3] - lab[(y * w + x - 1) * 3];
      const gy = lab[((y + 1) * w + x) * 3] - lab[((y - 1) * w + x) * 3];
      g[y * w + x] = Math.hypot(gx, gy) / 2;
    }
  }
  return g;
}

function blur(src: Float32Array, w: number, h: number, passes: number): Float32Array {
  let a = src;
  for (let p = 0; p < passes; p++) {
    const b = new Float32Array(a.length);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let s = 0; let n = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx; const yy = y + dy;
          if (xx >= 0 && yy >= 0 && xx < w && yy < h) { s += a[yy * w + xx]; n++; }
        }
        b[y * w + x] = s / n;
      }
    }
    a = b;
  }
  return a;
}

interface Pose { scale: number; dx: number; dy: number }

function mapTo(u: number, v: number, p: Pose, aspect: number): [number, number] {
  return [0.5 + p.dx + (u - 0.5) * p.scale * aspect, 0.5 + p.dy + (v - 0.5) * p.scale];
}

function alignScore(cap: Float32Array, w: number, h: number, ai: Float32Array, aw: number, ah: number, p: Pose, aspect: number): number {
  let n = 0; let sa = 0; let sb = 0; let sab = 0; let saa = 0; let sbb = 0;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const [u, v] = mapTo((x + 0.5) / w, (y + 0.5) / h, p, aspect);
      if (u < 0 || v < 0 || u >= 1 || v >= 1) continue;
      const a = cap[y * w + x];
      const b = ai[Math.floor(v * ah) * aw + Math.floor(u * aw)];
      n++; sa += a; sb += b; sab += a * b; saa += a * a; sbb += b * b;
    }
  }
  if (n < w * h * 0.6) return -1;
  const cov = sab - (sa * sb) / n;
  const va = saa - (sa * sa) / n; const vb = sbb - (sb * sb) / n;
  return va > 0 && vb > 0 ? cov / Math.sqrt(va * vb) : -1;
}

function edgeField(img: Rgba, w: number, h: number, passes: number): Float32Array {
  return blur(gradient(toLab(resizeArea(img, w, h)), w, h), w, h, passes);
}

export function alignRender(capture: Rgba, render: Rgba): Pose & { score: number } {
  const aspect = (capture.width / capture.height) / (render.width / render.height);
  let best: Pose & { score: number } = { scale: 1, dx: 0, dy: 0, score: -1 };
  const coarseW = 96; const coarseH = Math.round(coarseW * capture.height / capture.width);
  const c0 = edgeField(capture, coarseW, coarseH, 2);
  const rw0 = Math.round(coarseW * 1.2); const rh0 = Math.round(rw0 * render.height / render.width);
  const r0 = edgeField(render, rw0, rh0, 2);
  for (let s = 0.6; s <= 1.4001; s += 0.03) {
    for (let dx = -0.2; dx <= 0.2001; dx += 0.02) {
      for (let dy = -0.2; dy <= 0.2001; dy += 0.02) {
        const score = alignScore(c0, coarseW, coarseH, r0, rw0, rh0, { scale: s, dx, dy }, aspect);
        if (score > best.score) best = { scale: s, dx, dy, score };
      }
    }
  }
  const fineW = 192; const fineH = Math.round(fineW * capture.height / capture.width);
  const c1 = edgeField(capture, fineW, fineH, 1);
  const rw1 = Math.round(fineW * 1.2); const rh1 = Math.round(rw1 * render.height / render.width);
  const r1 = edgeField(render, rw1, rh1, 1);
  const start = best;
  best = { ...start, score: alignScore(c1, fineW, fineH, r1, rw1, rh1, start, aspect) };
  for (let s = start.scale - 0.03; s <= start.scale + 0.0301; s += 0.005) {
    for (let dx = start.dx - 0.02; dx <= start.dx + 0.0201; dx += 0.004) {
      for (let dy = start.dy - 0.02; dy <= start.dy + 0.0201; dy += 0.004) {
        const score = alignScore(c1, fineW, fineH, r1, rw1, rh1, { scale: s, dx, dy }, aspect);
        if (score > best.score) best = { scale: s, dx, dy, score };
      }
    }
  }
  return best;
}

function warpRender(render: Rgba, p: Pose, aspect: number, w: number, h: number): { rgb: Float32Array; valid: Uint8Array } {
  const rw = Math.max(1, Math.round(w / (p.scale * aspect)));
  const rh = Math.max(1, Math.round(rw * render.height / render.width));
  const small = resizeArea(render, rw, rh);
  const rgb = new Float32Array(w * h * 3);
  const valid = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [u, v] = mapTo((x + 0.5) / w, (y + 0.5) / h, p, aspect);
      const fx = u * rw - 0.5; const fy = v * rh - 0.5;
      if (fx < 0 || fy < 0 || fx > rw - 1 || fy > rh - 1) continue;
      const x0 = Math.floor(fx); const y0 = Math.floor(fy);
      const x1 = Math.min(rw - 1, x0 + 1); const y1 = Math.min(rh - 1, y0 + 1);
      const tx = fx - x0; const ty = fy - y0;
      for (let c = 0; c < 3; c++) {
        const top = small[(y0 * rw + x0) * 3 + c] * (1 - tx) + small[(y0 * rw + x1) * 3 + c] * tx;
        const bottom = small[(y1 * rw + x0) * 3 + c] * (1 - tx) + small[(y1 * rw + x1) * 3 + c] * tx;
        rgb[(y * w + x) * 3 + c] = top * (1 - ty) + bottom * ty;
      }
      valid[y * w + x] = 1;
    }
  }
  return { rgb, valid };
}

function erode(mask: Uint8Array, w: number, h: number, r: number): Uint8Array {
  if (r <= 0) return mask;
  const out = new Uint8Array(mask.length);
  for (let y = r; y < h - r; y++) {
    for (let x = r; x < w - r; x++) {
      if (!mask[y * w + x]) continue;
      let keep = 1;
      for (let d = 1; d <= r && keep; d++) {
        if (!mask[y * w + x - d] || !mask[y * w + x + d] || !mask[(y - d) * w + x] || !mask[(y + d) * w + x]) keep = 0;
      }
      out[y * w + x] = keep;
    }
  }
  return out;
}

function grow(mask: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const tmp = new Uint8Array(mask.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!mask[y * w + x]) continue;
    for (let d = -r; d <= r; d++) { const xx = x + d; if (xx >= 0 && xx < w) tmp[y * w + xx] = 1; }
  }
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!tmp[y * w + x]) continue;
    for (let d = -r; d <= r; d++) { const yy = y + d; if (yy >= 0 && yy < h) out[yy * w + x] = 1; }
  }
  return out;
}

const CELL_ROWS = ['Upper', 'Middle', 'Lower'];
const CELL_COLS = ['Left', 'Centre Left', 'Centre Right', 'Right'];

function areaLabel(cells: Array<[number, number]>): string {
  const rows = [...new Set(cells.map(([, r]) => r))];
  const cols = [...new Set(cells.map(([c]) => c))];
  const row = rows.length === 1 ? CELL_ROWS[rows[0]] ?? '' : rows.every((r) => r >= 1) ? 'Lower' : rows.every((r) => r <= 1) ? 'Upper' : '';
  const mean = cols.reduce((a, c) => a + c, 0) / cols.length;
  const col = cols.length >= 3 ? 'Across' : mean < 1 ? 'Left' : mean > 2 ? 'Right' : CELL_COLS[Math.round(mean)] ?? 'Centre';
  const where = [row, col].filter(Boolean).join(' ').replace('Across', 'Across the Picture');
  return `Walls and Floor, ${where || 'Most of the Picture'}`;
}

interface Fields {
  w: number; h: number; edgeR: Uint8Array; nearC: Uint8Array;
  labC: Float32Array; labR: Float32Array; gC: Float32Array; gR: Float32Array; bC: Float32Array; bR: Float32Array; valid: Uint8Array;
}

interface Stats { n: number; shift: [number, number]; lab: [number, number, number]; lab2: [number, number, number]; g1: number; g2: number; chroma: number; added: number }

function regionShift(pixels: number[], f: Fields, reach: number): [number, number] {
  let best: [number, number] = [0, 0]; let bestScore = -Infinity;
  let sa = 0; let saa = 0;
  for (const i of pixels) { sa += f.bC[i]; saa += f.bC[i] * f.bC[i]; }
  const n = pixels.length;
  const va = saa - (sa * sa) / n;
  if (va < n * 0.05) return best;
  for (let sy = -reach; sy <= reach; sy++) {
    for (let sx = -reach; sx <= reach; sx++) {
      let m = 0; let sb = 0; let sab = 0; let sbb = 0; let a2 = 0; let a1 = 0;
      for (const i of pixels) {
        const x = i % f.w + sx; const y = Math.floor(i / f.w) + sy;
        if (x < 0 || y < 0 || x >= f.w || y >= f.h) continue;
        const j = y * f.w + x;
        if (!f.valid[j]) continue;
        const a = f.bC[i]; const b = f.bR[j];
        m++; a1 += a; a2 += a * a; sb += b; sab += a * b; sbb += b * b;
      }
      if (m < n * 0.8) continue;
      const vA = a2 - (a1 * a1) / m; const vB = sbb - (sb * sb) / m;
      const score = vA > 0 && vB > 0 ? (sab - (a1 * sb) / m) / Math.sqrt(vA * vB) - 0.002 * (Math.abs(sx) + Math.abs(sy)) : -1;
      if (score > bestScore) { bestScore = score; best = [sx, sy]; }
    }
  }
  return best;
}

function regionStats(pixels: number[], f: Fields, shift: [number, number], relight: Relight | null): Stats {
  const L = FIDELITY_LIMITS;
  let n = 0; let chroma = 0; let added = 0;
  const m1 = [0, 0, 0]; const m2 = [0, 0, 0];
  let g1 = 0; let g2 = 0;
  const c2 = L.chromaDe * L.chromaDe;
  for (const i of pixels) {
    const x = i % f.w; const y = Math.floor(i / f.w);
    const xr = x + shift[0]; const yr = y + shift[1];
    if (xr < 0 || yr < 0 || xr >= f.w || yr >= f.h) continue;
    const j = yr * f.w + xr;
    if (!f.valid[j]) continue;
    n++;
    for (let c = 0; c < 3; c++) { m1[c] += f.labC[i * 3 + c]; m2[c] += f.labR[j * 3 + c]; }
    g1 += f.gC[i]; g2 += f.gR[j];
    if (!relight) continue;
    if (f.edgeR[j] && !f.nearC[i]) added++;
    let hue = false;
    for (let dy = -L.chromaReach; dy <= L.chromaReach && !hue; dy++) {
      const yy = y + dy;
      if (yy < 0 || yy >= f.h) continue;
      for (let dx = -L.chromaReach; dx <= L.chromaReach; dx++) {
        const xx = x + dx;
        if (xx < 0 || xx >= f.w) continue;
        const k = (yy * f.w + xx) * 3;
        const da = f.labR[j * 3 + 1] - (f.labC[k + 1] + relight.da);
        const db = f.labR[j * 3 + 2] - (f.labC[k + 2] + relight.db);
        if (da * da + db * db <= c2) { hue = true; break; }
      }
    }
    if (!hue) chroma++;
  }
  const d = Math.max(1, n);
  return { n, shift, lab: [m1[0] / d, m1[1] / d, m1[2] / d], lab2: [m2[0] / d, m2[1] / d, m2[2] / d], g1: g1 / d, g2: g2 / d, chroma: chroma / d, added: added / d };
}

export interface Relight { gain: number; offset: number; da: number; db: number }

function fitRelight(samples: Array<{ c: [number, number, number]; r: [number, number, number]; n: number }>): Relight {
  let fit: Relight = { gain: 1, offset: 0, da: 0, db: 0 };
  if (!samples.length) return fit;
  const wts = samples.map((s) => s.n);
  for (let it = 0; it < 6; it++) {
    let sw = 0; let sx = 0; let sy = 0; let sxx = 0; let sxy = 0; let sa = 0; let sb = 0;
    samples.forEach((s, k) => {
      const wk = wts[k];
      sw += wk; sx += wk * s.c[0]; sy += wk * s.r[0]; sxx += wk * s.c[0] * s.c[0]; sxy += wk * s.c[0] * s.r[0];
      sa += wk * (s.r[1] - s.c[1]); sb += wk * (s.r[2] - s.c[2]);
    });
    const vx = sxx - (sx * sx) / sw;
    const gain = vx > 1e-3 ? Math.min(1.4, Math.max(0.6, (sxy - (sx * sy) / sw) / vx)) : 1;
    fit = { gain, offset: (sy - gain * sx) / sw, da: sa / sw, db: sb / sw };
    samples.forEach((s, k) => {
      const e = residualDe(s.c, s.r, fit);
      wts[k] = s.n * (e <= 8 ? 1 : 8 / e);
    });
  }
  return fit;
}

function residualDe(c: [number, number, number], r: [number, number, number], f: Relight): number {
  return Math.hypot(r[0] - (f.gain * c[0] + f.offset), r[1] - (c[1] + f.da), r[2] - (c[2] + f.db));
}

function blurLab(lab: Float32Array, w: number, h: number): Float32Array {
  const out = new Float32Array(lab.length);
  for (let c = 0; c < 3; c++) {
    const ch = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) ch[i] = lab[i * 3 + c];
    const b = blur(ch, w, h, 1);
    for (let i = 0; i < w * h; i++) out[i * 3 + c] = b[i];
  }
  return out;
}

const round = (x: number, k = 100) => Math.round(x * k) / k;

interface Candidate {
  key: string; label: string; kind: FidelityRegion['kind']; hex?: string; allow?: FidelityAllowance;
  cell?: [number, number]; box?: [number, number, number, number]; pixels: number[]; stats: Stats;
}

type Judged = Candidate & { de: number; reasons: FidelityReason[] };

function reasonsFor(x: Candidate, de: number): FidelityReason[] {
  const L = FIDELITY_LIMITS;
  const s = x.stats;
  const allow = x.allow ?? 'none';
  if (allow === 'anything') return [];
  const out: FidelityReason[] = [];
  if (de >= L.colourDe || (s.chroma >= L.hueShare && de >= L.hueDe)) out.push('colour');
  if (allow !== 'none') return out;
  const gain = s.g2 - s.g1; const ratio = s.g2 / Math.max(0.05, s.g1);
  if (s.added >= L.addedShare || (x.kind !== 'area' && gain >= L.detailGain && ratio >= L.detailRatio)) out.push('detail');
  return out;
}

export function checkRenderFidelity(capture: Rgba, render: Rgba, idPass: Rgba, targets: FidelityTarget[], now = new Date()): FidelityVerdict {
  const L = FIDELITY_LIMITS;
  const checked_at = now.toISOString();
  if (idPass.width !== capture.width || idPass.height !== capture.height) {
    return { v: 1, verdict: 'unchecked', note: 'The ID pass is not the size of the capture.', align: { scale: 1, dx: 0, dy: 0, score: 0 }, regions: [], checked_at };
  }
  const aspect = (capture.width / capture.height) / (render.width / render.height);
  const pose = alignRender(capture, render);
  const align = { scale: round(pose.scale, 1000), dx: round(pose.dx, 1000), dy: round(pose.dy, 1000), score: round(pose.score) };
  if (pose.score < L.minAlignScore) {
    return { v: 1, verdict: 'unchecked', note: 'The render does not line up with the 3D view, so it cannot be compared region by region.', align, regions: [], checked_at };
  }
  const w = L.workWidth; const h = Math.round(w * capture.height / capture.width);
  const rawC = toLab(resizeArea(capture, w, h));
  const warped = warpRender(render, pose, aspect, w, h);
  const rawR = toLab(warped.rgb);
  const gC = gradient(rawC, w, h); const gR = gradient(rawR, w, h);
  const edgeC = new Uint8Array(w * h); const edgeR = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) { edgeC[i] = gC[i] >= L.edge ? 1 : 0; edgeR[i] = gR[i] >= L.edge ? 1 : 0; }
  const f: Fields = {
    w, h, labC: blurLab(rawC, w, h), labR: blurLab(rawR, w, h), gC, gR, bC: blur(gC, w, h, 1), bR: blur(gR, w, h, 1), valid: warped.valid,
    edgeR, nearC: grow(edgeC, w, h, L.edgeReach),
  };

  const idx = new Int32Array(w * h).fill(-1);
  const rgbs = targets.map((t) => hexRgb(t.hex));
  const BLACK = -2;
  for (let y = 0; y < h; y++) {
    const sy = Math.min(idPass.height - 1, Math.floor((y + 0.5) * idPass.height / h));
    for (let x = 0; x < w; x++) {
      const sx = Math.min(idPass.width - 1, Math.floor((x + 0.5) * idPass.width / w));
      const i = (sy * idPass.width + sx) * 4;
      const r = idPass.data[i]; const g = idPass.data[i + 1]; const b = idPass.data[i + 2];
      if (r <= ID_TOLERANCE && g <= ID_TOLERANCE && b <= ID_TOLERANCE) { idx[y * w + x] = BLACK; continue; }
      for (let k = 0; k < rgbs.length; k++) {
        const c = rgbs[k];
        if (c && Math.abs(c[0] - r) <= ID_TOLERANCE && Math.abs(c[1] - g) <= ID_TOLERANCE && Math.abs(c[2] - b) <= ID_TOLERANCE) { idx[y * w + x] = k; break; }
      }
    }
  }

  const minN = L.minShare * w * h;
  const reach = Math.max(1, Math.round(w * L.shiftReach));
  const candidates: Candidate[] = [];
  const add = (mask: Uint8Array, base: Omit<Candidate, 'pixels' | 'stats'>) => {
    const pixels: number[] = [];
    for (let i = 0; i < mask.length; i++) if (mask[i] && warped.valid[i]) pixels.push(i);
    if (pixels.length < minN) return;
    const shift = regionShift(pixels, f, reach);
    let x0 = w; let y0 = h; let x1 = 0; let y1 = 0;
    for (const i of pixels) { const x = i % w; const y = (i - x) / w; x0 = Math.min(x0, x); x1 = Math.max(x1, x + 1); y0 = Math.min(y0, y); y1 = Math.max(y1, y + 1); }
    const box: [number, number, number, number] = [round(x0 / w, 1000), round(y0 / h, 1000), round(x1 / w, 1000), round(y1 / h, 1000)];
    candidates.push({ ...base, box, pixels, stats: regionStats(pixels, f, shift, null) });
  };
  const keyed = new Map<string, number[]>();
  targets.forEach((t, k) => keyed.set(t.key, [...(keyed.get(t.key) ?? []), k]));
  for (const [key, ks] of keyed) {
    const t = targets[ks[0]];
    const mask = new Uint8Array(w * h);
    for (let i = 0; i < idx.length; i++) if (ks.includes(idx[i])) mask[i] = 1;
    add(erode(mask, w, h, L.erode), { key, label: t.label, kind: t.kind, hex: t.hex, allow: t.allow });
  }
  const black = new Uint8Array(w * h);
  for (let i = 0; i < idx.length; i++) if (idx[i] === BLACK) black[i] = 1;
  const eroded = erode(black, w, h, L.erode);
  for (let r = 0; r < L.gridRows; r++) {
    for (let c = 0; c < L.gridCols; c++) {
      const x0 = Math.round(c * w / L.gridCols); const x1 = Math.round((c + 1) * w / L.gridCols);
      const y0 = Math.round(r * h / L.gridRows); const y1 = Math.round((r + 1) * h / L.gridRows);
      const mask = new Uint8Array(w * h);
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) mask[y * w + x] = eroded[y * w + x];
      add(mask, { key: `cell:${r}${c}`, label: '', kind: 'area', cell: [c, r] });
    }
  }

  const relight = fitRelight(candidates.map((x) => ({ c: x.stats.lab, r: x.stats.lab2, n: x.stats.n })));
  const judged: Judged[] = candidates.map((x) => {
    const stats = regionStats(x.pixels, f, x.stats.shift, relight);
    const de = residualDe(stats.lab, stats.lab2, relight);
    const next = { ...x, stats };
    return { ...next, de, reasons: reasonsFor(next, de) };
  });

  const regions: FidelityRegion[] = judged.filter((x) => x.kind !== 'area').map((x) => ({
    key: x.key, label: x.label, kind: x.kind, hex: x.hex, box: x.box, ...metrics(x.stats, x.de, w * h), reasons: x.reasons,
  }));
  const cells = judged.filter((x) => x.kind === 'area' && x.cell);
  const flagged = cells.filter((x) => x.reasons.length);
  const seen = new Set<string>();
  for (const start of flagged) {
    if (seen.has(start.key)) continue;
    const group: Judged[] = [];
    const queue = [start];
    seen.add(start.key);
    while (queue.length) {
      const cur = queue.shift()!;
      group.push(cur);
      for (const nb of flagged) {
        if (!seen.has(nb.key) && Math.abs(nb.cell![0] - cur.cell![0]) + Math.abs(nb.cell![1] - cur.cell![1]) === 1) { seen.add(nb.key); queue.push(nb); }
      }
    }
    regions.push(areaRegion(group, w * h));
  }
  for (const cell of cells.filter((x) => !x.reasons.length)) regions.push(areaRegion([cell], w * h));
  regions.sort((a, b) => Number(b.reasons.length > 0) - Number(a.reasons.length > 0) || b.share - a.share);
  return {
    v: 1, verdict: regions.some((r) => r.reasons.length) ? 'differs' : 'faithful', align,
    relight: { gain: round(relight.gain), offset: round(relight.offset, 10), da: round(relight.da, 10), db: round(relight.db, 10) },
    regions, checked_at,
  };
}

function metrics(s: Stats, de: number, total: number) {
  return {
    share: round(s.n / total, 1000), de: round(de, 10), detail_capture: round(s.g1), detail_render: round(s.g2),
    chroma: round(s.chroma, 1000), added: round(s.added, 1000),
  };
}

function areaRegion(group: Judged[], total: number): FidelityRegion {
  const L = FIDELITY_LIMITS;
  const n = group.reduce((a, g) => a + g.stats.n, 0);
  const avg = (f: (g: Judged) => number) => group.reduce((a, g) => a + f(g) * g.stats.n, 0) / Math.max(1, n);
  const sorted = [...group].sort((a, b) => a.cell![1] - b.cell![1] || a.cell![0] - b.cell![0]);
  return {
    key: `area:${sorted.map((g) => `${g.cell![1]}${g.cell![0]}`).join('-')}`,
    label: areaLabel(sorted.map((g) => g.cell!)),
    kind: 'area',
    cells: sorted.map((g) => {
      const [c, r] = g.cell!;
      return [round(c / L.gridCols, 1000), round(r / L.gridRows, 1000), round((c + 1) / L.gridCols, 1000), round((r + 1) / L.gridRows, 1000)];
    }),
    share: round(n / total, 1000), de: round(avg((g) => g.de), 10), detail_capture: round(avg((g) => g.stats.g1)),
    detail_render: round(avg((g) => g.stats.g2)),
    chroma: round(avg((g) => g.stats.chroma), 1000), added: round(avg((g) => g.stats.added), 1000),
    reasons: [...new Set(group.flatMap((g) => g.reasons))],
  };
}

export function fidelityRegionMask(idPass: Rgba, region: Pick<FidelityRegion, 'hex' | 'cells'>): Uint8Array {
  const { width, height, data } = idPass;
  const out = new Uint8Array(width * height);
  const rgb = region.hex ? hexRgb(region.hex) : null;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const r = data[i]; const g = data[i + 1]; const b = data[i + 2];
      if (rgb) {
        if (Math.abs(rgb[0] - r) <= ID_TOLERANCE && Math.abs(rgb[1] - g) <= ID_TOLERANCE && Math.abs(rgb[2] - b) <= ID_TOLERANCE) out[y * width + x] = 1;
        continue;
      }
      if (r > ID_TOLERANCE || g > ID_TOLERANCE || b > ID_TOLERANCE) continue;
      const u = (x + 0.5) / width; const v = (y + 0.5) / height;
      if (region.cells?.some(([x0, y0, x1, y1]) => u >= x0 && u < x1 && v >= y0 && v < y1)) out[y * width + x] = 1;
    }
  }
  return out;
}

export function maskOnRender(mask: Uint8Array, maskW: number, maskH: number, align: FidelityVerdict['align'], renderW: number, renderH: number): Uint8Array {
  const aspect = (maskW / maskH) / (renderW / renderH);
  const out = new Uint8Array(renderW * renderH);
  for (let y = 0; y < renderH; y++) {
    for (let x = 0; x < renderW; x++) {
      const u = 0.5 + ((x + 0.5) / renderW - 0.5 - align.dx) / (align.scale * aspect);
      const v = 0.5 + ((y + 0.5) / renderH - 0.5 - align.dy) / align.scale;
      if (u < 0 || v < 0 || u >= 1 || v >= 1) continue;
      out[y * renderW + x] = mask[Math.floor(v * maskH) * maskW + Math.floor(u * maskW)];
    }
  }
  return out;
}

export function flaggedRegions(v: FidelityVerdict | null | undefined): FidelityRegion[] {
  return v?.regions.filter((r) => r.reasons.length) ?? [];
}
