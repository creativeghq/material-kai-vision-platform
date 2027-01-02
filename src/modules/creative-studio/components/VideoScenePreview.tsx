import React, { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';

import { cn } from '@/lib/utils';
import { CREATIVE_FORMAT_PIXELS, FONTSOURCE_PINS, brandFontFamilies, fontsourceUrl, type CreativeAspectRatio } from '../creativeVocabulary';
import { VIDEO_DRACO_URL, cleanVideoModel, mountVideoModel, type VideoModel, type VideoShot } from '../videoModel';
import {
  VIDEO_COVER_POINT, VIDEO_MUSIC_GAIN, VIDEO_MUSIC_NONE, VIDEO_SAFE_AREA, VIDEO_STYLE_PARAMS, VIDEO_TEMPO_RATES, filmVoiceText, isVideoClip, mountVideoFilm, mountVideoScene, paceVideoScene, timeVideoFilm, timeVideoScene, videoColors, videoNeedsClip, videoSpeechAt,
  type SceneElement, type VideoCopy, type VideoExtras, type VideoFilm, type VideoScene, type VideoSceneHandle, type VideoSettings, type VideoShotKind,
} from '../videoScene';

export interface VideoBrand {
  website_id?: string | null;
  font: string | null;
  color_primary: string | null;
  color_accent: string | null;
  logo: { light: string | null; dark: string | null; name: string | null };
}

const NO_SCENE: VideoScene = { duration: 0, background: 'dark', layers: [] };
const NO_PHOTOS: string[] = [];
const NO_COPY: VideoCopy = {};

const faces = new Map<string, Promise<unknown>>();

/** The renderer's own font files, so a line breaks here where it breaks in the MP4. */
async function loadFonts(font: string | null, serif: boolean): Promise<string> {
  const names: string[] = [];
  const pending: Promise<unknown>[] = [];
  for (const family of brandFontFamilies(font, serif)) {
    for (const subset of FONTSOURCE_PINS[family]?.subsets ?? []) {
      const name = `v-${family}-${subset}`;
      names.push(`"${name}"`);
      for (const weight of [400, 700]) {
        const key = `${name}-${weight}`;
        if (!faces.has(key)) {
          const face = new FontFace(name, `url("${fontsourceUrl(family, subset, weight, 'woff2')}") format("woff2")`, { weight: String(weight) });
          document.fonts.add(face);
          faces.set(key, face.load().catch(() => faces.delete(key)));
        }
        pending.push(faces.get(key)!);
      }
    }
  }
  await Promise.all(pending);
  return [...names, 'sans-serif'].join(',');
}

async function loadShot(model: VideoModel, size: { width: number; height: number }): Promise<VideoShot> {
  const [THREE, { GLTFLoader }, { MeshoptDecoder }, { RoomEnvironment }, { DRACOLoader }, { unstatedMetal }] = await Promise.all([
    import('three'), import('three/examples/jsm/loaders/GLTFLoader.js'), import('three/examples/jsm/libs/meshopt_decoder.module.js'),
    import('three/examples/jsm/environments/RoomEnvironment.js'), import('three/examples/jsm/loaders/DRACOLoader.js'), import('@/lib/scene/gltfMetalness'),
  ]);
  return mountVideoModel({ THREE, GLTFLoader, MeshoptDecoder, DRACOLoader, RoomEnvironment, unstatedMetal }, model, size.width, size.height, 0.6, VIDEO_DRACO_URL);
}

const SOUND_URL = (name: string) => `/static/video-sounds/${name}.wav`;
const MUSIC_URL = (slug: string) => `/static/video-music/${slug}.mp3`;

const SPOKEN_LEVEL = 0.35;

/** How long a clip is, from the file itself; null while loading or when this browser cannot read it. */
export function useClipSeconds(url: string | null): number | null {
  const [known, setKnown] = useState<{ url: string; seconds: number } | null>(null);
  useEffect(() => {
    if (!url) return;
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.onloadedmetadata = () => { if (Number.isFinite(video.duration)) setKnown({ url, seconds: video.duration }); };
    video.src = url;
    return () => { video.onloadedmetadata = null; video.removeAttribute('src'); };
  }, [url]);
  return known && known.url === url ? known.seconds : null;
}

export const VideoScenePreview: React.FC<{
  scene?: VideoScene;
  settings: VideoSettings;
  copy?: VideoCopy;
  photos?: string[];
  /** Several scenes on one clock; its photos are addresses that can be shown. Replaces `scene`, `copy` and `photos`. */
  film?: { film: VideoFilm; kinds: VideoShotKind[] };
  extras?: VideoExtras;
  brand: VideoBrand;
  ratio?: CreativeAspectRatio;
  playing: boolean;
  voiceSeconds?: number | null;
  poster?: number;
  audible?: boolean;
  onEnd?: () => void;
  onProblem?: (problem: string | null) => void;
  className?: string;
}> = ({ scene = NO_SCENE, settings, copy = NO_COPY, photos = NO_PHOTOS, film, extras, brand, voiceSeconds = null, ratio = '9:16', playing, poster = VIDEO_COVER_POINT, audible = false, onEnd, onProblem, className }) => {
  const frame = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [handle, setHandle] = useState<VideoSceneHandle | null>(null);
  const size = CREATIVE_FORMAT_PIXELS[ratio];
  const report = useRef(onProblem);
  report.current = onProblem;
  const clipSeconds = useClipSeconds(videoNeedsClip(scene) && photos[0] && isVideoClip(photos[0]) ? photos[0] : null);
  const [speechAt, setSpeechAt] = useState(0);
  const inputs = JSON.stringify({ scene, film, clipSeconds, voiceSeconds, style: settings.style, tempo: settings.tempo, copy, photos, extras, brand, ratio });

  useEffect(() => {
    let live = true;
    let mounted: VideoSceneHandle | null = null;
    const input = JSON.parse(inputs) as { scene: VideoScene; film?: { film: VideoFilm; kinds: VideoShotKind[] }; clipSeconds: number | null; voiceSeconds: number | null; copy: VideoCopy; photos: string[]; extras?: VideoExtras; brand: VideoBrand };
    const model = cleanVideoModel(input.extras?.model);
    let shot: VideoShot | null = null;
    const style = VIDEO_STYLE_PARAMS[settings.style];
    const subject = model ? loadShot(model, CREATIVE_FORMAT_PIXELS[ratio]).catch(() => null) : null;
    void Promise.all([loadFonts(input.brand.font, style.serif), subject]).then(([font, drawn]) => {
      if (!live || !stage.current) { drawn?.dispose(); return; }
      shot = drawn;
      const tempo = VIDEO_TEMPO_RATES[settings.tempo];
      if (input.film) {
        const { film: shown, kinds } = input.film;
        const laid = timeVideoFilm(shown, new Map(kinds.map((k) => [k.slug, k])), tempo, input.extras?.speech ?? null, Boolean(filmVoiceText(shown)));
        mounted = mountVideoFilm(stage.current as unknown as SceneElement, {
          ...CREATIVE_FORMAT_PIXELS[ratio], safe: VIDEO_SAFE_AREA[ratio], style, logo: input.brand.logo, colors: videoColors(input.brand), font, duration: laid.duration, shots: laid.shots,
        }, mountVideoScene);
        setSpeechAt(laid.speechAt);
        report.current?.(laid.problem ?? mounted.problems[0] ?? null);
        setHandle(mounted);
        return;
      }
      const timed = timeVideoScene(paceVideoScene(input.scene, input.copy, tempo, input.photos.length), tempo, input.clipSeconds, input.voiceSeconds);
      const said = input.extras?.speech;
      const at = said ? videoSpeechAt(said) : 0;
      mounted = mountVideoScene(stage.current as unknown as SceneElement, {
        ...CREATIVE_FORMAT_PIXELS[ratio], safe: VIDEO_SAFE_AREA[ratio], scene: timed.scene, tempo: timed.tempo, style,
        captions: said?.captions.map((c) => ({ ...c, at: c.at + at, end: c.end + at, starts: c.starts?.map((t) => t + at) })),
        copy: input.copy, photos: input.photos, map: input.extras?.map, focus: input.extras?.focus, shot: shot ?? undefined, logo: input.brand.logo, colors: videoColors(input.brand), font,
      });
      report.current?.(timed.problem ?? mounted.problems[0] ?? (model && !shot ? 'The 3D product could not be shown in this browser.' : null));
      setHandle(mounted);
    });
    return () => { live = false; setHandle(null); mounted?.destroy(); shot?.dispose(); };
  }, [inputs, ratio, settings.style, settings.tempo]);

  useEffect(() => {
    const box = frame.current;
    if (!box) return;
    const scale = () => stage.current?.parentElement?.style.setProperty('transform', `scale(${box.clientWidth / size.width})`);
    scale();
    const watch = new ResizeObserver(scale);
    watch.observe(box);
    return () => watch.disconnect();
  }, [size.width]);

  const spoken = extras?.speech ?? null;
  const spokenUrl = spoken?.url ?? null;
  const spokenAt = !spoken ? 0 : film ? speechAt : videoSpeechAt(spoken);

  useEffect(() => {
    if (!handle) return;
    if (!playing) { handle.seek(handle.duration * poster); return; }
    let raf = 0;
    let next = 0;
    const music = audible && settings.music !== VIDEO_MUSIC_NONE ? new Audio(MUSIC_URL(settings.music)) : null;
    if (music) void music.play().catch(() => undefined);
    const speech = audible && spokenUrl ? new Audio(spokenUrl) : null;
    let talking = false;
    const started = performance.now();
    const tick = () => {
      const t = (performance.now() - started) / 1000;
      handle.seek(Math.min(t, handle.duration - 0.01));
      const heard = audible && settings.sound ? handle.cues[next - 1] : undefined;
      const dip = heard ? 1 - 0.5 * Math.exp((heard.at - t) / 0.25) : 1;
      if (speech && !talking && t >= spokenAt) { talking = true; void speech.play().catch(() => undefined); }
      const under = speech && talking && !speech.ended ? SPOKEN_LEVEL : 1;
      if (music) music.volume = dip * under * VIDEO_MUSIC_GAIN * Math.min(1, Math.max(0, (handle.duration - t) / 1.5));
      while (audible && settings.sound && handle.cues[next]?.at <= t) {
        const audio = new Audio(SOUND_URL(handle.cues[next].sound));
        audio.volume = Math.min(1, handle.cues[next].gain);
        void audio.play().catch(() => undefined);
        next += 1;
      }
      if (t >= handle.duration) onEnd?.(); else raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); music?.pause(); speech?.pause(); };
  }, [handle, playing, poster, audible, settings.sound, settings.music, spokenUrl, spokenAt, onEnd]);

  return (
    <div ref={frame} className={cn('relative w-full overflow-hidden rounded-sm bg-surface-sunken', className)} style={{ aspectRatio: `${size.width} / ${size.height}` }}>
      <div className="absolute left-0 top-0 origin-top-left" style={{ width: size.width, height: size.height }} aria-hidden="true"><div ref={stage} /></div>
      {!handle && <div className="absolute inset-0 flex items-center justify-center"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></div>}
    </div>
  );
};
