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
export const VIDEO_MUSIC_NONE = 'none';
export const VIDEO_MUSIC_GAIN = 0.45;
export const isVideoClip = (url: string): boolean => /\.(mp4|webm|mov)(\?|$)/i.test(url);
/** AI footage replaces a photo that fills a layer; a before/after slider needs both stills. */
export const videoTakesFootage = (scene: VideoScene): boolean => scene.layers.some((l) => l.type === 'photo' || l.type === 'slides');

export type VideoColor = 'primary' | 'onPrimary' | 'accent' | 'onAccent' | 'dark' | 'light';
export type VideoFx = 'fade' | 'rise' | 'slide' | 'wipe' | 'pop' | 'words';
interface Timed { at: number; until?: number; dur?: number; fx?: VideoFx; sound?: VideoSound; gain?: number }
interface Box { x: number; y: number; w: number; h: number }

export type VideoStackItem = Timed & (
  | { type: 'text'; field: 'headline' | 'subhead' | 'note'; size: number; color: VideoColor }
  | { type: 'price'; size: number; fill: VideoColor; color: VideoColor }
  | { type: 'button'; size: number; fill: VideoColor; color: VideoColor }
  | { type: 'list'; size: number; color: VideoColor; mark: VideoColor; stagger: number }
  | { type: 'logo'; size: number; on: 'primary' | 'dark' | 'light' }
  | { type: 'rule'; color: VideoColor; w: number }
);

export type VideoLayer = Timed & (
  | (Box & { type: 'photo'; photo: number; radius?: number; zoom?: [number, number]; fit?: 'cover' | 'contain' })
  | (Box & { type: 'slides'; radius?: number; zoom?: [number, number]; captions?: boolean; size?: number })
  | (Box & { type: 'compare'; before: number; after: number; reveal: [number, number]; labels?: boolean; size?: number })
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
  logo: { light?: string | null; dark?: string | null; name?: string | null };
  colors: Record<VideoColor, string>;
  font: string;
}

export interface VideoSceneHandle {
  duration: number;
  cues: Array<{ at: number; sound: VideoSound; gain: number }>;
  seek: (t: number) => void;
  fit: () => void;
  destroy: () => void;
}

export type VideoCopy = VideoSceneSpec['copy'];

/** Which words a template prints; a form asks for these and nothing else. */
export function videoFields(scene: VideoScene): { copy: VideoCopyField[]; details: boolean } {
  const used = new Set<VideoCopyField>();
  let details = false;
  for (const l of scene.layers) {
    if ((l.type === 'slides' && l.captions) || (l.type === 'compare' && l.labels)) details = true;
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

/** What a template cannot be made without, named the way the form names it. */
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
  const boxCss = (b: Box, area: { x: number; y: number; w: number; h: number }) =>
    `position:absolute;left:${px(area.x + b.x * area.w)};top:${px(area.y + b.y * area.h)};width:${px(b.w * area.w)};height:${px(b.h * area.h)};`;
  const frame = { x: 0, y: 0, w: W, h: H };
  const inner = { x: safe.side * W, y: safe.top * H, w: W * (1 - 2 * safe.side), h: H * (1 - safe.top - safe.bottom) };

  const cue = (l: Timed, offset = 0) => {
    if (l.sound) cues.push({ at: (l.at + offset) / tempo, sound: l.sound, gain: l.gain ?? 1 });
  };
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
      node.style.opacity = String((fx === 'wipe' || fx === 'words' ? 1 : clamp(raw * 1.6)) * (1 - gone) * base);
      if (fx === 'rise') node.style.transform = `translateY(${px((1 - p) * go)})`;
      if (fx === 'slide') node.style.transform = `translateX(${px((p - 1) * go * 2)})`;
      if (fx === 'pop') node.style.transform = `scale(${0.7 + 0.3 * p})`;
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
    el(parent, `background:${fill};color:${color};font-weight:700;font-size:calc(${px(size * unit)} * var(--k,1));line-height:1.1;padding:0.5em 0.8em;white-space:nowrap;${css}`, text);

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
      media(node, src, l.fit ?? 'cover', l.zoom, l.at / tempo, (l.until ?? coveredAt(l)) / tempo);
      animate(node, l); cue(l);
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
          const chip = tag(root, caption, l.size ?? 40, colors.light, colors.dark, `position:absolute;left:${px(inner.x)};top:${px(inner.y + inner.h * 0.9)};`);
          animate(chip, { at: at + 0.35, until: i === photos.length - 1 ? l.until : at + span - 0.1, fx: 'rise', dur: 0.45 });
        }
      });
    } else if (l.type === 'compare') {
      const before = photos[l.before];
      const after = photos[l.after];
      if (!before || !after) continue;
      const node = el(root, `${boxCss(l, frame)}overflow:hidden;`);
      image(node, before, 'cover');
      const top = el(node, 'position:absolute;inset:0;');
      image(top, after, 'cover');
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
        const place = `position:absolute;left:${px(inner.x)};top:${px(inner.y)};`;
        const mid = (l.reveal[0] + l.reveal[1]) / 2;
        if (copy.details?.[0]) animate(tag(root, copy.details[0], l.size ?? 44, colors.dark, colors.light, place), { at: l.at + 0.3, until: mid, fx: 'fade' });
        if (copy.details?.[1]) animate(tag(root, copy.details[1], l.size ?? 44, colors.accent, colors.onAccent, place), { at: mid + 0.35, until: l.until, fx: 'pop' });
      }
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
        const size = 'size' in it ? `font-size:calc(${px(it.size * unit)} * var(--k,1));` : '';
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
            el(row, `flex:none;width:0.42em;height:0.42em;background:${colors[it.mark]};transform:translateY(-0.1em);`);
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
  const fit = () => {
    for (const s of stacks) {
      for (let k = 1; k >= 0.4; k -= 0.04) {
        s.box.style.setProperty('--k', String(k));
        if (s.el.offsetHeight <= s.box.clientHeight + 1 && s.el.scrollWidth <= s.box.clientWidth + 1) break;
      }
    }
  };
  const seek = (t: number) => { for (const d of draws) d(t); };
  fit();
  seek(0);
  return { duration, cues: cues.filter((c) => c.at < duration).sort((a, b) => a.at - b.at), seek, fit, destroy: () => { for (const p of players) p.pause?.(); root.textContent = ''; } };
}
