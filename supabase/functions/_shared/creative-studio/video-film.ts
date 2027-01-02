import { estimateServiceCredits } from '../credit-utils.ts';
import type { DbClient } from '../supabase-client.ts';
import { VIDEO_QUALITY_SERVICE, qualityUnits, type QualityScene } from './videoCoach.generated.ts';
import { ownPublic } from './own-storage.ts';
import { privatePhoto } from './privatePhotos.generated.ts';
import {
  VIDEO_FOOTAGE_CREDITS, VIDEO_TEMPLATE_SERVICE, VIDEO_TEMPO_RATES, VIDEO_VOICE_SERVICE, cleanVideoFilm, cleanVideoSpeech, cleanVideoVoice, filmVoiceText, timeVideoFilm,
  videoFilmProblems, videoSpeechFits, videoVoiceUnits, type VideoFilm, type VideoScene, type VideoShotKind, type VideoTempo,
} from './videoScene.generated.ts';

export const FILM_TEMPLATE = 'film:';
export const filmOf = (layout: unknown): VideoFilm | null => cleanVideoFilm((layout as { film?: unknown } | null)?.film);

export interface FilmLibrary { kinds: Map<string, VideoShotKind>; moves: Map<string, string>; stories: Map<string, { default_style: string; default_music: string | null }> }

export async function loadFilmLibrary(db: DbClient): Promise<FilmLibrary> {
  const [shots, moves, stories] = await Promise.all([
    db.from('creative_film_shots').select('slug, scene, required, photos_min, photos_max, can_film, needs_marks').eq('is_active', true),
    db.from('creative_footage_moves').select('slug, prompt').eq('is_active', true),
    db.from('creative_film_stories').select('slug, default_style, default_music').eq('is_active', true),
  ]);
  const failed = shots.error ?? moves.error ?? stories.error;
  if (failed) throw new Error(`the film library could not be read: ${failed.message}`);
  return {
    kinds: new Map((shots.data ?? []).map((s) => [s.slug, { ...s, scene: s.scene as unknown as VideoScene }])),
    moves: new Map((moves.data ?? []).map((m) => [m.slug, m.prompt])),
    stories: new Map((stories.data ?? []).map((s) => [s.slug, s])),
  };
}

/** Everything that stops this film from being made, found before anything is charged. */
export function filmProblems(film: VideoFilm, library: FilmLibrary, tempo: VideoTempo): string[] {
  const voiced = Boolean(filmVoiceText(film));
  const problems = videoFilmProblems(film, library.kinds, voiced);
  if (!library.stories.has(film.story)) problems.push(`There is no film story "${film.story}".`);
  film.shots.forEach((s, i) => {
    if (s.photos.some((p) => !privatePhoto(p) && !ownPublic(p))) problems.push(`Scene ${i + 1} (${s.shot}) uses a picture that is not stored on this platform.`);
    if (!s.footage) return;
    if (!s.move || !library.moves.has(s.move)) problems.push(`Scene ${i + 1} (${s.shot}) needs one of the movements to film it.`);
    if (s.photos.some(privatePhoto)) problems.push(`Scene ${i + 1} (${s.shot}) cannot film a private listing or project photo; show it still.`);
  });
  if (problems.length) return problems;
  const timed = timeVideoFilm(film, library.kinds, VIDEO_TEMPO_RATES[tempo], null, voiced);
  return timed.problem ? [timed.problem] : [];
}

/** Scenes as the quality check sees them, on the clock of the finished film. */
export function filmScenes(film: VideoFilm, library: FilmLibrary, layout: Record<string, unknown>): QualityScene[] {
  const speech = cleanVideoSpeech(layout.speech);
  const tempo = VIDEO_TEMPO_RATES[layout.tempo as VideoTempo] ?? 1;
  return timeVideoFilm(film, library.kinds, tempo, speech ?? null, Boolean(filmVoiceText(film))).shots
    .map((s, i) => ({ start: s.start, seconds: s.seconds, filmed: Boolean(film.shots[i]?.footage) }));
}

/** What making this film adds from here: clips and a voice it already has are not paid again. */
export async function estimateFilm(db: DbClient, film: VideoFilm, library: FilmLibrary, layout: Record<string, unknown>): Promise<number | null> {
  const voice = cleanVideoVoice({ voice_text: filmVoiceText(film), voice: layout.voice });
  const clips = film.shots.reduce((n, s) => n + (s.footage && !s.clip_url && !s.job_id ? VIDEO_FOOTAGE_CREDITS[s.footage] : 0), 0);
  const parts = await Promise.all([
    estimateServiceCredits(db, VIDEO_TEMPLATE_SERVICE),
    estimateServiceCredits(db, VIDEO_QUALITY_SERVICE, qualityUnits(filmScenes(film, library, layout))),
    voice && !videoSpeechFits(cleanVideoSpeech(layout.speech), voice, null) ? estimateServiceCredits(db, VIDEO_VOICE_SERVICE, videoVoiceUnits(voice.text)) : 0,
  ]);
  if (parts.some((p) => p === null)) return null;
  return Math.round((clips + (parts as number[]).reduce((a, b) => a + b, 0)) * 100) / 100;
}

/** The words of a film, as a reviewer or a caption writer should read them: no addresses, no numbers of the layout. */
export const filmWords = (film: VideoFilm): Array<Record<string, unknown>> =>
  film.shots.map((s, i) => ({ scene: i + 1, kind: s.shot, ...s.copy, ...(s.say ? { spoken: s.say } : {}), ...(s.footage ? { filmed: [s.move, s.detail].filter(Boolean).join(': ') } : {}) }));
