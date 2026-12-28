// GENERATED MIRROR of src/modules/creative-studio/videoScene.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.

/** Creative Studio template videos: one scene format, drawn identically by the in-app preview and the MP4 renderer. */

/** `ai_model_pricing.model_key` of one rendered template video. */
export const VIDEO_TEMPLATE_SERVICE = 'creative-template-video';

export const VIDEO_STYLES = ['calm', 'editorial', 'bold'] as const;
export type VideoStyle = typeof VIDEO_STYLES[number];
export const DEFAULT_VIDEO_STYLE: VideoStyle = 'calm';

export const VIDEO_STYLE_LABELS: Record<VideoStyle, string> = {
  calm: 'Calm',
  editorial: 'Editorial',
  bold: 'Bold Offer',
};

export interface VideoStyleParams { pace: number; travel: number; ease: 'soft' | 'crisp' | 'spring'; weight: 400 | 700; serif: boolean }
export const VIDEO_STYLE_PARAMS: Record<VideoStyle, VideoStyleParams> = {
  calm: { pace: 1.15, travel: 28, ease: 'soft', weight: 700, serif: false },
  editorial: { pace: 1, travel: 44, ease: 'crisp', weight: 400, serif: true },
  bold: { pace: 0.7, travel: 80, ease: 'spring', weight: 700, serif: false },
};

export const VIDEO_CATEGORIES = ['product', 'project', 'offer', 'teach'] as const;
export type VideoCategory = typeof VIDEO_CATEGORIES[number];
export const VIDEO_CATEGORY_LABELS: Record<VideoCategory, string> = { product: 'Products', project: 'Projects', offer: 'Offers', teach: 'Tips' };

export const VIDEO_TEMPOS = ['slow', 'normal', 'fast'] as const;
export type VideoTempo = typeof VIDEO_TEMPOS[number];
export const VIDEO_TEMPO_LABELS: Record<VideoTempo, string> = { slow: 'Slow', normal: 'Normal', fast: 'Fast' };
export const VIDEO_TEMPO_RATES: Record<VideoTempo, number> = { slow: 0.85, normal: 1, fast: 1.2 };

export const VIDEO_SOUNDS = ['whoosh', 'soft-whoosh', 'click', 'pop', 'shimmer', 'thud'] as const;
export type VideoSound = typeof VIDEO_SOUNDS[number];

export const VIDEO_COPY_LIMITS = { headline: 70, subhead: 120, price: 24, cta: 30, note: 60 } as const;
export type VideoCopyField = keyof typeof VIDEO_COPY_LIMITS;
export const VIDEO_COPY_LABELS: Record<VideoCopyField | 'details', string> = {
  headline: 'Headline',
  subhead: 'Subheading',
  price: 'Price',
  cta: 'Call to Action',
  note: 'Note',
  details: 'Details',
};
export const VIDEO_DETAILS_MAX = 5;
export const VIDEO_DETAIL_CHARS = 48;
export const VIDEO_MAX_PHOTOS = 5;
export const VIDEO_FPS = 30;
/** The renderer's own ceiling. */
export const VIDEO_MAX_SECONDS = 30;
export const VIDEO_MUSIC_NONE = 'none';
export const VIDEO_MUSIC_GAIN = 0.45;
export const isVideoClip = (url: string): boolean => /\.(mp4|webm|mov)(\?|$)/i.test(url);
/** AI footage replaces a photo that fills a layer; a before/after slider needs both stills. */
export const videoTakesFootage = (scene: VideoScene): boolean => scene.layers.some((l) => l.type === 'photo' || l.type === 'slides');

export const videoNeedsModel = (scene: VideoScene): boolean => scene.layers.some((l) => l.type === 'model');

export type VideoColor = 'primary' | 'onPrimary' | 'accent' | 'onAccent' | 'dark' | 'light';
export type VideoFx = 'fade' | 'rise' | 'slide' | 'wipe' | 'pop' | 'words' | 'push' | 'curtain' | 'iris' | 'zoom' | 'slant' | 'unfold';
interface Timed { at: number; until?: number; dur?: number; fx?: VideoFx; sound?: VideoSound; gain?: number }
interface Box { x: number; y: number; w: number; h: number }

export type VideoStackItem = Timed & (
  | { type: 'text'; field: 'headline' | 'subhead' | 'note'; size: number; color: VideoColor }
  | { type: 'price'; size: number; fill: VideoColor; color: VideoColor }
  | { type: 'button'; size: number; fill: VideoColor; color: VideoColor }
  | { type: 'list'; size: number; color: VideoColor; mark: VideoColor; stagger: number; numbered?: boolean }
  | { type: 'logo'; size: number; on: 'primary' | 'dark' | 'light' }
  | { type: 'rule'; color: VideoColor; w: number }
);

export type VideoLayer = Timed & (
  | (Box & { type: 'photo'; photo: number; radius?: number; zoom?: [number, number]; fit?: 'cover' | 'contain'; look?: 'sketch' | 'clay' | 'night' })
  | (Box & { type: 'slides'; radius?: number; zoom?: [number, number]; captions?: boolean; size?: number })
  | (Box & { type: 'compare'; before: number; after: number; reveal: [number, number]; labels?: boolean; size?: number; zoom?: [number, number] })
  | (Box & { type: 'model'; close: [number, number] })
  | (Box & { type: 'grid'; stagger: number; captions?: boolean; size?: number; zoom?: [number, number] })
  | (Box & { type: 'frames'; gather: number; captions?: boolean; size?: number })
  | (Box & { type: 'under'; open: number; stagger: number; size?: number })
  | (Box & { type: 'tags'; stagger: number; size?: number })
  | (Box & { type: 'panel'; fill: VideoColor; opacity?: number; radius?: number })
  | { type: 'scrim'; from: 'top' | 'bottom' | 'full'; opacity: number; extent?: number }
  | (Box & { type: 'stack'; anchor: 'top' | 'center' | 'bottom'; align: 'left' | 'center'; gap: number; items: VideoStackItem[] })
);

export interface VideoScene { duration: number; background: VideoColor; layers: VideoLayer[] }

