// GENERATED MIRROR of src/services/seo/collectorSchedules.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.

export const COLLECTORS = [
  'rank_tracking', 'domain_tracking', 'site_audit', 'page_crawl', 'ai_visibility', 'page_check',
  'search_console', 'url_inspection', 'analytics',
] as const;
export type CollectorKind = typeof COLLECTORS[number];

export const CADENCES = ['off', 'daily', 'weekly', 'monthly', 'auto'] as const;
export type CollectorCadence = typeof CADENCES[number];

/** What each collector may run at; `collector_cadence_allowed` in SQL holds the same table. */
export const COLLECTOR_CADENCES: Record<CollectorKind, readonly CollectorCadence[]> = {
  rank_tracking: ['off', 'daily', 'weekly'],
  domain_tracking: ['off', 'weekly', 'monthly'],
  site_audit: ['off', 'weekly', 'monthly'],
  page_crawl: ['off', 'daily', 'weekly'],
  ai_visibility: ['off', 'weekly', 'monthly'],
  page_check: ['off', 'weekly', 'monthly'],
  search_console: ['off', 'auto'],
  url_inspection: ['off', 'auto'],
  analytics: ['off', 'auto'],
};

/** Free Google collectors: on once the account is connected, until switched off (`google_collectors_due`). */
export const GOOGLE_COLLECTORS = ['search_console', 'url_inspection', 'analytics'] as const;
export type GoogleCollectorKind = typeof GOOGLE_COLLECTORS[number];

/** Pages one page-check run reads; a scheduled check runs once a day while pages are due. */
export const PAGE_CHECK_PAGES_PER_RUN = 250;

export const RUNS_PER_MONTH: Record<CollectorCadence, number> = { off: 0, daily: 30, weekly: 4.3, monthly: 1, auto: 0 };

/** Worst case per tracked keyword: three full-depth attempts, a shallower one, then two re-reads of a drop. */
export const RANK_SERP_CALLS_PER_KEYWORD_MAX = 6;
