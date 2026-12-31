/** Hashtag sizes, read on the workspace's own ScrapeCreators key and remembered. A tag with no count is unknown, never guessed. */
import type { DbClient } from '../supabase-client.ts';
import { isWorkspaceEntitled } from '../entitlement.ts';
import { ProviderError, topicPostCount } from './provider.ts';

export interface HashtagCount { tag: string; posts: number | null }
export interface HashtagRead { status: 'measured' | 'not_measured'; counts: HashtagCount[]; limits: { min: number; max: number } | null; note: string }

export const hashtagKey = (tag: string): string => tag.normalize('NFC').replace(/^#/, '').toLowerCase();

/** Biggest first among the tags inside the limits: the ones people use that are not too crowded. */
export function pickMeasuredHashtags(tags: string[], read: HashtagRead, wanted: number): string[] {
  if (read.status !== 'measured' || !read.limits) return tags.slice(0, wanted);
  const { min, max } = read.limits;
  const posts = new Map(read.counts.map((c) => [hashtagKey(c.tag), c.posts]));
  const size = (t: string) => posts.get(hashtagKey(t)) ?? -1;
  return tags.filter((t) => size(t) >= min && size(t) <= max).sort((a, b) => size(b) - size(a)).slice(0, wanted);
}

export async function measureHashtags(db: DbClient, workspaceId: string, platform: string, tags: string[]): Promise<HashtagRead> {
  const none = (note: string): HashtagRead => ({ status: 'not_measured', counts: [], limits: null, note });
  if (!tags.length) return none('');
  if (platform !== 'instagram') return none('Hashtag sizes can only be measured on Instagram, so these tags are not measured.');
  if (!(await isWorkspaceEntitled(db, workspaceId, 'social-research'))) return none('Hashtags are not measured: that needs Social Research and your own ScrapeCreators key (Profile → Keys).');
  const [key, cfg] = await Promise.all([
    db.rpc('social_research_credentials', { p_workspace_id: workspaceId }),
    db.from('social_research_config').select('key, value').in('key', ['hashtag_min_posts', 'hashtag_max_posts', 'hashtag_count_days']),
  ]);
  if (key.error || cfg.error) return none('Hashtags are not measured: the settings could not be read.');
  if (!key.data) return none('Hashtags are not measured: connect your own ScrapeCreators key in Profile → Keys.');
  const set = Object.fromEntries((cfg.data ?? []).map((r: { key: string; value: number }) => [r.key, Number(r.value)]));
  const limits = { min: set.hashtag_min_posts, max: set.hashtag_max_posts };

  const wanted = [...new Set(tags.map(hashtagKey))];
  const since = new Date(Date.now() - set.hashtag_count_days * 86_400_000).toISOString();
  const { data: known } = await db.from('social_hashtag_counts').select('tag, post_count')
    .eq('workspace_id', workspaceId).eq('platform', platform).in('tag', wanted).gte('checked_at', since);
  const counts = new Map<string, number | null>((known ?? []).map((r: { tag: string; post_count: number | null }) => [r.tag, r.post_count]));
  const reads = await Promise.allSettled(wanted.filter((t) => !counts.has(t)).map(async (tag) => ({ tag, posts: await topicPostCount(key.data as string, tag) })));
  const fresh = reads.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
  const failed = reads.find((r): r is PromiseRejectedResult => r.status === 'rejected');
  for (const f of fresh) counts.set(f.tag, f.posts);
  if (fresh.length) {
    const { error } = await db.from('social_hashtag_counts').upsert(
      fresh.map((f) => ({ workspace_id: workspaceId, platform, tag: f.tag, post_count: f.posts, checked_at: new Date().toISOString() })),
      { onConflict: 'workspace_id,platform,tag' },
    );
    if (error) console.error('[hashtags] counts not stored:', error.message);
  }
  if (!counts.size) {
    return none(`Hashtags are not measured: ${failed?.reason instanceof ProviderError ? failed.reason.message : 'the count could not be read.'}`);
  }
  return {
    status: 'measured', limits, counts: wanted.map((tag) => ({ tag, posts: counts.get(tag) ?? null })),
    note: `Only tags with ${limits.min.toLocaleString('en')} to ${limits.max.toLocaleString('en')} posts on Instagram are kept; the rest are left out.`,
  };
}
