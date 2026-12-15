/** The analysis score an article needs to go live without someone confirming it. Mirrored to Deno. */
export const MIN_ARTICLE_SCORE = 70;

/** True when a first publish must be confirmed. An unscored article is unknown, not low, so it passes. */
export function belowPublishScore(score: number | string | null | undefined): boolean {
  if (score === null || score === undefined || score === '') return false;
  const n = Number(score);
  return Number.isFinite(n) && n < MIN_ARTICLE_SCORE;
}
