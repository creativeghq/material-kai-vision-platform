/** Background Agent: Social Analytics Sync */

import type { AgentRunner, AgentRunContext, AgentRunResult } from '../../../agents/types.ts';
import { zernioKey, ensureZernioSecrets } from '../../../zernio.ts';
import { readPostAnalytics } from '../../../social-metrics.ts';

export class SocialAnalyticsSyncAgent implements AgentRunner {
  readonly agentType    = 'social-analytics-sync';
  readonly name         = 'Social Analytics Sync';
  readonly description  = 'Syncs post performance metrics from Zernio every 2 hours';
  readonly defaultTools = [];
  readonly defaultModel = 'claude-haiku-5-5';

  async run(ctx: AgentRunContext): Promise<AgentRunResult> {
    const { supabase, agentConfig, input, log, heartbeat } = ctx;

    // env → platform_secrets. Every Zernio fetch below swallows its error and returns null,
    // so an unresolved key reads as "synced 0" forever instead of as a failure.
    await ensureZernioSecrets(supabase);
    if (!zernioKey()) {
      await log('error', 'Zernio is not configured (ZERNIO_API_KEY) — nothing to sync');
      throw new Error('Zernio is not configured (ZERNIO_API_KEY)');
    }

    const cfg = { ...agentConfig.config, ...input } as Record<string, unknown>;
    const batchSize      = Math.min(Number(cfg.batch_size       ?? 20), 50);
    const minAgeHours    = Number(cfg.min_age_hours    ?? 1);
    const staleAfterHours = Number(cfg.stale_after_hours ?? 2);

    await log('info', 'Starting social analytics sync', { batchSize, minAgeHours, staleAfterHours });

    // Find published posts with a Zernio ID that haven't been synced recently
    const staleThreshold = new Date(Date.now() - staleAfterHours * 3600000).toISOString();
    const minPublishedAt = new Date(Date.now() - minAgeHours * 3600000).toISOString();

    const { data: posts, error: fetchErr } = await supabase
      .from('social_posts')
      .select('id, zernio_post_id, workspace_id, platform, published_at, metadata, social_accounts(zernio_account_id)')
      .eq('status', 'published')
      .not('zernio_post_id', 'is', null)
      .lte('published_at', minPublishedAt) // at least N hours old
      // NB: the JSON key must NOT be single-quoted here — `metadata->>'last_analytics_sync'` makes
      // PostgREST treat the quoted token as a literal key that never exists, so `.is.null` matched
      // EVERY published post and the stale-after gate was inert (re-pulling the whole set each tick).
      .or(`metadata->>last_analytics_sync.is.null,metadata->>last_analytics_sync.lte.${staleThreshold}`)
      .order('published_at', { ascending: true })
      .limit(batchSize);

    if (fetchErr) {
      await log('error', 'Failed to fetch posts', { error: fetchErr.message });
      return { success: false, output: { error: fetchErr.message }, inputTokens: 0, outputTokens: 0, creditsDebited: 0 };
    }

    if (!posts?.length) {
      await log('info', 'No posts need analytics sync');
      return { success: true, output: { synced: 0, message: 'No posts to sync' }, inputTokens: 0, outputTokens: 0, creditsDebited: 0 };
    }

    await log('info', `Found ${posts.length} posts to sync`);

    let synced = 0;
    let failed = 0;

    for (const post of posts) {
      await heartbeat();

      if (!post.zernio_post_id) continue;

      let row: Awaited<ReturnType<typeof readPostAnalytics>>;
      try {
        row = await readPostAnalytics({ ...post, zernio_account_id: (post as any).social_accounts?.zernio_account_id ?? null });
      } catch (e) {
        await log('warn', `Failed to fetch analytics for post ${post.id}`, { error: (e as Error).message });
        failed++;
        continue;
      }

      const { error: upsertErr } = await supabase
        .from('social_post_analytics')
        .upsert(row, { onConflict: 'post_id,snapshot_date' });

      if (upsertErr) {
        await log('warn', `Failed to upsert analytics for post ${post.id}`, { error: upsertErr.message });
        failed++;
        continue;
      }

      // MERGE last_analytics_sync into metadata — a bare `{ last_analytics_sync }` replaces the whole
      // jsonb and would destroy the partial/failed diagnostic state the webhook + publish handler write.
      await supabase
        .from('social_posts')
        .update({ metadata: { ...((post as any).metadata ?? {}), last_analytics_sync: new Date().toISOString() } })
        .eq('id', post.id);

      synced++;
    }

    await log('info', `Analytics sync complete`, { synced, failed, total: posts.length });

    return {
      success: true,
      output: { synced, failed, total: posts.length },
      inputTokens: 0,
      outputTokens: 0,
      creditsDebited: 0,
    };
  }
}
