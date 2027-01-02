// GENERATED MIRROR of src/modules/creative-studio/videoScene.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.

/** Creative Studio template videos: one scene format, drawn identically by the in-app preview and the MP4 renderer. */

/** `ai_model_pricing.model_key` of one rendered template video. */
export const VIDEO_TEMPLATE_SERVICE = 'creative-template-video';

/** A unit is 1,000 characters read aloud. */
export const VIDEO_VOICE_SERVICE = 'creative-voice-over';
/** A unit is one minute of a filmed clip, listened to for its captions. */
export const VIDEO_LISTEN_SERVICE = 'creative-clip-captions';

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

export const VIDEO_CATEGORIES = ['product', 'project', 'offer', 'teach', 'company'] as const;
export type VideoCategory = typeof VIDEO_CATEGORIES[number];
export const VIDEO_CATEGORY_LABELS: Record<VideoCategory, string> = { product: 'Products', project: 'Projects', offer: 'Offers', teach: 'Tips', company: 'Company' };

export const VIDEO_TEMPOS = ['slow', 'normal', 'fast'] as const;
export type VideoTempo = typeof VIDEO_TEMPOS[number];
export const VIDEO_TEMPO_LABELS: Record<VideoTempo, string> = { slow: 'Slow', normal: 'Normal', fast: 'Fast' };
export const VIDEO_TEMPO_RATES: Record<VideoTempo, number> = { slow: 0.85, normal: 1, fast: 1.2 };

export const VIDEO_SOUNDS = ['whoosh', 'soft-whoosh', 'click', 'pop', 'shimmer', 'thud', 'paper', 'tick', 'ding', 'riser', 'clink'] as const;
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
export const VIDEO_COVER_POINT = 0.38;

/** A cover is stored under its own video's name, so a cover of another video is never sent with a post. */
export const videoCoverPath = (video: string, at: number): string => `${video.replace(/\.\w+$/, '')}-cover-${Math.round(at * 1000)}.jpg`;

export function videoCoverOf(post: { video_url?: string | null; video_cover_url?: string | null; video_cover_ms?: number | null }): { url: string; ms: number } | null {
  const { video_url: video, video_cover_url: url } = post;
  const ms = post.video_cover_ms ?? 0;
  return video && url && url === videoCoverPath(video, ms / 1000) ? { url, ms } : null;
}
export const VIDEO_FPS = 30;
export const VIDEO_MAX_SECONDS = 30;
export const VIDEO_MUSIC_NONE = 'none';
export const VIDEO_MUSIC_GAIN = 0.45;

export const isVideoClip = (url: string): boolean => /\.(mp4|webm|mov)(\?|$)/i.test(url);
/** AI footage replaces a photo that fills a layer; a before/after slider needs both stills. */
export const videoTakesFootage = (scene: VideoScene): boolean => scene.layers.some((l) => l.type === 'photo' || l.type === 'slides')
  && scene.wait == null && !scene.layers.some((l) => ['stock', 'room', 'mosaic', 'hall', 'poster', 'shapes', 'dive', 'pattern', 'box', 'board', 'timeline'].includes(l.type) || (l.type === 'photo' && l.lean));

export const VIDEO_FOOTAGE = ['photo', 'moving', 'full_hd'] as const;
export type VideoFootage = typeof VIDEO_FOOTAGE[number];
export const VIDEO_FOOTAGE_LABELS: Record<VideoFootage, string> = { photo: 'Still Photo', moving: 'Moving', full_hd: 'Moving in Full HD' };
export const VIDEO_FOOTAGE_MODELS = { moving: 'h3-max-768p', full_hd: 'h3-max-1080p' } as const;
export const VIDEO_FOOTAGE_CREDITS: Record<VideoFootage, number> = { photo: 0, moving: 25, full_hd: 50 };
export const videoFootageOf = (model: unknown): VideoFootage => (!model ? 'photo' : model === VIDEO_FOOTAGE_MODELS.full_hd ? 'full_hd' : 'moving');

export function videoPhotosWithClip(photos: string[], clip: unknown, clipOf: unknown): string[] {
  if (typeof clip !== 'string') return photos;
  const from = photos.indexOf(String(clipOf));
  const at = from >= 0 ? from : Math.max(0, photos.findIndex((p) => !isVideoClip(p)));
  return photos.map((p, i) => (i === at ? clip : p));
}

/** The layout after its photos or footage were changed. A clip is kept only while its photo and its quality stay. */
export function changeVideoFootage(layout: Record<string, unknown>, change: { photos?: string[]; footage?: VideoFootage }): Record<string, unknown> {
  const { clip_url: clip, clip_of: of, clip_credits: _paid, footage, photos, ...rest } = layout;
  const chosen = change.photos;
  const playing = Boolean(clip) && (!chosen || chosen.includes(String(clip)));
  const list = chosen && of ? [...new Set(chosen.map((p) => (p === clip ? String(of) : p)))] : chosen ?? photos;
  const before = videoFootageOf(footage);
  const wanted = change.footage ?? (chosen && clip && !playing ? 'photo' : before);
  const kept = playing && wanted === before;
  return {
    ...rest, ...(list ? { photos: list } : {}),
    ...(wanted === 'photo' ? {} : { footage: wanted === before ? footage : VIDEO_FOOTAGE_MODELS[wanted] }),
    ...(kept ? { clip_url: clip, clip_of: of } : {}),
  };
}

/** One area of the photo moves and the rest stays still, so the video is nothing without its clip. */
export const videoNeedsFootage = (scene: VideoScene): boolean => scene.layers.some((l) => l.type === 'photo' && l.live);
export const videoNeedsClip = (scene: VideoScene): boolean => scene.wait != null;
export const videoNeedsMap = (scene: VideoScene): boolean => scene.layers.some((l) => l.type === 'map');
export const videoNeedsModel = (scene: VideoScene): boolean => scene.layers.some((l) => l.type === 'model');

export type VideoColor = 'primary' | 'onPrimary' | 'accent' | 'onAccent' | 'dark' | 'light';
export type VideoFx = 'fade' | 'rise' | 'slide' | 'wipe' | 'pop' | 'words' | 'push' | 'curtain' | 'iris' | 'zoom' | 'slant' | 'unfold'
  | 'blinds' | 'slats' | 'diamond' | 'light' | 'tiles' | 'bricks' | 'columns' | 'doors' | 'shuffle' | 'glass' | 'plot' | 'fold' | 'curtains' | 'accordion' | 'page';
interface Timed { at: number; until?: number; dur?: number; fx?: VideoFx; sound?: VideoSound; gain?: number }
/** `beside`: on a wide video the words take the left and this layer the right. */
interface Box { x: number; y: number; w: number; h: number; beside?: boolean }

export type VideoStackItem = Timed & (
  | { type: 'text'; field: 'headline' | 'subhead' | 'note'; size: number; color: VideoColor }
  | { type: 'price'; size: number; fill: VideoColor; color: VideoColor }
  | { type: 'button'; size: number; fill: VideoColor; color: VideoColor }
  | { type: 'list'; size: number; color: VideoColor; mark: VideoColor; stagger: number; numbered?: boolean; skip?: number }
  | { type: 'stamp'; size: number; mark: VideoColor }
  | { type: 'was'; size: number; color: VideoColor; mark: VideoColor }
  | { type: 'figures'; size: number; color: VideoColor; mark: VideoColor; stagger: number }
  | { type: 'chat'; size: number; stagger: number }
  | { type: 'logo'; size: number; on: 'primary' | 'dark' | 'light' }
  | { type: 'rule'; color: VideoColor; w: number }
);

export type VideoLayer = Timed & (
  | (Box & { type: 'photo'; photo: number; radius?: number; zoom?: [number, number]; fit?: 'cover' | 'contain'; look?: 'sketch' | 'clay' | 'night' | 'blueprint'; lean?: [number, number]; live?: boolean })
  | (Box & { type: 'slides'; radius?: number; zoom?: [number, number]; captions?: boolean; size?: number })
  | (Box & { type: 'compare'; before: number; after: number; reveal: [number, number]; labels?: boolean; size?: number; zoom?: [number, number] })
  | (Box & { type: 'model'; close: [number, number] })
  | (Box & { type: 'grid'; stagger: number; captions?: boolean; size?: number; zoom?: [number, number]; plus?: boolean })
  | (Box & { type: 'frames'; gather: number; captions?: boolean; size?: number })
  | (Box & { type: 'under'; open: number; stagger: number; size?: number })
  | (Box & { type: 'tags'; stagger: number; size?: number })
  | (Box & { type: 'calendar'; stagger: number })
  | (Box & { type: 'stock'; drop: number; stagger: number })
  | (Box & { type: 'room'; stagger: number; wall?: number })
  | (Box & { type: 'mosaic'; done: number })
  | (Box & { type: 'hall'; done: number })
  | (Box & { type: 'poster' })
  | (Box & { type: 'shapes'; captions?: boolean; size?: number })
  | (Box & { type: 'dive'; start: number; done: number })
  | (Box & { type: 'pattern'; size?: number })
  | (Box & { type: 'shout'; size?: number })
  | (Box & { type: 'box'; open: number })
  | (Box & { type: 'sizes'; stagger: number })
  | (Box & { type: 'board'; stagger: number })
  | (Box & { type: 'letters'; photo: number; size?: number })
  | (Box & { type: 'quiz'; stagger: number; answer: number; size?: number })
  | (Box & { type: 'fall'; kind: 'snow' | 'confetti' })
  | (Box & { type: 'years'; done: number })
  | (Box & { type: 'timeline'; size?: number })
  | (Box & { type: 'map'; pin: number })
  | (Box & { type: 'route'; size?: number })
  | (Box & { type: 'callouts'; photo: number; size?: number })
  | (Box & { type: 'measure'; grow: number; size?: number })
  | (Box & { type: 'slope'; rise: [number, number]; size?: number })
  | (Box & { type: 'ladder' | 'bars'; stagger: number; size?: number })
  | (Box & { type: 'weather'; kind: 'rain' | 'frost' | 'sun' })
  | (Box & { type: 'lens'; photo: number })
  | (Box & { type: 'captions'; size: number })
  | (Box & { type: 'panel'; fill: VideoColor; opacity?: number; radius?: number; inside?: boolean })
  | { type: 'scrim'; from: 'top' | 'bottom' | 'full'; opacity: number; extent?: number }
  | (Box & { type: 'stack'; anchor: 'top' | 'center' | 'bottom'; align: 'left' | 'center'; gap: number; items: VideoStackItem[] })
);

export interface VideoMap { address: string; roads: Array<[1 | 2 | 3, number[]]>; green: number[][]; water: number[][] }
export interface VideoFocus { x: number; y: number }

const points = (v: unknown): number[] | null => (Array.isArray(v) && v.length >= 4 && v.length % 2 === 0 && v.every((n) => typeof n === 'number' && Math.abs(n) < 5000) ? v as number[] : null);
export function cleanVideoMap(raw: unknown): VideoMap | null {
  const from = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const shapes = (v: unknown) => (Array.isArray(v) ? v : []).map(points).filter((p): p is number[] => Boolean(p));
  const roads = (Array.isArray(from.roads) ? from.roads : []).flatMap((r): VideoMap['roads'] => {
    const line = Array.isArray(r) ? points(r[1]) : null;
    return line && [1, 2, 3].includes(r[0]) ? [[r[0], line]] : [];
  });
  return typeof from.address === 'string' && roads.length ? { address: from.address, roads, green: shapes(from.green), water: shapes(from.water) } : null;
}
export function cleanVideoFocus(raw: unknown): VideoFocus | null {
  const { x, y } = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return typeof x === 'number' && typeof y === 'number' && x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y } : null;
}

export interface VideoExtras { model?: unknown; map?: VideoMap | null; focus?: VideoFocus | null; speech?: VideoSpeech | null }
export const cleanVideoExtras = (raw: unknown): VideoExtras => {
  const from = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return { model: from.model, map: cleanVideoMap(from.map), focus: cleanVideoFocus(from.focus), speech: cleanVideoSpeech(from.speech) };
};

export interface VideoScene { duration: number; background: VideoColor; layers: VideoLayer[]; wait?: number }

export interface VideoCaption { at: number; end: number; text: string; starts?: number[] }
export interface VideoVoice { text: string; voice: string }
export interface VideoSpeech { url: string; seconds: number; captions: VideoCaption[]; voice?: string; text?: string; clip?: string }

export const VIDEO_VOICE_CHARS = 280;
export const VIDEO_VOICE_AT = 0.4;
const VIDEO_VOICE_TAIL = 0.8;
export const videoVoiceSeconds = (text: string): number => text.length / 10;
export const videoVoiceUnits = (text: string): number => text.length / 1000;
export const videoSpeechAt = (speech: VideoSpeech): number => (speech.voice ? VIDEO_VOICE_AT : 0);

export function cleanVideoVoice(raw: unknown): VideoVoice | null {
  const { voice_text, voice } = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const text = typeof voice_text === 'string' ? voice_text.replace(/\s+/g, ' ').trim().slice(0, VIDEO_VOICE_CHARS) : '';
  return text && typeof voice === 'string' && /^[a-z0-9-]{2,40}$/.test(voice) ? { text, voice } : null;
}

export function cleanVideoSpeech(raw: unknown): VideoSpeech | null {
  const s = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  if (typeof s.url !== 'string' || typeof s.seconds !== 'number' || !Array.isArray(s.captions)) return null;
  const captions = s.captions.filter((c): c is VideoCaption => c && typeof c === 'object' && typeof c.text === 'string' && typeof c.at === 'number' && typeof c.end === 'number');
  return { url: s.url, seconds: s.seconds, captions, ...(typeof s.voice === 'string' && typeof s.text === 'string' ? { voice: s.voice, text: s.text } : typeof s.clip === 'string' ? { clip: s.clip } : {}) };
}

export const videoSpeechFits = (speech: VideoSpeech | null | undefined, voice: VideoVoice | null, clip: string | null): speech is VideoSpeech => Boolean(speech
  && (voice ? speech.voice === voice.voice && speech.text === voice.text : clip && speech.clip === clip));

export function editVideoCaptions(captions: VideoCaption[], lines: unknown): VideoCaption[] {
  if (!Array.isArray(lines) || lines.length !== captions.length) return captions;
  return captions.map((c, i) => {
    const text = typeof lines[i] === 'string' ? lines[i].replace(/\s+/g, ' ').trim().slice(0, 80) : c.text;
    const { starts, ...rest } = c;
    return { ...rest, text, ...(starts && text.split(' ').length === starts.length ? { starts } : {}) };
  });
}

export interface SpokenWord { text: string; start: number; end: number }
const CAPTION_CHARS = 26;
const CAPTION_WORDS = 6;

export function videoCaptionLines(words: SpokenWord[]): VideoCaption[] {
  const groups: SpokenWord[][] = [];
  for (const w of words) {
    const line = groups[groups.length - 1];
    const last = line?.[line.length - 1];
    const said = line?.map((x) => x.text).join(' ') ?? '';
    const full = line && (line.length >= CAPTION_WORDS || said.length + 1 + w.text.length > CAPTION_CHARS || (/[,:]$/.test(said) && said.length >= 12));
    if (!line || !last || full || /[.!?;…]$/.test(last.text) || w.start - last.end > 0.6) groups.push([w]); else line.push(w);
  }
  groups.forEach((g, i) => {
    const before = groups[i - 1];
    if (g.length === 1 && before?.length > 2 && !/[.!?;…,:]$/.test(before[before.length - 1].text) && g[0].start - before[before.length - 1].end <= 0.6) g.unshift(before.pop()!);
  });
  return groups.map((g, i) => {
    const end = g[g.length - 1].end + 0.5;
    return { at: g[0].start, end: Math.min(end, groups[i + 1]?.[0].start ?? end), text: g.map((w) => w.text).join(' '), starts: g.map((w) => w.start) };
  });
}

/** Fits a paced scene to its filmed clip and to its voice-over: it waits for the clip, and slows down for a longer voice. */
export function timeVideoScene(scene: VideoScene, tempo: number, clip: number | null, voice: number | null): { scene: VideoScene; tempo: number; problem: string | null } {
  let out = scene;
  const natural = scene.duration / tempo;
  const need = voice == null ? 0 : VIDEO_VOICE_AT + voice + VIDEO_VOICE_TAIL;
  if (scene.wait != null && clip == null) return { scene: holdVideoScene(scene, scene.wait, Math.max(0, need * tempo - scene.duration)), tempo, problem: null };
  if (scene.wait != null && clip != null) {
    if (clip > VIDEO_MAX_SECONDS) return { scene, tempo, problem: `This clip is ${Math.round(clip)} seconds and a video is at most ${VIDEO_MAX_SECONDS}. Cut it on your phone first.` };
    if (clip < natural) return { scene, tempo, problem: `This clip is ${Math.floor(clip)} seconds; its words need at least ${Math.ceil(natural)}. Use a longer clip or fewer words.` };
    out = holdVideoScene(scene, scene.wait, clip * tempo - scene.duration);
  }
  if (voice == null) return { scene: out, tempo, problem: null };
  if (scene.wait != null && clip != null && need > clip) return { scene: out, tempo, problem: `The voice needs ${Math.ceil(need)} seconds and the clip is ${Math.floor(clip)}. Shorten the text.` };
  if (need > VIDEO_MAX_SECONDS) return { scene: out, tempo, problem: `The voice needs ${Math.ceil(need)} seconds and a video is at most ${VIDEO_MAX_SECONDS}. Shorten the text.` };
  return { scene: out, tempo: Math.min(tempo, out.duration / need), problem: null };
}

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
  map?: VideoMap | null;
  /** The middle of the area that moves in a living photo. */
  focus?: VideoFocus | null;
  /** Places on the picture that pointers and the magnifier go to, in the order of the details. */
  marks?: VideoFocus[];
  captions?: VideoCaption[];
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

const VIDEO_DETAIL_LAYERS = ['sizes', 'quiz', 'years', 'timeline', 'route', 'callouts', 'measure', 'slope', 'ladder', 'bars'];
export const VIDEO_RIGHT = '✓';
const SIZE = /^(\d+(?:[.,]\d+)?)\s*[x×]\s*(\d+(?:[.,]\d+)?)\b/i;

export function videoFields(scene: VideoScene): { copy: VideoCopyField[]; details: boolean } {
  const used = new Set<VideoCopyField>();
  let details = false;
  for (const l of scene.layers) {
    if (((l.type === 'slides' || l.type === 'grid' || l.type === 'frames' || l.type === 'shapes') && l.captions) || (l.type === 'compare' && l.labels) || l.type === 'under' || l.type === 'tags' || l.type === 'calendar' || l.type === 'pattern' || l.type === 'shout' || VIDEO_DETAIL_LAYERS.includes(l.type)) details = true;
    if (l.type === 'letters') used.add('headline');
    if (l.type !== 'stack') continue;
    for (const it of l.items) {
      if (it.type === 'text') used.add(it.field);
      if (it.type === 'price') used.add('price');
      if (it.type === 'button') used.add('cta');
      if (it.type === 'chat') used.add('headline');
      if (it.type === 'list' || it.type === 'was' || it.type === 'figures' || it.type === 'chat' || it.type === 'stamp') details = true;
    }
  }
  return { copy: (Object.keys(VIDEO_COPY_LIMITS) as VideoCopyField[]).filter((f) => used.has(f)), details };
}

