// GENERATED MIRROR of src/modules/social-research/socialResearchVocabulary.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.


export const RESEARCH_PLATFORMS = ['tiktok', 'instagram'] as const;
export type ResearchPlatform = (typeof RESEARCH_PLATFORMS)[number];

export const RESEARCH_PLATFORM_LABELS: Record<ResearchPlatform, string> = { tiktok: 'TikTok', instagram: 'Instagram' };

export const EXPERIMENT_CHECKPOINT_HOURS = [1, 6, 24, 48] as const;

export const EXPERIMENT_WINNER_METRICS = ['engagement_rate', 'impressions', 'reach', 'likes', 'comments', 'shares', 'saves', 'clicks'] as const;
export type ExperimentWinnerMetric = (typeof EXPERIMENT_WINNER_METRICS)[number];

export const EXPERIMENT_WINNER_METRIC_LABELS: Record<ExperimentWinnerMetric, string> = {
  engagement_rate: 'Engagement Rate',
  impressions: 'Impressions',
  reach: 'Reach',
  likes: 'Likes',
  comments: 'Comments',
  shares: 'Shares',
  saves: 'Saves',
  clicks: 'Clicks',
};

export const COMMENT_TAGS = ['competitor', 'question', 'complaint', 'praise', 'other'] as const;
export type CommentTag = (typeof COMMENT_TAGS)[number];

export const COMMENT_TAG_LABELS: Record<CommentTag, string> = {
  competitor: 'Competitor Mentions',
  question: 'Questions',
  complaint: 'Complaints',
  praise: 'Praise',
  other: 'Other',
};
