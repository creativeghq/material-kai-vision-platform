/** Finds a company's logo on its own website and returns it as a trimmed, transparent PNG that reads on white paper. */
import { Buffer } from 'node:buffer';
import { initWasm, Resvg } from 'npm:@resvg/resvg-wasm@2.6.2';
import decodeWebp, { init as initWebp } from 'npm:@jsquash/webp@1.5.0/decode.js';
import { decodePixels, pngSync } from './image-pixels.ts';
import { assertSafeUrl } from './ssrf-guard.ts';

const RESVG_WASM = 'https://cdn.jsdelivr.net/npm/@resvg/resvg-wasm@2.6.2/index_bg.wasm';
const WEBP_WASM = 'https://cdn.jsdelivr.net/npm/@jsquash/webp@1.5.0/codec/dec/webp_dec.wasm';
const UA = 'Mozilla/5.0 (compatible; MaterialKaiBot/1.0)';
const MAX_HTML = 3_000_000;
const MAX_IMAGE = 4_000_000;
const MAX_SIDE = 1600;
const MIN_WIDTH = 80;
const MIN_HEIGHT = 24;
const TRIES = 6;
const IMAGE_TYPES = 'image/svg+xml,image/png,image/jpeg,image/*;q=0.5';
const MAX_PIXELS = 5_000_000;

export interface FoundLogo { png: Uint8Array; width: number; height: number; sourceUrl: string; kind: 'logo' | 'icon' }
export interface LogoCandidate { url: string | null; svg: string | null; score: number; kind: 'logo' | 'icon' }
interface Pixels { data: Uint8Array; width: number; height: number; vector: boolean }

async function readCapped(rawUrl: string, max: number, accept: string): Promise<{ bytes: Uint8Array; url: string; type: string }> {
  const signal = AbortSignal.timeout(15_000);
  let url = rawUrl;
  for (let hop = 0; hop < 5; hop++) {
    const safe = await assertSafeUrl(url, { allowSchemes: ['https:', 'http:'] });
    const res = await fetch(safe, { redirect: 'manual', signal, headers: { 'user-agent': UA, accept, 'accept-language': 'en,el;q=0.8' } });
    const next = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
    if (next) { await res.body?.cancel(); url = new URL(next, safe).toString(); continue; }
    if (!res.ok || !res.body) { await res.body?.cancel(); throw new Error(`HTTP ${res.status}`); }
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const c of res.body) {
      size += c.length;
      if (size > max) throw new Error('too large');
      chunks.push(c);
    }
    return { bytes: new Uint8Array(Buffer.concat(chunks)), url: safe, type: res.headers.get('content-type') ?? '' };
  }
  throw new Error('too many redirects');
}

const decode = (s: string) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'");
function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([a-zA-Z_:][-\w:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) out[m[1].toLowerCase()] ??= decode(m[2] ?? m[3] ?? m[4] ?? '');
  return out;
}
function absolute(src: string | undefined, base: string): string | null {
  if (!src || /^(data|blob|javascript):/i.test(src.trim())) return null;
  try { return new URL(src.trim(), base).toString(); } catch { return null; }
}
function largestOf(srcset: string | undefined): string | undefined {
  const parts = (srcset ?? '').split(/,\s+/).map((p) => p.trim().split(/\s+/)).filter((p) => p[0]);
  return parts.sort((a, b) => parseFloat(b[1] ?? '0') - parseFloat(a[1] ?? '0'))[0]?.[0];
}

