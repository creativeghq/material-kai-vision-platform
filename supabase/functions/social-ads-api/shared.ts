import { HttpError } from '../_shared/api-logger.ts';
import { ZernioV2Error } from '../_shared/zernio-v2.ts';
import type { SocialNetwork } from '../_shared/ads/limit.ts';

export const NETWORK: Record<SocialNetwork, { app: string; manager: string; platform: string }> = {
  meta: { app: 'Facebook', manager: 'Meta Ads Manager', platform: 'metaads' },
  tiktok: { app: 'TikTok', manager: 'TikTok Ads Manager', platform: 'tiktokads' },
};

export interface SocialConnection {
  id: string;
  network: SocialNetwork;
  workspace_id: string;
  status: 'pending_account' | 'active' | 'disconnected';
  zernio_account_id: string;
  ad_account_id: string | null;
  platform_ad_account_id: string | null;
  account_name: string | null;
  currency_code: string | null;
  time_zone: string | null;
  min_daily_budget: number | null;
  page_id: string | null;
  page_name: string | null;
  advertiser_name: string | null;
}
export const columns = 'id, network, workspace_id, status, zernio_account_id, ad_account_id, platform_ad_account_id, account_name, currency_code, time_zone, '
  + 'min_daily_budget, page_id, page_name, advertiser_name';

export interface Ctx { db: any; conn: SocialConnection; userId: string; source: 'ui' | 'agent' }

export async function logChange(ctx: Ctx, row: {
  operation: string; summary: string; target?: string | null; request?: unknown; result?: unknown;
  status: 'applied' | 'failed' | 'unknown'; error?: string | null;
}): Promise<void> {
  const { error } = await ctx.db.from('google_ads_change_log').insert({
    workspace_id: ctx.conn.workspace_id, network: ctx.conn.network, actor_user_id: ctx.userId, source: ctx.source,
    operation: row.operation, summary: row.summary, target: row.target ?? null, request: row.request ?? null,
    result: row.result ?? null, status: row.status, error: row.error ?? null,
  });
  if (error) console.error('[social-ads-api] change log insert failed', row.operation, error.message);
}

/** A refusal is `failed`; no answer, or a server error, is `unknown`: the network may have done it. */
export const refused = (e: unknown): e is ZernioV2Error => e instanceof ZernioV2Error && e.status < 500;

export async function change<T>(ctx: Ctx, c: {
  operation: string; target?: string; summary: string; request?: unknown; run: () => Promise<T>;
}): Promise<T> {
  const base = { operation: c.operation, target: c.target, summary: c.summary, request: c.request };
  try {
    const result = await c.run();
    await logChange(ctx, { ...base, status: 'applied' });
    return result;
  } catch (e) {
    const failed = refused(e);
    await logChange(ctx, { ...base, status: failed ? 'failed' : 'unknown', error: (e as Error).message });
    if (failed) throw e;
    throw new HttpError(502, `${NETWORK[ctx.conn.network].app} did not answer, so it is not known whether the change was applied. Check the campaign before retrying.`);
  }
}
