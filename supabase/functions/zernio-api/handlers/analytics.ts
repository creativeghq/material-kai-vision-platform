/**
 * Zernio Analytics handler
 *
 * Fetches analytics data from Zernio and syncs to local DB.
 *
 * Actions:
 *   get_post_analytics    → sync metrics for specific posts → social_post_analytics
 *   get_account_insights  → sync account-level insights → social_account_insights
 *   get_best_time         → best posting times for an account/platform
 */

import { createClient } from '@supabase/supabase-js';
import { jsonResponse } from '../../_shared/http.ts';
import { corsHeaders } from '../../_shared/cors.ts';
import { authenticate, userHasWorkspaceCapability } from '../../_shared/auth.ts';
import { assertEntitled, isWorkspaceEntitled } from '../../_shared/entitlement.ts';
import { keyWorkspaceFence } from '../../_shared/request-context.ts';
import { roleHasCapability } from '../../_shared/roleCapabilities.generated.ts';
import { zernioApi, ensureZernioSecrets, resolveWorkspaceProfile } from '../zernio.ts';

const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';


export async function handleZernioAnalytics(req: Request, body: any): Promise<Response> {
  const supabase = createClient(supabaseUrl, supabaseServiceKey);
  // env → platform_secrets, before any zernioApi() read.
  await ensureZernioSecrets(supabase);
  const auth = await authenticate(req);
  if (!auth.user) return jsonResponse({ success: false, error: 'Unauthorized' }, 401);

  const { action, workspace_id, social_account_id, post_ids, platform } = body;

  // Every workspace this caller may run (paid) social analytics in: marketing.seo held there AND the
  // module owned, intersected with a kai_ key's fence. By-id lookups below are bound to this set.
  const isSecretCaller = auth.level === 'secret';
  let callerWorkspaceIds: string[] = [];
  if (!isSecretCaller && auth.userId) {
    const { data: mems } = await supabase
      .from('workspace_members')
      .select('workspace_id, role')
      .eq('user_id', auth.userId)
      .eq('status', 'active');
    const fence = keyWorkspaceFence();
    const capable = ((mems ?? []) as { workspace_id: string; role: string }[])
      .filter((m) => m.workspace_id && roleHasCapability(m.role, 'marketing.seo') && (!fence || m.workspace_id === fence))
      .map((m) => m.workspace_id);
    for (const id of capable) {
      if (await isWorkspaceEntitled(supabase, id, 'social-media')) callerWorkspaceIds.push(id);
    }
  }

  if (workspace_id && !isSecretCaller && !callerWorkspaceIds.includes(workspace_id)) {
    const ent = await assertEntitled(supabase, workspace_id, 'social-media');
    if (!ent.ok && (await userHasWorkspaceCapability(supabase, auth.userId!, workspace_id, 'marketing.seo'))) return ent.response;
    return jsonResponse({ success: false, error: 'Not found' }, 404);
  }

  // ── DERIVED ANALYTICS (pass-through) ───────────────────────────────────────
  if (
    action === 'get_daily_metrics' || action === 'get_content_decay'
    || action === 'get_posting_frequency' || action === 'get_follower_stats'
  ) {
    if (!workspace_id) return jsonResponse({ success: false, error: 'workspace_id required' }, 400);

    const profileId = await resolveWorkspaceProfile(supabase, workspace_id);
    const qs = new URLSearchParams({ profileId });

    // Narrow to ONE account when the caller is asking about one. All four endpoints accept an
    // account filter, and without it a per-account view charts the whole workspace while its
    // heading names a single account — a wrong number that looks entirely plausible.
    //
    // The id comes from the CLIENT, so it is resolved through social_accounts and bound to the
    // caller's workspaces first; passing a body-supplied Zernio id straight upstream would let
    // any tenant read another's analytics off the shared operator account.
    if (social_account_id) {
      const { data: acct } = await supabase
        .from('social_accounts')
        .select('zernio_account_id, workspace_id')
        .eq('id', social_account_id)
        .maybeSingle();
      if (!acct || (!isSecretCaller && !callerWorkspaceIds.includes(acct.workspace_id))) {
        return jsonResponse({ success: false, error: 'No such account' }, 404);
      }
      // follower-stats takes a comma-separated `accountIds`; the other three take `accountId`.
      if (action === 'get_follower_stats') qs.set('accountIds', acct.zernio_account_id);
      else qs.set('accountId', acct.zernio_account_id);
    }

    const path = action === 'get_daily_metrics' ? '/analytics/daily-metrics'
      : action === 'get_content_decay' ? '/analytics/content-decay'
        : action === 'get_posting_frequency' ? '/analytics/posting-frequency'
          : '/accounts/follower-stats';

    // `platform` and `source` exist on the three /analytics/* endpoints and NOT on
    // follower-stats, whose parameters are accountIds / profileId / fromDate / toDate /
    // granularity. Sending them there is at best ignored and at worst a 400, and either way it
    // is us describing a filter the endpoint never applied.
    if (action !== 'get_follower_stats') {
      if (body.platform) qs.set('platform', body.platform);
      if (body.source) qs.set('source', body.source);
    }
    if (body.from_date) qs.set('fromDate', body.from_date);
    if (body.to_date) qs.set('toDate', body.to_date);
    if (action === 'get_follower_stats' && body.granularity) qs.set('granularity', body.granularity);

    try {
      const data = await zernioApi('GET', `${path}?${qs.toString()}`);
      return jsonResponse({ success: true, ...data });
    } catch (err) {
      const status = (err as { status?: number })?.status;
      if (status === 402 || status === 403) {
        return jsonResponse({
          success: false,
          code: 'analytics_addon_required',
          error: 'This needs the Zernio Analytics add-on, which the platform account does not currently have.',
        }, 402);
      }
      throw err;
    }
  }

  // ── LINKEDIN PERSONAL AGGREGATE ────────────────────────────────────────────
  if (action === 'get_linkedin_aggregate') {
    if (!social_account_id) return jsonResponse({ success: false, error: 'social_account_id required' }, 400);

    const { data: acct } = await supabase
      .from('social_accounts')
      .select('id, workspace_id, zernio_account_id, platform, metadata')
      .eq('id', social_account_id)
      .maybeSingle();

    // 404 on a foreign account, never 403 — the two answers must be indistinguishable.
    if (!acct || (!isSecretCaller && !callerWorkspaceIds.includes(acct.workspace_id))) {
      return jsonResponse({ success: false, error: 'No such account' }, 404);
    }
    if (acct.platform !== 'linkedin') {
      return jsonResponse({ success: false, error: 'This endpoint is LinkedIn-only' }, 400);
    }
    // Zernio answers 400 `personal_account_not_supported` the other way round; keep the two
    // account types on their own endpoints rather than discovering it from an upstream error.
    if ((acct.metadata as { accountType?: string } | null)?.accountType !== 'personal') {
      return jsonResponse({
        success: false,
        code: 'organization_account',
        error: 'This is an organization page — its analytics come from the per-post endpoints, which do work for pages.',
      }, 400);
    }

    const qs = new URLSearchParams({ aggregation: body.aggregation === 'DAILY' ? 'DAILY' : 'TOTAL' });
    if (body.from_date) qs.set('startDate', body.from_date);
    if (body.to_date) qs.set('endDate', body.to_date);

    try {
      const data = await zernioApi(
        'GET',
        `/accounts/${encodeURIComponent(acct.zernio_account_id)}/linkedin-aggregate-analytics?${qs.toString()}`,
      );
      return jsonResponse({ success: true, ...data });
    } catch (err) {
      const status = (err as { status?: number })?.status;
      const bodyText = (err as { bodyText?: string })?.bodyText ?? '';
      if (status === 403 && bodyText.includes('missing_scope')) {
        return jsonResponse({
          success: false,
          code: 'missing_scope',
          required_scope: 'r_member_postAnalytics',
          error: 'This LinkedIn connection was authorised without permission to read post analytics. '
            + 'Disconnect and reconnect the account, accepting the analytics permission, and the '
            + 'figures start arriving — nothing can read them until then.',
        }, 403);
      }
      if (status === 402) {
        return jsonResponse({
          success: false,
          code: 'analytics_addon_required',
          error: 'This needs the Zernio Analytics add-on, which the platform account does not currently have.',
        }, 402);
      }
      throw err;
    }
  }

  // ── ACCOUNT-LEVEL METRICS, ANY PLATFORM ────────────────────────────────────
  if (action === 'get_account_metrics') {
    if (!social_account_id) return jsonResponse({ success: false, error: 'social_account_id required' }, 400);

    const { data: acct } = await supabase
      .from('social_accounts')
      .select('id, workspace_id, zernio_account_id, platform, metadata')
      .eq('id', social_account_id)
      .maybeSingle();

    if (!acct || (!isSecretCaller && !callerWorkspaceIds.includes(acct.workspace_id))) {
      return jsonResponse({ success: false, error: 'No such account' }, 404);
    }

    const accountType = (acct.metadata as { accountType?: string } | null)?.accountType ?? null;
    const zid = encodeURIComponent(acct.zernio_account_id);
    // A window is passed ONLY when the caller supplied one. Defaulting it here would mean
    // stamping a date in the edge runtime, whose clock is UTC — the operator's calendar day is
    // 2-3 hours ahead, so "today" is yesterday for part of every evening. Zernio's own default
    // (last 30 days) is both correct and the platform's stated behaviour.
    const win = [
      body.from_date ? `&since=${encodeURIComponent(body.from_date)}` : '',
      body.to_date ? `&until=${encodeURIComponent(body.to_date)}` : '',
    ].join('');

    // Which endpoint answers for this account. `null` means the platform has no account-level
    // endpoint — a fact to report, not an error to throw.
    let path: string | null = null;
    if (acct.platform === 'instagram') {
      path = `/analytics/instagram/account-insights?accountId=${zid}${win}`;
    } else if (acct.platform === 'facebook') {
      path = `/analytics/facebook/page-insights?accountId=${zid}${win}`;
    } else if (acct.platform === 'linkedin' && accountType !== 'personal') {
      path = `/analytics/linkedin/org-aggregate-analytics?accountId=${zid}${win}`;
    } else if (acct.platform === 'linkedin') {
      path = `/accounts/${zid}/linkedin-aggregate-analytics?aggregation=TOTAL`;
    }

    if (!path) {
      return jsonResponse({
        success: true,
        platform: acct.platform,
        account_type: accountType,
        metrics: {},
        unavailable: [],
        code: 'no_account_endpoint',
        message: `${acct.platform} publishes no account-level analytics endpoint — its figures come from individual posts.`,
      });
    }

    try {
      const data = await zernioApi('GET', path);

      // LinkedIn personal: flat `analytics`. Everything else: `metrics` + `unavailableMetrics`.
      if (acct.platform === 'linkedin' && accountType === 'personal') {
        const a = (data?.analytics ?? {}) as Record<string, number>;
        const metrics: Record<string, { total: number }> = {};
        for (const [k, v] of Object.entries(a)) {
          if (typeof v === 'number') metrics[k] = { total: v };
        }
        return jsonResponse({
          success: true, platform: acct.platform, account_type: accountType,
          metrics, unavailable: [], last_updated: data?.lastUpdated ?? null,
        });
      }

      const raw = (data?.metrics ?? {}) as Record<string, Record<string, unknown>>;
      const metrics: Record<string, { total: number; unit?: string; currency?: string | null }> = {};
      for (const [k, v] of Object.entries(raw)) {
        if (typeof v?.total === 'number') {
          metrics[k] = {
            total: v.total as number,
            ...(v.unit ? { unit: v.unit as string } : {}),
            ...(v.currency !== undefined ? { currency: v.currency as string | null } : {}),
          };
        }
      }
      return jsonResponse({
        success: true,
        platform: acct.platform,
        account_type: accountType,
        metrics,
        // Carried through by NAME. The client renders these as "not available", which is a
        // different row from a zero and must never collapse into one.
        unavailable: ((data?.unavailableMetrics ?? []) as Array<Record<string, unknown>>)
          .map((u) => String(u?.metric ?? u?.name ?? '')).filter(Boolean),
        date_range: data?.dateRange ?? null,
      });
    } catch (err) {
      const status = (err as { status?: number })?.status;
      const bodyText = (err as { bodyText?: string })?.bodyText ?? '';
      // 412 is the org endpoint's "connected before these scopes existed" reauth hint; 403
      // missing_scope is the member endpoint's. Both mean reconnect, neither means zero.
      if (status === 412 || (status === 403 && bodyText.includes('missing_scope'))) {
        return jsonResponse({
          success: false,
          code: 'missing_scope',
          error: 'This connection was authorised before it could read analytics. Disconnect and '
            + 'reconnect the account, accepting the analytics permissions — nothing can read the '
            + 'figures until then.',
        }, 403);
      }
      if (status === 402) {
        return jsonResponse({
          success: false,
          code: 'analytics_addon_required',
          error: 'This needs the Zernio Analytics add-on, which the platform account does not currently have.',
        }, 402);
      }
      throw err;
    }
  }

  // ── LINKEDIN COMPANY PAGES ON AN EXISTING CONNECTION ───────────────────────
  if (action === 'get_linkedin_organizations') {
    if (!social_account_id) return jsonResponse({ success: false, error: 'social_account_id required' }, 400);

    const { data: acct } = await supabase
      .from('social_accounts')
      .select('id, workspace_id, zernio_account_id, platform')
      .eq('id', social_account_id)
      .maybeSingle();

    if (!acct || (!isSecretCaller && !callerWorkspaceIds.includes(acct.workspace_id))) {
      return jsonResponse({ success: false, error: 'No such account' }, 404);
    }
    if (acct.platform !== 'linkedin') {
      return jsonResponse({ success: false, error: 'This endpoint is LinkedIn-only' }, 400);
    }

    const data = await zernioApi(
      'GET',
      `/accounts/${encodeURIComponent(acct.zernio_account_id)}/linkedin-organizations`,
    );
    return jsonResponse({ success: true, organizations: data?.organizations ?? [] });
  }

  // One post's day-by-day accumulation. The post id comes from the CLIENT, so it is checked
  // against the caller's workspaces first — otherwise any tenant could read the engagement
  // history of any post on the shared operator account by passing its id.
  if (action === 'get_post_timeline') {
    const postId = body.post_id;
    if (!postId) return jsonResponse({ success: false, error: 'post_id required' }, 400);

    const { data: post } = await supabase
      .from('social_posts')
      .select('id, workspace_id, zernio_post_id')
      .eq('id', postId)
      .maybeSingle();

    // 404 rather than 403 on a foreign post: the two answers must be indistinguishable.
    if (!post || (!isSecretCaller && !callerWorkspaceIds.includes(post.workspace_id))) {
      return jsonResponse({ success: false, error: 'No such post' }, 404);
    }
    if (!post.zernio_post_id) {
      return jsonResponse({ success: true, timeline: [], message: 'This post was never published through Zernio, so it has no timeline.' });
    }

    try {
      const data = await zernioApi('GET', `/analytics/post-timeline?postId=${encodeURIComponent(post.zernio_post_id)}`);
      return jsonResponse({ success: true, ...data });
    } catch (err) {
      const status = (err as { status?: number })?.status;
      if (status === 402 || status === 403) {
        return jsonResponse({
          success: false,
          code: 'analytics_addon_required',
          error: 'This needs the Zernio Analytics add-on, which the platform account does not currently have.',
        }, 402);
      }
      throw err;
    }
  }

  // ── IMPORT EXTERNAL POSTS ──────────────────────────────────────────────────
  if (action === 'import_external_posts') {
    if (!workspace_id) return jsonResponse({ success: false, error: 'workspace_id required' }, 400);

    const postUrls: string[] = Array.isArray(body.post_urls)
      ? body.post_urls.map((u: unknown) => String(u ?? '').trim()).filter(Boolean).slice(0, 25)
      : [];

    const { data: accounts } = await supabase
      .from('social_accounts')
      .select('id, zernio_account_id, platform, user_id, handle, metadata')
      .eq('workspace_id', workspace_id)
      .eq('is_active', true);

    if (!accounts?.length) {
      return jsonResponse({ success: true, imported: 0, accounts: 0, message: 'No connected accounts to import from' });
    }

    let imported = 0;
    let withMetrics = 0;
    const errors: string[] = [];
    // Reasons an account contributed nothing. A zero with no explanation is the defect this
    // whole block exists to remove, so "nothing came back" always arrives with a why.
    const notes: Array<{ account_id: string; platform: string; handle: string | null; code: string; message: string }> = [];
    const allProbes: Array<Record<string, unknown>> = [];

    for (const acct of accounts as Array<{
      id: string; zernio_account_id: string; platform: string; user_id: string;
      handle: string | null; metadata: Record<string, unknown> | null;
    }>) {
      if (!acct.zernio_account_id) continue;
      // The connect flow records this; Zernio uses the same word.
      const isPersonalLinkedIn = acct.platform === 'linkedin'
        && (acct.metadata as { accountType?: string } | null)?.accountType === 'personal';
      try {
        // 1. Make Zernio go and fetch. Analytics ride along on the posts it returns.
        //
        // A locator makes this a single-post import; without one it is a listing sweep. Only the
        // sweep is unavailable on a personal LinkedIn profile, so URLs are honoured either way.
        const freshPosts: Array<Record<string, any>> = [];
        // What Zernio actually said, per URL. An import that finds nothing is the expected
        // outcome often enough (wrong account, someone else's post) that "nothing happened" has
        // to carry the upstream's own answer — otherwise the only way to tell a rejected URL
        // from a broken integration is to redeploy with a console.log, which is how this whole
        // surface was debugged the first time.
        const probes: Array<Record<string, unknown>> = [];
        if (postUrls.length) {
          for (const url of postUrls) {
            const raw = await zernioApi('POST', '/posts/sync-external', {
              accountId: acct.zernio_account_id,
              url,
            });
            // Zernio is inconsistent about wrapping: the inbox and media endpoints answer under
            // `data`, the documented shape for this one is top-level. Accept both rather than
            // discard a real post because it arrived one level down.
            const one = (raw?.data ?? raw) as Record<string, any> | undefined;
            const post = (one?.post ?? one?.externalPost ?? null) as Record<string, any> | null;
            const probe = {
              url,
              response_keys: Object.keys(one ?? {}),
              found: one?.found ?? null,
              has_post: Boolean(post),
              posts_found: one?.synced?.postsFound ?? null,
              posts_synced: one?.synced?.postsSynced ?? null,
              // True when Zernio did NOT go to the platform: already stored, or inside its ~15s
              // per-account debounce. Retrying immediately then cannot change the answer.
              skipped: one?.synced?.skipped ?? null,
              post_key: post ? String(post._id ?? post.platformPostId ?? post.platformPostUrl ?? '') : null,
            };
            probes.push(probe);
            allProbes.push({ account_id: acct.id, ...probe });
            console.log('[zernio-import] sync-external', JSON.stringify({ account: acct.id, ...probe }));
            if (post) freshPosts.push(post);
          }
        } else if (isPersonalLinkedIn) {
          notes.push({
            account_id: acct.id,
            platform: acct.platform,
            handle: acct.handle,
            code: 'linkedin_personal_needs_url',
            message: 'LinkedIn does not let anyone list a personal profile’s posts, so there is '
              + 'nothing to sweep. Paste a post’s URL to import it — any age, including posts '
              + 'published before this account was connected, with their full engagement figures.',
          });
        } else {
          const sweep = await zernioApi('POST', '/posts/sync-external', { accountId: acct.zernio_account_id });
          for (const p of ((sweep?.posts ?? []) as Array<Record<string, any>>)) freshPosts.push(p);
        }

        // 2. Read back everything Zernio now holds for this account, which is a superset of what
        //    the sync just returned (it answers with recent posts; the store keeps ~12 months).
        const qs = new URLSearchParams({
          source: 'external',
          accountId: acct.zernio_account_id,
          status: 'published',
          limit: '100',
          sortBy: 'created-desc',
        });
        const pageRaw = await zernioApi('GET', `/posts?${qs.toString()}`);
        const page = (pageRaw?.data ?? pageRaw) as Record<string, any> | undefined;
        console.log('[zernio-import] list', JSON.stringify({
          account: acct.id,
          platform: acct.platform,
          stored_external_posts: (page?.posts ?? []).length,
          fresh_from_sync: freshPosts.length,
        }));

        // Merge, preferring the freshly-synced copy: it is the one carrying analytics.
        const postKey = (p: Record<string, any>) =>
          String(p?._id ?? p?.platformPostId ?? p?.platformPostUrl ?? '');

        const merged = new Map<string, Record<string, any>>();
        for (const post of ((page?.posts ?? []) as Array<Record<string, any>>)) {
          const id = postKey(post);
          if (id) merged.set(id, post);
        }
        for (const post of freshPosts) {
          const id = postKey(post);
          if (id) merged.set(id, { ...(merged.get(id) ?? {}), ...post });
        }

        // Guarded only on "this account already said why". An earlier `!isPersonalLinkedIn` here
        // was wrong: a personal LinkedIn account given URLs takes the by-URL path like any other,
        // and a URL that matches nothing has to say so — it went out silent, which is the exact
        // defect this block exists to prevent.
        if (!merged.size && !notes.some((n) => n.account_id === acct.id)) {
          // A URL Zernio answered without going to the platform is a different problem from one
          // it looked up and rejected, and only the first is worth retrying differently.
          const debounced = probes.some((p) => p.skipped === true);
          notes.push({
            account_id: acct.id,
            platform: acct.platform,
            handle: acct.handle,
            code: 'no_external_posts',
            message: !postUrls.length
              ? 'The platform reported no posts published outside this app for this account.'
              : debounced
                ? 'Zernio answered from its cache without asking the platform (it only checks each '
                  + 'account once every ~15 seconds). Wait a moment and try that URL again.'
                : 'LinkedIn did not return that post for this account. It has to be a post you '
                  + 'authored on the connected profile — a reshare of someone else’s post, or a '
                  + 'post from a company page, is not one LinkedIn will hand back here.',
          });
        }

        for (const post of merged.values()) {
          const zernioPostId = postKey(post);
          if (!zernioPostId) continue;

          // `platforms[]` carries the per-network result; take the entry for THIS account so a
          // cross-posted item is attributed to the account it actually went out on.
          const leg = (post.platforms ?? []).find(
            (pl: Record<string, any>) => pl.accountId === acct.zernio_account_id,
          ) ?? {};

          const { data: saved, error } = await supabase
            .from('social_posts')
            .upsert({
              workspace_id,
              // NOT NULL, and the honest answer is whoever authorised the account: an imported
              // post has no author on our side, and stamping the syncing admin would credit them
              // with somebody else's posting history.
              user_id: acct.user_id,
              social_account_id: acct.id,
              platform: leg.platform ?? post.platform ?? acct.platform,
              caption: post.content ?? post.title ?? null,
              status: 'published',
              zernio_post_id: zernioPostId,
              published_at: post.publishedAt ?? post.scheduledFor ?? post.createdAt ?? null,
              metadata: {
                source: 'external',
                platform_post_url: post.platformPostUrl ?? leg.platformPostUrl ?? null,
                imported_at: new Date().toISOString(),
              },
            }, { onConflict: 'workspace_id,zernio_post_id' })
            .select('id')
            .single();

          if (error) {
            errors.push(`${acct.platform} ${zernioPostId}: ${error.message}`);
            continue;
          }
          imported++;

          // Engagement, when the sync supplied it. Same upsert-on-post_id shape the normal
          // analytics pass uses, so the two cannot produce two rows for one post.
          const a = post.analytics as Record<string, number> | undefined;
          if (a && saved?.id) {
            const { error: mErr } = await supabase.from('social_post_analytics').upsert({
              post_id: saved.id,
              workspace_id,
              synced_at: new Date().toISOString(),
              snapshot_date: new Date().toISOString().slice(0, 10),
              impressions: a.impressions ?? null,
              reach: a.reach ?? null,
              likes: a.likes ?? null,
              comments: a.comments ?? null,
              shares: a.shares ?? null,
              saves: a.saves ?? null,
              clicks: a.clicks ?? null,
              engagement_rate: a.engagementRate ?? null,
              // `views` has no column and is not the same thing as impressions — keep it rather
              // than folding it into a field that means something else.
              metadata: { raw: a, source: 'external_sync' },
            }, { onConflict: 'post_id,snapshot_date' });
            if (mErr) errors.push(`${acct.platform} ${zernioPostId} metrics: ${mErr.message}`);
            else withMetrics++;
          }
        }
      } catch (err) {
        // One account failing must not abandon the others — a LinkedIn token expiring should not
        // cost you the Instagram history in the same sweep.
        errors.push(`${acct.platform}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    return jsonResponse({
      success: true,
      imported,
      with_metrics: withMetrics,
      accounts: accounts.length,
      errors: errors.length ? errors : undefined,
      // Always present when an account contributed nothing. The caller RENDERS this: an import
      // that returns 0 and says nothing is indistinguishable from one that worked.
      notes: notes.length ? notes : undefined,
      // What each submitted URL got back, shape only — no secrets, no post bodies. Returned so a
      // failing import can be diagnosed from its own response instead of a redeploy.
      probes: allProbes.length ? allProbes : undefined,
    });
  }

  // ── GET BEST TIME ──────────────────────────────────────────────────────────
  if (action === 'get_best_time') {
    if (!platform && !social_account_id) {
      return jsonResponse({ success: false, error: 'platform or social_account_id required' }, 400);
    }

    try {
      let zernioAccountId: string | null = null;

      if (social_account_id) {
        const { data: acct } = await supabase
          .from('social_accounts')
          .select('zernio_account_id, workspace_id')
          .eq('id', social_account_id)
          .single();
        // Bind a by-id account lookup to the caller's workspaces.
        if (acct && !isSecretCaller && !callerWorkspaceIds.includes(acct.workspace_id)) {
          return jsonResponse({ success: false, error: 'Not authorized for this account' }, 403);
        }
        zernioAccountId = acct?.zernio_account_id ?? null;
      } else if (platform && workspace_id) {
        const { data: account } = await supabase
          .from('social_accounts')
          .select('zernio_account_id')
          .eq('workspace_id', workspace_id)
          .eq('platform', platform)
          .eq('is_active', true)
          .limit(1)
          .single();
        zernioAccountId = account?.zernio_account_id ?? null;
      }

      if (!zernioAccountId) {
        return jsonResponse({ success: false, error: 'No connected account found for this platform' }, 404);
      }

      // Zernio: GET /v1/analytics/best-time?accountId= → { slots: [{day_of_week,hour,avg_engagement,post_count}] }
      const result = await zernioApi('GET', `/analytics/best-time?accountId=${encodeURIComponent(zernioAccountId)}`);

      return jsonResponse({ success: true, best_times: result.slots ?? result, platform });

    } catch (err) {
      console.error('[zernio-analytics] get_best_time error:', err);
      return jsonResponse({ success: false, error: String(err) }, 500);
    }
  }

  // ── GET POST ANALYTICS ─────────────────────────────────────────────────────
  if (action === 'get_post_analytics') {
    if (!post_ids?.length && !workspace_id) {
      return jsonResponse({ success: false, error: 'post_ids or workspace_id required' }, 400);
    }

    try {
      // Every eligible post is read (paged), then the least-recently-synced POST_REFRESH_CAP are refreshed.
      const POST_REFRESH_CAP = 50;
      const PAGE = 1000;
      type PostRef = { id: string; zernio_post_id: string; platform: string; social_account_id: string; workspace_id: string };
      let eligible: PostRef[] = [];
      for (let from = 0; ; from += PAGE) {
        let q = supabase
          .from('social_posts')
          .select('id, zernio_post_id, platform, social_account_id, workspace_id')
          .eq('status', 'published')
          .not('zernio_post_id', 'is', null);
        q = post_ids?.length ? q.in('id', post_ids) : q.eq('workspace_id', workspace_id);
        const { data: page, error: pageErr } = await q.order('id').range(from, from + PAGE - 1);
        if (pageErr) throw pageErr;
        eligible.push(...((page ?? []) as PostRef[]));
        if ((page ?? []).length < PAGE) break;
      }
      // A by-id post lookup must not expose posts from another tenant.
      if (eligible.length && !isSecretCaller) {
        eligible = eligible.filter((p) => callerWorkspaceIds.includes(p.workspace_id));
      }
      if (!eligible.length) return jsonResponse({ success: true, synced: 0, eligible: 0, message: 'No published posts with Zernio IDs found' });

      const lastSynced = new Map<string, string>();
      for (let i = 0; i < eligible.length; i += 200) {
        const ids = eligible.slice(i, i + 200).map((p) => p.id);
        const { data: snaps, error: snapErr } = await supabase
          .from('social_post_analytics').select('post_id, synced_at').in('post_id', ids);
        if (snapErr) throw snapErr;
        for (const r of (snaps ?? []) as { post_id: string; synced_at: string | null }[]) {
          const prev = lastSynced.get(r.post_id);
          if (r.synced_at && (!prev || r.synced_at > prev)) lastSynced.set(r.post_id, r.synced_at);
        }
      }
      const posts = [...eligible]
        .sort((a, b) => (lastSynced.get(a.id) ?? '').localeCompare(lastSynced.get(b.id) ?? ''))
        .slice(0, POST_REFRESH_CAP);

      let synced = 0;
      const errors: string[] = [];

      for (const post of posts) {
        try {
          // Zernio: GET /v1/analytics?postId= → AnalyticsSinglePostResponse { analytics: {...} }
          const resp = await zernioApi('GET', `/analytics?postId=${encodeURIComponent(post.zernio_post_id)}`);
          const a = (resp.analytics ?? {}) as {
            impressions?: number; reach?: number; likes?: number; comments?: number;
            shares?: number; saves?: number; clicks?: number; views?: number; engagementRate?: number;
          };

          // `synced++` below counts this as done, so a discarded result meant the caller was
          // told analytics synced when nothing landed. The per-account catch logs it (#347).
          const { error: metricsErr } = await supabase.from('social_post_analytics').upsert({
            post_id: post.id,
            workspace_id: post.workspace_id,
            synced_at: new Date().toISOString(),
            snapshot_date: new Date().toISOString().slice(0, 10),
            impressions: a.impressions ?? null,
            reach: a.reach ?? null,
            likes: a.likes ?? null,
            comments: a.comments ?? null,
            shares: a.shares ?? null,
            saves: a.saves ?? null,
            clicks: a.clicks ?? null,
            engagement_rate: a.engagementRate ?? null,
            metadata: { raw: a },
          }, { onConflict: 'post_id,snapshot_date' });
          if (metricsErr) throw metricsErr;

          synced++;
        } catch (postErr) {
          errors.push(`Post ${post.id}: ${String(postErr)}`);
        }
      }

      return jsonResponse({
        success: true, synced, attempted: posts.length, eligible: eligible.length,
        remaining: Math.max(eligible.length - posts.length, 0),
        errors: errors.length ? errors : undefined,
      });

    } catch (err) {
      console.error('[zernio-analytics] get_post_analytics error:', err);
      return jsonResponse({ success: false, error: String(err) }, 500);
    }
  }

  // ── GET ACCOUNT INSIGHTS ───────────────────────────────────────────────────
  if (action === 'get_account_insights') {
    if (!social_account_id && !workspace_id) {
      return jsonResponse({ success: false, error: 'social_account_id or workspace_id required' }, 400);
    }

    try {
      let accountsQuery = supabase
        .from('social_accounts')
        .select('id, zernio_account_id, platform, workspace_id')
        .eq('is_active', true);

      if (social_account_id) {
        accountsQuery = accountsQuery.eq('id', social_account_id);
      } else if (workspace_id) {
        accountsQuery = accountsQuery.eq('workspace_id', workspace_id);
      }

      let { data: accounts } = await accountsQuery;
      // A by-id account lookup must not expose another tenant's insights.
      if (accounts?.length && !isSecretCaller) {
        accounts = accounts.filter((a: { workspace_id: string }) => callerWorkspaceIds.includes(a.workspace_id));
      }
      if (!accounts?.length) return jsonResponse({ success: true, synced: 0, message: 'No active accounts found' });

      let synced = 0;
      const today = new Date().toISOString().split('T')[0];

      for (const acct of accounts) {
        try {
          // Zernio: GET /v1/accounts/follower-stats?accountIds= → { accounts: [AccountWithFollowerStats] }
          const resp = await zernioApi(
            'GET',
            `/accounts/follower-stats?accountIds=${encodeURIComponent(acct.zernio_account_id)}&granularity=daily`,
          );
          const a = ((resp.accounts || [])[0] ?? {}) as {
            currentFollowers?: number;
            accountStats?: {
              followingCount?: number; mediaCount?: number; videoCount?: number;
              postsCount?: number; tweetCount?: number; pinCount?: number;
            };
          };
          const stats = a.accountStats ?? {};
          const postsCount = stats.mediaCount ?? stats.videoCount ?? stats.postsCount ?? stats.tweetCount ?? stats.pinCount ?? null;

          // follower-stats carries no engagement, reach or impressions: those stay NULL (unknown), never 0.
          const { error: insightErr } = await supabase.from('social_account_insights').upsert({
            social_account_id: acct.id,
            workspace_id: acct.workspace_id,
            snapshot_date: today,
            followers_count: a.currentFollowers ?? null,
            following_count: stats.followingCount ?? null,
            posts_count: postsCount,
            avg_engagement: null,
            reach_7d: null,
            impressions_7d: null,
            metadata: { raw: a },
          }, { onConflict: 'social_account_id,snapshot_date' });
          if (insightErr) throw insightErr;

          // Same reason as the posts loop above: `synced++` counts this account as done.
          const { error: acctErr2 } = await supabase.from('social_accounts').update({
            ...(a.currentFollowers != null ? { followers_count: a.currentFollowers } : {}),
            ...(stats.followingCount != null ? { following_count: stats.followingCount } : {}),
            last_synced_at: new Date().toISOString(),
          }).eq('id', acct.id);
          if (acctErr2) throw acctErr2;

          synced++;
        } catch (acctErr) {
          console.error(`[zernio-analytics] insights error for account ${acct.id}:`, acctErr);
        }
      }

      return jsonResponse({ success: true, synced });

    } catch (err) {
      console.error('[zernio-analytics] get_account_insights error:', err);
      return jsonResponse({ success: false, error: String(err) }, 500);
    }
  }

  return jsonResponse({ success: false, error: `Unknown action: ${action}` }, 400);
}