const LOGO = /(?<!cata|dia|ana)logo|brand(?!s)|marchio/i;
const FOREIGN = /partner|client|customer|payment|visa|mastercard|paypal|maestro|iso[-_ ]?\d|cert|espa|ε\.?σ\.?π\.?α|nsrf|award|facebook|instagram|linkedin|youtube|pinterest|twitter|whatsapp|cookie|iubenda|flag|polylang|wpml|sprite|loader|spinner|placeholder|avatar|gruppo-|group-logo/i;
/** Around a logo of a brand they sell, not their own. */
const SHOWCASE = /brands|partners|clients|carousel|slider|swiper|slick|owl-|marquee|splide/i;
/** Around a menu, search, account or close icon. */
const CONTROL = /<button|burger|toggle|\bmenu|search|account|login|user|wishlist|cart|basket|close|phone|360/i;
const FOR_DARK = /white|negativ|[-_]neg\b|light|bianc|blanc|invert|weiss/i;

/** Every image on the page that could be the company's own logo, best first. */
export function logoCandidates(html: string, base: string): LogoCandidate[] {
  const out = new Map<string, LogoCandidate>();
  const add = (c: LogoCandidate) => {
    const key = c.url ?? c.svg!.slice(0, 400);
    const old = out.get(key);
    if (!old || old.score < c.score) out.set(key, c);
  };
  const host = new URL(base).hostname.replace(/^www\./, '');
  const word = host.split('.').slice(0, -1).sort((a, b) => b.length - a.length)[0]?.replace(/[^a-z0-9]/g, '') ?? '';
  const home = new RegExp(`href\\s*=\\s*["']?(?:/|\\./|/[a-z]{2}(?:[-/][a-z]{2})?/?|(?:https?:)?//(?:www\\.)?${host.replace(/[.]/g, '\\.')}/?(?:[a-z]{2}(?:-[a-z]{2})?/?)?|index\\.\\w+)["'\\s>]`, 'i');
  const header = [html.search(/<header[\s>]/i), html.search(/<\/header>/i)];
  const footer = html.search(/<footer[\s>]/i);

  let linked = false;
  const place = (at: number, named: boolean): number => {
    let s = 0;
    const before = html.slice(Math.max(0, at - 450), at);
    const link = before.lastIndexOf('<a ');
    const open = link > before.lastIndexOf('</a>') ? before.slice(link) : '';
    linked = !!open && home.test(open.slice(0, open.indexOf('>') + 1));
    if (linked) s += 25;
    else if (SHOWCASE.test(before)) s -= 40;
    if (LOGO.test(before.slice(-260).replace(/<\/[^>]*>|<img[^>]*>/gi, ''))) s += 18;
    const inHeader = header[0] >= 0 && at > header[0] && at < header[1];
    if (inHeader) s += 18;
    if (!linked && !inHeader && !named && !/(?:id|class)\s*=\s*["']logo["'\s]/i.test(before.slice(-120))) s -= 25;
    if (footer >= 0 && at > footer) s -= 25;
    return s;
  };
  const namesThem = (text: string) => word.length > 3 && text.toLowerCase().replace(/[^a-z0-9]/g, '').includes(word);
  const judge = (text: string, file: string): number => {
    let s = 0;
    if (LOGO.test(file)) s += 35;
    if (LOGO.test(text)) s += 22;
    if (namesThem(`${file} ${text}`)) s += 15;
    if (FOREIGN.test(`${file} ${text}`)) s -= 60;
    if (FOR_DARK.test(`${file} ${text}`)) s -= 9;
    if (/\.svg(\?|$)/i.test(file)) s += 10;
    else if (/\.(jpe?g|gif)(\?|$)/i.test(file)) s -= 4;
    return s;
  };

  for (const m of html.matchAll(/<img\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    const src = absolute(largestOf(a.srcset ?? a['data-srcset']) ?? a['data-src'] ?? a['data-lazy-src'] ?? a['data-original'] ?? a.src, base) ?? absolute(a.src, base);
    if (!src) continue;
    const file = decodeURIComponentSafe(new URL(src).pathname.split('/').slice(-2).join('/'));
    add({ url: src, svg: null, kind: 'logo', score: place(m.index!, namesThem(`${file} ${a.alt ?? ''}`)) + judge(`${a.class ?? ''} ${a.id ?? ''} ${a.alt ?? ''} ${a.title ?? ''}`, file) });
  }
  for (const m of html.matchAll(/<svg\b[^>]*>[\s\S]{80,120000}?<\/svg>/gi)) {
    if (/<use\b/i.test(m[0]) && !/<path\b/i.test(m[0])) continue;
    const a = attrs(m[0].slice(0, m[0].indexOf('>') + 1));
    const box = (a.viewbox ?? '').split(/[\s,]+/).map(Number);
    if (box[2] && box[3] && box[2] / box[3] < 1.3 && box[2] <= 32) continue;
    const label = `${a.class ?? ''} ${a.id ?? ''} ${a['aria-label'] ?? ''} ${/<title[^>]*>([^<]*)/i.exec(m[0])?.[1] ?? ''}`;
    let score = place(m.index!, namesThem(label) || LOGO.test(label)) + judge(label, '') + 22;
    if (!LOGO.test(label) && !namesThem(label)) {
      if (!linked && CONTROL.test(`${html.slice(Math.max(0, m.index! - 200), m.index!)} ${label}`)) score -= 45;
      if (!box[2] || !box[3] || box[2] / box[3] < 1.6) score -= 20;
    }
    add({ url: null, svg: m[0], kind: 'logo', score });
  }
  for (const m of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    for (const l of m[1].matchAll(/"logo"\s*:\s*(?:"([^"]+)"|\{[^{}]*?"(?:url|contentUrl)"\s*:\s*"([^"]+)")/g)) {
      const url = absolute((l[1] ?? l[2] ?? '').replace(/\\\//g, '/'), base);
      if (url) add({ url, svg: null, kind: 'logo', score: 62 + Math.min(0, judge('', url)) });
    }
  }
  for (const m of html.matchAll(/<(?:link|meta)\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    const rel = a.rel?.toLowerCase() ?? '';
    const icon = /apple-touch-icon/.test(rel) ? 12 : /(^|\s)icon(\s|$)/.test(rel) && /svg|192|256|512/.test(`${a.type ?? ''}${a.sizes ?? ''}${a.href ?? ''}`) ? 10 : 0;
    if (icon) { const url = absolute(a.href, base); if (url) add({ url, svg: null, kind: 'icon', score: icon }); }
    if (a.property === 'og:logo' || a.itemprop === 'logo') { const url = absolute(a.content ?? a.href, base); if (url) add({ url, svg: null, kind: 'logo', score: 60 }); }
  }
  return [...out.values()].filter((c) => c.kind === 'icon' || c.score >= 40).sort((a, b) => b.score - a.score);
}

function decodeURIComponentSafe(s: string): string {
  try { return decodeURIComponent(s); } catch { return s; }
}

/** The WebP decoder answers with the browser's ImageData, which the edge runtime does not have. */
class PixelBox {
  constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {}
}

let resvgReady: Promise<void> | null = null;
let webpReady: Promise<unknown> | null = null;
const wasm = async (url: string) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`wasm HTTP ${res.status}`);
  return await res.arrayBuffer();
};

async function rasterSvg(svg: string): Promise<Pixels> {
  resvgReady ??= wasm(RESVG_WASM).then((b) => initWasm(b)).catch((e) => { resvgReady = null; throw e; });
  await resvgReady;
  let s = svg.slice(svg.search(/<svg\b/i)).replace(/currentColor/gi, '#1f1f1f').replace(/var\([^()]*\)/g, '#1f1f1f').replace(/\bviewbox=/g, 'viewBox=');
  // An external image inside the SVG is never fetched; a text-only SVG has no font here and would render empty.
  if (!/\bxmlns\s*=/.test(s.slice(0, s.indexOf('>')))) s = s.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  if (/xlink:/.test(s) && !/xmlns:xlink/.test(s)) s = s.replace(/<svg\b/i, '<svg xmlns:xlink="http://www.w3.org/1999/xlink"');
  const probe = new Resvg(s, { font: { loadSystemFonts: false } });
  const ratio = probe.width / probe.height;
  probe.free();
  const r = new Resvg(s, { font: { loadSystemFonts: false }, fitTo: ratio >= 1 ? { mode: 'width', value: 1200 } : { mode: 'height', value: 900 } });
  const image = r.render();
  const png = pngSync.read(Buffer.from(image.asPng()));
  image.free();
  r.free();
  return { data: new Uint8Array(png.data), width: png.width, height: png.height, vector: true };
}

async function pixelsOf(bytes: Uint8Array, type: string): Promise<Pixels | null> {
  const head = new TextDecoder().decode(bytes.slice(0, 3000));
  if (/svg/i.test(type) || /<svg\b/i.test(head)) return await rasterSvg(new TextDecoder().decode(bytes));
  if (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP') {
    (globalThis as { ImageData?: unknown }).ImageData ??= PixelBox;
    webpReady ??= wasm(WEBP_WASM).then((b) => WebAssembly.compile(b)).then((m) => initWebp(m)).catch((e) => { webpReady = null; throw e; });
    await webpReady;
    const img = await decodeWebp(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    return { data: new Uint8Array(img.data.buffer), width: img.width, height: img.height, vector: false };
  }
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes[0] === 0x89 && v.getUint32(16) * v.getUint32(20) > MAX_PIXELS) return null;
  const data = decodePixels(bytes);
  if (!data || data.length > MAX_PIXELS * 4) return null;
  if (bytes[0] === 0x89) return { data, width: v.getUint32(16), height: v.getUint32(20), vector: false };
  for (let i = 2; i < bytes.length - 9;) {
    const marker = bytes[i + 1];
    if (marker >= 0xc0 && marker <= 0xc3) return { data, width: v.getUint16(i + 7), height: v.getUint16(i + 5), vector: false };
    i += 2 + v.getUint16(i + 2);
  }
  return null;
}

/** A logo saved on white paper loses the paper, from the edges in. A coloured box is part of the logo and stays. */
function removeBackground(p: Pixels): boolean {
  const { data, width: w, height: h } = p;
  for (let i = 3; i < data.length; i += 4) if (data[i] < 250) return false;
  const corners = [0, w - 1, (h - 1) * w, h * w - 1].map((i) => i * 4);
  const bg = [0, 1, 2].map((c) => Math.round(corners.reduce((s, i) => s + data[i + c], 0) / 4));
  const distance = (i: number) => Math.max(Math.abs(data[i] - bg[0]), Math.abs(data[i + 1] - bg[1]), Math.abs(data[i + 2] - bg[2]));
  if (Math.min(...bg) < 225 || corners.some((i) => distance(i) > 14)) return true;
  const queue = new Int32Array(w * h);
  const seen = new Uint8Array(w * h);
  let head = 0, tail = 0;
  const push = (i: number) => { if (!seen[i]) { seen[i] = 1; queue[tail++] = i; } };
  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
  while (head < tail) {
    const i = queue[head++];
    const d = distance(i * 4);
    if (d > 90) continue;
    data[i * 4 + 3] = d <= 16 ? 0 : Math.min(255, Math.round(((d - 16) / 74) * 255));
    if (d > 40) continue;
    const x = i % w;
    if (x > 0) push(i - 1);
    if (x < w - 1) push(i + 1);
    if (i >= w) push(i - w);
    if (i < w * (h - 1)) push(i + w);
  }
  return true;
}

/** Null when it cannot be read on white paper. White lettering made for a dark page is drawn dark, its coloured parts kept. */
function readableOnWhite(p: Pixels, wasOpaque: boolean): Pixels | null {
  let seen = 0, pale = 0;
  for (let i = 0; i < p.data.length; i += 4) {
    if (p.data[i + 3] < 128) continue;
    seen++;
    if (Math.min(p.data[i], p.data[i + 1], p.data[i + 2]) > 225) pale++;
  }
  if (seen < p.width * p.height * 0.004) return null;
  if (pale / seen > 0.97) {
    if (seen > p.width * p.height * 0.9) return null;
    for (let i = 0; i < p.data.length; i += 4) p.data[i] = p.data[i + 1] = p.data[i + 2] = 31;
  } else if (pale / seen > 0.45 && !wasOpaque) {
    if (seen > p.width * p.height * 0.9) return null;
    for (let i = 0; i < p.data.length; i += 4) {
      const low = Math.min(p.data[i], p.data[i + 1], p.data[i + 2]), high = Math.max(p.data[i], p.data[i + 1], p.data[i + 2]);
      if (low > 200 && high - low < 24) p.data[i] = p.data[i + 1] = p.data[i + 2] = 31;
    }
  }
  return p;
}

function trimAndEncode(p: Pixels): { png: Uint8Array; width: number; height: number } | null {
  const { data, width: w, height: h } = p;
  let x0 = w, x1 = -1, y0 = h, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (data[(y * w + x) * 4 + 3] > 12) {
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  if (x1 < 0) return null;
  const tw = x1 - x0 + 1, th = y1 - y0 + 1;
  const k = Math.max(1, Math.max(tw, th) / MAX_SIDE);
  const width = Math.max(1, Math.round(tw / k)), height = Math.max(1, Math.round(th / k));
  const out = { width, height, data: Buffer.alloc(width * height * 4) };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const sx0 = x0 + Math.floor(x * k), sx1 = Math.max(sx0 + 1, Math.min(x1 + 1, x0 + Math.floor((x + 1) * k)));
    const sy0 = y0 + Math.floor(y * k), sy1 = Math.max(sy0 + 1, Math.min(y1 + 1, y0 + Math.floor((y + 1) * k)));
    let r = 0, g = 0, b = 0, a = 0, n = 0;
    for (let sy = sy0; sy < sy1; sy++) for (let sx = sx0; sx < sx1; sx++) {
      const i = (sy * w + sx) * 4, al = data[i + 3];
      r += data[i] * al; g += data[i + 1] * al; b += data[i + 2] * al; a += al; n++;
    }
    const o = (y * width + x) * 4;
    if (a) { out.data[o] = r / a; out.data[o + 1] = g / a; out.data[o + 2] = b / a; }
    out.data[o + 3] = a / n;
  }
  return { png: new Uint8Array(pngSync.write(out)), width, height };
}

/** A picture rather than a mark: no transparency left and hundreds of shades. */
function isPhoto({ data }: Pixels): boolean {
  const shades = new Set<number>();
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 250) return false;
    shades.add(((data[i] >> 3) << 10) | ((data[i + 1] >> 3) << 5) | (data[i + 2] >> 3));
  }
  return shades.size > 600;
}

/** The three full-width bars of a menu button. */
function isMenuIcon({ data, width: w, height: h }: Pixels): boolean {
  const ink = Array.from({ length: h }, (_, y) => {
    let n = 0;
    for (let x = 0; x < w; x++) if (data[(y * w + x) * 4 + 3] > 127) n++;
    return n;
  });
  const widest = Math.max(...ink);
  const bars = ink.filter((n, y) => n > 0 && !(ink[y - 1] > 0)).length;
  const uneven = ink.filter((n) => n > 0 && n < widest * 0.8).length;
  return bars === 3 && widest > 0 && uneven < h * 0.12 && ink.filter((n) => n === 0).length > h * 0.2;
}

/** Any image a person or a website gives us, made into the one form every document can print. */
export async function prepareLogo(bytes: Uint8Array, type = '', fromWebsite = false, photoIsFine = !fromWebsite): Promise<{ png: Uint8Array; width: number; height: number; vector: boolean } | null> {
  const p = await pixelsOf(bytes, type);
  if (!p) return null;
  const wasOpaque = removeBackground(p);
  if ((!photoIsFine && isPhoto(p)) || (fromWebsite && isMenuIcon(p))) return null;
  const readable = readableOnWhite(p, wasOpaque);
  const out = readable && trimAndEncode(readable);
  return out ? { ...out, vector: p.vector } : null;
}

/** Many small sites answer on only one of www / bare. */
async function readHomePage(url: string) {
  const u = new URL(url);
  const other = u.hostname.startsWith('www.') ? u.hostname.slice(4) : `www.${u.hostname}`;
  const tries = [url, `${u.protocol}//${other}${u.pathname}`];
  let first: unknown = null;
  for (const t of tries) {
    try {
      return await readCapped(t, MAX_HTML, 'text/html,*/*;q=0.5');
    } catch (e) {
      first ??= e;
      if (/^HTTP |timeout|too /.test(e instanceof Error ? e.message : '')) break;
    }
  }
  throw first;
}

function inlineImage(url: string): { bytes: Uint8Array; type: string } {
  const comma = url.indexOf(',');
  const body = decodeURIComponentSafe(url.slice(comma + 1));
  const base64 = /;base64$/i.test(url.slice(0, comma));
  return { type: url.slice(5, comma), bytes: new Uint8Array(base64 ? Buffer.from(body, 'base64') : new TextEncoder().encode(body)) };
}

/** One image address, when it is usable as a logo. */
export async function logoFromUrl(url: string): Promise<FoundLogo | null> {
  const raw = url.startsWith('data:image/') ? inlineImage(url) : await readCapped(url, MAX_IMAGE, IMAGE_TYPES);
  const logo = await prepareLogo(raw.bytes, raw.type, true, true);
  if (!logo || logo.width < MIN_WIDTH || logo.height < MIN_HEIGHT || logo.width / logo.height > 16) return null;
  return { png: logo.png, width: logo.width, height: logo.height, sourceUrl: url.slice(0, 500), kind: 'logo' };
}

/** Null when the site has no logo that could be used; throws when the site itself could not be read. */
export async function findLogo(website: string): Promise<FoundLogo | null> {
  const page = await readHomePage(/^https?:\/\//i.test(website) ? website : `https://${website}`);
  const html = new TextDecoder('utf-8', { fatal: false }).decode(page.bytes).replace(/<!--[\s\S]*?-->/g, '');
  const base = absolute(attrs(/<base\b[^>]*>/i.exec(html)?.[0] ?? '').href, page.url) ?? page.url;
  let best: { found: FoundLogo; worth: number } | null = null;
  let tried = 0;
  for (const c of logoCandidates(html, base)) {
    if (tried >= TRIES || (best && c.score + 15 <= best.worth)) break;
    tried++;
    try {
      const raw = c.svg ? { bytes: new TextEncoder().encode(c.svg), type: 'image/svg+xml' } : await readCapped(c.url!, MAX_IMAGE, IMAGE_TYPES);
      const logo = await prepareLogo(raw.bytes, raw.type, true);
      if (!logo || logo.width < MIN_WIDTH || logo.height < MIN_HEIGHT) continue;
      const ratio = logo.width / logo.height;
      if (ratio > 16 || ratio < 0.3 || (c.kind === 'icon' && ratio < 1.4)) continue;
      const worth = c.score + (logo.vector || logo.width >= 400 ? 15 : logo.width < 180 ? -15 : 0);
      if (!best || worth > best.worth) best = { worth, found: { png: logo.png, width: logo.width, height: logo.height, sourceUrl: c.url ?? page.url, kind: c.kind } };
    } catch (e) {
      console.warn(`[company-logo] ${c.url ?? 'inline svg'} skipped:`, e instanceof Error ? e.message : e);
    }
  }
  return best?.found ?? null;
}
