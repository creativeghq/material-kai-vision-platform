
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