export interface VideoSceneSpec {
  width: number;
  height: number;
  /** Fractions the network's own buttons and caption cover; stacks are laid out inside what is left. */
  safe: { top: number; bottom: number; side: number };
  scene: VideoScene;
  tempo: number;
  style: VideoStyleParams;
  copy: Partial<Record<VideoCopyField, string>> & { details?: string[] };
  photos: string[];
  /** The renderer's Chromium cannot play MP4, so it serves each clip as numbered frames. */
  clips?: Record<string, { base: string; count: number; fps: number }>;
  /** Already loaded by `mountVideoModel`; drawing a frame of it is synchronous. */
  shot?: { node: unknown; draw: (turn: number, close: number) => void };
  logo: { light?: string | null; dark?: string | null; name?: string | null };
  colors: Record<VideoColor, string>;
  font: string;
}

export interface VideoSceneHandle {
  duration: number;
  cues: Array<{ at: number; sound: VideoSound; gain: number }>;
  /** Set by `fit`: why the words cannot be shown at a readable size. */
  problems: string[];
  seek: (t: number) => void;
  fit: () => void;
  destroy: () => void;
}

export type VideoCopy = VideoSceneSpec['copy'];

export function videoFields(scene: VideoScene): { copy: VideoCopyField[]; details: boolean } {
  const used = new Set<VideoCopyField>();
  let details = false;
  for (const l of scene.layers) {
    if (((l.type === 'slides' || l.type === 'grid' || l.type === 'frames') && l.captions) || (l.type === 'compare' && l.labels) || l.type === 'under' || l.type === 'tags') details = true;
    if (l.type !== 'stack') continue;
    for (const it of l.items) {
      if (it.type === 'text') used.add(it.field);
      if (it.type === 'price') used.add('price');
      if (it.type === 'button') used.add('cta');
      if (it.type === 'list') details = true;
    }
  }
  return { copy: (Object.keys(VIDEO_COPY_LIMITS) as VideoCopyField[]).filter((f) => used.has(f)), details };
}

/** Keeps known words, trimmed to their limits; everything else in the object is dropped. */
export function cleanVideoCopy(raw: unknown): VideoCopy {
  const from = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out: VideoCopy = {};
  for (const f of Object.keys(VIDEO_COPY_LIMITS) as VideoCopyField[]) {
    const v = from[f];
    if (typeof v === 'string' && v.trim()) out[f] = v.trim().slice(0, VIDEO_COPY_LIMITS[f]);
  }
  if (Array.isArray(from.details)) {
    const list = from.details.filter((d): d is string => typeof d === 'string' && Boolean(d.trim()))
      .map((d) => d.trim().slice(0, VIDEO_DETAIL_CHARS)).slice(0, VIDEO_DETAILS_MAX);
    if (list.length) out.details = list;
  }
  return out;
}

export interface VideoSettings { style: VideoStyle; tempo: VideoTempo; sound: boolean; music: string }

export function cleanVideoSettings(raw: unknown, defaultStyle: string, defaultMusic?: string | null): VideoSettings {
  const from = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const style = (v: unknown): v is VideoStyle => (VIDEO_STYLES as readonly unknown[]).includes(v);
  return {
    style: style(from.style) ? from.style : style(defaultStyle) ? defaultStyle : DEFAULT_VIDEO_STYLE,
    tempo: (VIDEO_TEMPOS as readonly unknown[]).includes(from.tempo) ? from.tempo as VideoTempo : 'normal',
    sound: from.sound !== false,
    music: typeof from.music === 'string' && /^[a-z0-9-]{2,60}$/.test(from.music) ? from.music : defaultMusic ?? VIDEO_MUSIC_NONE,
  };
}

/** Price tags take a name and a price each; a floor build-up of one layer explains nothing. */
export function videoDetailsProblem(scene: VideoScene, copy: VideoCopy): string | null {
  const have = copy.details?.length ?? 0;
  if (scene.layers.some((l) => l.type === 'tags') && have !== 4) return 'This video needs exactly four details: first name, first price, second name, second price.';
  if (scene.layers.some((l) => l.type === 'under') && have < 3) return 'This video needs three to five details, one for each layer, from the top down.';
  return null;
}

export function missingVideoCopy(required: readonly string[], copy: VideoCopy): string[] {
  return required.filter((f) => (f === 'details' ? !copy.details?.length : !copy[f as VideoCopyField]));
}

export const VIDEO_SAFE_AREA: Record<string, VideoSceneSpec['safe']> = {
  '9:16': { top: 0.14, bottom: 0.35, side: 0.06 },
  '4:5': { top: 0.05, bottom: 0.05, side: 0.06 },
  '1:1': { top: 0.05, bottom: 0.05, side: 0.06 },
  '16:9': { top: 0.06, bottom: 0.08, side: 0.05 },
};

