// GENERATED MIRROR of src/modules/creative-studio/videoCoach.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.

export const VIDEO_CRITIQUE_SERVICE = 'creative-video-critique';
export const VIDEO_OPENINGS_SERVICE = 'creative-video-openings';
export const VIDEO_OPENINGS_SHOWN = 3;

export const VIDEO_CRITIQUE_COPY = ['headline', 'subhead', 'cta'] as const;
export const VIDEO_CRITIQUE_SETTINGS = ['tempo', 'style'] as const;
export type VideoCritiqueField = typeof VIDEO_CRITIQUE_COPY[number] | typeof VIDEO_CRITIQUE_SETTINGS[number];

export interface VideoCritique {
  video_url: string;
  checked_at: string;
  note: string;
  keep: boolean;
  leave_at: number | null;
  change: { field: VideoCritiqueField; value: string } | null;
  apply_credits: number | null;
  applied_at?: string | null;
}
export interface VideoOpening { text: string; why: string }
export interface VideoOpenings { written_at: string; lines: VideoOpening[] }

export const asVideoCritique = (v: unknown): VideoCritique | null =>
  v && typeof v === 'object' && typeof (v as VideoCritique).video_url === 'string' && typeof (v as VideoCritique).note === 'string' ? v as VideoCritique : null;
export const asVideoOpenings = (v: unknown): VideoOpenings | null =>
  v && typeof v === 'object' && Array.isArray((v as VideoOpenings).lines) ? v as VideoOpenings : null;

/** `current`: the note is about this very video. `spent`: its change was made, and one round is all a video gets. */
export function videoCritiqueState(critique: VideoCritique | null, outputUrl: string | null): 'none' | 'current' | 'spent' {
  if (!critique) return 'none';
  if (critique.video_url === outputUrl) return 'current';
  return critique.applied_at ? 'spent' : 'none';
}

/** A required second line is an address, a deadline or a customer's own words, so the critic never rewrites it. */
export function videoCritiqueFields(copyFields: readonly string[], required: readonly string[]): VideoCritiqueField[] {
  return [...VIDEO_CRITIQUE_COPY.filter((f) => copyFields.includes(f) && !(f === 'subhead' && required.includes(f))), ...VIDEO_CRITIQUE_SETTINGS];
}

const figures = (text: string): string[] => (text.match(/\d+(?:[.,]\d+)*/g) ?? []).map((n) => n.replace(/,/g, '.'));

export function unstatedFigures(line: string, facts: string): string[] {
  const stated = new Set(figures(facts));
  return figures(line).filter((n) => !stated.has(n));
}

export interface LineRules { max: number; facts: string; avoided: (line: string) => string[] }

const usable = (line: string, rules: LineRules): boolean => line.length > 0 && line.length <= rules.max && !unstatedFigures(line, rules.facts).length && !rules.avoided(line).length;

export function pickVideoOpenings(raw: unknown, current: string | null, rules: LineRules): VideoOpening[] {
  const seen = new Set([(current ?? '').trim().toLowerCase()]);
  return (Array.isArray(raw) ? raw as Array<Record<string, unknown>> : [])
    .map((l) => ({ text: String(l?.text ?? '').trim(), why: String(l?.why ?? '').trim().slice(0, 200), strength: Number(l?.strength) || 0 }))
    .sort((a, b) => b.strength - a.strength)
    .filter((l) => {
      const key = l.text.toLowerCase();
      if (seen.has(key) || !usable(l.text, rules)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, VIDEO_OPENINGS_SHOWN)
    .map(({ text, why }) => ({ text, why }));
}

export function readVideoCritiqueChange(
  raw: { field?: unknown; value?: unknown }, now: Record<string, unknown>, limits: Record<string, number>,
  settings: Record<typeof VIDEO_CRITIQUE_SETTINGS[number], readonly string[]>, rules: Omit<LineRules, 'max'>,
): VideoCritique['change'] {
  const field = raw.field as VideoCritiqueField;
  const value = String(raw.value ?? '').trim();
  if (value === String(now[field] ?? '').trim()) return null;
  if (field === 'tempo' || field === 'style') return settings[field].includes(value) ? { field, value } : null;
  return limits[field] && usable(value, { ...rules, max: limits[field] }) ? { field, value } : null;
}

export const VIDEO_QUALITY_SERVICE = 'creative-video-quality';
export const FILM_MARKS_SERVICE = 'creative-film-marks';
export const VIDEO_QUALITY_WAIT_MS = 4 * 60_000;

/** Only footage can change a product, bend a room or invent letters; the drawn scenes print what they are given. */
export const VIDEO_FILMED_FAULTS = ['changed_product', 'deformed', 'invented_text'] as const;
export const VIDEO_DRAWN_FAULTS = ['unreadable', 'wrong_picture', 'blank'] as const;
export const VIDEO_QUALITY_REASONS = [...VIDEO_FILMED_FAULTS, ...VIDEO_DRAWN_FAULTS, 'dull', 'none'] as const;
export type VideoQualityReason = typeof VIDEO_QUALITY_REASONS[number];

export interface QualityScene { start: number; seconds: number; filmed: boolean }
export interface VideoQualityProblem { scene: number; reason: VideoQualityReason; problem: string; refilm: boolean }
export interface VideoQuality {
  verdict: 'checking' | 'pass' | 'hold' | 'unchecked';
  video_url: string;
  checked_at: string;
  note: string | null;
  score: number | null;
  problems: VideoQualityProblem[];
}

export const asVideoQuality = (v: unknown): VideoQuality | null =>
  v && typeof v === 'object' && typeof (v as VideoQuality).video_url === 'string' && typeof (v as VideoQuality).verdict === 'string' ? v as VideoQuality : null;

export const qualityStills = (scenes: readonly QualityScene[]): Array<{ scene: number; at: number }> =>
  scenes.flatMap((s, i) => (s.filmed ? [0.25, 0.85] : [0.95]).map((part) => ({ scene: i + 1, at: Math.round((s.start + s.seconds * part) * 10) / 10 })));
export const qualityUnits = (scenes: readonly QualityScene[]): number => qualityStills(scenes).length + scenes.filter((s) => s.filmed).length;

/** The reviewer names faults; whether they hold the video back is decided here. */
export function judgeVideoQuality(answer: Record<string, unknown>, scenes: readonly QualityScene[]): Pick<VideoQuality, 'note' | 'score' | 'problems'> & { verdict: 'pass' | 'hold' } {
  const score = Number(answer.score);
  const note = String(answer.note ?? '').trim().slice(0, 300);
  if (!Number.isInteger(score) || score < 1 || score > 5 || !note || !Array.isArray(answer.scenes)) throw new Error('The reviewer gave no usable answer.');
  const problems = (answer.scenes as Array<Record<string, unknown>>).flatMap((s): VideoQualityProblem[] => {
    const scene = Number(s?.scene);
    const reason = s?.reason as VideoQualityReason;
    const shown = scenes[scene - 1];
    const filmedFault = (VIDEO_FILMED_FAULTS as readonly string[]).includes(reason);
    if (!shown || (filmedFault ? !shown.filmed : !(VIDEO_DRAWN_FAULTS as readonly string[]).includes(reason))) return [];
    return [{ scene, reason, problem: String(s.problem ?? '').trim().slice(0, 200), refilm: filmedFault }];
  });
  return { verdict: problems.length || score <= 2 ? 'hold' : 'pass', score, note, problems };
}
