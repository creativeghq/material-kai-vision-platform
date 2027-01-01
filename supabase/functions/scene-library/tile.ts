export interface Raster { width: number; height: number; data: Uint8Array }

const at = (r: Raster, x: number, y: number) => (y * r.width + x) * 4;

/** How much harsher the jump across the picture's own edge is than between neighbours inside it. 1 = invisible. */
export function seamRatio(r: Raster): number {
  const jump = (ax: number, ay: number, bx: number, by: number) => {
    const a = at(r, ax, ay); const b = at(r, bx, by);
    return Math.abs(r.data[a] - r.data[b]) + Math.abs(r.data[a + 1] - r.data[b + 1]) + Math.abs(r.data[a + 2] - r.data[b + 2]);
  };
  let acrossX = 0; let insideX = 0; let acrossY = 0; let insideY = 0;
  const steps = [0.15, 0.35, 0.5, 0.65, 0.85];
  for (let y = 0; y < r.height; y++) {
    acrossX += jump(r.width - 1, y, 0, y);
    for (const s of steps) { const x = Math.floor(r.width * s); insideX += jump(x, y, x + 1, y) / steps.length; }
  }
  for (let x = 0; x < r.width; x++) {
    acrossY += jump(x, r.height - 1, x, 0);
    for (const s of steps) { const y = Math.floor(r.height * s); insideY += jump(x, y, x, y + 1) / steps.length; }
  }
  return Math.max((acrossX + r.height) / (insideX + r.height), (acrossY + r.width) / (insideY + r.width));
}

export function closeSeams(r: Raster, share = 0.1): Raster {
  const fade = (src: Raster, horizontal: boolean): Raster => {
    const long = horizontal ? src.width : src.height;
    const band = Math.max(1, Math.round(long * share));
    const size = long - band;
    const out: Raster = { width: horizontal ? size : src.width, height: horizontal ? src.height : size, data: new Uint8Array(0) };
    out.data = new Uint8Array(out.width * out.height * 4);
    for (let y = 0; y < out.height; y++) {
      for (let x = 0; x < out.width; x++) {
        const i = horizontal ? x : y; const o = at(out, x, y); const s = at(src, x, y);
        const w = i < band ? i / band : 1;
        const far = w < 1 ? at(src, horizontal ? x + size : x, horizontal ? y : y + size) : s;
        for (let c = 0; c < 3; c++) out.data[o + c] = Math.round(src.data[s + c] * w + src.data[far + c] * (1 - w));
        out.data[o + 3] = 255;
      }
    }
    return out;
  };
  return fade(fade(r, true), false);
}

export function laidTwice(r: Raster): Raster {
  const w = r.width >> 1; const h = r.height >> 1;
  const out: Raster = { width: w * 2, height: h * 2, data: new Uint8Array(w * h * 16) };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const s = [at(r, x * 2, y * 2), at(r, x * 2 + 1, y * 2), at(r, x * 2, y * 2 + 1), at(r, x * 2 + 1, y * 2 + 1)];
      const px = [0, 1, 2].map((c) => (r.data[s[0] + c] + r.data[s[1] + c] + r.data[s[2] + c] + r.data[s[3] + c]) >> 2);
      for (const [dx, dy] of [[0, 0], [w, 0], [0, h], [w, h]]) {
        const o = at(out, x + dx, y + dy);
        out.data[o] = px[0]; out.data[o + 1] = px[1]; out.data[o + 2] = px[2]; out.data[o + 3] = 255;
      }
    }
  }
  return out;
}

export function meanHex(r: Raster): string {
  const sum = [0, 0, 0]; let n = 0;
  for (let i = 0; i < r.data.length; i += 4 * 97) { for (let c = 0; c < 3; c++) sum[c] += r.data[i + c]; n++; }
  return `#${sum.map((v) => Math.round(v / n).toString(16).padStart(2, '0')).join('')}`;
}
