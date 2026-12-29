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
