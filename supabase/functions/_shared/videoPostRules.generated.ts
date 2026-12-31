// GENERATED MIRROR of src/config/videoPostRules.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.

export interface VideoPostRule {
  label: string;
  video_min_seconds: number | null;
  video_max_seconds: number | null;
  photo_reel_seconds: number | null;
  title_max_chars: number | null;
  title_subject_chars: number | null;
  cover_max_words: number | null;
}

const wordsOf = (text: string): string[] =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/ς/g, 'σ').match(/[\p{L}\p{N}]+/gu) ?? [];

export function titleCoverProblems(title: string | null, cover: string | null, rule: VideoPostRule | null, subject?: string | null): string[] {
  const out: string[] = [];
  const t = (title ?? '').trim();
  const c = (cover ?? '').trim();
  if (t && rule?.title_max_chars && [...t].length > rule.title_max_chars) out.push(`The title is ${[...t].length} characters; keep it to ${rule.title_max_chars}.`);
  if (t && rule?.title_subject_chars && subject?.trim()) {
    const start = new Set(wordsOf([...t].slice(0, rule.title_subject_chars).join('')));
    if (!wordsOf(subject).some((w) => w.length > 3 && start.has(w))) out.push(`Name the subject in the first ${rule.title_subject_chars} characters of the title.`);
  }
  const coverWords = wordsOf(c);
  if (c && rule?.cover_max_words && coverWords.length > rule.cover_max_words) out.push(`The cover has ${coverWords.length} words; keep it to ${rule.cover_max_words}.`);
  const inTitle = new Set(wordsOf(t));
  const repeated = [...new Set(coverWords.filter((w) => inTitle.has(w)))];
  if (repeated.length) out.push(`The cover repeats the title: ${repeated.join(', ')}. Say something the title does not.`);
  return out;
}

export function videoLengthNote(seconds: number, photos: boolean, rule: VideoPostRule | null): string | null {
  if (photos && rule?.photo_reel_seconds) {
    return seconds > rule.photo_reel_seconds ? `${seconds} seconds; a reel made of photos works best at about ${rule.photo_reel_seconds} on ${rule.label}.` : null;
  }
  if (!rule?.video_min_seconds || !rule.video_max_seconds || (seconds >= rule.video_min_seconds && seconds <= rule.video_max_seconds)) return null;
  return `${seconds} seconds; a designed film works best at ${rule.video_min_seconds} to ${rule.video_max_seconds} on ${rule.label}.`;
}
