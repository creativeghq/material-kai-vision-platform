// GENERATED MIRROR of src/services/seo/queryIntent.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.

/** Who types a Search Console query, judged for ONE site. Mirrored to Deno. */
export const QUERY_INTENTS = ['buyer', 'research', 'other'] as const;
export type QueryIntent = typeof QUERY_INTENTS[number];

export const QUERY_INTENT_LABELS: Record<QueryIntent, string> = {
  buyer: 'Buyer',
  research: 'Researching',
  other: 'Not a Customer',
};

export const QUERY_INTENT_EXPLAIN: Record<QueryIntent, string> = {
  buyer: 'Someone choosing, pricing or looking to buy something this site offers.',
  research: 'Someone learning about a subject this site covers, not yet choosing.',
  other: 'Another company, an unrelated subject, or too vague to tell.',
};

/** Queries one run judges at most, and how many go to the model together. */
export const QUERY_INTENT_PER_RUN = 500;
export const QUERY_INTENT_BATCH = 100;
