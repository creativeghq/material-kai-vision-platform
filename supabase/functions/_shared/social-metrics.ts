/** Zernio's answer about one post → our columns. The only writer shape for `social_post_analytics`. */
import { zernioApi } from './zernio.ts';

type Raw = Record<string, unknown>;

const count = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
/** Zernio sends 0 for a watch figure the platform does not report, so 0 is unknown here. */
const measured = (v: unknown): number | null => { const n = count(v); return n && n > 0 ? n : null; };
const round = (n: number | null): number | null => (n == null ? null : Math.round(n * 10) / 10);

export interface WatchFigures {
  avg_watch_seconds: number | null; avg_watched_pct: number | null; video_seconds: number | null;
  skip_rate_pct: number | null; completion_pct: number | null;
}

export function watchFigures(a: Raw): WatchFigures {
  const ms = measured(a.igReelsAvgWatchTime);
  const seconds = ms == null ? null : ms / 1000;
  const length = measured(a.videoDurationSeconds);
  const done = measured(a.completionRate);
  return {
    avg_watch_seconds: round(seconds),
    avg_watched_pct: seconds != null && length != null ? round((seconds / length) * 100) : null,
    video_seconds: round(length),
    skip_rate_pct: round(measured(a.reelsSkipRate)),
    completion_pct: done == null ? null : round(done * 100),
  };
}

/** YouTube reports per day, so the averages are weighted by that day's views. Shares above 100 are replays and stay. */
export function youtubeWatchFigures(data: Raw): WatchFigures {
  const days = (Array.isArray(data.dailyViews) ? data.dailyViews as Raw[] : []).filter((d) => measured(d.views) != null);
  const mean = (key: string): number | null => {
    const used = days.filter((d) => measured(d[key]) != null);
    const views = used.reduce((s, d) => s + (d.views as number), 0);
    return views ? used.reduce((s, d) => s + (d[key] as number) * (d.views as number), 0) / views : null;
  };
  return {
    avg_watch_seconds: round(mean('averageViewDuration')), avg_watched_pct: round(mean('averageViewPercentage')),
    video_seconds: round(measured(data.durationSeconds)), skip_rate_pct: null, completion_pct: null,
  };
}

const DAY = 86_400_000;
/** null = YouTube did not answer (no permission yet, or no data for the first three days): unknown, and the post still syncs. */
export async function readYoutubeWatch(videoId: string, zernioAccountId: string, publishedAt: string | null): Promise<WatchFigures | null> {
  const day = (t: number) => new Date(t).toISOString().slice(0, 10);
  const from = Math.max(Date.now() - 89 * DAY, publishedAt ? Date.parse(publishedAt) || 0 : 0);
  const qs = new URLSearchParams({ videoId, accountId: zernioAccountId, fromDate: day(from), toDate: day(Date.now()) });
  try {
    return youtubeWatchFigures(await zernioApi('GET', `/analytics/youtube/daily-views?${qs}`));
  } catch (e) {
    console.warn('[social-metrics] YouTube watch figures not read:', (e as Error).message);
    return null;
  }
}

export function analyticsRow(postId: string, workspaceId: string, a: Raw, watch?: WatchFigures | null, source?: string) {
  const now = new Date().toISOString();
  return {
    post_id: postId, workspace_id: workspaceId, synced_at: now, snapshot_date: now.slice(0, 10),
    impressions: count(a.impressions), reach: count(a.reach), likes: count(a.likes), comments: count(a.comments),
    shares: count(a.shares), saves: count(a.saves), clicks: count(a.clicks), engagement_rate: count(a.engagementRate),
    views: measured(a.views), ...(watch ?? watchFigures(a)),
    metadata: { raw: a, ...(source ? { source } : {}) },
  };
}

/** One post, read and shaped. `platformPostId` is the network's own id, which YouTube asks for. */
export async function readPostAnalytics(post: {
  id: string; workspace_id: string; zernio_post_id: string; platform: string; published_at?: string | null; zernio_account_id?: string | null;
}) {
  const resp = await zernioApi('GET', `/analytics?postId=${encodeURIComponent(post.zernio_post_id)}`);
  const leg = ((resp.platformAnalytics ?? resp.platforms ?? []) as Raw[]).find((p) => p.platform === post.platform);
  const videoId = leg?.platformPostId ?? resp.platformPostId;
  const watch = post.platform === 'youtube' && post.zernio_account_id && typeof videoId === 'string'
    ? await readYoutubeWatch(videoId, post.zernio_account_id, post.published_at ?? null) : null;
  return analyticsRow(post.id, post.workspace_id, (resp.analytics ?? {}) as Raw, watch);
}