const HEX = /^#[0-9a-f]{6}$/i;
function luminance(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
export function videoContrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
const VIDEO_DARK = '#161614';
const VIDEO_LIGHT = '#FAF8F3';

export function videoColors(kit: { color_primary?: string | null; color_accent?: string | null } | null): Record<VideoColor, string> {
  const ok = (v: string | null | undefined, d: string) => (v && HEX.test(v) ? v : d);
  const primary = ok(kit?.color_primary, '#2B2B27');
  const on = (bg: string) => (videoContrast(VIDEO_LIGHT, bg) >= videoContrast(VIDEO_DARK, bg) ? VIDEO_LIGHT : VIDEO_DARK);
  const wanted = ok(kit?.color_accent, '#D9B65C');
  const accent = videoContrast(wanted, primary) >= 1.8 ? wanted : on(primary);
  return { primary, onPrimary: on(primary), accent, onAccent: on(accent), dark: VIDEO_DARK, light: VIDEO_LIGHT };
}

export function videoDuration(scene: VideoScene, tempo: number): number {
  return Math.round((scene.duration / tempo) * VIDEO_FPS) / VIDEO_FPS;
}

/** Seconds one line needs: 0.3 a word or 17 characters a second, whichever is longer. */
export function videoReadSeconds(text: string): number {
  return Math.max(0.5, text.split(/\s+/).filter(Boolean).length * 0.3, text.length / 17);
}

const VIDEO_MIN_ON_SCREEN = 1.2;
type VideoLine = { at: number; end: number; text: string };

function videoLines(scene: VideoScene, copy: VideoCopy): VideoLine[] {
  const lines: VideoLine[] = [];
  const add = (at: number, end: number | undefined, text: string | undefined) => { if (text) lines.push({ at, end: end ?? scene.duration, text }); };
  scene.layers.forEach((l, i) => {
    const cover = scene.layers.slice(i + 1).find((o) => (o.type === 'panel' || o.type === 'photo') && o.w >= 1 && o.h >= 1);
    if (l.type === 'compare' && l.labels) {
      add(l.at + 0.3, l.reveal[0], copy.details?.[0]);
      add((l.reveal[0] + l.reveal[1]) / 2 + 0.35, l.until ?? cover?.at, copy.details?.[1]);
    }
    if ((l.type === 'grid' && l.captions) || l.type === 'under') {
      const first = l.type === 'under' ? l.open : l.at;
      copy.details?.forEach((d, n) => add(first + n * l.stagger, l.until ?? cover?.at, d));
    }
    if (l.type === 'tags') [0, 1].forEach((n) => add(l.at + n * l.stagger, l.until ?? cover?.at, copy.details?.slice(n * 2, n * 2 + 2).join(' ')));
    if (l.type !== 'stack') return;
    for (const it of l.items) {
      if (it.type === 'text') add(it.at, it.until, copy[it.field]);
      if (it.type === 'price') add(it.at, it.until, copy.price);
      if (it.type === 'button') add(it.at, it.until, copy.cta);
      if (it.type === 'list') copy.details?.forEach((d, n) => add(it.at + n * it.stagger, it.until, d));
    }
  });
  return lines;
}

function holdVideoScene(scene: VideoScene, from: number, by: number): VideoScene {
  const move = (t: number) => (t >= from - 1e-6 ? t + by : t);
  const timed = <T extends { at: number; until?: number }>(l: T): T => ({ ...l, ...(l.at == null ? {} : { at: move(l.at) }), ...(l.until == null ? {} : { until: move(l.until) }) });
  return {
    ...scene,
    duration: scene.duration + by,
    layers: scene.layers.map((l) => {
      const next = timed(l);
      if (next.type === 'compare') return { ...next, reveal: [move(next.reveal[0]), move(next.reveal[1])] };
      if (next.type === 'frames') return { ...next, gather: move(next.gather) };
      if (next.type === 'under') return { ...next, open: move(next.open) };
      if (next.type === 'model') return { ...next, close: [move(next.close[0]), move(next.close[1])] };
      return next.type === 'stack' ? { ...next, items: next.items.map(timed) } : next;
    }),
  };
}

/** Holds each part of a scene until its words can be read one after the other; never shortens it. */
export function paceVideoScene(scene: VideoScene, copy: VideoCopy, tempo: number, photos: number): VideoScene {
  let out = scene;
  let after = 0;
  for (;;) {
    const lines = videoLines(out, copy).sort((a, b) => a.at - b.at);
    const end = Math.min(...lines.map((l) => l.end).filter((e) => e > after + 1e-6));
    if (!Number.isFinite(end)) break;
    let read = 0;
    let shown = 0;
    for (const l of lines.filter((x) => Math.abs(x.end - end) < 1e-6)) {
      read = Math.max(read, l.at / tempo) + videoReadSeconds(l.text);
      shown = Math.max(shown, l.at / tempo + VIDEO_MIN_ON_SCREEN);
    }
    const by = Math.max(0, Math.max(read, shown) * tempo - end);
    if (by > 0) out = holdVideoScene(out, end, by);
    after = end + by;
  }
  for (let i = 0; i < out.layers.length; i++) {
    const l = out.layers[i];
    if ((l.type !== 'slides' && l.type !== 'frames') || !l.captions || !photos) continue;
    const until = l.type === 'frames' ? l.gather : l.until ?? out.duration;
    const longest = Math.max(0, ...(copy.details ?? []).slice(0, photos).map((d) => Math.max(VIDEO_MIN_ON_SCREEN, videoReadSeconds(d)) + 0.1));
    const by = longest ? ((longest * tempo + 0.45) * photos) - (until - l.at) : 0;
    // The headline over the slides leaves just before they do, so the hold starts ahead of both.
    if (by > 0) out = holdVideoScene(out, l.type === 'frames' ? until : until - 0.5, by);
  }
  return out;
}

export function videoLengthProblem(paced: VideoScene, tempo: number): string | null {
  const seconds = Math.ceil(videoDuration(paced, tempo));
  return seconds > VIDEO_MAX_SECONDS ? `These words need ${seconds} seconds to read and a video is at most ${VIDEO_MAX_SECONDS}. Shorten the longest lines.` : null;
}

/** The slice of the DOM the engine touches; Deno has no DOM types, and it ships this same file. */
export interface SceneElement {
  style: { [property: string]: string } & { setProperty: (name: string, value: string) => void };
  ownerDocument: { createElement: (tag: string) => SceneElement; createTextNode: (text: string) => unknown };
  textContent: string | null;
  appendChild: (node: unknown) => unknown;
  src: string;
  alt: string;
  offsetHeight: number;
  scrollWidth: number;
  clientHeight: number;
  clientWidth: number;
  muted?: boolean;
  playsInline?: boolean;
  preload?: string;
  duration?: number;
  currentTime?: number;
  playbackRate?: number;
  play?: () => Promise<void>;
  pause?: () => void;
}

/** Self-contained on purpose: the renderer ships `mountVideoScene.toString()`, so it may use nothing outside its own body. */
export function mountVideoScene(root: SceneElement, spec: VideoSceneSpec): VideoSceneHandle {
  const doc = root.ownerDocument;
  const { width: W, height: H, safe, scene, style, copy, photos, colors } = spec;
  const unit = Math.min(W, H * 0.8) / 1000;
  // Below this a line is a smudge on a phone, so the stack reports a problem instead of shrinking on.
  const smallest = 36 * unit;
  const tempo = spec.tempo > 0 ? spec.tempo : 1;
  const duration = scene.duration / tempo;
  const cues: VideoSceneHandle['cues'] = [];
  const draws: Array<(t: number) => void> = [];
  const stacks: Array<{ el: SceneElement; box: SceneElement }> = [];

  const clamp = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const easing = (p: number) => {
    if (style.ease === 'spring') { const c = 1.4; return 1 + (c + 1) * (p - 1) ** 3 + c * (p - 1) ** 2; }
    return 1 - (1 - p) ** (style.ease === 'crisp' ? 5 : 3);
  };
  const el = (parent: SceneElement, css: string, text?: string) => {
    const node = doc.createElement('div');
    node.style.cssText = css;
    if (text != null) node.textContent = text;
    parent.appendChild(node);
    return node;
  };
  const px = (n: number) => `${n}px`;
  const type = (size: number) => `font-size:max(${px(Math.min(smallest, size * unit))},calc(${px(size * unit)} * var(--k,1)));`;
  const boxCss = (b: Box, area: { x: number; y: number; w: number; h: number }) =>
    `position:absolute;left:${px(area.x + b.x * area.w)};top:${px(area.y + b.y * area.h)};width:${px(b.w * area.w)};height:${px(b.h * area.h)};`;
  const frame = { x: 0, y: 0, w: W, h: H };
  const inner = { x: safe.side * W, y: safe.top * H, w: W * (1 - 2 * safe.side), h: H * (1 - safe.top - safe.bottom) };

  const cue = (l: Timed, offset = 0) => {
    if (!l.sound) return;
    // A tap is heard when the piece arrives, about halfway through an ease-out; air moves with it.
    const tap = l.sound === 'pop' || l.sound === 'thud' || l.sound === 'click';
    cues.push({ at: (l.at + offset) / tempo + (tap ? (l.dur ?? 0.6) * style.pace * 0.5 : 0), sound: l.sound, gain: l.gain ?? 1 });
  };
  const slantAt = (raw: number) => -14 + 128 * (raw < 0.5 ? 2 * raw * raw : 1 - (2 - 2 * raw) ** 2 / 2);
  const solid: VideoFx[] = ['wipe', 'words', 'push', 'curtain', 'iris', 'slant', 'unfold'];
  const animate = (node: SceneElement, l: Timed, offset = 0, base = 1) => {
    const start = (l.at + offset) / tempo;
    const len = (l.dur ?? 0.6) * style.pace;
    const end = l.until == null ? Infinity : l.until / tempo;
    const fx = l.fx ?? 'fade';
    const go = style.travel * unit;
    draws.push((t) => {
      const raw = len > 0 ? clamp((t - start) / len) : (t >= start ? 1 : 0);
      const p = easing(raw);
      const gone = clamp((t - end) / 0.35);
      node.style.visibility = t < start || gone >= 1 ? 'hidden' : 'visible';
      node.style.opacity = String((solid.includes(fx) ? 1 : clamp(raw * 1.6)) * (1 - gone) * base);
      if (fx === 'rise') node.style.transform = `translateY(${px((1 - p) * go)})`;
      if (fx === 'slide') node.style.transform = `translateX(${px((p - 1) * go * 2)})`;
      if (fx === 'pop') node.style.transform = `scale(${0.7 + 0.3 * p})`;
      if (fx === 'push') node.style.transform = `translateX(${(1 - clamp(p)) * 100}%)`;
      if (fx === 'zoom') node.style.transform = `scale(${1 + 0.14 * (1 - clamp(p))})`;
      if (fx === 'curtain') node.style.clipPath = raw >= 1 ? 'none' : `inset(${(1 - clamp(p)) * 100}% 0 0 0)`;
      if (fx === 'iris') node.style.clipPath = raw >= 1 ? 'none' : `circle(${clamp(p) * 75}% at 50% 50%)`;
      if (fx === 'unfold') { node.style.transformOrigin = '50% 0'; node.style.transform = raw >= 1 ? 'none' : `perspective(${px(W * 1.6)}) rotateX(${(p - 1) * 88}deg)`; }
      if (fx === 'slant') { const x = slantAt(raw); node.style.clipPath = raw >= 1 ? 'none' : `polygon(0 0,${x + 12}% 0,${x - 12}% 100%,0 100%)`; }
      if (fx === 'wipe') node.style.clipPath = raw >= 1 ? 'none' : `inset(0 ${(1 - clamp(p)) * 100}% 0 0)`;
    });
  };
  const image = (parent: SceneElement, src: string, fit: string) => {
    const img = doc.createElement('img');
    img.src = src;
    img.alt = '';
    img.style.cssText = `position:absolute;inset:0;width:100%;height:100%;object-fit:${fit};display:block;`;
    parent.appendChild(img);
    return img;
  };
  const players: SceneElement[] = [];
  /** Fills [from, to] with one clip: slowed when it is short, never looped. */
  const clip = (parent: SceneElement, src: string, fit: string, from: number, to: number) => {
    const css = `position:absolute;inset:0;width:100%;height:100%;object-fit:${fit};display:block;`;
    const rate = (length: number) => Math.min(1, length / Math.max(0.1, to - from));
    const frames = spec.clips?.[src];
    if (frames) {
      const img = image(parent, `${frames.base}1.jpg`, fit);
      let shown = 1;
      draws.push((t) => {
        const n = Math.min(frames.count, 1 + Math.floor(clamp((t - from) / (to - from)) * (to - from) * rate(frames.count / frames.fps) * frames.fps));
        if (n !== shown) { shown = n; img.src = `${frames.base}${n}.jpg`; }
      });
      return;
    }
    const video = doc.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.src = src;
    video.style.cssText = css;
    parent.appendChild(video);
    players.push(video);
    let last = -1;
    draws.push((t) => {
      const speed = rate(video.duration || to - from);
      const want = Math.max(0, Math.min(t, to) - from) * speed;
      const running = t > last && t - last < 0.25 && t >= from && t < to;
      last = t;
      if (running) {
        video.playbackRate = speed;
        if (Math.abs((video.currentTime ?? 0) - want) > 0.3) video.currentTime = want;
        void video.play?.().catch(() => undefined);
      } else {
        video.pause?.();
        video.currentTime = want;
      }
    });
  };
  const moves = (src: string) => /\.(mp4|webm|mov)(\?|$)/i.test(src);
  const media = (parent: SceneElement, src: string, fit: string, zoom: [number, number] | undefined, from: number, to: number) => {
    if (moves(src)) clip(parent, src, fit, from, to); else drift(image(parent, src, fit), zoom, from, to);
  };
  const drift = (img: SceneElement, zoom: [number, number] | undefined, from: number, to: number) => {
    if (!zoom) return;
    draws.push((t) => {
      const p = clamp((t - from) / Math.max(0.01, to - from));
      img.style.transform = `scale(${zoom[0] + (zoom[1] - zoom[0]) * p})`;
    });
  };
  const words = (node: SceneElement, text: string, l: Timed) => {
    const list = text.split(/\s+/).filter(Boolean);
    list.forEach((w, i) => {
      const mask = doc.createElement('span');
      mask.style.cssText = 'display:inline-block;overflow:hidden;font:inherit;vertical-align:top;padding-bottom:0.12em;margin-bottom:-0.12em;';
      const inside = doc.createElement('span');
      inside.style.cssText = 'display:inline-block;font:inherit;';
      inside.textContent = w;
      mask.appendChild(inside);
      node.appendChild(mask);
      if (i < list.length - 1) node.appendChild(doc.createTextNode(' '));
      const start = l.at / tempo + i * 0.09 * style.pace;
      const len = (l.dur ?? 0.6) * style.pace;
      draws.push((t) => { inside.style.transform = `translateY(${(1 - easing(clamp((t - start) / len))) * 110}%)`; });
    });
  };
  const tag = (parent: SceneElement, text: string, size: number, fill: string, color: string, css: string) =>
    el(parent, `background:${fill};color:${color};font-weight:700;${type(size)}line-height:1.1;padding:0.5em 0.8em;white-space:nowrap;${css}`, text);

  const wrap = `position:absolute;white-space:normal;overflow-wrap:anywhere;max-width:${px(inner.w)};`;

  const coveredAt = (l: VideoLayer) => {
    const over = scene.layers.slice(scene.layers.indexOf(l) + 1).find((o) => (o.type === 'panel' || (o.type === 'photo' && Boolean(photos[o.photo]))) && o.w >= 1 && o.h >= 1);
    return over ? over.at + 1 : scene.duration;
  };

  root.textContent = '';
  root.style.cssText = `position:relative;overflow:hidden;width:${px(W)};height:${px(H)};background:${colors[scene.background] ?? colors.dark};font-family:${spec.font};`;

  for (const l of scene.layers) {
    if (l.type === 'photo') {
      const src = photos[l.photo];
      if (!src) continue;
      const node = el(root, `${boxCss(l, frame)}overflow:hidden;border-radius:${px((l.radius ?? 0) * unit)};`);
      // Versions of one photo are laid over each other, so they must move as one.
      const twins = scene.layers.filter((o): o is typeof l => o.type === 'photo' && o.photo === l.photo);
      const group = twins.some((o) => o.look) ? twins : [l];
      const from = Math.min(...group.map((o) => o.at)) / tempo;
      const to = Math.max(...group.map((o) => o.until ?? coveredAt(o))) / tempo;
      const show = (css: string) => media(el(node, `position:absolute;inset:0;${css}`), src, l.fit ?? 'cover', l.zoom, from, to);
      if (l.look === 'sketch') {
        node.style.cssText += 'isolation:isolate;filter:contrast(1.5) sepia(0.12);background:#FFFFFF;';
        show('filter:grayscale(1);');
        show(`filter:grayscale(1) invert(1) blur(${px(3 * unit)});mix-blend-mode:color-dodge;`);
      } else if (l.look === 'clay') {
        show('filter:grayscale(1) contrast(0.75) brightness(1.2) sepia(0.12);');
      } else if (l.look === 'night') {
        node.style.cssText += 'isolation:isolate;';
        show('filter:brightness(0.6) saturate(0.75);');
        el(node, 'position:absolute;inset:0;background:#8E9CC9;mix-blend-mode:multiply;');
      } else media(node, src, l.fit ?? 'cover', l.zoom, from, to);
      animate(node, l); cue(l);
      if (l.fx === 'slant') {
        const seam = el(root, `position:absolute;top:-5%;height:110%;width:${px(8 * unit)};margin-left:${px(-4 * unit)};background:${colors.accent};transform:rotate(${Math.atan((0.24 * l.w * W) / (l.h * H))}rad);`);
        const len = (l.dur ?? 0.6) * style.pace;
        draws.push((t) => {
          const raw = clamp((t - l.at / tempo) / len);
          seam.style.left = px((l.x + (slantAt(raw) / 100) * l.w) * W);
          seam.style.visibility = raw > 0 && raw < 1 ? 'visible' : 'hidden';
        });
      }
    } else if (l.type === 'slides') {
      const span = ((l.until ?? scene.duration) - l.at) / photos.length;
      photos.forEach((src, i) => {
        const at = l.at + i * span;
        const node = el(root, `${boxCss(l, frame)}overflow:hidden;border-radius:${px((l.radius ?? 0) * unit)};`);
        const until = i === photos.length - 1 ? l.until : at + span + 0.6;
        media(node, src, 'cover', l.zoom, at / tempo, (at + span + 0.6) / tempo);
        const step: Timed = { at, until, dur: i === 0 && l.at === 0 ? 0 : l.dur, fx: i === 0 ? 'fade' : l.fx, sound: i === 0 ? undefined : l.sound, gain: l.gain };
        animate(node, step); cue(step);
        const caption = l.captions ? copy.details?.[i] : null;
        if (caption) {
          const chip = tag(root, caption, l.size ?? 40, colors.light, colors.dark, `${wrap}left:${px(inner.x)};bottom:${px(H - inner.y - inner.h)};`);
          animate(chip, { at: at + 0.35, until: i === photos.length - 1 ? l.until : at + span - 0.1, fx: 'rise', dur: 0.45 });
        }
      });
    } else if (l.type === 'compare') {
      const before = photos[l.before];
      const after = photos[l.after];
      if (!before || !after) continue;
      const node = el(root, `${boxCss(l, frame)}overflow:hidden;`);
      const span: [number, number] = [l.at / tempo, (l.until ?? coveredAt(l)) / tempo];
      drift(image(node, before, 'cover'), l.zoom, ...span);
      const top = el(node, 'position:absolute;inset:0;');
      drift(image(top, after, 'cover'), l.zoom, ...span);
      const bar = el(node, `position:absolute;top:0;bottom:0;width:${px(8 * unit)};margin-left:${px(-4 * unit)};background:${colors.light};`);
      const [from, to] = [l.reveal[0] / tempo, l.reveal[1] / tempo];
      draws.push((t) => {
        const raw = clamp((t - from) / Math.max(0.01, to - from));
        const p = raw < 0.5 ? 4 * raw ** 3 : 1 - (-2 * raw + 2) ** 3 / 2;
        top.style.clipPath = `inset(0 ${(1 - p) * 100}% 0 0)`;
        bar.style.left = `${p * 100}%`;
        bar.style.opacity = raw > 0 && raw < 1 ? '1' : '0';
      });
      if (l.sound) cues.push({ at: from, sound: l.sound, gain: l.gain ?? 1 });
      animate(node, { ...l, sound: undefined });
      if (l.labels) {
        const place = `${wrap}left:${px(inner.x)};top:${px(inner.y)};`;
        const mid = (l.reveal[0] + l.reveal[1]) / 2;
        if (copy.details?.[0]) animate(tag(root, copy.details[0], l.size ?? 44, colors.dark, colors.light, place), { at: l.at + 0.3, until: mid, fx: 'fade' });
        if (copy.details?.[1]) animate(tag(root, copy.details[1], l.size ?? 44, colors.accent, colors.onAccent, place), { at: mid + 0.35, until: l.until, fx: 'pop' });
      }
    } else if (l.type === 'model') {
      const { shot } = spec;
      if (!shot) continue;
      const node = el(root, `${boxCss(l, frame)}overflow:hidden;background:radial-gradient(circle at 50% 55%,#FFFFFF 0%,${colors.light} 45%,#DDD9D0 100%);`);
      node.appendChild(shot.node);
      const [from, to] = [l.at / tempo, (l.until ?? scene.duration) / tempo];
      const glide = (t: number, at: number) => { const p = clamp((t - at) / 1.3); return p * p * (3 - 2 * p); };
      draws.push((t) => { if (t >= from && t <= to + 0.4) shot.draw(clamp((t - from) / (to - from)), glide(t, l.close[0] / tempo) - glide(t, l.close[1] / tempo)); });
      animate(node, l); cue(l);
    } else if (l.type === 'grid') {
      const n = Math.min(photos.length, 5);
      const wide = l.w * W > l.h * H;
      const rows = [[1], wide ? [2] : [1, 1], wide ? [3] : [1, 2], [2, 2], wide ? [3, 2] : [2, 3]][n - 1] ?? [];
      const gap = 10 * unit;
      const rowH = (l.h * H - gap * (rows.length - 1)) / rows.length;
      let i = 0;
      rows.forEach((cols, row) => {
        const colW = (l.w * W - gap * (cols - 1)) / cols;
        for (let c = 0; c < cols; c++, i++) {
          const left = l.x * W + c * (colW + gap);
          const top = l.y * H + row * (rowH + gap);
          const cell = el(root, `position:absolute;left:${px(left)};top:${px(top)};width:${px(colW)};height:${px(rowH)};overflow:hidden;`);
          const at = l.at + i * l.stagger;
          media(cell, photos[i], 'cover', l.zoom, at / tempo, (l.until ?? coveredAt(l)) / tempo);
          const step: Timed = { at, until: l.until, dur: at === 0 ? 0 : l.dur, fx: l.fx ?? 'zoom', sound: l.sound, gain: l.gain };
          animate(cell, step); cue(step);
          const caption = l.captions ? copy.details?.[i] : null;
          if (!caption) continue;
          const x = Math.max(left + gap * 2, inner.x);
          const y = Math.max(top + gap * 2, inner.y);
          animate(tag(root, caption, l.size ?? 38, colors.light, colors.dark, `position:absolute;left:${px(x)};top:${px(y)};white-space:normal;max-width:${px(Math.min(left + colW, W - inner.x) - x - gap * 2)};`), { at: at + 0.25, until: l.until ?? (coveredAt(l) < scene.duration ? coveredAt(l) - 1 : undefined), fx: 'rise', dur: 0.45 });
        }
      });
    } else if (l.type === 'frames') {
      const area = { x: inner.x + l.x * inner.w, y: inner.y + l.y * inner.h, w: l.w * inner.w, h: l.h * inner.h };
      const n = photos.length;
      // Only words must clear the network's own buttons; on a tall screen the picture may run lower.
      const head = l.captions ? area.h * 0.16 : 0;
      const high = area.h - head + Math.max(0, safe.bottom - 0.2) * H;
      const cardTop = area.y + head;
      const broad = Math.min(area.w * 0.8, high * 0.78);
      const span = (l.gather - l.at) / n;
      const spread = Math.min(area.w / n, broad * 0.75);
      const small = (spread * 0.94) / broad;
      const stage = el(root, `position:absolute;inset:0;perspective:${px(W * 1.8)};`);
      animate(stage, { at: l.at, until: l.until, dur: l.dur }); cue(l);
      const turn = (t: number, at: number) => 1 - (1 - clamp((t - at / tempo) / (0.55 * style.pace))) ** 4;
      photos.forEach((src, k) => {
        const card = el(stage, `position:absolute;left:${px(area.x + (area.w - broad) / 2)};top:${px(cardTop)};width:${px(broad)};height:${px(high)};overflow:hidden;border-radius:${px(22 * unit)};box-shadow:0 ${px(18 * unit)} ${px(48 * unit)} rgba(20,18,14,0.28);`);
        media(card, src, 'cover', [1.02, 1.14], (l.at + k * span) / tempo, (l.until ?? scene.duration) / tempo);
        draws.push((t) => {
          let now = 0;
          for (let j = 1; j < n; j++) now += turn(t, l.at + j * span);
          const p = turn(t, l.gather);
          const off = k - now;
          const mid = k - (n - 1) / 2;
          const x = off * W * 0.95 * (1 - p) + mid * spread * p;
          card.style.transform = `translate(${px(x)},${px((area.y + area.h * 0.68 - cardTop - high / 2) * p)}) rotateY(${-22 * Math.max(-1, Math.min(1, off)) * (1 - p)}deg) rotate(${mid * 3 * p}deg) scale(${1 - (1 - small) * p})`;
        });
        if (k > 0 && l.sound) cue({ at: l.at + k * span, sound: l.sound, gain: l.gain });
        const caption = l.captions ? copy.details?.[k] : null;
        if (caption) {
          const line = el(root, `position:absolute;left:${px(area.x)};width:${px(area.w)};top:${px(area.y)};height:${px(head - 24 * unit)};display:flex;align-items:flex-end;justify-content:center;`);
          stacks.push({ box: line, el: el(line, `max-width:100%;text-align:center;${type(l.size ?? 52)}line-height:1.15;font-weight:${style.weight};color:${scene.background === 'light' ? colors.dark : colors.light};`, caption) });
          animate(line, { at: l.at + k * span + 0.3, until: l.at + (k + 1) * span - 0.15, fx: 'rise', dur: 0.4 });
        }
      });
      if (l.sound) cue({ at: l.gather, sound: l.sound, gain: l.gain });
    } else if (l.type === 'under') {
      const area = { x: inner.x + l.x * inner.w, y: inner.y + l.y * inner.h, w: l.w * inner.w, h: l.h * inner.h };
      const names = copy.details ?? [];
      const ink = scene.background === 'light' ? colors.dark : colors.light;
      const n = Math.max(1, names.length);
      const side = Math.min((area.w * 0.54) / 1.732, area.h * 0.5);
      const thick = side * 0.1;
      const gap = Math.min((area.h - side - thick) / Math.max(1, n - 1), side * 0.8);
      const cx = area.x + side * 0.866;
      const top = area.y + (area.h - side - thick - gap * (n - 1)) / 2;
      const fills = ['#E9E5DC', '#A9A59C', colors.accent, '#CDC8BD', '#8C8880'];
      const stage = el(root, 'position:absolute;inset:0;');
      animate(stage, { at: l.at, until: l.until, dur: l.dur }); cue(l);
      for (let i = n - 1; i >= 0; i--) {
        const slab = el(stage, `position:absolute;left:${px(cx)};top:0;width:0;height:0;`);
        const face = (w: number, h: number, matrix: string, shade: number) => {
          const node = el(slab, `position:absolute;left:0;top:0;width:${px(w)};height:${px(h)};transform-origin:0 0;transform:matrix(${matrix});background:${fills[i]};overflow:hidden;`);
          if (shade) el(node, `position:absolute;inset:0;background:rgba(20,18,14,${shade});`);
          return node;
        };
        const lid = face(side, side, '0.866,0.5,-0.866,0.5,0,0', 0);
        face(side, thick, `0.866,0.5,0,1,${-0.866 * side},${0.5 * side}`, 0.2);
        face(side, thick, `0.866,-0.5,0,1,0,${side}`, 0.36);
        if (i === 0 && photos[0]) {
          for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]]) image(el(lid, `position:absolute;left:${x * 50.5}%;top:${y * 50.5}%;width:49.5%;height:49.5%;overflow:hidden;`), photos[0], 'cover');
        }
        const shut = area.y + (area.h - side) / 2 + (i - n / 2) * thick;
        draws.push((t) => {
          const p = 1 - (1 - clamp((t - l.open / tempo) / (0.9 * style.pace))) ** 4;
          slab.style.transform = `translateY(${px(shut + (top + i * gap - shut) * p + Math.sin(t * 1.3 + i * 0.7) * 5 * unit * p)})`;
        });
        if (!names[i]) continue;
        const from = cx + side * 0.866 + 10 * unit;
        const text = area.x + area.w * 0.6;
        const row = el(root, `position:absolute;left:0;top:${px(top + i * gap + side / 2)};width:100%;height:0;`);
        el(row, `position:absolute;left:${px(from)};top:0;width:${px(text - from - 16 * unit)};height:${px(3 * unit)};background:${colors.accent};`);
        const room = gap * 0.94;
        const box = el(row, `position:absolute;left:${px(text)};top:${px(-room / 2)};width:${px(area.x + area.w - text)};height:${px(room)};display:flex;align-items:center;`);
        stacks.push({ box, el: el(box, `max-width:100%;overflow-wrap:break-word;${type(l.size ?? 44)}line-height:1.15;font-weight:${i === 0 ? 700 : 400};color:${ink};`, names[i]) });
        const step: Timed = { at: l.open + 0.5 + i * l.stagger, until: l.until, dur: 0.4, sound: 'click', gain: 0.5 };
        animate(row, step); cue(step);
      }
      if (l.sound) cue({ at: l.open, sound: l.sound, gain: l.gain });
    } else if (l.type === 'tags') {
      const y = inner.y + l.y * inner.h;
      const broad = Math.min(l.w * inner.w * 0.47, 450 * unit);
      [0, 1].forEach((k) => {
        const [name, price] = (copy.details ?? []).slice(k * 2, k * 2 + 2);
        if (!name) return;
        const step: Timed = { at: l.at + k * l.stagger, until: l.until, dur: 0.3, sound: l.sound, gain: l.gain };
        const hold = el(root, `position:absolute;left:${px(inner.x + (l.x + l.w * (k ? 0.75 : 0.25)) * inner.w)};top:0;width:0;height:0;`);
        animate(hold, step); cue(step);
        const swing = el(hold, 'position:absolute;left:0;top:0;width:0;height:0;');
        el(swing, `position:absolute;left:${px(-1.5 * unit)};top:0;width:${px(3 * unit)};height:${px(y + 26 * unit)};background:${colors.light};`);
        const box = el(swing, `position:absolute;left:${px(-broad / 2)};top:${px(y)};width:${px(broad)};height:${px(l.h * inner.h)};`);
        const card = el(box, `position:relative;box-sizing:border-box;padding:${px(54 * unit)} 0 ${px(34 * unit)};background:${colors.light};color:${colors.dark};border-radius:${px(14 * unit)};text-align:center;box-shadow:0 ${px(16 * unit)} ${px(40 * unit)} rgba(12,12,10,0.35);`);
        stacks.push({ box, el: card });
        el(card, `position:absolute;left:50%;top:${px(18 * unit)};width:${px(18 * unit)};height:${px(18 * unit)};margin-left:${px(-9 * unit)};border-radius:50%;background:${colors.dark};`);
        el(card, `${type(l.size ?? 40)}line-height:1.2;padding:0 0.6em;overflow-wrap:break-word;`, name);
        if (price) el(card, `${type((l.size ?? 40) * 1.5)}line-height:1.15;font-weight:700;margin-top:0.2em;white-space:nowrap;display:inline-block;padding:0 0.4em;`, price);
        const start = step.at / tempo;
        draws.push((t) => {
          const s = Math.max(0, t - start);
          const drop = (1 - clamp(s / (0.5 * style.pace))) ** 3;
          swing.style.transform = `translateY(${px(-drop * (y + 300 * unit))}) rotate(${(k ? -1 : 1) * (6 * Math.exp(-1.1 * s) * Math.cos(4.2 * s) + 0.7 * Math.sin(1.4 * s))}deg)`;
        });
      });
    } else if (l.type === 'panel') {
      const node = el(root, `${boxCss(l, frame)}background:${colors[l.fill] ?? colors.dark};border-radius:${px((l.radius ?? 0) * unit)};`);
      animate(node, l, 0, l.opacity ?? 1); cue(l);
    } else if (l.type === 'scrim') {
      const shade = (k: number) => `rgba(12,12,10,${clamp(l.opacity * k)})`;
      const reach = (l.extent ?? 0.6) * 100;
      const stops = [[1, 0], [0.92, 0.4], [0.6, 0.68], [0.22, 0.87], [0, 1]].map(([k, at]) => `${shade(k)} ${at * reach}%`).join(',');
      const css = `background:${l.from === 'full' ? shade(1) : `linear-gradient(to ${l.from === 'top' ? 'bottom' : 'top'},${stops})`};`;
      animate(el(root, `position:absolute;inset:0;${css}`), l);
    } else if (l.type === 'stack') {
      const justify = l.anchor === 'top' ? 'flex-start' : l.anchor === 'bottom' ? 'flex-end' : 'center';
      const box = el(root, `${boxCss(l, inner)}display:flex;flex-direction:column;justify-content:${justify};`);
      const align = l.align === 'center' ? 'center' : 'flex-start';
      const inside = el(box, `display:flex;flex-direction:column;align-items:${align};text-align:${l.align};gap:calc(${px(l.gap * unit)} * var(--k,1));max-width:100%;`);
      for (const it of l.items) {
        const size = 'size' in it ? type(it.size) : '';
        if (it.type === 'text') {
          const text = copy[it.field];
          if (!text) continue;
          const heavy = it.field === 'headline' ? style.weight : 400;
          const node = el(inside, `${size}color:${colors[it.color]};font-weight:${heavy};line-height:${it.field === 'headline' ? 1.12 : 1.32};text-wrap:balance;`);
          if (it.fx === 'words') words(node, text, it); else node.textContent = text;
          animate(node, it); cue(it);
        } else if (it.type === 'price' || it.type === 'button') {
          const text = it.type === 'price' ? copy.price : copy.cta;
          if (!text) continue;
          const node = tag(inside, text, it.size, colors[it.fill], colors[it.color], `border-radius:${px(6 * unit)};`);
          animate(node, it); cue(it);
        } else if (it.type === 'list') {
          (copy.details ?? []).forEach((d, i) => {
            const row = el(inside, `${size}color:${colors[it.color]};line-height:1.25;display:flex;gap:0.6em;align-items:baseline;`);
            if (it.numbered) el(row, `flex:none;min-width:0.9em;font-size:2em;line-height:1;font-weight:700;color:${colors[it.mark]};`, String(i + 1));
            else el(row, `flex:none;width:0.42em;height:0.42em;background:${colors[it.mark]};transform:translateY(-0.1em);`);
            el(row, 'font:inherit;', d);
            animate(row, it, i * it.stagger); cue(it, i * it.stagger);
          });
        } else if (it.type === 'logo') {
          const onDark = it.on === 'dark' || (it.on === 'primary' && colors.onPrimary === colors.light);
          const src = onDark ? (spec.logo.dark ?? spec.logo.light) : (spec.logo.light ?? spec.logo.dark);
          if (!src && !spec.logo.name) continue;
          const node = el(inside, 'display:block;max-width:100%;');
          if (src) {
            const img = doc.createElement('img');
            img.src = src;
            img.alt = '';
            img.style.cssText = `display:block;max-width:100%;max-height:calc(${px(it.size * unit)} * var(--k,1));`;
            node.appendChild(img);
          } else {
            node.textContent = spec.logo.name ?? '';
            node.style.cssText += `font-weight:700;line-height:1.15;color:${onDark ? colors.light : colors.dark};font-size:calc(${px(it.size * 0.5 * unit)} * var(--k,1));`;
          }
          animate(node, it); cue(it);
        } else {
          animate(el(inside, `width:${px(it.w * unit)};height:${px(5 * unit)};background:${colors[it.color]};`), { ...it, fx: 'wipe' });
        }
      }
      stacks.push({ el: inside, box });
    }
  }

  /** Shrinks a stack until every line is inside its box; long Greek copy is the usual reason. */
  const problems: string[] = [];
  const fit = () => {
    problems.length = 0;
    for (const s of stacks) {
      let fits = false;
      for (let k = 1; k >= 0.4; k -= 0.04) {
        s.box.style.setProperty('--k', String(k));
        if (s.el.offsetHeight <= s.box.clientHeight + 1 && s.el.scrollWidth <= s.box.clientWidth + 1) { fits = true; break; }
      }
      if (!fits) problems.push('The words do not fit at a readable size. Shorten the longest lines.');
    }
  };
  const seek = (t: number) => { for (const d of draws) d(t); };
  fit();
  seek(0);
  return { duration, cues: cues.filter((c) => c.at < duration).sort((a, b) => a.at - b.at), problems, seek, fit, destroy: () => { for (const p of players) p.pause?.(); root.textContent = ''; } };
}