export function videoOpeningAt(scene: VideoScene): number | null {
  const at = scene.layers.flatMap((l) => (l.type === 'letters' ? [l.at]
    : l.type === 'stack' ? l.items.flatMap((i) => ((i.type === 'text' && i.field === 'headline') || i.type === 'chat' ? [i.at] : [])) : []));
  return at.length ? Math.min(...at) : null;
}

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
  if (scene.layers.some((l) => l.type === 'stack' && l.items.some((i) => i.type === 'was')) && have !== 1) return 'This video needs exactly one detail: the old price.';
  const holds = (type: VideoStackItem['type']) => scene.layers.some((l) => l.type === 'stack' && l.items.some((i) => i.type === type));
  if (holds('figures') && (have < 2 || !copy.details?.every((d) => /\d/.test(d)))) return 'This video needs two to five details that each contain a number, for example "320 m² of floor".';
  if (scene.layers.some((l) => l.type === 'pattern') && (have < 2 || have > 4)) return 'This video needs two to four details: the names of straight, brick bond, herringbone and diagonal laying, in that order.';
  if (scene.layers.some((l) => l.type === 'shout') && have < 2) return 'This video needs two to five details: one short phrase for each screen.';
  const lines = copy.details ?? [];
  const shows = (type: VideoLayer['type']) => scene.layers.some((l) => l.type === type);
  if (shows('sizes') && (have < 2 || have > 4 || !lines.every((d) => SIZE.test(d)))) return 'This video needs two to four details: sizes in centimetres, for example "60×120".';
  if (shows('callouts') && (have < 1 || have > 4)) return 'Pointers need one to four details: what each pointer says.';
  if (shows('measure') && !(have === 1 && SIZE.test(lines[0]))) return 'The measured piece needs one detail: its size in centimetres, for example "60×120".';
  if (shows('slope') && !(have <= 2 && /^([1-9]|[1-3]\d|4[0-5])\s*°/.test(lines[0] ?? ''))) return 'The ramp needs the angle first, for example "19°", and then, if you wish, one line that says what it proves.';
  if (shows('ladder') && (have < 2 || lines.filter((d) => d.startsWith(VIDEO_RIGHT)).length !== 1)) return `The scale needs two to five details, from the lowest class to the highest. Put ${VIDEO_RIGHT} in front of ours.`;
  if (shows('bars') && (have < 2 || have > 4 || !lines.every((d) => /^.+?:\s*\d/.test(d)))) return 'The comparison needs two to four details such as "Porcelain: 0.1 %", ours first.';
  if (shows('quiz') && (have < 2 || have > 4 || lines.filter((d) => d.startsWith(VIDEO_RIGHT)).length !== 1)) return `This video needs two to four details, the possible answers. Put ${VIDEO_RIGHT} in front of the right one.`;
  if (holds('stamp') && (have < 2 || have > 4)) return 'This video needs two to four details: the verdict in one word, then one to three facts that explain it.';
  if (shows('years') && !(have === 1 ? /^\d{1,4}\b/.test(lines[0]) : have === 2 && lines.every((d) => /^\d{4}$/.test(d)) && Number(lines[1]) > Number(lines[0]))) return 'This video needs one detail that starts with a number, such as "10 years", or two years: the old one and the new one.';
  if (shows('timeline') && (have < 2 || !lines.every((d) => /^\d{4}\s+\S/.test(d)))) return 'This video needs two to five details that each start with a year, for example "1998 We open in Athens".';
  if (shows('route') && have < 2) return 'This video needs two to five details: the stops, from the first to the last.';
  if (scene.layers.some((l) => l.type === 'calendar') && (have !== 2 || !/^([1-9]|[12]\d|3[01])$/.test(copy.details?.[0] ?? ''))) return 'This video needs exactly two details: the last day as a number from 1 to 31, then the month.';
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
    if (l.type === 'quiz') copy.details?.forEach((d, n) => add(l.at + n * l.stagger, l.answer, d));
    if (l.type === 'ladder' || l.type === 'bars') copy.details?.forEach((d, n) => add(l.at + n * l.stagger, l.until ?? cover?.at, d));
    if (l.type === 'measure') add(l.at + 0.8, l.grow, copy.details?.[0]);
    if (l.type === 'slope') copy.details?.slice(0, 2).forEach((d) => add(l.rise[1], l.until ?? cover?.at, d));
    if (l.type === 'sizes') copy.details?.forEach((d, n) => add(l.at + n * l.stagger, l.until ?? cover?.at, d));
    if (l.type === 'letters') add(l.at, l.until ?? cover?.at, copy.headline);
    if (l.type === 'tags') [0, 1].forEach((n) => add(l.at + n * l.stagger, l.until ?? cover?.at, copy.details?.slice(n * 2, n * 2 + 2).join(' ')));
    if (l.type === 'calendar') add(l.at + 6 * l.stagger, l.until ?? cover?.at, copy.details?.join(' '));
    if (l.type !== 'stack') return;
    for (const it of l.items) {
      if (it.type === 'text') add(it.at, it.until, copy[it.field]);
      if (it.type === 'price') add(it.at, it.until, copy.price);
      if (it.type === 'was') add(it.at, it.until, copy.details?.[0]);
      if (it.type === 'stamp') add(it.at, it.until, copy.details?.[0]);
      if (it.type === 'button') add(it.at, it.until, copy.cta);
      if (it.type === 'chat') add(it.at, it.until, copy.headline);
      if (it.type === 'list' || it.type === 'figures' || it.type === 'chat') copy.details?.slice(it.type === 'list' ? it.skip ?? 0 : 0).forEach((d, n) => add(it.at + (it.type === 'chat' ? n + 1 : n) * it.stagger, it.until, d));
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
    ...(scene.wait == null ? {} : { wait: move(scene.wait) }),
    layers: scene.layers.map((l) => {
      const next = timed(l);
      if (next.type === 'compare') return { ...next, reveal: [move(next.reveal[0]), move(next.reveal[1])] };
      if (next.type === 'frames') return { ...next, gather: move(next.gather) };
      if (next.type === 'measure') return { ...next, grow: move(next.grow) };
      if (next.type === 'slope') return { ...next, rise: [move(next.rise[0]), move(next.rise[1])] };
      if (next.type === 'under') return { ...next, open: move(next.open) };
      if (next.type === 'dive') return { ...next, start: move(next.start), done: move(next.done) };
      if (next.type === 'box') return { ...next, open: move(next.open) };
      if (next.type === 'stock') return { ...next, drop: move(next.drop) };
      if (next.type === 'quiz') return { ...next, answer: move(next.answer) };
      if (next.type === 'mosaic' || next.type === 'hall' || next.type === 'years') return { ...next, done: move(next.done) };
      if (next.type === 'photo' && next.lean) return { ...next, lean: [move(next.lean[0]), move(next.lean[1])] };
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
    const own = l.type === 'pattern' || l.type === 'shout' || l.type === 'timeline' || l.type === 'route' || l.type === 'callouts';
    if (!own && ((l.type !== 'slides' && l.type !== 'frames' && l.type !== 'shapes') || !l.captions)) continue;
    const parts = own ? copy.details?.length ?? 0 : photos;
    if (!parts) continue;
    const until = l.type === 'frames' ? l.gather : l.until ?? out.duration;
    const longest = Math.max(0, ...(copy.details ?? []).slice(0, parts).map((d) => Math.max(VIDEO_MIN_ON_SCREEN, videoReadSeconds(d)) + 0.1));
    const by = longest ? ((longest * tempo + 0.45) * parts) - (until - l.at) : 0;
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
  naturalWidth?: number;
  naturalHeight?: number;
  videoWidth?: number;
  videoHeight?: number;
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

  const layers = scene.layers.map((l): VideoLayer => {
    if (l.type === 'scrim' || !l.beside || W < H * 1.3) return l;
    if (l.type === 'stack') return { ...l, x: 0, y: 0, w: 0.42, h: 1, anchor: 'center' };
    return l.type === 'slides' ? { ...l, x: 0.45, y: 0, w: 0.55, h: 1 } : { ...l, x: 0.46, y: 0.08, w: 0.5, h: 0.84 };
  });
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
    const tap = ['pop', 'thud', 'click', 'tick', 'ding', 'clink'].includes(l.sound);
    cues.push({ at: (l.at + offset) / tempo + (tap ? (l.dur ?? 0.6) * style.pace * 0.5 : 0), sound: l.sound, gain: l.gain ?? 1 });
  };
  const slantAt = (raw: number) => -14 + 128 * (raw < 0.5 ? 2 * raw * raw : 1 - (2 - 2 * raw) ** 2 / 2);
  const solid: VideoFx[] = ['wipe', 'words', 'push', 'curtain', 'iris', 'slant', 'unfold', 'blinds', 'slats', 'diamond', 'light', 'tiles', 'bricks', 'columns', 'doors', 'shuffle', 'glass', 'plot', 'fold', 'curtains', 'accordion', 'page'];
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
      if (fx === 'diamond') { const d = clamp(p) * 100; node.style.clipPath = raw >= 1 ? 'none' : `polygon(50% ${50 - d}%,${50 + d}% 50%,50% ${50 + d}%,${50 - d}% 50%)`; }
      if (fx === 'blinds' || fx === 'slats') {
        const step = (fx === 'blinds' ? H : W) / 9;
        const edge = px(step * clamp(p));
        const mask = raw >= 1 ? 'none' : `repeating-linear-gradient(to ${fx === 'blinds' ? 'bottom' : 'right'},#000 0,#000 ${edge},transparent ${edge},transparent ${px(step)})`;
        node.style.maskImage = mask;
        node.style.webkitMaskImage = mask;
      }
      if (fx === 'slant' || fx === 'light') { const x = slantAt(raw); node.style.clipPath = raw >= 1 ? 'none' : `polygon(0 0,${x + 12}% 0,${x - 12}% 100%,0 100%)`; }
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
  /** Fills [from, to] with one clip: slowed when it is short, never looped, and cut at its start when long, because what was filmed for happens at its end. */
  const clip = (parent: SceneElement, src: string, fit: string, from: number, to: number) => {
    const css = `position:absolute;inset:0;width:100%;height:100%;object-fit:${fit};display:block;`;
    const rate = (length: number) => Math.min(1, length / Math.max(0.1, to - from));
    const skip = (length: number) => Math.max(0, length - (to - from));
    const frames = spec.clips?.[src];
    if (frames) {
      const img = image(parent, `${frames.base}1.jpg`, fit);
      let shown = 1;
      draws.push((t) => {
        const n = Math.min(frames.count, 1 + Math.floor((skip(frames.count / frames.fps) + clamp((t - from) / (to - from)) * (to - from) * rate(frames.count / frames.fps)) * frames.fps));
        if (n !== shown) { shown = n; img.src = `${frames.base}${n}.jpg`; }
      });
      return img;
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
      const want = skip(video.duration || 0) + Math.max(0, Math.min(t, to) - from) * speed;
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
    return video;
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
  type Fill = (parent: SceneElement) => void;
  const smooth = (p: number) => p * p * (3 - 2 * p);
  let shown: Fill | null = null;
  /** Brings a picture in: whole, cut into pieces, or behind the last picture as it opens. */
  const enter = (node: SceneElement, b: Box, step: Timed, fill: Fill, still: boolean) => {
    const before = shown;
    const sheet = ['fold', 'curtains', 'accordion', 'page'].includes(step.fx ?? '');
    const fx = (still ? !sheet || before : !sheet && !['tiles', 'bricks', 'columns', 'doors', 'shuffle', 'glass', 'plot'].includes(step.fx ?? '')) ? step.fx : 'slant';
    shown = still ? fill : null;
    cue(step);
    const start = step.at / tempo;
    const len = (step.dur ?? 0.6) * style.pace;
    const [w, h] = [b.w * W, b.h * H];
    const cut = ['tiles', 'bricks', 'columns', 'shuffle', 'glass', 'plot', 'accordion'].includes(fx ?? '');
    const opens = ['doors', 'fold', 'curtains', 'page'].includes(fx ?? '') && before;
    if (len <= 0 || (!cut && !opens)) {
      animate(node, { ...step, fx: fx === 'doors' ? 'slant' : fx });
      if (len > 0 && (fx === 'slant' || fx === 'light')) {
        const broad = (fx === 'light' ? 420 : 8) * unit;
        const fillIn = fx === 'light' ? 'linear-gradient(to right,rgba(255,248,232,0),rgba(255,250,240,0.95) 50%,rgba(255,248,232,0))' : colors.accent;
        const seam = el(root, `position:absolute;top:-5%;height:110%;width:${px(broad)};margin-left:${px(-broad / 2)};background:${fillIn};transform:rotate(${Math.atan((0.24 * w) / h)}rad);`);
        draws.push((t) => {
          const raw = clamp((t - start) / len);
          seam.style.left = px((b.x + (slantAt(raw) / 100) * b.w) * W);
          seam.style.visibility = raw > 0 && raw < 1 ? 'visible' : 'hidden';
        });
      }
      return;
    }
    animate(node, { at: opens ? step.at : step.at + len * tempo, until: step.until, dur: 0 });
    const holder = el(root, `${boxCss(b, frame)}overflow:hidden;perspective:${px(Math.max(w, h) * 1.4)};${(fx === 'tiles' && before) || fx === 'accordion' ? `background:${colors.dark};` : ''}`);
    let within = holder;
    const piece = (x: number, y: number, pw: number, ph: number, css: string, from: Fill) => {
      const cell = el(holder, `position:absolute;left:${px(x)};top:${px(y)};width:${px(pw)};height:${px(ph)};overflow:hidden;${css}`);
      within = el(cell, `position:absolute;left:${px(-x)};top:${px(-y)};width:${px(w)};height:${px(h)};`);
      from(within);
      return cell;
    };
    const parts: Array<{ cell: SceneElement; wait: number; pose: (p: number) => string; also?: (raw: number) => void }> = [];
    const dim = (cell: SceneElement) => el(cell, 'position:absolute;inset:0;background:#0C0C0A;opacity:0;');
    const still0 = () => 'none';
    if (sheet && before && fx === step.fx) {
      if (fx === 'fold') {
        // Two zigzags fold rigidly: every facet keeps its shape while the sheet closes in both directions.
        const [rows, bend] = [4, 1.2];
        const ch = h / rows;
        const [cw, slip, long] = [ch * 0.65, ch / Math.tan(bend), ch / Math.sin(bend)];
        for (let j = 0; j < rows; j++) for (let i = -1; i * cw < w; i++) {
          const [x, y, odd] = [i * cw, j * ch, j % 2];
          const [a, z] = odd ? [slip, 0] : [0, slip];
          const cell = piece(x, y, cw + slip, ch, `transform-origin:${px(-x)} ${px(-y)};clip-path:polygon(${px(a - 1)} 0,${px(a + cw + 1)} 0,${px(z + cw + 1)} 100%,${px(z - 1)} 100%);`, before);
          const shade = dim(cell);
          parts.push({ cell, wait: 0, pose: still0, also: (raw) => {
            const drop = smooth(clamp((raw - 0.5) / 0.5));
            const turn = smooth(clamp(raw / 0.7)) * bend * 0.985;
            const [c, reach] = [Math.cos(turn), slip / Math.cos(turn)];
            const [down, lean] = [Math.sqrt(Math.max(1, long * long - reach * reach)) / ch, (reach - slip * c) / ch];
            const s = 1 / (1 + 0.6 * drop);
            const e = (odd ? lean * (y + ch) : -lean * y) - (c * w + reach - slip * c) / 2;
            cell.style.transform = `matrix(${s * c},0,${s * (odd ? -lean : lean)},${s * down},${s * e + w / 2},${s * ((-down * h) / 2) + h / 2 + 1.1 * h * drop ** 3})`;
            shade.style.opacity = String((i + j) % 2 ? 0.5 * Math.sin(turn) : 0.08 * Math.sin(turn));
          } });
        }
      } else if (fx === 'curtains') {
        const folds = w > h ? 5 : 3;
        const many = folds * 8;
        const slot = w / 2 / many;
        for (const side of [0, 1]) for (let i = 0; i < many; i++) {
          const left = side ? w - (i + 1) * slot : i * slot;
          const cell = piece(left, 0, slot + 0.6, h, 'transform-origin:0 0;', before);
          const shade = dim(cell);
          parts.push({ cell, wait: 0, pose: still0, also: (raw) => {
            const open = smooth(raw);
            const gather = 0.92 * (1 - (1 - open) ** 3);
            const at = (s: number) => { let [lo, hi] = [0, 1]; for (let k = 0; k < 14; k++) { const m = (lo + hi) / 2; if (m + (gather * Math.sin(2 * Math.PI * folds * m)) / (2 * Math.PI * folds) < s) lo = m; else hi = m; } return (lo + hi) / 2; };
            const [from, to] = [at(i / many), at((i + 1) / many)];
            const broad = 0.5 + (0.12 - 0.5) * open;
            const x = (-0.13 * open * open + from * broad) * w;
            const wide = (to - from) * broad * w;
            cell.style.transform = `translateX(${px((side ? w - x - wide : x) - left)}) scaleX(${(wide + 0.6) / (slot + 0.6)})`;
            shade.style.opacity = String(clamp(gather * (0.3 + 0.45 * Math.sin(2 * Math.PI * folds * from + (side ? 2.2 : 0.9)))));
          } });
        }
      } else if (fx === 'accordion') {
        const many = 8;
        const slot = w / many;
        [before, fill].forEach((side, k) => { for (let i = 0; i < many; i++) {
          const cell = piece(i * slot, 0, slot + 0.6, h, 'transform-origin:0 0;', side);
          const shade = dim(cell);
          parts.push({ cell, wait: 0, pose: still0, also: (raw) => {
            const go = smooth(raw);
            const c = k ? go : 1 - go;
            const deep = Math.sqrt(1 - c * c);
            const inset = deep * 3.5;
            cell.style.visibility = c > 0.002 ? 'inherit' : 'hidden';
            cell.style.transform = `translateX(${px((k ? w * (1 - c) : 0) + i * slot * c - i * slot)}) scaleX(${c})`;
            cell.style.clipPath = i % 2 ? `polygon(0 0,100% ${inset}%,100% ${100 - inset}%,0 100%)` : `polygon(0 ${inset}%,100% 0,100% 100%,0 ${100 - inset}%)`;
            shade.style.opacity = String(deep * (i % 2 ? 0.55 : 0.1));
          } });
        } });
      } else {
        piece(0, 0, w / 2, h, '', before);
        for (const back of [0, 1]) {
          const cell = piece(back ? 0 : w / 2, 0, w / 2, h, `transform-origin:${back ? 100 : 0}% 50%;`, back ? fill : before);
          const shade = dim(cell);
          parts.push({ cell, wait: 0, pose: still0, also: (raw) => {
            const q = smooth(raw);
            cell.style.visibility = (q >= 0.5) === Boolean(back) ? 'inherit' : 'hidden';
            cell.style.transform = `rotateY(${back ? 180 - 180 * q : -180 * q}deg)`;
            shade.style.opacity = String(0.5 * Math.sin(q * Math.PI));
          } });
        }
      }
    } else if (opens) {
      [0, 1].forEach((k) => {
        const cell = piece((k * w) / 2, 0, w / 2, h, `transform-origin:${k ? 100 : 0}% 50%;`, before);
        const shade = el(cell, 'position:absolute;inset:0;background:rgba(12,12,10,0.45);opacity:0;');
        parts.push({ cell, wait: 0, pose: (p) => {
          shade.style.opacity = String(clamp(p * 3));
          return `rotateY(${(k ? 1 : -1) * 90 * smooth(p)}deg)`;
        } });
      });
    } else {
      const tall = fx === 'columns' || fx === 'glass';
      const cols = fx === 'glass' ? Math.round(12 * Math.max(1, w / h)) : tall ? 6 : fx === 'plot' ? 1 : fx === 'bricks' ? Math.max(2, Math.round((w / h) * 5)) : Math.max(3, Math.round(4 * Math.max(1, w / h)));
      const rows = tall ? 1 : fx === 'plot' ? 14 : fx === 'bricks' ? 9 : Math.max(2, Math.round(h / (w / cols)));
      const [cw, ch] = [w / cols, h / rows];
      const pen = fx === 'plot' ? el(root, `position:absolute;z-index:1;width:${px(26 * unit)};height:${px(26 * unit)};margin:${px(-13 * unit)};border-radius:50%;background:${colors.accent};`) : null;
      if (pen) draws.push((t) => {
        const at = clamp((t - start) / len) * rows;
        const [row, along] = [Math.min(rows - 1, Math.floor(at)), at % 1];
        pen.style.visibility = t >= start && t < start + len ? 'visible' : 'hidden';
        pen.style.left = px(b.x * W + (row % 2 ? 1 - along : along) * w);
        pen.style.top = px(b.y * H + (row + 0.5) * ch);
      });
      const hop = [7, 5, 11, 13].find((k) => (cols * rows) % k) ?? 1;
      for (let y = 0; y < rows; y++) {
        const inset = fx === 'bricks' && y % 2 ? cw / 2 : 0;
        for (let x = 0; x < cols + (inset ? 1 : 0); x++) {
          const left = Math.max(0, x * cw - inset);
          const wide = Math.min(w, (x + 1) * cw - inset) - left;
          const cell = piece(left, y * ch, wide + 0.5, ch + 0.5, 'backface-visibility:hidden;', fill);
          const across = (x + y) / Math.max(1, cols + rows - 2);
          if (fx === 'tiles') {
            const turn = (p: number, from: number) => `perspective(${px(cw * 4)}) rotateY(${from * 90 * (1 - p)}deg)`;
            if (before) parts.push({ cell: piece(left, y * ch, wide + 0.5, ch + 0.5, 'backface-visibility:hidden;', before), wait: across, pose: (p) => turn(1 - clamp(smooth(p) * 2), 1) });
            parts.push({ cell, wait: across, pose: (p) => (before ? turn(clamp(smooth(p) * 2 - 1), -1) : turn(p, -1)) });
          }
          else if (fx === 'plot') parts.push({ cell, wait: 0, pose: () => 'none', also: (raw) => { const open = (1 - clamp(raw * rows - y)) * 100; cell.style.clipPath = y % 2 ? `inset(0 0 0 ${open}%)` : `inset(0 ${open}% 0 0)`; } });
          else if (fx === 'glass') {
            const pane = within;
            pane.style.transformOrigin = `${px(left + cw / 2)} 50%`;
            const rib = el(cell, 'position:absolute;inset:0;background:linear-gradient(to right,rgba(255,255,255,0.45),rgba(255,255,255,0) 35%,rgba(12,12,10,0.28));');
            parts.push({ cell, wait: 0, pose: () => 'none', also: (raw) => {
              const clear = smooth(clamp((raw - 0.35 - (0.25 * x) / cols) / 0.4));
              cell.style.opacity = String(clamp(raw * 4 - x / cols));
              rib.style.opacity = String(1 - clear);
              pane.style.transform = `translateX(${px((1 - clear) * cw * 1.5)}) scaleX(${1 + 2.2 * (1 - clear)})`;
            } });
          } else if (fx === 'shuffle') {
            const from = ((y * cols + x) * hop + 3) % (cols * rows);
            const [dx, dy] = [(from % cols) - x, Math.floor(from / cols) - y];
            parts.push({ cell, wait: 0, pose: () => 'none', also: (raw) => {
              const go = 1 - smooth(clamp((raw - 0.38 - 0.2 * across) / 0.42));
              cell.style.transform = `translate(${px(dx * cw * go)},${px(dy * ch * go)}) scale(${clamp(raw * 5 - (from / (cols * rows)) * 1.2) * (1 - 0.06 * Math.sin(go * Math.PI))})`;
            } });
          }
          else if (fx === 'columns') parts.push({ cell, wait: x / cols / 2, pose: (p) => `translateY(${(1 - p) * (x % 2 ? 101 : -101)}%)` });
          else parts.push({ cell, wait: (rows - 1 - y + x / (cols + 1)) / rows, pose: (p) => `translateY(${px((p - 1) * (y + 1.2) * ch)})` });
        }
      }
    }
    const spread = opens ? 0 : 1.4;
    draws.push((t) => {
      const raw = clamp((t - start) / len);
      holder.style.visibility = raw < 1 && t >= start ? 'visible' : 'hidden';
      if (raw >= 1 || t < start) return;
      for (const part of parts) {
        if (part.also) { part.also(raw); continue; }
        const p = clamp(raw * (1 + spread) - part.wait * spread);
        part.cell.style.transform = part.pose(opens || (fx === 'tiles' && before) ? p : 1 - (1 - p) ** 3);
      }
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
    const over = layers.slice(layers.indexOf(l) + 1).find((o) => ((o.type === 'panel' && (o.opacity ?? 1) >= 1) || (o.type === 'photo' && Boolean(photos[o.photo]))) && o.w >= 1 && o.h >= 1);
    return over ? over.at + 1 : scene.duration;
  };

  root.textContent = '';
  root.style.cssText = `position:relative;overflow:hidden;width:${px(W)};height:${px(H)};background:${colors[scene.background] ?? colors.dark};font-family:${spec.font};`;

  for (const l of layers) {
    if (l.type === 'photo') {
      const src = photos[l.photo];
      if (!src) continue;
      const node = el(root, `${boxCss(l, frame)}overflow:hidden;border-radius:${px((l.radius ?? 0) * unit)};`);
      // Versions of one photo are laid over each other, so they must move as one.
      const twins = layers.filter((o): o is typeof l => o.type === 'photo' && o.photo === l.photo);
      const group = twins.some((o) => o.look) ? twins : [l];
      const from = Math.min(...group.map((o) => o.at)) / tempo;
      const to = Math.max(...group.map((o) => o.until ?? coveredAt(o))) / tempo;
      const fill: Fill = (parent) => {
        const show = (css: string) => media(el(parent, `position:absolute;inset:0;${css}`), src, l.fit ?? 'cover', l.zoom, from, to);
        const draft = (on: SceneElement) => {
          for (const css of ['filter:grayscale(1);', `filter:grayscale(1) invert(1) blur(${px((l.look === 'blueprint' ? 7 : 3) * unit)});mix-blend-mode:color-dodge;`]) media(el(on, `position:absolute;inset:0;${css}`), src, l.fit ?? 'cover', l.zoom, from, to);
        };
        if (l.look === 'sketch') draft(el(parent, 'position:absolute;inset:0;isolation:isolate;filter:contrast(1.5) sepia(0.12);background:#FFFFFF;'));
        else if (l.look === 'blueprint') {
          const paper = el(parent, 'position:absolute;inset:0;isolation:isolate;background:#000000;');
          draft(el(paper, 'position:absolute;inset:0;isolation:isolate;filter:invert(1) brightness(6) contrast(1.3);background:#FFFFFF;'));
          const line = `rgba(255,255,255,0.14) 0,rgba(255,255,255,0.14) ${px(2 * unit)},transparent ${px(2 * unit)},transparent ${px(80 * unit)}`;
          el(paper, `position:absolute;inset:0;mix-blend-mode:screen;background:repeating-linear-gradient(to right,${line}),repeating-linear-gradient(to bottom,${line}),#1C4478;`);
        } else if (l.look === 'clay') show('filter:grayscale(1) contrast(0.75) brightness(1.2) sepia(0.12);');
        else if (l.look === 'night') {
          const dusk = el(parent, 'position:absolute;inset:0;isolation:isolate;');
          media(el(dusk, 'position:absolute;inset:0;filter:brightness(0.6) saturate(0.75);'), src, l.fit ?? 'cover', l.zoom, from, to);
          el(dusk, 'position:absolute;inset:0;background:#8E9CC9;mix-blend-mode:multiply;');
        } else media(parent, src, l.fit ?? 'cover', l.zoom, from, to);
      };
      const { lean } = l;
      if (lean) {
        const sheet = el(node, 'position:absolute;inset:0;transform-origin:50% 60%;');
        node.style.perspective = px(H);
        node.style.overflow = 'visible';
        fill(sheet);
        draws.push((t) => {
          const p = smooth(clamp((t - lean[0] / tempo) / Math.max(0.01, (lean[1] - lean[0]) / tempo)));
          sheet.style.transform = `translateY(${px(p * l.h * H * 0.12)}) rotateX(${p * 58}deg) scale(${1 + p * 1.1})`;
        });
      } else if (l.live) {
        // The clip's own first frame is the still picture, so the moving area always lines up with it.
        const frames = moves(src) ? spec.clips?.[src] : null;
        const still = frames || !moves(src) ? image(node, frames ? `${frames.base}1.jpg` : src, 'cover') : clip(node, src, 'cover', to + 1, to + 2);
        const { x, y } = spec.focus ?? { x: 0.5, y: 0.5 };
        const spot = () => {
          const [w, h] = [still.naturalWidth || still.videoWidth || W, still.naturalHeight || still.videoHeight || H];
          const k = Math.max((l.w * W) / w, (l.h * H) / h);
          return [(l.w * W - w * k) / 2 + x * w * k, (l.h * H - h * k) / 2 + y * h * k, 0.26 * Math.min(w, h) * k];
        };
        if (moves(src)) {
          const top = el(node, 'position:absolute;inset:0;');
          clip(top, src, 'cover', from, to);
          if (spec.focus) draws.push(() => {
            const [left, down, r] = spot();
            const mask = `radial-gradient(circle ${px(r * 1.5)} at ${px(left)} ${px(down)},#000 55%,transparent 100%)`;
            top.style.setProperty('-webkit-mask-image', mask);
            top.style.setProperty('mask-image', mask);
          });
        } else {
          const ring = el(node, `position:absolute;left:0;top:0;box-sizing:border-box;border:${px(6 * unit)} dashed ${colors.light};border-radius:50%;`);
          draws.push((t) => {
            const [left, down, r] = spot();
            ring.style.width = ring.style.height = px(r * 2);
            ring.style.transform = `translate(${px(left - r)},${px(down - r)}) rotate(${t * 12}deg)`;
          });
        }
      } else fill(node);
      enter(node, l, l, fill, !moves(src));
    } else if (l.type === 'slides') {
      const span = ((l.until ?? scene.duration) - l.at) / photos.length;
      const under = Math.max(0.6, (l.dur ?? 0.6) * style.pace * tempo);
      photos.forEach((src, i) => {
        const at = l.at + i * span;
        const node = el(root, `${boxCss(l, frame)}overflow:hidden;border-radius:${px((l.radius ?? 0) * unit)};`);
        const until = i === photos.length - 1 ? l.until : at + span + under;
        const fill: Fill = (parent) => media(parent, src, 'cover', l.zoom, at / tempo, (at + span + under) / tempo);
        fill(node);
        const step: Timed = { at, until, dur: i === 0 && l.at === 0 ? 0 : l.dur, fx: i === 0 ? 'fade' : l.fx, sound: i === 0 ? undefined : l.sound, gain: l.gain };
        enter(node, l, step, fill, !moves(src));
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
      const spots: Array<[number, number]> = [];
      rows.forEach((cols, row) => {
        const colW = (l.w * W - gap * (cols - 1)) / cols;
        for (let c = 0; c < cols; c++, i++) {
          const left = l.x * W + c * (colW + gap);
          const top = l.y * H + row * (rowH + gap);
          const cell = el(root, `position:absolute;left:${px(left)};top:${px(top)};width:${px(colW)};height:${px(rowH)};overflow:hidden;`);
          const at = l.at + i * l.stagger;
          media(cell, photos[i], 'cover', l.zoom, at / tempo, (l.until ?? coveredAt(l)) / tempo);
          spots.push([left + colW / 2, top + rowH / 2]);
          const step: Timed = { at, until: l.until, dur: at === 0 ? 0 : l.dur, fx: l.fx ?? 'zoom', sound: l.sound, gain: l.gain };
          animate(cell, step); cue(step);
          const caption = l.captions ? copy.details?.[i] : null;
          if (!caption) continue;
          const x = Math.max(left + gap * 2, inner.x);
          const y = Math.max(top + gap * 2, inner.y);
          animate(tag(root, caption, l.size ?? 38, colors.light, colors.dark, `position:absolute;left:${px(x)};top:${px(y)};white-space:normal;max-width:${px(Math.min(left + colW, W - inner.x) - x - gap * 2)};`), { at: at + 0.25, until: l.until ?? (coveredAt(l) < scene.duration ? coveredAt(l) - 1 : undefined), fx: 'rise', dur: 0.45 });
        }
      });
      if (l.plus) spots.slice(1).forEach(([x, y], k) => {
        const size = 104 * unit;
        const sign = el(root, `position:absolute;left:${px((x + spots[k][0]) / 2 - size / 2)};top:${px((y + spots[k][1]) / 2 - size / 2)};width:${px(size)};height:${px(size)};border-radius:50%;background:${colors.accent};color:${colors.onAccent};`);
        for (const css of [`left:28%;right:28%;top:50%;height:${px(8 * unit)};margin-top:${px(-4 * unit)};`, `top:28%;bottom:28%;left:50%;width:${px(8 * unit)};margin-left:${px(-4 * unit)};`]) el(sign, `position:absolute;background:${colors.onAccent};${css}`);
        const step: Timed = { at: l.at + (k + 1) * l.stagger + 0.35, until: l.until, dur: 0.4, fx: 'pop', sound: 'pop', gain: 0.6 };
        animate(sign, step); cue(step);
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
    } else if (l.type === 'calendar') {
      const [day, month] = copy.details ?? [];
      if (!day || !month) continue;
      const side = Math.min(l.w * inner.w, (l.h * inner.h) / 1.16);
      const card = el(root, `position:absolute;left:${px(inner.x + l.x * inner.w + (l.w * inner.w - side) / 2)};top:${px(inner.y + l.y * inner.h)};width:${px(side)};height:${px(side * 1.16)};perspective:${px(side * 3)};`);
      const page = `position:absolute;left:0;top:${px(side * 0.26)};width:100%;height:${px(side * 0.9)};box-sizing:border-box;background:${colors.light};color:${colors.dark};border-radius:0 0 ${px(side * 0.05)} ${px(side * 0.05)};display:flex;align-items:center;justify-content:center;font-weight:700;font-size:${px(side * 0.62)};line-height:1;`;
      el(card, `${page}box-shadow:0 ${px(24 * unit)} ${px(60 * unit)} rgba(12,12,10,0.4);`, day);
      const flips = Math.min(5, Number(day) - 1);
      for (let k = flips; k >= 1; k--) {
        const leaf = el(card, `${page}transform-origin:50% 0;backface-visibility:hidden;border-bottom:${px(2 * unit)} solid rgba(12,12,10,0.2);`, String(Number(day) - k));
        const at = l.at + 0.6 + (flips - k) * l.stagger;
        leaf.style.zIndex = String(k);
        draws.push((t) => { const p = clamp((t - at / tempo) / 0.45); leaf.style.transform = `rotateX(${100 * p * p}deg)`; leaf.style.visibility = p >= 1 ? 'hidden' : 'inherit'; });
        cue({ at, sound: 'click', gain: 0.7 });
      }
      const band = el(card, `position:absolute;z-index:9;left:0;top:0;width:100%;height:${px(side * 0.26)};background:${colors.accent};color:${colors.onAccent};border-radius:${px(side * 0.05)} ${px(side * 0.05)} 0 0;display:flex;align-items:center;justify-content:center;`);
      const room = el(band, 'width:86%;height:86%;display:flex;align-items:center;justify-content:center;');
      stacks.push({ box: room, el: el(room, `max-width:100%;text-align:center;font-weight:700;line-height:1.1;${type(76)}`, month) });
      animate(card, { ...l, sound: undefined }); cue(l);
    } else if (l.type === 'stock') {
      if (!photos[0]) continue;
      const [cols, rows] = l.w * W > l.h * H ? [6, 3] : [4, 4];
      const gap = 12 * unit;
      const size = Math.min((l.w * W - gap * (cols - 1)) / cols, (l.h * H - gap * (rows - 1)) / rows);
      const x0 = l.x * W + (l.w * W - size * cols - gap * (cols - 1)) / 2;
      const y0 = l.y * H + l.h * H - size * rows - gap * (rows - 1);
      const stage = el(root, 'position:absolute;inset:0;');
      animate(stage, { at: l.at, until: l.until, dur: l.dur }); cue(l);
      for (let i = 0; i < cols * rows; i++) {
        const [col, row] = [i % cols, Math.floor(i / cols)];
        const cell = el(stage, `position:absolute;left:${px(x0 + col * (size + gap))};top:${px(y0 + row * (size + gap))};width:${px(size)};height:${px(size)};overflow:hidden;border-radius:${px(8 * unit)};box-shadow:0 ${px(8 * unit)} ${px(20 * unit)} rgba(12,12,10,0.25);`);
        image(cell, photos[0], 'cover');
        const order = row * cols + ((col * 5 + row * 3) % cols);
        const last = row === rows - 1;
        const at = l.drop + order * l.stagger;
        if (!last && order % 3 === 0) cue({ at, sound: 'click', gain: 0.5 });
        draws.push((t) => {
          const p = last ? 0 : clamp((t - at / tempo) / (0.45 * style.pace));
          cell.style.opacity = String(1 - p);
          cell.style.transform = last ? `translateY(${px(Math.sin(t * 1.6 + col * 0.8) * 7 * unit)})` : `translateY(${px(-p * p * size * 0.9)}) scale(${1 - 0.25 * p})`;
        });
      }
    } else if (l.type === 'room') {
      if (!photos[0]) continue;
      const area = { x: l.x * W, y: l.y * H, w: l.w * W, h: l.h * H };
      const side = Math.min(area.w / 1.732, area.h / 1.72);
      const high = side * 0.64;
      const stage = el(root, `position:absolute;left:${px(area.x + area.w / 2)};top:${px(area.y + (area.h - side * 1.72) / 2 + high)};width:0;height:0;`);
      animate(stage, { at: l.at, until: l.until, dur: l.dur }); cue(l);
      const [from, to] = [l.at / tempo, (l.until ?? coveredAt(l)) / tempo];
      draws.push((t) => { stage.style.transform = `scale(${0.94 + 0.08 * clamp((t - from) / (to - from))})`; });
      const spot = (x: number, y: number, z: number): [number, number] => [0.866 * (x - y) * side, (0.5 * (x + y) - z) * side];
      const plane = (parent: SceneElement, w: number, h: number, axes: string, at: [number, number], paint: string, shade = 0) => {
        const node = el(parent, `position:absolute;left:0;top:0;width:${px(w * side)};height:${px(h * side)};transform-origin:0 0;transform:matrix(${axes},${at[0]},${at[1]});background:${paint};overflow:hidden;`);
        if (shade) el(node, `position:absolute;inset:0;background:rgba(20,18,14,${shade});`);
        return node;
      };
      const top = '0.866,0.5,-0.866,0.5';
      const box = (parent: SceneElement, b: [number, number, number, number, number, number], paint: string) => {
        const [x, y, z, w, d, h] = b;
        plane(parent, w, h, '0.866,0.5,0,1', spot(x, y + d, z + h), paint, 0.18);
        plane(parent, d, h, '0.866,-0.5,0,1', spot(x + w, y + d, z + h), paint, 0.34);
        plane(parent, w, d, top, spot(x, y, z + h), paint);
      };
      box(stage, [0, 0, -0.07, 1, 1, 0.07], '#D9D4C9');
      const n = 5;
      const laid = l.at + 0.4 + n * n * l.stagger;
      [0, 1].forEach((k) => {
        const wall = plane(stage, 1, 0.64, '1,0,0,1', [0, 0], k ? '#EFEBE2' : '#F7F4EC');
        const src = l.wall == null ? undefined : photos[l.wall];
        if (src) for (let i = 0; i < 6; i++) image(el(wall, `position:absolute;left:${(i % 3) * 33.4}%;top:${i > 2 ? 50.4 : 0}%;width:33%;height:49.6%;overflow:hidden;`), src, 'cover');
        el(wall, `position:absolute;inset:0;background:rgba(20,18,14,${k ? 0.16 : 0.05});`);
        draws.push((t) => {
          const p = 1 - (1 - clamp((t - (laid + k * 0.3) / tempo) / (0.9 * style.pace))) ** 4;
          wall.style.visibility = p > 0 ? 'inherit' : 'hidden';
          const [x, y] = k ? spot(0, 1, 0.64 * p) : spot(0, 0, 0.64 * p);
          wall.style.transform = `matrix(0.866,${k ? -0.5 : 0.5},0,${p},${x},${y})`;
        });
        cue({ at: laid + k * 0.3, sound: 'thud', gain: 0.6 });
      });
      for (let i = 0; i < n * n; i++) {
        const [x, y] = [i % n, Math.floor(i / n)];
        const at = l.at + 0.4 + i * l.stagger;
        const tile = plane(stage, 0.985 / n, 0.985 / n, top, spot(x / n, y / n, 0), colors.light);
        image(tile, photos[0], 'cover');
        const [tx, ty] = spot(x / n, y / n, 0);
        draws.push((t) => {
          const p = clamp((t - at / tempo) / 0.35);
          tile.style.opacity = String(clamp(p * 2));
          tile.style.transform = `matrix(${top},${tx},${ty - (1 - p) ** 2 * side * 0.35})`;
        });
        if (i % 5 === 0) cue({ at: at + 0.2, sound: 'click', gain: 0.6 });
      }
      const pieces: Array<Array<[[number, number, number, number, number, number], string]>> = [
        [[[0.3, 0.32, 0.002, 0.52, 0.5, 0.004], '#E9E1D0']],
        [[[0.24, 0.06, 0, 0.56, 0.07, 0.24], colors.primary], [[0.24, 0.13, 0, 0.56, 0.18, 0.12], colors.primary], [[0.24, 0.13, 0, 0.07, 0.18, 0.17], colors.primary], [[0.73, 0.13, 0, 0.07, 0.18, 0.17], colors.primary]],
        [[[0.42, 0.48, 0, 0.26, 0.18, 0.09], '#B58B5E']],
        [[[0.05, 0.62, 0, 0.12, 0.12, 0.12], colors.accent], [[0.08, 0.65, 0.12, 0.06, 0.06, 0.16], '#6E8660']],
      ];
      pieces.forEach((parts, k) => {
        const group = el(stage, 'position:absolute;left:0;top:0;width:0;height:0;');
        for (const [b, paint] of parts) box(group, b, paint);
        const at = laid + 1 + k * 0.28;
        draws.push((t) => {
          const p = clamp((t - at / tempo) / 0.45);
          group.style.visibility = p > 0 ? 'inherit' : 'hidden';
          group.style.opacity = String(clamp(p * 2));
          group.style.transform = `translateY(${px(-((1 - p) ** 3) * side * 0.3)})`;
        });
        if (k) cue({ at: at + 0.2, sound: 'pop', gain: 0.5 });
      });
    } else if (l.type === 'mosaic') {
      if (!photos[0]) continue;
      const small = photos.length > 1 ? photos.slice(1) : photos;
      const cols = W > H ? 14 : 8;
      const cw = (l.w * W) / cols;
      const rows = Math.round((l.h * H) / cw);
      const ch = (l.h * H) / rows;
      const node = el(root, `${boxCss(l, frame)}overflow:hidden;background:${colors.dark};`);
      const wall = el(node, 'position:absolute;inset:0;');
      for (let i = 0; i < cols * rows; i++) {
        const [col, row] = [i % cols, Math.floor(i / cols)];
        image(el(wall, `position:absolute;left:${px(col * cw)};top:${px(row * ch)};width:${px(cw - 3 * unit)};height:${px(ch - 3 * unit)};overflow:hidden;`), small[(col + row * 2 + Math.floor(row / 3)) % small.length], 'cover');
      }
      const over = el(node, 'position:absolute;inset:0;');
      image(over, photos[0], 'cover');
      const [from, to] = [l.at / tempo, l.done / tempo];
      const [ox, oy] = [(Math.floor(cols / 2) + 0.5) * cw, (Math.floor(rows / 2) + 0.5) * ch];
      draws.push((t) => {
        const p = clamp((t - from) / (to - from));
        const near = 1 + (cols / 2 - 1) * (1 - smooth(p)) ** 2 + 0.012 * Math.max(0, t - to);
        for (const layer of [wall, over]) { layer.style.transformOrigin = `${px(ox)} ${px(oy)}`; layer.style.transform = `scale(${near})`; }
        over.style.opacity = String(0.74 * smooth(clamp((p - 0.35) / 0.4)) + 0.26 * smooth(clamp((t - to) / 1.2)));
      });
      animate(node, l); cue(l);
    } else if (l.type === 'hall') {
      const n = photos.length;
      if (!n) continue;
      const deep = Math.max(W, H) * 0.55;
      const eye = Math.max(W, H) * 0.8;
      const node = el(root, `${boxCss(l, frame)}overflow:hidden;perspective:${px(eye)};background:linear-gradient(to bottom,#1B1A18 0%,#2B2926 48%,#55504A 52%,#24221F 100%);`);
      const cards = photos.map((src, k) => {
        const last = k === n - 1;
        const [w, h] = last ? [W, H] : [Math.min(W, H) * 0.7, Math.min(W, H) * 0.86];
        const card = el(node, `position:absolute;left:${px((W - w) / 2)};top:${px((H - h) / 2)};width:${px(w)};height:${px(h)};overflow:hidden;box-sizing:border-box;border:${last ? 0 : px(14 * unit)} solid ${colors.light};box-shadow:0 ${px(30 * unit)} ${px(70 * unit)} rgba(0,0,0,0.5);`);
        image(card, src, 'cover');
        return { card, z: -(last ? n - 0.2 : k + 0.55) * deep, side: last ? 0 : k % 2 ? 1 : -1 };
      });
      const [from, to] = [l.at / tempo, l.done / tempo];
      draws.push((t) => {
        const p = clamp((t - from) / (to - from));
        const camera = (n - 0.2) * deep * (0.45 * p + 0.55 * smooth(p)) + 26 * unit * Math.max(0, t - to);
        for (const c of cards) {
          const z = c.z + camera;
          c.card.style.visibility = z > eye * 0.82 ? 'hidden' : 'inherit';
          c.card.style.zIndex = String(1000 + Math.round(z / 10));
          c.card.style.transform = `translate3d(${px(c.side * Math.min(W, H) * 0.56)},0,${px(z)}) rotateY(${c.side * -38}deg)`;
        }
      });
      animate(node, l); cue(l);
    } else if (l.type === 'poster') {
      if (!photos[0]) continue;
      const area = { x: l.x * W, y: l.y * H, w: l.w * W, h: l.h * H };
      const wide = Math.min(area.w * 0.62, area.h * 0.74);
      const x = area.x + (area.w - wide) / 2 + wide * 0.12;
      const y = area.y + area.h * 0.06;
      const tall = area.h * 0.94;
      const shape = (left: number, up: number, w: number, h: number, css: string, at: number, dx: number, dy: number) => {
        const node = el(root, `position:absolute;left:${px(left)};top:${px(up)};width:${px(w)};height:${px(h)};overflow:hidden;${css}`);
        const step: Timed = { at: l.at + at, until: l.until, dur: 0 };
        animate(node, step);
        draws.push((t) => {
          const p = easing(clamp((t - (l.at + at) / tempo) / (0.8 * style.pace)));
          node.style.transform = `translate(${px(dx * (1 - p) * W + Math.sin(t * 0.9 + left) * 6 * unit)},${px(dy * (1 - p) * H + Math.cos(t * 0.8 + up) * 8 * unit)})`;
        });
        return node;
      };
      shape(x - wide * 0.42, y + tall * 0.1, wide * 0.72, wide * 0.72, `border-radius:50%;background:${colors.accent};`, 0, -1, 0);
      shape(x + wide * 0.72, y + tall * 0.42, wide * 0.4, tall * 0.4, `background:${colors.primary};`, 0.15, 1, 0);
      const arch = shape(x, y, wide, tall, `border-radius:${px(wide / 2)} ${px(wide / 2)} 0 0;`, 0, 0, 0);
      drift(image(arch, photos[0], 'cover'), [1.04, 1.2], l.at / tempo, (l.until ?? scene.duration) / tempo);
      const round = wide * 0.52;
      if (photos[1]) image(shape(x - wide * 0.34, y + tall - round * 1.06, round, round, `border-radius:50%;border:${px(12 * unit)} solid ${colors[scene.background]};box-sizing:border-box;`, 0.5, 0, 1), photos[1], 'cover');
      cue(l);
    } else if (l.type === 'shapes') {
      const n = photos.length;
      if (!n) continue;
      const area = { x: l.x * W, y: l.y * H, w: l.w * W, h: l.h * H };
      const gap = 18 * unit;
      const wide = (area.w - gap * 2) / 3;
      const span = ((l.until ?? scene.duration) - l.at) / n;
      const turned = [`${px(wide / 2)} ${px(wide / 2)} 0 0`, `0 0 ${px(wide / 2)} ${px(wide / 2)}`, `${px(wide)} 0 0 0`, `0 ${px(wide)} 0 0`];
      const beat = span / 2;
      for (let c = 0; c < 3; c++) {
        const col = el(root, `position:absolute;left:${px(area.x + c * (wide + gap))};top:${px(area.y)};width:${px(wide)};height:${px(area.h)};overflow:hidden;`);
        const wall = el(col, `position:absolute;left:${px(-c * (wide + gap))};top:0;width:${px(area.w)};height:${px(area.h)};`);
        const faces = photos.map((src) => { const face = el(wall, 'position:absolute;inset:0;'); drift(image(face, src, 'cover'), [1.05, 1.22], l.at / tempo, (l.until ?? scene.duration) / tempo); return face; });
        draws.push((t) => {
          const into = t * tempo - l.at - c * 0.12;
          const k = Math.min(n - 1, Math.max(0, Math.floor(into / span)));
          faces.forEach((face, i) => { face.style.visibility = i === k ? 'inherit' : 'hidden'; });
          const step = Math.max(0, Math.floor(into / beat));
          const since = clamp((into - step * beat) / 0.3);
          col.style.borderRadius = turned[(c + step) % 4];
          col.style.transform = `scale(${step ? 0.9 + 0.1 * easing(since) : 1})`;
        });
        animate(col, { at: l.at, until: l.until, dur: 0 });
      }
      for (let at = l.at + beat; at < (l.until ?? scene.duration) - 0.1; at += beat) cue({ at, sound: 'thud', gain: 0.45 });
      if (l.captions) photos.forEach((_, i) => {
        const name = copy.details?.[i];
        if (!name) return;
        animate(tag(root, name, l.size ?? 52, colors.accent, colors.onAccent, `${wrap}left:${px(area.x)};top:${px(area.y + area.h - 40 * unit)};`), { at: l.at + i * span + 0.15, until: i === n - 1 ? l.until : l.at + (i + 1) * span - 0.05, fx: 'rise', dur: 0.35 });
      });
    } else if (l.type === 'dive') {
      if (!photos[0] || !photos[1]) continue;
      const node = el(root, `${boxCss(l, frame)}overflow:hidden;`);
      const [near, far] = [photos[1], photos[0]].map((src) => { const face = el(node, 'position:absolute;inset:0;transform-origin:50% 82%;'); image(face, src, 'cover'); return face; });
      const [from, to] = [l.start / tempo, l.done / tempo];
      draws.push((t) => {
        const p = smooth(clamp((t - from) / (to - from)));
        far.style.transform = `scale(${(1.02 + 0.04 * clamp(t / from)) * 7 ** p})`;
        far.style.opacity = String(1 - clamp((p - 0.45) / 0.35));
        near.style.transform = `scale(${1 + 0.4 * p + 0.02 * Math.max(0, t - to)})`;
      });
      animate(node, l); cue({ at: l.start, sound: l.sound, gain: l.gain });
    } else if (l.type === 'pattern') {
      const names = (copy.details ?? []).slice(0, 4);
      if (!photos[0] || !names.length) continue;
      const [w, h] = [l.w * W, l.h * H];
      const u = Math.min(w, h) / 5;
      const node = el(root, `${boxCss(l, frame)}overflow:hidden;background:#B4ADA0;`);
      const floor = el(node, `position:absolute;left:${px(w / 2)};top:${px(h / 2)};width:0;height:0;`);
      const reach = Math.ceil(Math.hypot(w, h) / 2 / u) + 2;
      const lay = (kind: number) => {
        const spots: Array<[number, number, number]> = [];
        for (let y = -reach; y <= reach; y++) for (let x = -reach; x <= reach; x++) {
          const d = (((x - y) % 4) + 4) % 4;
          const flat = kind === 2 ? d === 0 : (x + (kind === 1 && y % 2 ? 1 : 0)) % 2 === 0;
          if (!flat && !(kind === 2 && d === 3)) continue;
          const at: [number, number] = flat ? [x + 1, y + 0.5] : [x + 0.5, y + 1];
          const turn = kind >= 2 ? Math.PI / 4 : 0;
          const [cx, cy] = [at[0] * Math.cos(turn) - at[1] * Math.sin(turn), at[0] * Math.sin(turn) + at[1] * Math.cos(turn)];
          if (Math.abs(cx) * u < w / 2 + u * 1.2 && Math.abs(cy) * u < h / 2 + u * 1.2) spots.push([cx * u, cy * u, (flat ? 0 : 90) + (turn ? 45 : 0)]);
        }
        return spots.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
      };
      const plans = names.map((_, k) => lay(k));
      const span = ((l.until ?? scene.duration) - l.at) / names.length;
      const many = Math.max(...plans.map((p) => p.length));
      const gap = 5 * unit;
      for (let i = 0; i < many; i++) {
        const tile = el(floor, `position:absolute;left:${px(gap / 2 - u)};top:${px(gap / 2 - u / 2)};width:${px(2 * u - gap)};height:${px(u - gap)};overflow:hidden;`);
        const face = image(tile, photos[0], 'cover');
        face.style.transform = 'scale(1.8)';
        face.style.transformOrigin = `${(i * 37) % 100}% ${(i * 61) % 100}%`;
        draws.push((t) => {
          const into = (t * tempo - l.at) / span;
          const k = Math.min(names.length - 1, Math.max(0, Math.floor(into)));
          const p = k ? smooth(clamp(((into - k) * span - 0.5 * (i / many)) / 0.8)) : 1;
          const [a, z] = [plans[Math.max(0, k - 1)], plans[k]].map((plan) => plan[i % plan.length]);
          tile.style.transform = `translate(${px(a[0] + (z[0] - a[0]) * p)},${px(a[1] + (z[1] - a[1]) * p)}) rotate(${a[2] + (z[2] - a[2]) * p}deg)`;
        });
      }
      draws.push((t) => { floor.style.transform = `scale(${1 + 0.006 * t})`; });
      animate(node, { at: l.at, until: l.until, dur: 0 });
      names.forEach((name, i) => {
        if (i) { cue({ at: l.at + i * span, sound: l.sound, gain: l.gain }); cue({ at: l.at + i * span + 0.9, sound: 'thud', gain: 0.5 }); }
        animate(tag(root, name, l.size ?? 56, colors.accent, colors.onAccent, `${wrap}left:${px(inner.x)};bottom:${px(H - inner.y - inner.h)};`), { at: l.at + i * span + (i ? 0.5 : 0.15), until: i === names.length - 1 ? l.until : l.at + (i + 1) * span, fx: 'rise', dur: 0.35 });
      });
    } else if (l.type === 'shout') {
      const lines = copy.details ?? [];
      const span = ((l.until ?? scene.duration) - l.at) / Math.max(1, lines.length);
      const looks: Array<[string, string, VideoFx]> = [[colors.primary, colors.onPrimary, 'fade'], [colors.accent, colors.onAccent, 'slant'], [colors.dark, colors.light, 'curtain'], [colors.light, colors.dark, 'diamond'], [colors.primary, colors.onPrimary, 'push']];
      lines.forEach((line, i) => {
        const [fill, ink, fx] = looks[i % looks.length];
        const at = l.at + i * span;
        const last = i === lines.length - 1;
        const node = el(root, `${boxCss(l, frame)}overflow:hidden;background:${fill};`);
        const step: Timed = { at, until: last ? l.until : at + span + 0.8, dur: i ? 0.5 : 0, fx, sound: i ? l.sound : undefined, gain: l.gain };
        animate(node, step); cue(step);
        const box = el(node, `position:absolute;left:${px(inner.x)};top:${px(inner.y)};width:${px(inner.w)};height:${px(inner.h)};display:flex;align-items:center;`);
        const text = el(box, `max-width:100%;font-weight:700;line-height:1.04;letter-spacing:-0.02em;color:${ink};${type(l.size ?? 240)}`);
        words(text, line, { at: i ? at + 0.15 : -5, dur: 0.5 });
        stacks.push({ box, el: text });
        draws.push((t) => { box.style.transform = `scale(${1 + 0.02 * Math.max(0, t - at / tempo)})`; });
      });
    } else if (l.type === 'box') {
      if (!photos[0]) continue;
      const area = { w: l.w * W, h: l.h * H };
      const bw = Math.min(area.w * 0.66, area.h * 0.55);
      const [bh, bd] = [bw * 0.6, bw * 0.78];
      const node = el(root, `${boxCss(l, frame)}perspective:${px(bw * 4)};`);
      const turn = el(node, `position:absolute;left:50%;top:${px(area.h - bh * 0.95)};width:0;height:0;transform-style:preserve-3d;`);
      const board = (w: number, h: number, up: number, css: string, paint: string) =>
        el(turn, `position:absolute;left:${px(-w / 2)};top:${px(up)};width:${px(w)};height:${px(h)};background:${paint};overflow:hidden;${css}`);
      board(bw, bd, -bd / 2, `transform:translateY(${px(bh / 2)}) rotateX(90deg);`, '#8F6B45');
      board(bw, bh, -bh / 2, `transform:translateZ(${px(-bd / 2)});`, '#A27C52');
      for (const side of [-90, 90]) board(bd, bh, -bh / 2, `transform:rotateY(${side}deg) translateZ(${px(bw / 2)});`, side < 0 ? '#B48C5F' : '#AD8558');
      const [cw, ch] = [bw * 0.84, bw * 0.8];
      const card = board(cw, ch, -ch / 2, `border-radius:${px(8 * unit)};`, colors.light);
      drift(image(card, photos[0], 'cover'), [1.02, 1.14], l.open / tempo, (l.until ?? scene.duration) / tempo);
      const front = board(bw, bh, -bh / 2, `transform:translateZ(${px(bd / 2)});display:flex;align-items:center;justify-content:center;`, '#CBA376');
      const mark = spec.logo.light ?? null;
      if (mark) { const img = image(front, mark, 'contain'); img.style.cssText = 'display:block;max-width:56%;max-height:44%;'; }
      else if (spec.logo.name) el(front, `max-width:80%;text-align:center;font-weight:700;line-height:1.1;font-size:${px(Math.min(bw * 0.12, (bw * 1.3) / spec.logo.name.length))};color:${colors.dark};`, spec.logo.name);
      const flap = (w: number, h: number, place: string, sign: number, wait: number, paint: string, tape: boolean) => {
        const leaf = board(w, h, -bh / 2 - h, 'transform-origin:50% 100%;', paint);
        if (tape) el(leaf, `position:absolute;left:0;right:0;top:0;height:22%;background:${colors.accent};`);
        const at = (l.open + wait) / tempo;
        draws.push((t) => {
          const p = easing(clamp((t - at) / (0.7 * style.pace)));
          leaf.style.transform = `${place} rotateX(${sign * (90 - 215 * p)}deg)`;
        });
      };
      for (const side of [-90, 90]) flap(bd, bw / 2, `translateY(${px(2)}) rotateY(${side}deg) translateZ(${px(bw / 2)})`, 1, 0.3, '#BD9568', false);
      flap(bw, bd / 2, `translateZ(${px(-bd / 2)})`, -1, 0, '#C59D70', true);
      flap(bw, bd / 2, `translateZ(${px(bd / 2)})`, 1, 0.1, '#D2AB7F', true);
      const [open, rise] = [l.open / tempo, (l.open + 0.75) / tempo];
      draws.push((t) => {
        const shake = t < open ? Math.sin(t * 34) * 1.6 * clamp((t - open + 0.7) / 0.3) : 0;
        turn.style.transform = `rotateX(-24deg) rotateY(${-34 + 5 * t}deg) rotateZ(${shake}deg)`;
        const p = smooth(clamp((t - rise) / 1.1));
        card.style.visibility = t >= open ? 'inherit' : 'hidden';
        card.style.transform = `translateY(${px(-p * (bh * 0.5 + ch * 0.56) + Math.sin(t * 1.8) * 5 * unit * p)}) scale(${0.55 + 0.45 * p}) rotateY(${(34 - 5 * t) * p}deg)`;
      });
      animate(node, { ...l, sound: undefined });
      cue({ at: l.open, sound: 'pop', gain: 0.8 }); cue({ at: l.open + 0.7, sound: l.sound, gain: l.gain });
    } else if (l.type === 'sizes') {
      if (!photos[0]) continue;
      const area = { x: inner.x + l.x * inner.w, y: inner.y + l.y * inner.h, w: l.w * inner.w, h: l.h * inner.h };
      const all = (copy.details ?? []).map((d) => ({ d, cm: (/^([\d.,]+)\s*[x×]\s*([\d.,]+)/i.exec(d) ?? []).slice(1).map((n) => Number(n.replace(',', '.'))).sort((a, b) => a - b) })).filter((s) => s.cm.length === 2);
      if (!all.length) continue;
      const longest = Math.max(...all.map((s) => s.d.length), 6);
      const gap = 24 * unit;
      const text = Math.min(38 * unit, (area.w - gap * all.length) / ((all.length + 1) * longest * 0.62));
      const foot = text * 1.9;
      const least = longest * text * 0.6;
      const cols = (k: number) => [...all.map((s) => Math.max(least, s.cm[0] * k)), Math.max(least, 48 * k)];
      let k = (area.h - foot) / Math.max(175, ...all.map((s) => s.cm[1]));
      while (cols(k).reduce((a, b) => a + b, gap * all.length) > area.w && k > 0.2 * unit) k *= 0.97;
      const spots = cols(k);
      const base = area.y + area.h - foot;
      const ink = scene.background === 'light' ? colors.dark : colors.light;
      let x = area.x + (area.w - spots.reduce((a, b) => a + b, gap * all.length)) / 2;
      const stage = el(root, 'position:absolute;inset:0;');
      animate(stage, { at: l.at, until: l.until, dur: 0 });
      el(stage, `position:absolute;left:0;top:${px(base)};width:100%;height:${px(4 * unit)};background:${ink};opacity:0.35;`);
      spots.forEach((wide, i) => {
        const size = all[i];
        const at = size ? l.at + i * l.stagger : l.at;
        const label = el(stage, `position:absolute;left:${px(x)};top:${px(base + text * 0.5)};width:${px(wide)};text-align:center;white-space:nowrap;font-size:${px(text)};line-height:1.2;font-weight:${size ? 700 : 400};color:${ink};`, size ? size.d : '175 cm');
        const [w, h] = size ? [size.cm[0] * k, size.cm[1] * k] : [48 * k, 175 * k];
        const body = el(stage, `position:absolute;left:${px(x + (wide - w) / 2)};top:${px(base - h)};width:${px(w)};height:${px(h)};transform-origin:50% 100%;${size ? `overflow:hidden;box-shadow:0 ${px(10 * unit)} ${px(26 * unit)} rgba(12,12,10,0.3);` : ''}`);
        if (size) drift(image(body, photos[0], 'cover'), [1.1, 1.3], at / tempo, (l.until ?? scene.duration) / tempo);
        else for (const [left, top, bw, bh, r] of [[13, 0, 22, 25, 50], [0, 28, 48, 76, 22], [4, 92, 18, 83, 12], [26, 92, 18, 83, 12]]) el(body, `position:absolute;left:${px(left * k)};top:${px(top * k)};width:${px(bw * k)};height:${px(bh * k)};border-radius:${r === 50 ? '50%' : px(r * k * 0.6)};background:${colors.accent};`);
        const step: Timed = { at, until: undefined, dur: at > 0 ? 0.5 : 0, fx: 'fade', sound: size && at > 0 ? 'clink' : undefined, gain: 0.7 };
        animate(label, step); animate(body, step); cue(step);
        draws.push((t) => { const p = clamp((t - at / tempo) / (0.6 * style.pace)); body.style.transform = `translateY(${px(size ? -((1 - p) ** 3) * 90 * unit : 0)}) scale(${1 + 0.004 * t})`; });
        x += wide + gap;
      });
    } else if (l.type === 'board') {
      const cards = photos.slice(1).filter((p) => !moves(p));
      const area = { x: l.x * W, y: l.y * H, w: l.w * W, h: l.h * H };
      const cols = area.w > area.h * 1.2 ? Math.max(2, cards.length) : cards.length > 1 ? 2 : 1;
      const rows = Math.max(1, Math.ceil(cards.length / cols));
      const [cw, ch] = [area.w / cols, area.h / rows];
      const pin: Fill = (parent) => {
        el(parent, 'position:absolute;inset:0;background:linear-gradient(120deg,#E8E2D6,#D8D0C0);');
        const made = cards.map((src, i) => {
          const alone = cards.length % cols === 1 && i === cards.length - 1 && rows > 1;
          const side = Math.min(cw * 0.9, ch * 0.86);
          const card = el(parent, `position:absolute;left:${px(area.x + ((alone ? (cols - 1) / 2 : i % cols) + 0.5) * cw - side / 2)};top:${px(area.y + (Math.floor(i / cols) + 0.5) * ch - side / 2 + (i % 2 ? 1 : -1) * ch * 0.03)};width:${px(side)};height:${px(side)};box-sizing:border-box;border:${px(16 * unit)} solid #FFFFFF;box-shadow:0 ${px(16 * unit)} ${px(36 * unit)} rgba(40,34,24,0.35);`);
          image(el(card, 'position:absolute;inset:0;overflow:hidden;'), src, 'cover');
          el(card, `position:absolute;left:50%;top:${px(-2 * unit)};width:${px(34 * unit)};height:${px(34 * unit)};margin-left:${px(-17 * unit)};border-radius:50%;background:${colors.accent};box-shadow:0 ${px(6 * unit)} ${px(8 * unit)} rgba(12,12,10,0.4);`);
          const turn = [-4, 3, 2.5, -3][i % 4];
          card.style.transform = `rotate(${turn}deg)`;
          return { card, turn };
        });
        if (parent !== node) return;
        made.forEach(({ card, turn }, i) => {
          const step: Timed = { at: l.at + 0.15 + i * l.stagger, dur: 0.45, sound: 'paper', gain: 0.8 };
          if (i) { animate(card, step); cue(step); }
          draws.push((t) => { const p = i ? clamp((t - step.at / tempo) / (0.45 * style.pace)) : 1; card.style.transform = `rotate(${turn + 6 * (1 - p) ** 2 + 0.6 * Math.sin(t * 1.3 + i)}deg) scale(${1 + 0.45 * (1 - p) ** 3})`; });
        });
      };
      const node = el(root, 'position:absolute;inset:0;overflow:hidden;');
      pin(node);
      animate(node, { at: l.at, until: l.until, dur: 0 });
      shown = pin;
    } else if (l.type === 'letters') {
      const src = photos[l.photo];
      if (!src || !copy.headline) continue;
      const box = el(root, `${boxCss(l, inner)}display:flex;align-items:center;justify-content:center;`);
      el(box, 'position:absolute;width:0;height:0;overflow:hidden;').appendChild(image(box, src, 'cover'));
      const text = el(box, `max-width:100%;text-align:center;font-weight:700;letter-spacing:-0.03em;line-height:0.98;padding:0.06em 0;${type(l.size ?? 330)}background-image:url(${JSON.stringify(src)});background-size:cover;-webkit-background-clip:text;background-clip:text;color:transparent;`, copy.headline);
      stacks.push({ box, el: text });
      draws.push((t) => { text.style.backgroundPosition = `${50 + 45 * Math.sin(t * 0.7)}% ${50 + 45 * Math.cos(t * 0.5)}%`; text.style.transform = `scale(${1 + 0.018 * t})`; });
      animate(box, l); cue(l);
    } else if (l.type === 'quiz') {
      const lines = copy.details ?? [];
      const box = el(root, `${boxCss(l, inner)}display:flex;flex-direction:column;justify-content:center;`);
      const inside = el(box, `width:100%;display:flex;flex-direction:column;gap:calc(${px(24 * unit)} * var(--k,1));`);
      stacks.push({ box, el: inside });
      const settled = l.answer / tempo;
      const right = lines.findIndex((d) => d.startsWith('✓'));
      lines.forEach((d, i) => {
        const row = el(inside, `position:relative;overflow:hidden;box-sizing:border-box;width:100%;display:flex;align-items:center;gap:0.6em;padding:0.55em 0.7em;border-radius:${px(18 * unit)};background:${colors.light};color:${colors.dark};line-height:1.2;${type(l.size ?? 54)}`);
        const fill = el(row, `position:absolute;inset:0;background:${colors.accent};transform-origin:0 50%;`);
        const letter = el(row, 'position:relative;flex:none;font:inherit;font-weight:700;', String.fromCharCode(65 + i));
        const words0 = el(row, 'position:relative;font:inherit;overflow-wrap:anywhere;', d.replace(/^✓\s*/, ''));
        const step: Timed = { at: l.at + i * l.stagger, until: l.until, dur: 0.4, fx: 'rise', sound: 'pop', gain: 0.5 };
        animate(row, step); cue(step);
        draws.push((t) => {
          const p = easing(clamp((t - settled) / 0.35));
          fill.style.transform = `scaleX(${i === right ? clamp(p) : 0})`;
          for (const node of [letter, words0]) node.style.color = i === right && p > 0.5 ? colors.onAccent : colors.dark;
          if (t >= settled && i !== right && row.style.visibility === 'visible') row.style.opacity = String(Math.min(Number(row.style.opacity), 1 - 0.6 * clamp(p)));
        });
      });
      const open = l.at + lines.length * l.stagger;
      const bar = el(inside, `width:100%;height:${px(14 * unit)};border-radius:${px(7 * unit)};background:${colors.accent};transform-origin:0 50%;`);
      animate(bar, { at: open, until: l.answer, dur: 0.2 });
      draws.push((t) => { bar.style.transform = `scaleX(${1 - clamp((t - open / tempo) / Math.max(0.1, settled - open / tempo))})`; });
      for (let at = open; at < l.answer - 0.2; at += 0.75) cue({ at, sound: 'tick', gain: 0.6 });
      cue({ at: l.answer, sound: 'ding', gain: 0.9 });
    } else if (l.type === 'fall') {
      const stage = el(root, `${boxCss(l, frame)}overflow:hidden;`);
      animate(stage, l); cue(l);
      const paints = [colors.accent, colors.light, colors.primary, '#C9745B', '#7E9C8C'];
      for (let i = 0; i < 80; i++) {
        const [a, b, c] = [12.9, 78.2, 37.7].map((n) => Math.abs(Math.sin((i + 1) * n) * 43758.5) % 1);
        const snow = l.kind === 'snow';
        const size = (snow ? 8 + 20 * b * b : 16 + 14 * b) * unit;
        const bit = el(stage, `position:absolute;left:${px(a * l.w * W)};top:0;width:${px(size)};height:${px(snow ? size : size * 0.6)};${snow ? `border-radius:50%;background:#FFFFFF;opacity:${0.5 + 0.45 * c};` : `background:${paints[i % paints.length]};`}`);
        draws.push((t) => {
          const s = Math.max(0, t - l.at / tempo);
          const y = snow ? (c + s * (0.07 + 0.1 * b)) % 1.1 - 0.05 : -0.1 - 0.9 * c + s * (0.42 + 0.3 * b);
          bit.style.visibility = y > 1.05 || y < -0.09 ? 'hidden' : 'inherit';
          bit.style.transform = `translate(${px(Math.sin(s * (0.8 + b) + i) * 40 * unit)},${px(y * l.h * H)})${snow ? '' : ` rotate(${(s * (140 + 220 * c) + i * 40) % 360}deg) scaleY(${Math.cos(s * (3 + 4 * b) + i)})`}`;
        });
      }
    } else if (l.type === 'years') {
      const [first, second] = copy.details ?? [];
      const [, digits, rest] = /^(\d+)\s*(.*)$/.exec(second ?? first ?? '') ?? [];
      if (!digits) continue;
      const area = { x: inner.x + l.x * inner.w, y: inner.y + l.y * inner.h, w: l.w * inner.w, h: l.h * inner.h };
      const below = rest ? area.h * 0.28 : 0;
      const size = Math.min((area.h - below) * 0.98, area.w / (digits.length * 0.64));
      const stage = el(root, 'position:absolute;inset:0;');
      animate(stage, { at: l.at, until: l.until, dur: l.dur });
      const row = el(stage, `position:absolute;left:${px(area.x + (area.w - size * 0.64 * digits.length) / 2)};top:${px(area.y + (area.h - below - size) / 2)};height:${px(size)};display:flex;font-size:${px(size)};line-height:1;font-weight:700;color:${colors.accent};`);
      const wheels = [...digits].map(() => {
        const slot = el(row, 'width:0.64em;height:1em;overflow:hidden;font:inherit;');
        const strip = el(slot, 'font:inherit;');
        for (let n = 0; n < 11; n++) el(strip, 'height:1em;font:inherit;text-align:center;', String(n % 10));
        return strip;
      });
      const [from, to] = [second ? Number(first) : 0, Number(digits)];
      const [start, end] = [(second ? l.done - 0.9 : l.at + 0.3) / tempo, l.done / tempo];
      draws.push((t) => {
        const v = from + (to - from) * smooth(clamp((t - start) / (end - start)));
        wheels.forEach((strip, i) => {
          const place = 10 ** (digits.length - 1 - i);
          const whole = Math.floor(v / place);
          const carry = place === 1 ? v - whole : clamp((v / place - whole) * place - (place - 1));
          strip.style.transform = `translateY(${-((whole % 10) + carry)}em)`;
        });
        row.style.transform = `scale(${1 + 0.05 * Math.exp(-6 * Math.max(0, t - end)) * (t >= end ? 1 : 0)})`;
      });
      if (rest) {
        const box = el(stage, `position:absolute;left:${px(area.x)};top:${px(area.y + area.h - below)};width:${px(area.w)};height:${px(below)};display:flex;align-items:center;justify-content:center;`);
        stacks.push({ box, el: el(box, `max-width:100%;text-align:center;${type(96)}line-height:1.1;font-weight:${style.weight};color:${scene.background === 'light' ? colors.dark : colors.light};`, rest) });
      }
      cue({ at: Math.max(l.at, l.done - 1.4), sound: 'riser', gain: 0.6 }); cue({ at: l.done, sound: 'thud', dur: 0 });
    } else if (l.type === 'timeline') {
      const lines = copy.details ?? [];
      const span = ((l.until ?? scene.duration) - l.at) / Math.max(1, lines.length);
      const paints: Array<[string, string]> = [[colors.primary, colors.onPrimary], [colors.dark, colors.light]];
      lines.forEach((line, i) => {
        const [, year, text] = /^(\d{4})\s+(.*)$/.exec(line) ?? [];
        if (!year) return;
        const [at, last] = [l.at + i * span, i === lines.length - 1];
        const src = photos[i];
        const [paint, ink] = src ? [colors.dark, colors.light] : paints[i % 2];
        const fill: Fill = (parent) => {
          if (!src) { el(parent, `position:absolute;inset:0;background:${paint};`); return; }
          media(parent, src, 'cover', [1.02, 1.12], at / tempo, (at + span + 1) / tempo);
          el(parent, 'position:absolute;inset:0;background:linear-gradient(to top,rgba(12,12,10,0.85),rgba(12,12,10,0.25) 75%);');
        };
        const node = el(root, `${boxCss(l, frame)}overflow:hidden;`);
        fill(node);
        const step: Timed = { at, until: last ? l.until : at + span + 1.2, dur: i ? l.dur ?? 0.9 : 0, fx: l.fx ?? 'page', sound: i ? l.sound : undefined, gain: l.gain };
        enter(node, l, step, fill, !src || !moves(src));
        const box = el(root, `position:absolute;left:${px(inner.x)};top:${px(inner.y)};width:${px(inner.w)};height:${px(inner.h - 90 * unit)};display:flex;align-items:flex-end;`);
        const inside = el(box, `max-width:100%;color:${ink};`);
        el(inside, `font-weight:700;line-height:1;color:${src ? colors.accent : ink};${type(210)}`, year);
        el(inside, `line-height:1.2;margin-top:0.2em;overflow-wrap:anywhere;${type(l.size ?? 62)}`, text);
        stacks.push({ box, el: inside });
        animate(box, { at: i ? at + 0.55 : at, until: last ? l.until : at + span, dur: i ? 0.45 : 0, fx: 'rise' });
      });
      const y = inner.y + inner.h - 30 * unit;
      const rail = el(root, `position:absolute;left:${px(inner.x)};top:${px(y)};width:${px(inner.w)};height:${px(6 * unit)};background:rgba(250,248,243,0.35);`);
      const done = el(rail, `position:absolute;inset:0;background:${colors.accent};transform-origin:0 50%;`);
      draws.push((t) => { done.style.transform = `scaleX(${clamp((t * tempo - l.at) / (span * lines.length))})`; });
      lines.forEach((_, i) => el(rail, `position:absolute;left:${(i / lines.length) * 100}%;top:50%;width:${px(24 * unit)};height:${px(24 * unit)};margin-top:${px(-12 * unit)};border-radius:50%;background:${colors.accent};`));
      animate(rail, { at: l.at, until: l.until, dur: 0 });
    } else if (l.type === 'map') {
      const node = el(root, `${boxCss(l, frame)}overflow:hidden;background:#F3EFE6;`);
      const [w, h] = [l.w * W, l.h * H];
      const up = inner.y + inner.h * 0.5 - l.y * H;
      const side = Math.max(w * 1.05, h * 1.4);
      const { map } = spec;
      const line = (p: number[]) => { let d = ''; for (let i = 0; i < p.length; i += 2) d += `${i ? 'L' : 'M'}${Math.round(p[i])} ${Math.round(p[i + 1])}`; return d; };
      if (map) {
        const road = (kind: number, wide: number, paint: string) => `<path d="${map.roads.filter(([k]) => k === kind).map(([, p]) => line(p)).join('')}" fill="none" stroke="${paint}" stroke-width="${wide}" stroke-linecap="round" stroke-linejoin="round"/>`;
        const area = (list: number[][], paint: string) => `<path d="${list.map((p) => `${line(p)}Z`).join('')}" fill="${paint}"/>`;
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="2000" height="2000" viewBox="0 0 1000 1000"><rect width="1000" height="1000" fill="#F3EFE6"/>${area(map.green, '#D5DFC5')}${area(map.water, '#B9D3DC')}${road(3, 6, '#FFFFFF')}${road(2, 14, '#D9D0BD')}${road(2, 10, '#FFFFFF')}${road(1, 20, '#D0AE6A')}${road(1, 15, '#F6D998')}</svg>`;
        const sheet = el(node, `position:absolute;left:${px((w - side) / 2)};top:${px(up - side / 2)};width:${px(side)};height:${px(side)};`);
        image(sheet, `data:image/svg+xml,${encodeURIComponent(svg)}`, 'cover');
        const from = l.at / tempo;
        draws.push((t) => { sheet.style.transform = `scale(${1 + 0.9 * (1 - clamp((t - from) / 2.2)) ** 3 + 0.02 * Math.max(0, t - from)})`; });
        el(node, `position:absolute;right:${px(10 * unit)};top:${px(10 * unit)};padding:${px(4 * unit)} ${px(10 * unit)};background:rgba(255,255,255,0.8);color:#33312C;font-size:${px(20 * unit)};line-height:1.3;`, '© OpenStreetMap contributors');
      }
      const spot = el(node, `position:absolute;left:${px(w / 2)};top:${px(up)};width:0;height:0;`);
      const wave = el(spot, `position:absolute;width:${px(220 * unit)};height:${px(220 * unit)};left:${px(-110 * unit)};top:${px(-110 * unit)};border-radius:50%;background:${colors.primary};`);
      const pin = el(spot, 'position:absolute;left:0;top:0;width:0;height:0;');
      const head = el(pin, `position:absolute;left:${px(-60 * unit)};top:${px(-145 * unit)};width:${px(120 * unit)};height:${px(120 * unit)};border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:${colors.primary};box-shadow:0 0 0 ${px(8 * unit)} ${colors.light};`);
      el(head, `position:absolute;left:32%;top:32%;width:36%;height:36%;border-radius:50%;background:${colors.accent};`);
      const land = l.pin / tempo;
      draws.push((t) => {
        const p = clamp((t - land + 0.35) / 0.35);
        pin.style.visibility = p > 0 ? 'inherit' : 'hidden';
        pin.style.transform = `translateY(${px(-(1 - p * p) * 500 * unit)})`;
        const beat = t < land ? 0 : ((t - land) % 1.6) / 1.6;
        wave.style.transform = `scale(${beat})`;
        wave.style.opacity = String(t < land ? 0 : 0.4 * (1 - beat));
      });
      animate(node, l); cue({ at: l.pin, sound: 'thud', dur: 0, gain: 0.8 });
    } else if (l.type === 'route') {
      const names = copy.details ?? [];
      if (names.length < 2) continue;
      const area = { x: inner.x + l.x * inner.w, y: inner.y + l.y * inner.h, w: l.w * inner.w, h: l.h * inner.h };
      const wide = W > H;
      const n = names.length;
      const spots = names.map((_, i): [number, number] => { const [a, b] = [i / (n - 1), i % 2]; return wide ? [area.x + area.w * (0.1 + 0.8 * a), area.y + area.h * (b ? 0.72 : 0.36)] : [area.x + area.w * (b ? 0.8 : 0.2), area.y + area.h * (0.08 + 0.84 * a)]; });
      const along = (at: number): [number, number] => {
        const i = Math.min(n - 2, Math.floor(at));
        const [p, a, b] = [at - i, spots[i], spots[i + 1]];
        const q = smooth(p);
        return wide ? [a[0] + (b[0] - a[0]) * p, a[1] + (b[1] - a[1]) * q] : [a[0] + (b[0] - a[0]) * q, a[1] + (b[1] - a[1]) * p];
      };
      const span = ((l.until ?? scene.duration) - l.at) / n;
      // The van waits at every stop long enough to read its name.
      const where = (t: number) => { const into = (t * tempo - l.at) / span; const i = Math.min(n - 1, Math.max(0, Math.floor(into))); return i >= n - 1 ? n - 1 : i + smooth(clamp((into - i - 0.45) / 0.55)); };
      const stage = el(root, 'position:absolute;inset:0;');
      animate(stage, { at: l.at, until: l.until, dur: l.dur });
      const ink = scene.background === 'light' ? colors.dark : colors.light;
      const each = 26;
      for (let i = 0; i < (n - 1) * each; i++) {
        const at = i / each;
        const [x, y] = along(at);
        const dot = el(stage, `position:absolute;left:${px(x - 6 * unit)};top:${px(y - 6 * unit)};width:${px(12 * unit)};height:${px(12 * unit)};border-radius:50%;`);
        draws.push((t) => { const passed = where(t) >= at; dot.style.background = passed ? colors.accent : ink; dot.style.opacity = passed ? '1' : '0.28'; });
      }
      names.forEach((name, i) => {
        const [x, y] = spots[i];
        const stop = el(stage, `position:absolute;left:${px(x - 24 * unit)};top:${px(y - 24 * unit)};width:${px(48 * unit)};height:${px(48 * unit)};box-sizing:border-box;border-radius:50%;border:${px(9 * unit)} solid ${colors.accent};background:${i === n - 1 ? colors.accent : colors[scene.background]};`);
        const reach = (l.at + i * span) / tempo;
        draws.push((t) => { stop.style.transform = `scale(${1 + 0.5 * Math.exp(-4 * Math.max(0, t - reach)) * (t >= reach ? 1 : 0)})`; });
        const room = wide ? (area.w * 0.8) / (n - 1) : area.w * 0.56;
        const high = Math.min(area.h * 0.3, 190 * unit);
        const box = el(stage, wide
          ? `position:absolute;left:${px(Math.max(area.x, Math.min(area.x + area.w - room, x - room / 2)))};top:${px(i % 2 ? y + 44 * unit : y - 120 * unit - high)};width:${px(room)};height:${px(high)};display:flex;align-items:${i % 2 ? 'flex-start' : 'flex-end'};justify-content:center;text-align:center;`
          : `position:absolute;left:${px(i % 2 ? x - 120 * unit - room : x + 120 * unit)};top:${px(y - high / 2 - 34 * unit)};width:${px(room)};height:${px(high)};display:flex;align-items:center;justify-content:${i % 2 ? 'flex-end' : 'flex-start'};text-align:${i % 2 ? 'right' : 'left'};`);
        stacks.push({ box, el: el(box, `max-width:100%;overflow-wrap:normal;font-weight:700;line-height:1.12;color:${ink};${type(l.size ?? 58)}`, name) });
        const step: Timed = { at: l.at + i * span + (i ? 0 : 0.1), dur: 0.4, fx: 'rise', sound: i ? 'pop' : undefined, gain: 0.7 };
        animate(box, step); cue(step);
      });
      const van = el(stage, 'position:absolute;left:0;top:0;width:0;height:0;');
      const bit = (x: number, y: number, w: number, h: number, paint: string, r = 0) => el(van, `position:absolute;left:${px(x * unit)};top:${px(y * unit)};width:${px(w * unit)};height:${px(h * unit)};border-radius:${px(r * unit)};background:${paint};`);
      bit(-76, -84, 96, 66, colors.primary, 8); bit(-76, -84, 96, 66, 'rgba(255,255,255,0.12)', 8); bit(22, -66, 50, 48, colors.primary, 10); bit(42, -58, 24, 20, colors.light, 4);
      for (const x of [-56, 34]) { bit(x, -30, 28, 28, colors.dark, 14); bit(x + 9, -21, 10, 10, colors.light, 5); }
      draws.push((t) => {
        const at = where(t);
        const [x, y] = along(at);
        const ahead = along(Math.min(n - 1, at + 0.02))[0] - along(Math.max(0, at - 0.02))[0];
        van.style.transform = `translate(${px(x)},${px(y - 14 * unit + Math.sin(t * 22) * 1.6 * unit)}) scaleX(${ahead < -0.5 ? -1 : 1})`;
      });
      for (let i = 1; i < n; i++) cue({ at: l.at + (i - 0.5) * span, sound: l.sound, gain: l.gain });
    } else if (l.type === 'callouts') {
      const src = photos[l.photo];
      const names = copy.details ?? [];
      if (!src || !names.length) continue;
      const [w, h] = [l.w * W, l.h * H];
      const node = el(root, `${boxCss(l, frame)}overflow:hidden;`);
      const camera = el(node, 'position:absolute;inset:0;transform-origin:0 0;');
      const picture = image(camera, src, 'cover');
      const [lead, span] = [0.5, ((l.until ?? scene.duration) - l.at - 0.5) / names.length];
      const starts = names.map((_, i) => (l.at + lead + i * span) / tempo);
      const aim = (i: number): [number, number, number] => {
        if (i < 0) return [0, 0, 1];
        const [pw, ph] = [picture.naturalWidth || w, picture.naturalHeight || h];
        const fitted = Math.max(w / pw, h / ph);
        const m = spec.marks?.[i] ?? { x: 0.5, y: 0.5 };
        const [x, y, k] = [(w - pw * fitted) / 2 + m.x * pw * fitted, (h - ph * fitted) / 2 + m.y * ph * fitted, 1.75];
        return [Math.min(0, Math.max(w - w * k, w * 0.5 - x * k)), Math.min(0, Math.max(h - h * k, inner.y + inner.h * 0.36 - y * k)), k];
      };
      const spotAt = (i: number, view: [number, number, number]) => {
        const [pw, ph] = [picture.naturalWidth || w, picture.naturalHeight || h];
        const fitted = Math.max(w / pw, h / ph);
        const m = spec.marks?.[i] ?? { x: 0.5, y: 0.5 };
        return [((w - pw * fitted) / 2 + m.x * pw * fitted) * view[2] + view[0], ((h - ph * fitted) / 2 + m.y * ph * fitted) * view[2] + view[1]];
      };
      const view = (t: number): [number, number, number] => {
        let i = -1;
        while (i + 1 < names.length && t >= starts[i + 1]) i++;
        const [from, to] = [aim(i - 1), aim(i)];
        const p = i < 0 ? 1 : smooth(clamp((t - starts[i]) / 0.75));
        return [0, 1, 2].map((k) => from[k] + (to[k] - from[k]) * p) as [number, number, number];
      };
      draws.push((t) => { const [x, y, k] = view(t); camera.style.transform = `translate(${px(x)},${px(y)}) scale(${k})`; });
      el(node, `position:absolute;left:0;right:0;bottom:0;height:${px(h - inner.y - inner.h * 0.5)};background:linear-gradient(to top,rgba(12,12,10,0.82),rgba(12,12,10,0));`);
      const high = 210 * unit;
      const top = inner.y + inner.h - high;
      names.forEach((name, i) => {
        const [from, to] = [starts[i] + 0.45, i === names.length - 1 ? Infinity : starts[i + 1]];
        const line = el(node, `position:absolute;left:0;top:0;width:${px(5 * unit)};height:${px(h)};background:${colors.accent};transform-origin:0 0;`);
        const ring = el(node, `position:absolute;left:${px(-44 * unit)};top:${px(-44 * unit)};width:${px(88 * unit)};height:${px(88 * unit)};box-sizing:border-box;border:${px(7 * unit)} solid ${colors.accent};border-radius:50%;`);
        const dot = el(node, `position:absolute;left:${px(-15 * unit)};top:${px(-15 * unit)};width:${px(30 * unit)};height:${px(30 * unit)};border-radius:50%;background:${colors.accent};`);
        const box = el(node, `position:absolute;left:${px(inner.x)};top:${px(top)};width:${px(inner.w)};height:${px(high)};display:flex;align-items:center;`);
        const text = el(box, `max-width:100%;box-sizing:border-box;padding:0.45em 0.7em;background:${colors.accent};color:${colors.onAccent};font-weight:700;line-height:1.12;${type(l.size ?? 62)}`, name);
        stacks.push({ box, el: text });
        draws.push((t) => {
          const seen = t >= from && t < to;
          for (const part of [line, ring, dot, box]) part.style.visibility = seen ? 'visible' : 'hidden';
          if (!seen) return;
          const [x, y] = spotAt(i, view(t));
          const p = easing(clamp((t - from) / 0.4));
          const into = clamp((t - from) / 0.25);
          const reach = top + high / 2 - y;
          line.style.transform = `translate(${px(x - 2.5 * unit)},${px(y)}) scaleY(${(reach / h) * clamp(p)})`;
          ring.style.transform = `translate(${px(x)},${px(y)}) scale(${(0.5 + 0.5 * p) * (1 + 0.14 * Math.sin((t - from) * 5))})`;
          dot.style.transform = `translate(${px(x)},${px(y)}) scale(${into})`;
          const wide = text.clientWidth;
          text.style.transform = `translateX(${px(Math.max(0, Math.min(inner.w - wide, x - inner.x - wide / 2)))})`;
          const open = clamp((t - from - 0.2) / 0.45);
          box.style.clipPath = open >= 1 ? 'none' : `inset(0 ${(1 - easing(open)) * 100}% 0 0)`;
        });
        cue({ at: l.at + lead + i * span + 0.4, sound: 'tick', gain: 0.9, dur: 0 });
        cue({ at: l.at + lead + i * span, sound: 'soft-whoosh', gain: 0.5 });
      });
      enter(node, l, l, () => undefined, false);
    } else if (l.type === 'measure') {
      const size = /^(\d+(?:[.,]\d+)?)\s*[x×]\s*(\d+(?:[.,]\d+)?)/i.exec(copy.details?.[0] ?? '');
      if (!photos[0] || !size) continue;
      const [across, down] = [size[1], size[2]].map((v) => Number(v.replace(',', '.')));
      const node = el(root, `${boxCss(l, frame)}overflow:hidden;background:${colors.dark};`);
      const k0 = Math.min((inner.w * 0.66) / across, (inner.h * 0.5) / down);
      const [w, h] = [across * k0, down * k0];
      const [cx, cy] = [W / 2 + 30 * unit, inner.y + inner.h * 0.54];
      const plane = el(node, `position:absolute;left:${px(cx)};top:${px(cy)};width:0;height:0;`);
      const away = Math.min(1, W / (w * (w > h ? 1.9 : 3.2)));
      const gap = (5 * unit) / away;
      const [gx, gy] = [w + gap, h + gap];
      const [cols, rows] = [Math.ceil(W / 2 / (gx * away) + 0.5), Math.ceil(H / 2 / (gy * away) + 1)];
      const pieces: Array<{ x: number; y: number; far: number }> = [];
      for (let y = -rows; y <= rows; y++) for (let x = -cols; x <= cols; x++) pieces.push({ x: x * gx, y: y * gy, far: Math.hypot(x * gx, y * gy) });
      pieces.sort((a, b) => a.far - b.far);
      const list = pieces.slice(0, 130);
      const furthest = list[list.length - 1].far || 1;
      const begin = l.grow / tempo;
      list.forEach((p, i) => {
        const cell = el(plane, `position:absolute;left:${px(p.x - w / 2)};top:${px(p.y - h / 2)};width:${px(w)};height:${px(h)};overflow:hidden;`);
        const pic = image(cell, photos[i % photos.length], 'cover');
        if ((i * 7) % 3 === 1) pic.style.transform = 'rotate(180deg)';
        const at = i ? begin + 0.1 + 0.9 * (p.far / furthest) : l.at / tempo;
        draws.push((t) => {
          const q = clamp((t - at) / 0.4);
          cell.style.visibility = q > 0 ? 'visible' : 'hidden';
          cell.style.opacity = String(clamp(q * 2));
          cell.style.transform = `scale(${1 + 0.45 * (1 - easing(q))})`;
        });
      });
      draws.push((t) => { plane.style.transform = `scale(${1 + (away - 1) * smooth(clamp((t - begin) / 1.5))})`; });
      const ruler = el(node, 'position:absolute;inset:0;');
      draws.push((t) => { ruler.style.opacity = String(1 - clamp((t - begin) / 0.25)); });
      const bar = (x: number, y: number, bw: number, bh: number, at: number) => {
        const line = el(ruler, `position:absolute;left:${px(x)};top:${px(y)};width:${px(bw)};height:${px(bh)};background:${colors.accent};`);
        draws.push((t) => { const q = easing(clamp((t - at) / 0.55)); line.style.transform = bw > bh ? `scaleX(${q})` : `scaleY(${q})`; });
      };
      const [thick, cap, off] = [6 * unit, 40 * unit, 46 * unit];
      const [one, two] = [l.at / tempo + 0.35, l.at / tempo + 0.75];
      bar(cx - w / 2, cy + h / 2 + off, w, thick, one);
      for (const s of [-1, 1]) bar(cx + (s * w) / 2 - thick / 2, cy + h / 2 + off - cap / 2 + thick / 2, thick, cap, one + 0.3);
      bar(cx - w / 2 - off, cy - h / 2, thick, h, two);
      for (const s of [-1, 1]) bar(cx - w / 2 - off - cap / 2 + thick / 2, cy + (s * h) / 2 - thick / 2, cap, thick, two + 0.3);
      const figure = (value: string, css: string, at: number) => {
        const text = el(ruler, `position:absolute;font-weight:700;line-height:1;color:${colors.light};white-space:nowrap;${type(l.size ?? 84)}${css}`);
        const whole = Number(value.replace(',', '.'));
        draws.push((t) => { const q = clamp((t - at) / 0.7); text.style.opacity = String(clamp(q * 3)); text.textContent = `${q >= 1 ? value : Math.round(whole * easing(q))} cm`; });
      };
      figure(size[1], `left:${px(cx - w / 2)};width:${px(w)};text-align:center;top:${px(cy + h / 2 + off + 34 * unit)};`, one + 0.1);
      figure(size[2], `left:${px(cx - w / 2)};top:${px(cy - h / 2 - 104 * unit)};`, two + 0.1);
      cue({ at: l.at + 0.35, sound: 'tick', dur: 0 }); cue({ at: l.at + 0.75, sound: 'tick', dur: 0 });
      for (let i = 0; i < 5; i++) cue({ at: l.grow + 0.15 + i * 0.17, sound: i % 2 ? 'clink' : 'thud', gain: 0.5 - i * 0.05, dur: 0 });
      enter(node, l, l, () => undefined, false);
    } else if (l.type === 'slope') {
      const top = Number(/^(\d+(?:[.,]\d+)?)/.exec(copy.details?.[0] ?? '')?.[1].replace(',', '.') ?? 0);
      if (!top) continue;
      const area = { x: inner.x + l.x * inner.w, y: inner.y + l.y * inner.h, w: l.w * inner.w, h: l.h * inner.h };
      const node = el(root, 'position:absolute;inset:0;');
      animate(node, l);
      const ink = scene.background === 'light' ? colors.dark : colors.light;
      const long = Math.min(area.w * 0.8, area.h * 1.05);
      const [ox, oy] = [area.x + 6 * unit, area.y + area.h - 30 * unit];
      const [from, to] = [l.rise[0] / tempo, l.rise[1] / tempo];
      const angle = (t: number) => top * smooth(clamp((t - from) / Math.max(0.1, to - from))) + (t > from && t < to ? 0.25 * Math.sin(t * 21) : 0);
      el(node, `position:absolute;left:${px(ox)};top:${px(oy)};width:${px(area.w)};height:${px(6 * unit)};background:${ink};opacity:0.35;`);
      for (let d = 0; d <= Math.min(60, Math.ceil(top * 1.25)); d++) {
        const major = d % 5 === 0;
        const arm = el(node, `position:absolute;left:${px(ox)};top:${px(oy - 2 * unit)};width:${px(long + 70 * unit)};height:${px(4 * unit)};transform-origin:0 50%;transform:rotate(${-d}deg);`);
        const tick = el(arm, `position:absolute;right:0;top:0;width:${px((major ? 46 : 24) * unit)};height:100%;`);
        draws.push((t) => { const passed = angle(t) >= d - 0.05; tick.style.background = passed ? colors.accent : ink; tick.style.opacity = passed ? '1' : '0.3'; });
      }
      const board = el(node, `position:absolute;left:${px(ox)};top:${px(oy - 84 * unit)};width:${px(long)};height:${px(84 * unit)};transform-origin:0 100%;`);
      const face = el(board, `position:absolute;inset:0;overflow:hidden;border-radius:${px(6 * unit)};background:${colors.accent};`);
      if (photos[0]) image(face, photos[0], 'cover');
      const shoe = el(board, `position:absolute;left:${px(long * 0.44)};bottom:100%;width:${px(190 * unit)};height:${px(200 * unit)};`);
      const part = (x: number, y: number, w: number, h: number, css: string) => el(shoe, `position:absolute;left:${px(x * unit)};bottom:${px(y * unit)};width:${px(w * unit)};height:${px(h * unit)};${css}`);
      part(0, 0, 186, 20, `background:${ink};border-radius:${px(6 * unit)} ${px(16 * unit)} ${px(4 * unit)} ${px(4 * unit)};`);
      part(4, 18, 176, 52, `background:${colors.primary};border-radius:${px(14 * unit)} ${px(90 * unit)} 0 0;`);
      part(4, 18, 82, 104, `background:${colors.primary};border-radius:${px(16 * unit)} ${px(16 * unit)} 0 0;`);
      part(14, 112, 62, 88, `background:${ink};opacity:0.55;border-radius:${px(20 * unit)} ${px(20 * unit)} 0 0;`);
      for (let i = 0; i < 3; i++) part(84 + i * 20, 52 - i * 8, 6, 26, `background:${ink};opacity:0.7;transform:rotate(-38deg);`);
      draws.push((t) => { board.style.transform = `rotate(${-angle(t)}deg)`; });
      const box = el(node, `position:absolute;left:${px(area.x)};top:${px(area.y)};width:${px(area.w)};height:${px(Math.max(210 * unit, area.h - long * Math.sin((Math.min(60, top * 1.25) * Math.PI) / 180) - 190 * unit))};`);
      const lines = el(box, 'max-width:100%;');
      const big = el(lines, `font-weight:700;line-height:1;color:${colors.accent};font-variant-numeric:tabular-nums;${type(l.size ?? 200)}`);
      const given = copy.details?.[0] ?? '';
      draws.push((t) => { big.textContent = t >= to ? given : `${Math.round(Math.max(0, angle(t)))}°`; });
      if (copy.details?.[1]) { const under = el(lines, `line-height:1.2;color:${ink};${type((l.size ?? 200) * 0.3)}`, copy.details[1]); animate(under, { at: l.rise[1], dur: 0.4, fx: 'rise' }); }
      stacks.push({ box, el: lines });
      cue({ at: l.rise[0], sound: 'riser', gain: 0.5, dur: 0 }); cue({ at: l.rise[1], sound: 'ding', gain: 0.8, dur: 0 });
    } else if (l.type === 'ladder' || l.type === 'bars') {
      const names = copy.details ?? [];
      const area = { x: inner.x + l.x * inner.w, y: inner.y + l.y * inner.h, w: l.w * inner.w, h: l.h * inner.h };
      if (H > W * 1.3) area.h = Math.max(area.h, H * 0.78 - area.y);
      const ink = scene.background === 'light' ? colors.dark : colors.light;
      const n = names.length;
      if (!n) continue;
      const each = Math.min(area.h / n, 200 * unit);
      const size = (l.size ?? 58) * Math.min(1.45, Math.max(1, each / (120 * unit)));
      const read = names.map((d) => /^(.+?):\s*(\d+(?:[.,]\d+)?)\s*(.*)$/.exec(d));
      const values = read.map((r) => Number(r?.[2].replace(',', '.') ?? 0));
      const most = Math.max(...values, 0.0001);
      const all = (l.at + n * l.stagger) / tempo + 0.15;
      names.forEach((d, i) => {
        const ours = l.type === 'bars' ? i === 0 : d.startsWith('✓');
        const label = l.type === 'bars' ? read[i]?.[1] ?? d : d.replace(/^✓\s*/, '');
        const share = l.type === 'bars' ? Math.max(0.03, values[i] / most) : 0.34 + (0.66 * (i + 1)) / n;
        const at = (l.at + i * l.stagger) / tempo;
        const row = el(root, `position:absolute;left:${px(area.x)};top:${px(area.y + i * each)};width:${px(area.w)};height:${px(each - 16 * unit)};transform-origin:0 50%;`);
        const thin = l.type === 'bars';
        const bar = el(row, `position:absolute;left:0;${thin ? `bottom:0;height:${px(34 * unit)}` : 'top:0;height:100%'};width:${px(area.w * share)};background:${ink};transform-origin:0 50%;border-radius:${px(6 * unit)};`);
        const lit = el(row, `position:absolute;left:0;${thin ? `bottom:0;height:${px(34 * unit)}` : 'top:0;height:100%'};width:${px(area.w * share)};background:${colors.accent};transform-origin:0 50%;border-radius:${px(6 * unit)};`);
        const box = el(row, `position:absolute;left:${px(thin ? 0 : 28 * unit)};top:0;width:${px(thin ? area.w : Math.max(area.w * 0.3, area.w * share - 56 * unit))};height:${px(each - (thin ? 62 : 16) * unit)};display:flex;align-items:${thin ? 'flex-end' : 'center'};justify-content:space-between;gap:${px(20 * unit)};`);
        const text = el(box, `min-width:0;font-weight:700;line-height:1.1;color:${ink};${type(size)}`, label);
        const value = thin ? el(box, `flex:none;font-weight:700;line-height:1.1;color:${ours ? colors.accent : ink};font-variant-numeric:tabular-nums;${type(size)}`) : null;
        stacks.push({ box, el: text });
        draws.push((t) => {
          const p = easing(clamp((t - at) / 0.6));
          const chosen = smooth(clamp((t - all) / 0.45));
          row.style.visibility = t >= at ? 'visible' : 'hidden';
          row.style.opacity = String(ours ? 1 : 1 - 0.3 * chosen);
          row.style.transform = `scale(${ours ? 1 + 0.035 * chosen : 1})`;
          bar.style.transform = `scaleX(${p})`;
          bar.style.opacity = '0.2';
          lit.style.transform = `scaleX(${ours ? (thin ? p : chosen) : 0})`;
          text.style.opacity = String(clamp((t - at) / 0.3));
          if (!thin && ours) text.style.color = chosen > 0.5 ? colors.onAccent : ink;
          if (value) { const r = read[i]; const digits = (r?.[2].split(/[.,]/)[1] ?? '').length; const q = clamp((t - at) / 0.9); value.textContent = `${q >= 1 ? r?.[2] : (values[i] * easing(q)).toFixed(digits)} ${r?.[3] ?? ''}`.trim(); }
        });
        cue({ at: l.at + i * l.stagger, sound: 'pop', gain: 0.6 });
      });
      cue({ at: l.at + n * l.stagger + 0.15, sound: 'ding', gain: 0.8, dur: 0 });
    } else if (l.type === 'weather') {
      const [w, h] = [l.w * W, l.h * H];
      const node = el(root, `${boxCss(l, frame)}overflow:hidden;`);
      animate(node, l); cue(l);
      const luck = (n: number) => { const s = Math.sin(n * 127.1 + 11.7) * 43758.5453; return s - Math.floor(s); };
      const begin = l.at / tempo;
      if (l.kind === 'rain') {
        for (let i = 0; i < 130; i++) {
          const [far, tall] = [luck(i + 40), (70 + luck(i + 900) * 150) * unit];
          const drop = el(node, `position:absolute;left:${px(luck(i) * w * 1.1)};top:0;width:${px((2.4 + far * 2.6) * unit)};height:${px(tall)};background:linear-gradient(to bottom,rgba(235,243,250,0),rgba(235,243,250,${0.45 + far * 0.45}));`);
          draws.push((t) => { const y = ((luck(i + 500) + (t + 3) * (1.2 + far * 1.1)) % 1) * (h + tall * 2) - tall; drop.style.transform = `translate(${px(-y * 0.07)},${px(y)}) rotate(4deg)`; });
        }
      } else if (l.kind === 'frost') {
        const ice = el(node, 'position:absolute;inset:0;background:radial-gradient(ellipse at 50% 42%,rgba(226,239,250,0) 42%,rgba(232,243,252,0.5) 74%,rgba(246,251,255,0.92) 100%);backdrop-filter:blur(9px) brightness(1.06);');
        draws.push((t) => {
          const grown = smooth(clamp((t - begin) / 1.8));
          const mask = `radial-gradient(ellipse at 50% 42%,transparent ${92 - 48 * grown}%,#000 ${128 - 40 * grown}%)`;
          ice.style.setProperty('-webkit-mask-image', mask);
          ice.style.setProperty('mask-image', mask);
        });
        for (let i = 0; i < 90; i++) {
          const along = (i + luck(i) * 0.9) / 90;
          const side = Math.floor(along * 4);
          const f = (along * 4) % 1;
          const [x, y, a] = [[f * w, 0, 90], [w, f * h, 180], [w - f * w, h, 270], [0, h - f * h, 0]][side];
          const [long, wait] = [(46 + luck(i + 77) ** 2 * 150) * unit, luck(i + 33)];
          const branch = el(node, `position:absolute;left:${px(x)};top:${px(y)};width:0;height:0;transform-origin:0 0;transform:rotate(${a + (luck(i + 5) - 0.5) * 50}deg);`);
          const needle = (left: number, reach: number, turn: number, late: number) => {
            const line = el(el(branch, `position:absolute;left:${px(left)};top:0;width:0;height:0;transform:rotate(${turn}deg);`), `position:absolute;left:0;top:0;width:${px(reach)};height:${px(2.4 * unit)};background:linear-gradient(to right,rgba(255,255,255,0.9),rgba(255,255,255,0));transform-origin:0 50%;`);
            draws.push((t) => { line.style.transform = `scaleX(${clamp((t - begin - wait - late) / 0.45)})`; });
          };
          needle(0, long, 0, 0);
          for (let k = 1; k < 5; k++) for (const s of [-1, 1]) needle((long * k) / 5.5, long * (0.42 - k * 0.07), s * 58, 0.1 + k * 0.07);
        }
      } else {
        const warm = el(node, 'position:absolute;inset:0;background:rgba(255,196,120,0.16);');
        draws.push((t) => { warm.style.opacity = String(smooth(clamp((t - begin) / 1.5))); });
        [0.34, 0.16, 0.24].forEach((wide, i) => {
          const beam = el(node, `position:absolute;top:-30%;left:0;width:${px(w * wide)};height:160%;background:linear-gradient(to right,rgba(255,238,205,0),rgba(255,238,205,0.42) 50%,rgba(255,238,205,0));`);
          draws.push((t) => { beam.style.transform = `translateX(${px(w * (-0.5 + i * 0.36 + (t - begin) * 0.13))}) rotate(24deg)`; });
        });
      }
    } else if (l.type === 'lens') {
      const src = photos[l.photo];
      if (!src) continue;
      const [w, h] = [l.w * W, l.h * H];
      const node = el(root, `${boxCss(l, frame)}overflow:hidden;`);
      drift(image(node, src, 'cover'), [1, 1.04], l.at / tempo, scene.duration / tempo);
      el(node, 'position:absolute;inset:0;background:rgba(12,12,10,0.32);');
      const r = 265 * unit;
      const glass = el(node, `position:absolute;left:0;top:0;width:${px(r * 2)};height:${px(r * 2)};box-sizing:border-box;border:${px(12 * unit)} solid ${colors.light};border-radius:50%;overflow:hidden;box-shadow:0 ${px(24 * unit)} ${px(70 * unit)} rgba(0,0,0,0.45);`);
      const near = el(glass, `position:absolute;left:0;top:0;width:${px(w)};height:${px(h)};transform-origin:0 0;`);
      const close = image(near, src, 'cover');
      const stops = spec.marks?.length ? spec.marks : [{ x: 0.3, y: 0.62 }, { x: 0.66, y: 0.46 }, { x: 0.45, y: 0.36 }];
      const [from, span] = [l.at / tempo, ((l.until ?? scene.duration) - l.at) / tempo / stops.length];
      draws.push((t) => {
        const into = Math.max(0, (t - from) / span);
        const i = Math.min(stops.length - 1, Math.floor(into));
        const q = i === stops.length - 1 ? 0 : smooth(clamp((into - i - 0.35) / 0.65));
        const next = stops[Math.min(stops.length - 1, i + 1)];
        const [pw, ph] = [close.naturalWidth || w, close.naturalHeight || h];
        const fitted = Math.max(w / pw, h / ph);
        const x = (w - pw * fitted) / 2 + (stops[i].x + (next.x - stops[i].x) * q) * pw * fitted + Math.sin(t * 1.3) * 10 * unit;
        const y = (h - ph * fitted) / 2 + (stops[i].y + (next.y - stops[i].y) * q) * ph * fitted + Math.cos(t * 1.1) * 10 * unit;
        const k = 2.3;
        const p = easing(clamp((t - from - 0.15) / 0.5));
        glass.style.transform = `translate(${px(x - r)},${px(y - r)}) scale(${0.3 + 0.7 * p})`;
        glass.style.opacity = String(clamp((t - from - 0.15) / 0.2));
        near.style.transform = `translate(${px(r - 12 * unit - x * k)},${px(r - 12 * unit - y * k)}) scale(${k})`;
      });
      cue({ at: l.at + 0.15, sound: 'pop', gain: 0.7 });
      enter(node, l, l, () => undefined, false);
    } else if (l.type === 'panel') {
      const node = el(root, `${boxCss(l, l.inside ? inner : frame)}background:${colors[l.fill] ?? colors.dark};border-radius:${px((l.radius ?? 0) * unit)};`);
      animate(node, l, 0, l.opacity ?? 1); cue(l);
    } else if (l.type === 'captions') {
      const area = el(root, boxCss(l, inner));
      for (const c of spec.captions ?? []) {
        if (!c.text) continue;
        const words = c.text.split(' ');
        const row = el(area, 'position:absolute;left:0;right:0;bottom:0;text-align:center;');
        const plate = el(row, `display:inline-block;max-width:100%;box-sizing:border-box;padding:${px(14 * unit)} ${px(26 * unit)};border-radius:${px(18 * unit)};background:rgba(18,18,16,0.78);color:#FFFFFF;font-weight:700;line-height:1.25;${type(l.size)}`);
        const spans = words.map((w, i) => el(plate, 'display:inline;', i ? ` ${w}` : w));
        const starts = words.map((_, i) => c.starts?.[i] ?? c.at + (c.end - c.at) * 0.8 * (words.slice(0, i).join(' ').length / c.text.length));
        draws.push((t) => {
          row.style.visibility = t >= c.at && t < c.end ? 'visible' : 'hidden';
          spans.forEach((s, i) => { s.style.opacity = String(0.55 + 0.45 * clamp((t - starts[i]) / 0.08)); });
        });
      }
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
        } else if (it.type === 'was') {
          const text = copy.details?.[0];
          if (!text) continue;
          const node = el(inside, `position:relative;${size}color:${colors[it.color]};line-height:1.15;white-space:nowrap;`, text);
          const line = el(node, `position:absolute;left:-4%;top:46%;width:108%;height:0.11em;background:${colors[it.mark]};transform-origin:0 50%;`);
          const at = (it.at + 0.9) / tempo;
          draws.push((t) => { line.style.transform = `rotate(-5deg) scaleX(${easing(clamp((t - at) / 0.4))})`; });
          animate(node, it); cue(it); cue({ at: it.at + 0.9, sound: 'whoosh', gain: 0.6 });
        } else if (it.type === 'figures') {
          (copy.details ?? []).forEach((d, i) => {
            const [, before, digits, after] = /^(\D*)(\d(?:[\d.,]*\d)?)\s*(.*)$/.exec(d) ?? [];
            if (!digits) return;
            const row = el(inside, `line-height:1.05;color:${colors[it.color]};`);
            const big = el(row, `${size}font-weight:700;color:${colors[it.mark]};font-variant-numeric:tabular-nums;`, before + digits);
            if (after) el(row, `${type(it.size * 0.36)}line-height:1.2;`, after);
            const whole = Number(digits.replace(/\D/g, ''));
            const from = (it.at + i * it.stagger) / tempo;
            draws.push((t) => {
              const now = String(Math.round(whole * (1 - (1 - clamp((t - from) / 1.2)) ** 3))).padStart(digits.replace(/\D/g, '').length, '0');
              let n = 0;
              big.textContent = before + (Number(now) === whole ? digits : digits.replace(/\d/g, () => now[n++]).replace(/^[0.,]+(?=\d)/, ''));
            });
            animate(row, it, i * it.stagger); cue(it, i * it.stagger);
          });
        } else if (it.type === 'chat') {
          [copy.headline, ...(copy.details ?? [])].forEach((line, i) => {
            if (!line) return;
            const row = el(inside, `position:relative;width:${px(l.w * inner.w)};display:flex;justify-content:${i ? 'flex-end' : 'flex-start'};`);
            const round = i ? '1em 1em 0.2em 1em' : '1em 1em 1em 0.2em';
            const [fill, ink] = i ? [colors.accent, colors.onAccent] : [colors.light, colors.dark];
            const bubble = el(row, `${size}max-width:84%;box-sizing:border-box;padding:0.6em 0.85em;border-radius:${round};background:${fill};color:${ink};line-height:1.25;overflow-wrap:break-word;`, line);
            const at = it.at + i * it.stagger;
            animate(bubble, { ...it, at, fx: 'pop' }); cue({ ...it, at });
            bubble.style.transformOrigin = i ? '100% 100%' : '0 100%';
            if (!i) return;
            const typing = el(row, `${size}position:absolute;right:0;bottom:0;display:flex;gap:0.3em;padding:0.75em 0.85em;border-radius:${round};background:${fill};`);
            [0, 1, 2].forEach((k) => {
              const dot = el(typing, `width:0.32em;height:0.32em;border-radius:50%;background:${ink};`);
              draws.push((t) => { dot.style.transform = `translateY(${-0.22 * Math.max(0, Math.sin(t * 9 - k * 0.9))}em)`; });
            });
            draws.push((t) => { typing.style.visibility = t >= (at - Math.min(0.9, it.stagger * 0.6)) / tempo && t < at / tempo ? 'visible' : 'hidden'; });
          });
        } else if (it.type === 'stamp') {
          const text = copy.details?.[0];
          if (!text) continue;
          const node = el(inside, `${size}position:relative;padding:0.18em 0.5em;margin:0.15em 0.2em;border:0.1em solid ${colors[it.mark]};border-radius:0.16em;color:${colors[it.mark]};font-weight:700;line-height:1.1;white-space:nowrap;`, text);
          animate(node, { ...it, dur: 0, fx: 'fade' }); cue({ ...it, dur: 0.2 });
          draws.push((t) => { const p = clamp((t - it.at / tempo) / 0.28); node.style.transform = `rotate(-7deg) scale(${1 + 1.6 * (1 - p) ** 3})`; });
        } else if (it.type === 'list') {
          (copy.details ?? []).slice(it.skip ?? 0).forEach((d, i) => {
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
  let now = 0;
  const seek = (t: number) => { now = t; for (const d of draws) d(t); };
  const fit = () => {
    problems.length = 0;
    const back = now;
    // A piece still scaled down by its entrance measures smaller than it ends up.
    seek(duration + 60);
    for (const s of stacks) {
      let fits = false;
      for (let k = 1; k >= 0.4; k -= 0.04) {
        s.box.style.setProperty('--k', String(k));
        if (s.el.offsetHeight <= s.box.clientHeight + 1 && s.el.scrollWidth <= s.box.clientWidth + 1) { fits = true; break; }
      }
      if (!fits) problems.push('The words do not fit at a readable size. Shorten the longest lines.');
    }
    seek(back);
  };
  fit();
  seek(0);
  return { duration, cues: cues.filter((c) => c.at < duration).sort((a, b) => a.at - b.at), problems, seek, fit, destroy: () => { for (const p of players) p.pause?.(); root.textContent = ''; } };
}

export const VIDEO_CUTS = ['cut', 'push', 'wipe', 'zoom', 'blur', 'sweep', 'iris'] as const;
export type VideoCut = typeof VIDEO_CUTS[number];
export const VIDEO_CUT_LABELS: Record<VideoCut, string> = { cut: 'Straight Cut', push: 'Push Up', wipe: 'Wipe', zoom: 'Zoom Through', blur: 'Soft Blur', sweep: 'Light Sweep', iris: 'Opening Circle' };

export const VIDEO_FILM_MAX_SHOTS = 8;
export const VIDEO_FILM_MAX_CLIPS = 3;
export const VIDEO_SAY_CHARS = 120;
export const VIDEO_CUT_SECONDS = 0.45;
const SAY_LEAD = 0.25;
const SPOKEN_HASTE = 1.7;

export interface VideoFilmShot {
  shot: string;
  copy: VideoCopy;
  photos: string[];
  say?: string;
  cut?: VideoCut;
  move?: string;
  detail?: string;
  footage?: Exclude<VideoFootage, 'photo'>;
  marks?: VideoFocus[];
  clip_url?: string;
  clip_of?: string;
  job_id?: string;
}
export interface VideoFilm { story: string; shots: VideoFilmShot[] }

export interface VideoShotKind { slug: string; scene: VideoScene; required: string[]; photos_min: number; photos_max: number; can_film: boolean; needs_marks: boolean }

const filmText = (v: unknown, max: number): string | undefined => (typeof v === 'string' && v.trim() ? v.replace(/\s+/g, ' ').trim().slice(0, max) : undefined);

export function cleanVideoFilm(raw: unknown): VideoFilm | null {
  const from = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const story = filmText(from.story, 60);
  if (!story || !Array.isArray(from.shots)) return null;
  const shots = from.shots.slice(0, VIDEO_FILM_MAX_SHOTS).flatMap((r): VideoFilmShot[] => {
    const s = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>;
    const shot = filmText(s.shot, 60);
    if (!shot) return [];
    const photos = (Array.isArray(s.photos) ? s.photos : []).filter((p): p is string => typeof p === 'string' && p.length < 2000).slice(0, VIDEO_MAX_PHOTOS);
    const marks = (Array.isArray(s.marks) ? s.marks : []).map(cleanVideoFocus).filter((m): m is VideoFocus => Boolean(m)).slice(0, 4);
    return [{
      shot, photos, copy: cleanVideoCopy(s.copy),
      ...(filmText(s.say, VIDEO_SAY_CHARS) ? { say: filmText(s.say, VIDEO_SAY_CHARS) } : {}),
      ...((VIDEO_CUTS as readonly unknown[]).includes(s.cut) ? { cut: s.cut as VideoCut } : {}),
      ...(filmText(s.move, 60) ? { move: filmText(s.move, 60) } : {}), ...(filmText(s.detail, 300) ? { detail: filmText(s.detail, 300) } : {}),
      ...(s.footage === 'moving' || s.footage === 'full_hd' ? { footage: s.footage } : {}), ...(marks.length ? { marks } : {}),
      ...(typeof s.clip_url === 'string' && typeof s.clip_of === 'string' ? { clip_url: s.clip_url, clip_of: s.clip_of } : {}),
      ...(typeof s.job_id === 'string' ? { job_id: s.job_id } : {}),
    }];
  });
  return shots.length ? { story, shots } : null;
}

/** A filmed clip is kept for the scene that still asks for the same one; what the server set is never taken from a request. */
export function keepFilmClips(next: VideoFilm, before: VideoFilm | null): VideoFilm {
  const key = (s: VideoFilmShot) => JSON.stringify([s.photos.find((p) => !isVideoClip(p)), s.footage, s.move, s.detail]);
  const made = new Map((before?.shots ?? []).filter((s) => s.footage && (s.clip_url || s.job_id)).map((s) => [key(s), s]));
  return {
    ...next,
    shots: next.shots.map(({ clip_url: _u, clip_of: _o, job_id: _j, ...s }) => {
      const old = s.footage ? made.get(key(s)) : undefined;
      return old ? { ...s, ...(old.clip_url ? { clip_url: old.clip_url, clip_of: old.clip_of } : {}), ...(old.job_id ? { job_id: old.job_id } : {}) } : s;
    }),
  };
}

export const filmShotPhotos = (s: VideoFilmShot): string[] => (s.footage && s.clip_url ? s.photos.map((p) => (p === s.clip_of ? s.clip_url! : p)) : s.photos);
export const filmShotsToFilm = (film: VideoFilm): number[] => film.shots.flatMap((s, i) => (s.footage && !s.clip_url ? [i] : []));
export const filmVoiceText = (film: VideoFilm): string => film.shots.map((s) => s.say).filter(Boolean).join(' ');

/** Everything wrong with a film before anything is paid for; `n` counts scenes from 1. */
export function videoFilmProblems(film: VideoFilm, kinds: Map<string, VideoShotKind>, voiced: boolean): string[] {
  const problems: string[] = [];
  const said = film.shots.map((s, i) => (s.say ? i : -1)).filter((i) => i >= 0);
  film.shots.forEach((s, i) => {
    const at = `Scene ${i + 1} (${s.shot})`;
    const kind = kinds.get(s.shot);
    if (!kind) { problems.push(`${at}: there is no such scene.`); return; }
    const missing = missingVideoCopy(kind.required, s.copy);
    if (missing.length) problems.push(`${at} needs ${missing.join(', ')}.`);
    if (s.photos.length < kind.photos_min) problems.push(`${at} needs ${kind.photos_min} ${kind.photos_min === 1 ? 'picture' : 'pictures'} and has ${s.photos.length}.`);
    const wrong = missing.length ? null : videoDetailsProblem(kind.scene, s.copy);
    if (wrong) problems.push(`${at}: ${wrong}`);
    if (s.footage && !kind.can_film) problems.push(`${at} explains on a still picture and cannot be filmed.`);
    if (!kind.can_film && s.photos.some(isVideoClip)) problems.push(`${at} needs still pictures, not a clip.`);
    if (s.footage && !s.photos.some((p) => !isVideoClip(p))) problems.push(`${at} has no photo to film from.`);
    if (kind.needs_marks && (s.marks?.length ?? 0) !== (s.copy.details?.length ?? 0)) problems.push(`${at} needs one place on the picture for each pointer.`);
  });
  if (film.shots.length < 3) problems.push('A film needs at least three scenes.');
  if (film.shots.filter((s) => s.footage).length > VIDEO_FILM_MAX_CLIPS) problems.push(`A film has at most ${VIDEO_FILM_MAX_CLIPS} filmed scenes; the explaining scenes stay drawn.`);
  const clips = new Set(film.shots.flatMap((s) => filmShotPhotos(s).filter(isVideoClip)));
  if (clips.size > 5) problems.push('A film plays at most five clips.');
  if (voiced && !said.length) problems.push('The voice has nothing to say: write a `say` line for the scenes.');
  if (!voiced && said.length) problems.push('The `say` lines need a voice.');
  if (voiced && filmVoiceText(film).length > VIDEO_VOICE_CHARS) problems.push(`The spoken lines have ${filmVoiceText(film).length} characters together; a film has room for ${VIDEO_VOICE_CHARS}.`);
  for (let i = said[0] ?? 0; i < (said[said.length - 1] ?? 0); i++) if (!film.shots[i].say) problems.push(`Scene ${i + 1} (${film.shots[i].shot}) says nothing between two spoken scenes; give it a line, or move it to the start or the end.`);
  return problems;
}

export interface TimedShot { start: number; seconds: number; tempo: number; cut: VideoCut; scene: VideoScene; copy: VideoCopy; photos: string[]; marks?: VideoFocus[] }
export interface TimedFilm { shots: TimedShot[]; duration: number; speechAt: number; problem: string | null }

const CUT_ORDER: VideoCut[] = ['push', 'wipe', 'zoom', 'sweep', 'push', 'blur', 'iris'];

/** When each spoken scene starts to speak, in seconds of the recording; estimated from the text until the voice exists. */
function sayStarts(lines: string[], speech: VideoSpeech | null): { at: number[]; end: number } {
  const count = (s: string) => s.split(/\s+/).filter(Boolean).length;
  const words = speech?.captions.flatMap((c) => c.starts ?? []) ?? [];
  const total = lines.reduce((n, l) => n + count(l), 0);
  const all = lines.join(' ').length || 1;
  const end = speech?.seconds ?? videoVoiceSeconds(lines.join(' '));
  let done = 0;
  let chars = 0;
  const at = lines.map((l) => {
    const t = words.length === total ? words[done] : (chars / all) * end;
    done += count(l);
    chars += l.length + 1;
    return t;
  });
  return { at, end };
}

export function timeVideoFilm(film: VideoFilm, kinds: Map<string, VideoShotKind>, tempo: number, speech: VideoSpeech | null, voiced: boolean): TimedFilm {
  const frame = (t: number) => Math.round(t * VIDEO_FPS) / VIDEO_FPS;
  const list = film.shots.flatMap((s) => {
    const kind = kinds.get(s.shot);
    return kind ? [{ s, scene: paceVideoScene(kind.scene, s.copy, 1, Math.min(s.photos.length, kind.photos_max)) }] : [];
  });
  const natural = list.map((l) => l.scene.duration / tempo);
  const spoken = voiced ? list.map((l, i) => (l.s.say ? i : -1)).filter((i) => i >= 0) : [];
  let seconds = natural;
  let speechAt = 0;
  let problem: string | null = null;
  if (spoken.length) {
    const { at, end } = sayStarts(spoken.map((i) => list[i].s.say!), speech);
    const [first, last] = [spoken[0], spoken[spoken.length - 1]];
    const before = natural.slice(0, first).reduce((a, b) => a + b, 0);
    speechAt = before + (first ? SAY_LEAD : VIDEO_VOICE_AT);
    const starts = spoken.map((_, k) => (k ? speechAt + at[k] - SAY_LEAD : before));
    const over = speechAt + end + (last === list.length - 1 ? 1 : 0.35);
    seconds = list.map((_, i) => {
      if (i < first || i > last) return natural[i];
      const k = i - first;
      return k < spoken.length - 1 ? starts[k + 1] - starts[k] : Math.max(over - starts[k], natural[i] / SPOKEN_HASTE);
    });
    const rushed = seconds.findIndex((s, i) => natural[i] / s > SPOKEN_HASTE + 0.01);
    // Once the voice is recorded its timing is a fact; the estimate is where a writer can still act.
    if (rushed >= 0 && !speech) problem = `Scene ${rushed + 1} (${list[rushed].s.shot}) needs about ${Math.ceil(natural[rushed] / SPOKEN_HASTE)} seconds and its spoken line lasts ${Math.max(1, Math.round(seconds[rushed]))}. Say more there, or show fewer words.`;
  }
  let t = 0;
  const shots = list.map(({ s, scene }, i): TimedShot => {
    const start = frame(t);
    t += seconds[i];
    const length = frame(t) - start;
    const pace = scene.duration / length;
    return {
      start, seconds: length, tempo: pace, cut: i ? s.cut ?? CUT_ORDER[(i - 1) % CUT_ORDER.length] : 'cut',
      scene: { ...scene, duration: scene.duration + (i < list.length - 1 ? VIDEO_CUT_SECONDS * pace : 0) },
      copy: s.copy, photos: filmShotPhotos(s), marks: s.marks,
    };
  });
  const duration = frame(t);
  if (!problem && duration > VIDEO_MAX_SECONDS) problem = `This film runs ${Math.ceil(duration)} seconds and a video is at most ${VIDEO_MAX_SECONDS}. Shorten the longest lines or drop a scene.`;
  return { shots, duration, speechAt: Math.round(speechAt * 1000) / 1000, problem };
}

export type VideoFilmSpec = Pick<VideoSceneSpec, 'width' | 'height' | 'safe' | 'style' | 'clips' | 'logo' | 'colors' | 'font'> & { duration: number; shots: TimedShot[] };

/** Self-contained like `mountVideoScene`, which it is given: both are shipped to the renderer as source. */
export function mountVideoFilm(root: SceneElement, spec: VideoFilmSpec, mount: typeof mountVideoScene): VideoSceneHandle {
  const { width: W, height: H, shots, duration } = spec;
  const doc = root.ownerDocument;
  const over = 0.45;
  const clamp = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const smooth = (p: number) => p * p * (3 - 2 * p);
  root.textContent = '';
  root.style.cssText = `position:relative;overflow:hidden;width:${W}px;height:${H}px;background:${spec.colors.dark};`;
  const div = (css: string) => { const node = doc.createElement('div'); node.style.cssText = css; root.appendChild(node); return node; };
  const cues: VideoSceneHandle['cues'] = [];
  const parts = shots.map((shot, i) => {
    const holder = div('position:absolute;inset:0;overflow:hidden;');
    const inner = doc.createElement('div');
    holder.appendChild(inner);
    const { start, seconds, tempo, cut, ...own } = shot;
    const scene = mount(inner, { width: W, height: H, safe: spec.safe, style: spec.style, clips: spec.clips, logo: spec.logo, colors: spec.colors, font: spec.font, ...own, tempo });
    for (const c of scene.cues) if (c.at < seconds) cues.push({ ...c, at: c.at + start });
    if (i && cut !== 'cut') cues.push({ at: start, sound: cut === 'blur' || cut === 'sweep' ? 'soft-whoosh' : 'whoosh', gain: 0.75 });
    return { holder, scene, start, cut, until: i === shots.length - 1 ? Infinity : shots[i + 1].start + over };
  });
  const [seam, beam] = [`position:absolute;top:-10%;height:120%;width:${W * 0.012}px;background:${spec.colors.accent};transform:rotate(7.7deg);visibility:hidden;`, `position:absolute;top:-10%;height:120%;width:${W * 0.5}px;background:linear-gradient(to right,rgba(255,248,232,0),rgba(255,250,240,0.95) 50%,rgba(255,248,232,0));transform:rotate(7.7deg);visibility:hidden;`].map(div);

  const seek = (t: number) => {
    seam.style.visibility = 'hidden';
    beam.style.visibility = 'hidden';
    parts.forEach((part, i) => {
      const seen = t >= part.start && t < part.until;
      part.holder.style.display = seen ? 'block' : 'none';
      if (!seen) return;
      part.scene.seek(Math.max(0, t - part.start));
      const { style } = part.holder;
      const raw = i ? clamp((t - part.start) / over) : 1;
      const p = part.cut === 'cut' ? 1 : smooth(raw);
      const next = parts[i + 1];
      const q = next && t >= next.start && next.cut !== 'cut' ? smooth(clamp((t - next.start) / over)) : 0;
      let move = 'none';
      let clip = 'none';
      let filter = 'none';
      let opacity = 1;
      if (p < 1) {
        if (part.cut === 'push') move = `translateY(${(1 - p) * 100}%)`;
        if (part.cut === 'zoom') { move = `scale(${0.72 + 0.28 * p})`; opacity = clamp(p * 2.2 - 0.5); }
        if (part.cut === 'blur') { filter = `blur(${(1 - p) * W * 0.02}px)`; opacity = p; }
        if (part.cut === 'iris') clip = `circle(${p * 75}% at 50% 42%)`;
        if (part.cut === 'wipe' || part.cut === 'sweep') {
          const x = -14 + 128 * p;
          clip = `polygon(0 0,${x + 12}% 0,${x - 12}% 100%,0 100%)`;
          const line = part.cut === 'wipe' ? seam : beam;
          line.style.visibility = 'visible';
          line.style.left = `${(x / 100) * W - (part.cut === 'wipe' ? 0.006 : 0.25) * W}px`;
        }
      }
      if (q > 0) {
        if (next.cut === 'push') move = `translateY(${q * -28}%)`;
        if (next.cut === 'zoom') move = `scale(${1 + 1.1 * q})`;
        if (next.cut === 'blur') filter = `blur(${q * W * 0.02}px)`;
        if (next.cut === 'iris') move = `scale(${1 + 0.08 * q})`;
      }
      style.transform = move;
      style.clipPath = clip;
      style.filter = filter;
      style.opacity = String(opacity);
    });
  };
  const problems: string[] = [];
  let now = 0;
  const show = (t: number) => { now = t; seek(t); };
  const fit = () => {
    problems.length = 0;
    parts.forEach((part, i) => {
      part.holder.style.display = 'block';
      part.holder.style.transform = 'none';
      part.scene.fit();
      for (const p of part.scene.problems) problems.push(`Scene ${i + 1}: ${p}`);
    });
    seek(now);
  };
  fit();
  // The renderer mixes at most sixty sounds; the quietest are the ones nobody misses.
  const kept = cues.filter((c) => c.at < duration).sort((a, b) => b.gain - a.gain).slice(0, 56).sort((a, b) => a.at - b.at);
  return { duration, cues: kept, problems, seek: show, fit, destroy: () => { for (const part of parts) part.scene.destroy(); root.textContent = ''; } };
}
