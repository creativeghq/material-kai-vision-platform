/** google-ads-api — a workspace's own Google Ads account: connect, report, audit, draft, launch paused, manage. */
// deno-lint-ignore-file no-explicit-any
import { createClient } from '@supabase/supabase-js';
import { withApiLogging, HttpError } from '../_shared/api-logger.ts';
import { authenticate, userHasWorkspaceCapability } from '../_shared/auth.ts';
import { bootstrapForFunction } from '../_shared/secrets-bootstrap.ts';
import { isWorkspaceEntitled, notEntitledResponse } from '../_shared/entitlement.ts';
import { jsonResponse as json } from '../_shared/http.ts';
import { corsHeaders } from '../_shared/cors.ts';
import {
  exchangeGoogleCode, googleClientId, googleConsentUrl, GOOGLE_USERINFO_URL, revokeGoogleToken,
  signOAuthState, verifyOAuthState,
} from '../_shared/google-oauth.ts';
import {
  buildGoogleAdsLaunchOperations, fromMicros, GOOGLE_ADS_CONVERSION_CATEGORIES, GOOGLE_ADS_ENTITY_STATUSES,
  GOOGLE_ADS_MATCH_TYPES, GOOGLE_ADS_REPORT_KINDS, normalizeGoogleAdsCampaignSpec, toMicros,
  validateGoogleAdsCampaignSpec, type GoogleAdsReportKind,
} from '../_shared/google-ads/campaignSpec.generated.ts';
import { evaluateGoogleAdsAudit } from '../_shared/google-ads/audit.generated.ts';
import {
  accessTokenFor, adsClient, CONNECTION_COLUMNS, gaqlString, GoogleAdsError, type Ads, type Connection,
} from './gads.ts';
import { gatherAuditEvidence, runReport } from './reports.ts';

type Db = any;
type Body = Record<string, unknown>;

const MODULE_SLUG = 'google-ads';
const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const APP_URL = () => (Deno.env.get('PUBLIC_APP_URL') || 'https://app.materialshub.gr').replace(/\/+$/, '');
const REDIRECT_URI = () => `${SUPABASE_URL}/functions/v1/google-ads-api`;
const SCOPE = 'https://www.googleapis.com/auth/adwords openid email';
const DIGITS = /^[0-9]{1,20}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const id = (v: unknown, what: string): string => {
  const s = String(v ?? '').replace(/-/g, '');
  if (!DIGITS.test(s)) throw new HttpError(400, `${what} is required.`);
  return s;
};
const days = (v: unknown) => Math.min(Math.max(Math.round(Number(v) || 30), 1), 365);

async function loadConnection(db: Db, workspaceId: string): Promise<Connection | null> {
  const { data, error } = await db.from('google_ads_connections').select(CONNECTION_COLUMNS).eq('workspace_id', workspaceId).maybeSingle();
  if (error) throw new HttpError(500, `Could not read the Google Ads connection: ${error.message}`);
  return (data as Connection | null) ?? null;
}

async function activeAds(db: Db, workspaceId: string): Promise<{ conn: Connection; ads: Ads }> {
  const conn = await loadConnection(db, workspaceId);
  if (!conn || conn.status === 'disconnected') throw new HttpError(409, 'Google Ads is not connected. Connect it under Google Ads → Settings.');
  if (conn.status === 'needs_reconnect') throw new HttpError(409, 'Google access was revoked or expired. Reconnect under Google Ads → Settings.');
  if (!conn.customer_id) throw new HttpError(409, 'No Google Ads account is chosen yet. Choose one under Google Ads → Settings.');
  const token = await accessTokenFor(db, conn.id);
  return { conn, ads: await adsClient(db, token, conn.customer_id, conn.login_customer_id) };
}

async function logChange(db: Db, row: {
  workspace_id: string; connection_id: string; actor_user_id: string; source: string; operation: string;
  target?: string | null; summary: string; request?: unknown; result?: unknown; status: 'applied' | 'failed' | 'unknown'; error?: string | null;
}) {
  const { error } = await db.from('google_ads_change_log').insert(row);
  if (error) console.error('[google-ads-api] change log insert failed', row.operation, error.message);
}

/** Runs one change against Google and records what happened; a thrown network error is "unknown", not "failed". */
async function applyChange<T>(db: Db, ctx: { conn: Connection; userId: string; source: string }, change: {
  operation: string; target?: string; summary: string; request?: unknown; run: () => Promise<T>;
}): Promise<T> {
  const base = {
    workspace_id: ctx.conn.workspace_id, connection_id: ctx.conn.id, actor_user_id: ctx.userId, source: ctx.source,
    operation: change.operation, target: change.target ?? null, summary: change.summary, request: change.request ?? null,
  };
  try {
    const result = await change.run();
    await logChange(db, { ...base, result, status: 'applied' });
    return result;
  } catch (e) {
    if (e instanceof GoogleAdsError) {
      await logChange(db, { ...base, status: 'failed', error: [e.message, ...e.details.slice(1, 5)].join(' | ') });
      throw new HttpError(e.status === 401 || e.status === 403 ? 403 : 400, `Google Ads refused: ${e.message}`);
    }
    if (e instanceof HttpError) throw e;
    await logChange(db, { ...base, status: 'unknown', error: (e as Error).message });
    throw new HttpError(502, 'Google Ads did not answer, so it is not known whether the change was applied. Check the account before retrying.');
  }
}

/** Daily budgets of every ENABLED campaign except `exceptCampaignId`, in account currency. */
async function enabledBudgetTotal(ads: Ads, exceptCampaignId?: string): Promise<number> {
  const rows = await ads.search(
    "SELECT campaign.id, campaign.campaign_budget, campaign_budget.amount_micros FROM campaign WHERE campaign.status = 'ENABLED'", 5000);
  const budgets = new Map<string, number>();
  for (const r of rows) {
    if (String(r.campaign?.id) === exceptCampaignId) continue;
    budgets.set(String(r.campaign?.campaignBudget), fromMicros(r.campaignBudget?.amountMicros));
  }
  return [...budgets.values()].reduce((s, v) => s + v, 0);
}

function requireCeiling(conn: Connection): number {
  if (!conn.max_daily_budget) {
    throw new HttpError(409, 'No daily budget ceiling is set. A workspace admin sets it under Google Ads → Settings before anything can spend.');
  }
  return Number(conn.max_daily_budget);
}

async function campaignBudget(ads: Ads, campaignId: string) {
  const [row] = await ads.search(
    'SELECT campaign.id, campaign.name, campaign.status, campaign.campaign_budget, campaign_budget.amount_micros, campaign_budget.explicitly_shared '
    + `FROM campaign WHERE campaign.id = ${campaignId}`, 1);
  if (!row) throw new HttpError(404, 'Campaign not found in this Google Ads account.');
  return {
    name: String(row.campaign?.name ?? ''), status: String(row.campaign?.status ?? ''),
    budgetResource: String(row.campaign?.campaignBudget ?? ''), amount: fromMicros(row.campaignBudget?.amountMicros),
    shared: row.campaignBudget?.explicitlyShared === true,
  };
}

async function listAccounts(db: Db, conn: Connection) {
  const token = await accessTokenFor(db, conn.id);
  const root = await adsClient(db, token, '0', null);
  const listed = await root.call('customers:listAccessibleCustomers', { loginCustomerId: null });
  const roots = ((listed.resourceNames ?? []) as string[]).map((r) => r.split('/')[1]).filter(Boolean).slice(0, 20);
  const accounts = new Map<string, Record<string, unknown>>();
  const unreadable: Array<{ customer_id: string; error: string }> = [];
  await Promise.all(roots.map(async (rootId) => {
    try {
      const client = await adsClient(db, token, rootId, rootId);
      const rows = await client.search(
        'SELECT customer_client.id, customer_client.descriptive_name, customer_client.currency_code, customer_client.time_zone, '
        + "customer_client.manager, customer_client.test_account, customer_client.level FROM customer_client WHERE customer_client.level <= 1 "
        + "AND customer_client.status = 'ENABLED'", 500);
      for (const r of rows) {
        const c = r.customerClient ?? {};
        const cid = String(c.id);
        const direct = cid === rootId;
        if (accounts.has(cid) && !direct) continue;
        accounts.set(cid, {
          customer_id: cid, name: c.descriptiveName ?? null, currency_code: c.currencyCode ?? null, time_zone: c.timeZone ?? null,
          is_manager: c.manager === true, is_test_account: c.testAccount === true, login_customer_id: direct ? null : rootId,
        });
      }
    } catch (e) {
      unreadable.push({ customer_id: rootId, error: (e as Error).message });
    }
  }));
  return { accounts: [...accounts.values()].sort((a, b) => String(a.name ?? '').localeCompare(String(b.name ?? ''))), unreadable };
}

async function launchDraft(db: Db, ctx: { conn: Connection; ads: Ads; userId: string; source: string }, draftId: string, validateOnly: boolean) {
  const { data: draft, error } = await db.from('google_ads_campaign_drafts')
    .select('id, name, spec, status, campaign_id').eq('id', draftId).eq('workspace_id', ctx.conn.workspace_id).maybeSingle();
  if (error) throw new HttpError(500, `Could not read the draft: ${error.message}`);
  if (!draft) throw new HttpError(404, 'Draft not found');
  if (draft.status === 'launched') throw new HttpError(409, 'This draft is already launched.');
  if (draft.status === 'launching') throw new HttpError(409, 'This draft is being launched right now.');

  const spec = normalizeGoogleAdsCampaignSpec(draft.spec);
  const issues = validateGoogleAdsCampaignSpec(spec);
  if (issues.some((i) => i.level === 'error')) {
    return { ok: false, launched: false, issues, error: 'The draft has problems Google would refuse. Fix them first.' };
  }
  const ceiling = requireCeiling(ctx.conn);
  if (spec.daily_budget > ceiling) {
    throw new HttpError(409, `The draft's daily budget (${spec.daily_budget}) is above the workspace ceiling (${ceiling} ${ctx.conn.currency_code ?? ''}).`);
  }
  const operations = buildGoogleAdsLaunchOperations(spec, ctx.ads.customerId);

  if (validateOnly) {
    try {
      await ctx.ads.call(`customers/${ctx.ads.customerId}/googleAds:mutate`, { body: { mutateOperations: operations, validateOnly: true } });
      return { ok: true, launched: false, validated: true, issues, operations: operations.length };
    } catch (e) {
      if (!(e instanceof GoogleAdsError)) throw new HttpError(502, `Google Ads did not answer the validation: ${(e as Error).message}`);
      return { ok: false, launched: false, validated: false, issues, google_errors: e.details.length ? e.details : [e.message] };
    }
  }

  if (draft.status === 'launch_unknown') {
    const [existing] = await ctx.ads.search(
      `SELECT campaign.id, campaign.resource_name, campaign.status FROM campaign WHERE campaign.name = ${gaqlString(spec.name)} AND campaign.status != 'REMOVED'`, 1);
    if (existing && existing.campaign?.status !== 'PAUSED') {
      throw new HttpError(409, `A campaign named "${spec.name}" already exists in Google Ads and is ${String(existing.campaign?.status ?? 'not paused').toLowerCase()}. `
        + 'A launch always creates a paused campaign, so it was not adopted. Rename the draft or check that campaign in Google Ads.');
    }
    if (existing) {
      const patch = {
        status: 'launched', campaign_id: String(existing.campaign?.id), campaign_resource_name: String(existing.campaign?.resourceName),
        launched_at: new Date().toISOString(), launched_by: ctx.userId, last_error: null,
      };
      const { error: upErr } = await db.from('google_ads_campaign_drafts').update(patch).eq('id', draft.id);
      if (upErr) throw new HttpError(500, `The campaign exists in Google Ads but the draft could not be updated: ${upErr.message}`);
      return { ok: true, launched: true, recovered: true, campaign_id: patch.campaign_id, issues };
    }
  }

  const { data: claimed, error: claimErr } = await db.from('google_ads_campaign_drafts')
    .update({ status: 'launching', last_error: null }).eq('id', draft.id).in('status', ['draft', 'failed', 'launch_unknown']).select('id');
  if (claimErr) throw new HttpError(500, `Could not claim the draft: ${claimErr.message}`);
  if (!claimed?.length) throw new HttpError(409, 'Someone else is launching this draft.');

  const settle = async (patch: Record<string, unknown>) => {
    const { error: sErr } = await db.from('google_ads_campaign_drafts').update(patch).eq('id', draft.id);
    if (sErr) console.error('[google-ads-api] draft status not saved', draft.id, sErr.message);
  };
  const base = {
    workspace_id: ctx.conn.workspace_id, connection_id: ctx.conn.id, actor_user_id: ctx.userId, source: ctx.source,
    operation: 'launch_campaign', summary: `Created campaign "${spec.name}" paused, ${spec.daily_budget} ${ctx.conn.currency_code ?? ''} per day`,
    request: { draft_id: draft.id, operations: operations.length },
  };
  try {
    const res = await ctx.ads.call(`customers/${ctx.ads.customerId}/googleAds:mutate`, { body: { mutateOperations: operations } });
    const created = ((res.mutateOperationResponses ?? []) as Array<Record<string, any>>).find((r) => r.campaignResult)?.campaignResult?.resourceName;
    const campaignId = created ? String(created).split('/').pop()! : null;
    await settle({
      status: 'launched', campaign_id: campaignId, campaign_resource_name: created ?? null,
      launched_at: new Date().toISOString(), launched_by: ctx.userId, issues,
    });
    await logChange(db, { ...base, target: created ?? null, result: { campaign_id: campaignId }, status: 'applied' });
    return { ok: true, launched: true, campaign_id: campaignId, campaign_status: 'PAUSED', issues };
  } catch (e) {
    if (e instanceof GoogleAdsError) {
      const detail = e.details.length ? e.details : [e.message];
      await settle({ status: 'failed', last_error: detail.join(' | ').slice(0, 2000) });
      await logChange(db, { ...base, status: 'failed', error: detail.join(' | ').slice(0, 2000) });
      return { ok: false, launched: false, issues, google_errors: detail, error: `Google Ads refused the campaign: ${detail[0]}` };
    }
    await settle({ status: 'launch_unknown', last_error: (e as Error).message });
    await logChange(db, { ...base, status: 'unknown', error: (e as Error).message });
    throw new HttpError(502, 'Google Ads did not answer, so it is not known whether the campaign was created. Launch again to check and recover.');
  }
}

Deno.serve(withApiLogging('google-ads-api', async (req) => {
  await bootstrapForFunction();
  if (req.method === 'OPTIONS') return new Response(null, { status: 200, headers: corsHeaders });
  const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const url = new URL(req.url);

  if (req.method === 'GET' && (url.searchParams.has('code') || url.searchParams.has('error'))) {
    const back = (msg: string) => Response.redirect(`${APP_URL()}/google-ads?tab=settings&gads=${encodeURIComponent(msg)}`, 302);
    const state = await verifyOAuthState(db, url.searchParams.get('state') ?? '');
    if (!state?.user_id || !state.workspace_id) return back('invalid_state');
    if (url.searchParams.has('error')) return back(url.searchParams.get('error') === 'access_denied' ? 'denied' : 'failed');
    if (!(await userHasWorkspaceCapability(db, state.user_id, state.workspace_id, 'workspace.manage'))) return back('invalid_state');
    try {
      const tok = await exchangeGoogleCode(url.searchParams.get('code') ?? '', REDIRECT_URI());
      if (!tok.refresh_token) return back('no_refresh_token');
      const granted = String(tok.scope ?? '').split(' ');
      if (!granted.some((s) => s.endsWith('/auth/adwords'))) return back('scope_missing');
      const who = await fetch(GOOGLE_USERINFO_URL, { headers: { Authorization: `Bearer ${tok.access_token}` } })
        .then((r) => r.json()).catch(() => ({})) as { email?: string };
      const existing = await loadConnection(db, state.workspace_id);
      const { data: conn, error } = await db.from('google_ads_connections').upsert({
        workspace_id: state.workspace_id, connected_by: state.user_id, google_email: who.email?.toLowerCase() ?? null,
        status: existing?.customer_id ? 'active' : 'pending_account', scopes: granted, last_error: null,
      }, { onConflict: 'workspace_id' }).select('id').single();
      if (error || !conn) return back('save_failed');
      const { error: vaultErr } = await db.rpc('google_ads_store_refresh_token', { p_connection_id: conn.id, p_token: tok.refresh_token });
      if (vaultErr) return back('save_failed');
      return back('connected');
    } catch {
      return back('failed');
    }
  }

  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const auth = await authenticate(req, { requireUser: true });
  if (!auth.success || !auth.userId) return json({ error: auth.error || 'Unauthorized' }, 401);
  const userId = auth.userId;
  const body = await req.json().catch(() => ({})) as Body;
  const action = String(body.action ?? '');
  const workspaceId = String(body.workspace_id ?? '');
  if (!UUID.test(workspaceId) || !(await userHasWorkspaceCapability(db, userId, workspaceId, 'marketing.seo'))) {
    throw new HttpError(404, 'Workspace not found');
  }
  if (!(await isWorkspaceEntitled(db, workspaceId, MODULE_SLUG))) return notEntitledResponse(MODULE_SLUG, corsHeaders);
  const source = body.source === 'agent' ? 'agent' : 'ui';
  const requireAdmin = async () => {
    if (!(await userHasWorkspaceCapability(db, userId, workspaceId, 'workspace.manage'))) {
      throw new HttpError(403, 'Only a workspace owner or admin can change the Google Ads connection.');
    }
  };

  switch (action) {
    case 'status': {
      const conn = await loadConnection(db, workspaceId);
      const canManage = await userHasWorkspaceCapability(db, userId, workspaceId, 'workspace.manage');
      return json({ configured: !!googleClientId(), connection: conn && conn.status !== 'disconnected' ? conn : null, can_manage: canManage });
    }

    case 'connect': {
      await requireAdmin();
      if (!googleClientId()) throw new HttpError(503, 'Google is not configured on this platform.');
      const state = await signOAuthState(db, { user_id: userId, workspace_id: workspaceId });
      return json({ auth_url: googleConsentUrl({ redirectUri: REDIRECT_URI(), scope: SCOPE, state }) });
    }

    case 'disconnect': {
      await requireAdmin();
      const conn = await loadConnection(db, workspaceId);
      if (!conn) return json({ ok: true });
      const { data: refresh } = await db.rpc('google_ads_refresh_token', { p_connection_id: conn.id });
      const revoked = refresh ? await revokeGoogleToken(String(refresh)) : true;
      const { error } = await db.rpc('google_ads_forget_token', { p_connection_id: conn.id });
      if (error) throw new HttpError(500, `Could not disconnect: ${error.message}`);
      return json({ ok: true, google_access_revoked: revoked });
    }

    case 'list_accounts': {
      await requireAdmin();
      const conn = await loadConnection(db, workspaceId);
      if (!conn || conn.status === 'disconnected') throw new HttpError(409, 'Connect Google first.');
      try {
        return json(await listAccounts(db, conn));
      } catch (e) {
        if (e instanceof GoogleAdsError) throw new HttpError(502, `Google Ads refused to list accounts: ${e.message}`);
        throw e;
      }
    }

    case 'set_account': {
      await requireAdmin();
      const conn = await loadConnection(db, workspaceId);
      if (!conn || conn.status === 'disconnected') throw new HttpError(409, 'Connect Google first.');
      const customerId = id(body.customer_id, 'customer_id');
      const { accounts } = await listAccounts(db, conn);
      const chosen = accounts.find((a) => a.customer_id === customerId);
      if (!chosen) throw new HttpError(404, 'That Google Ads account is not reachable with the connected Google login.');
      if (chosen.is_manager) throw new HttpError(400, 'That is a manager account. Choose the advertiser account under it.');
      const { error } = await db.from('google_ads_connections').update({
        customer_id: customerId, login_customer_id: chosen.login_customer_id, account_name: chosen.name,
        currency_code: chosen.currency_code, time_zone: chosen.time_zone, is_test_account: chosen.is_test_account,
        status: 'active', last_error: null,
      }).eq('id', conn.id);
      if (error) throw new HttpError(500, `Could not save the account: ${error.message}`);
      return json({ ok: true, connection: await loadConnection(db, workspaceId) });
    }

    case 'set_settings': {
      await requireAdmin();
      const conn = await loadConnection(db, workspaceId);
      if (!conn) throw new HttpError(409, 'Connect Google first.');
      const patch: Record<string, unknown> = {};
      if ('max_daily_budget' in body) {
        const v = body.max_daily_budget === null || body.max_daily_budget === '' ? null : Number(body.max_daily_budget);
        if (v !== null && !(v > 0)) throw new HttpError(400, 'The daily budget ceiling must be above zero.');
        patch.max_daily_budget = v;
      }
      if ('website_id' in body) {
        const wid = body.website_id ? String(body.website_id) : null;
        if (wid) {
          const { data: site } = await db.from('user_websites').select('id').eq('id', wid).eq('workspace_id', workspaceId).maybeSingle();
          if (!site) throw new HttpError(404, 'Website not found');
        }
        patch.website_id = wid;
      }
      if (!Object.keys(patch).length) throw new HttpError(400, 'Nothing to change.');
      const { error } = await db.from('google_ads_connections').update(patch).eq('id', conn.id);
      if (error) throw new HttpError(500, `Could not save: ${error.message}`);
      return json({ ok: true, connection: await loadConnection(db, workspaceId) });
    }

    case 'report': {
      const kind = String(body.kind ?? 'campaigns') as GoogleAdsReportKind;
      if (!(GOOGLE_ADS_REPORT_KINDS as readonly string[]).includes(kind)) throw new HttpError(400, `Unknown report: ${kind}`);
      const { conn, ads } = await activeAds(db, workspaceId);
      const window = days(body.days);
      const limit = Math.min(Math.max(Number(body.limit) || 200, 1), 2000);
      try {
        const rows = await runReport(ads, kind, conn.time_zone, window, limit);
        return json({ kind, days: window, currency_code: conn.currency_code, account_name: conn.account_name, rows });
      } catch (e) {
        if (e instanceof GoogleAdsError) throw new HttpError(502, `Google Ads could not run the report: ${e.message}`);
        throw e;
      }
    }

    case 'audit': {
      const { conn, ads } = await activeAds(db, workspaceId);
      const window = days(body.days);
      const [{ data: defs, error: dErr }, { data: weights, error: wErr }] = await Promise.all([
        db.from('google_ads_audit_controls').select('key, label, category, severity, threshold, threshold_unit, description')
          .eq('enabled', true).order('sort_order'),
        db.from('google_ads_audit_category_weights').select('category, label, weight'),
      ]);
      if (dErr || wErr) throw new HttpError(500, `Could not read the audit controls: ${(dErr ?? wErr)?.message}`);
      const evidence = await gatherAuditEvidence(ads, conn.time_zone, window);
      const outcome = evaluateGoogleAdsAudit(
        (defs ?? []).map((d: any) => ({ ...d, threshold: d.threshold === null ? null : Number(d.threshold) })),
        Object.fromEntries((weights ?? []).map((w: any) => [w.category, Number(w.weight)])),
        evidence,
      );
      const { data: saved, error } = await db.from('google_ads_audits').insert({
        workspace_id: workspaceId, connection_id: conn.id, ran_by: userId, window_days: window,
        status: outcome.status, health: outcome.health, coverage: outcome.coverage, controls: outcome.controls,
      }).select('id, created_at').single();
      if (error) throw new HttpError(500, `The audit ran but could not be saved: ${error.message}`);
      return json({
        id: saved.id, created_at: saved.created_at, days: window, account_name: conn.account_name, currency_code: conn.currency_code,
        categories: weights ?? [], ...outcome,
      });
    }

    case 'suggest_locations': {
      const { ads } = await activeAds(db, workspaceId);
      const names = (Array.isArray(body.names) ? body.names : [body.query]).map((v) => String(v ?? '').trim()).filter(Boolean).slice(0, 10);
      if (!names.length) throw new HttpError(400, 'Give a place name.');
      const country = typeof body.country_code === 'string' && /^[A-Za-z]{2}$/.test(body.country_code) ? body.country_code.toUpperCase() : undefined;
      try {
        const res = await ads.call('geoTargetConstants:suggest', {
          body: { locale: typeof body.locale === 'string' ? body.locale : 'en', ...(country ? { countryCode: country } : {}), locationNames: { names } },
        });
        const locations = ((res.geoTargetConstantSuggestions ?? []) as Array<Record<string, any>>).map((s) => ({
          id: String(s.geoTargetConstant?.id), name: s.geoTargetConstant?.canonicalName ?? s.geoTargetConstant?.name,
          type: s.geoTargetConstant?.targetType, country_code: s.geoTargetConstant?.countryCode, reach: s.reach ? Number(s.reach) : null,
        })).filter((l) => l.id !== 'undefined');
        return json({ locations });
      } catch (e) {
        if (e instanceof GoogleAdsError) throw new HttpError(502, `Google Ads could not look up that place: ${e.message}`);
        throw e;
      }
    }

    case 'list_languages': {
      const { ads } = await activeAds(db, workspaceId);
      try {
        const rows = await ads.search(
          'SELECT language_constant.id, language_constant.name, language_constant.code FROM language_constant WHERE language_constant.targetable = TRUE', 200);
        return json({ languages: rows.map((r) => ({ id: String(r.languageConstant?.id), name: r.languageConstant?.name, code: r.languageConstant?.code })) });
      } catch (e) {
        if (e instanceof GoogleAdsError) throw new HttpError(502, `Google Ads could not list languages: ${e.message}`);
        throw e;
      }
    }

    case 'draft_save': {
      const conn = await loadConnection(db, workspaceId);
      if (!conn || conn.status === 'disconnected') throw new HttpError(409, 'Connect Google Ads before drafting a campaign.');
      const spec = normalizeGoogleAdsCampaignSpec(body.spec);
      if (!spec.name) throw new HttpError(400, 'The campaign needs a name.');
      const issues = validateGoogleAdsCampaignSpec(spec);
      const row = { name: spec.name, spec, issues };
      if (body.draft_id) {
        const { data, error } = await db.from('google_ads_campaign_drafts').update(row)
          .eq('id', String(body.draft_id)).eq('workspace_id', workspaceId).in('status', ['draft', 'failed']).select('id, name, status').maybeSingle();
        if (error) throw new HttpError(500, `Could not save the draft: ${error.message}`);
        if (!data) throw new HttpError(409, 'This draft cannot be edited: it is launched or being launched.');
        return json({ ok: true, draft: { ...data, spec, issues } });
      }
      const { data, error } = await db.from('google_ads_campaign_drafts')
        .insert({ ...row, workspace_id: workspaceId, connection_id: conn.id, created_by: userId }).select('id, name, status').single();
      if (error) throw new HttpError(500, `Could not save the draft: ${error.message}`);
      return json({ ok: true, draft: { ...data, spec, issues } });
    }

    case 'draft_delete': {
      const { data, error } = await db.from('google_ads_campaign_drafts').delete()
        .eq('id', String(body.draft_id ?? '')).eq('workspace_id', workspaceId).in('status', ['draft', 'failed']).select('id');
      if (error) throw new HttpError(500, `Could not delete the draft: ${error.message}`);
      if (!data?.length) throw new HttpError(409, 'Only a draft that was never launched can be deleted.');
      return json({ ok: true });
    }

    case 'launch': {
      const { conn, ads } = await activeAds(db, workspaceId);
      return json(await launchDraft(db, { conn, ads, userId, source }, String(body.draft_id ?? ''), body.validate_only === true));
    }

    case 'set_campaign_status': {
      const { conn, ads } = await activeAds(db, workspaceId);
      const campaignId = id(body.campaign_id, 'campaign_id');
      const status = String(body.status ?? '').toUpperCase();
      if (!(GOOGLE_ADS_ENTITY_STATUSES as readonly string[]).includes(status)) throw new HttpError(400, 'status must be ENABLED, PAUSED or REMOVED.');
      const current = await campaignBudget(ads, campaignId);
      if (status === 'ENABLED') {
        const ceiling = requireCeiling(conn);
        const total = (await enabledBudgetTotal(ads, campaignId)) + current.amount;
        if (total > ceiling) {
          throw new HttpError(409, `Enabling "${current.name}" would put ${total.toFixed(2)} ${conn.currency_code ?? ''} per day live, above the workspace ceiling of ${ceiling}.`);
        }
      }
      const resourceName = `customers/${ads.customerId}/campaigns/${campaignId}`;
      await applyChange(db, { conn, userId, source }, {
        operation: 'set_campaign_status', target: resourceName, request: { status },
        summary: `${status === 'ENABLED' ? 'Enabled' : status === 'PAUSED' ? 'Paused' : 'Removed'} campaign "${current.name}"`,
        run: () => ads.mutate('campaigns', { operations: [status === 'REMOVED' ? { remove: resourceName } : { update: { resourceName, status }, updateMask: 'status' }] }),
      });
      return json({ ok: true, campaign_id: campaignId, name: current.name, status, daily_budget: current.amount });
    }

    case 'set_campaign_budget': {
      const { conn, ads } = await activeAds(db, workspaceId);
      const campaignId = id(body.campaign_id, 'campaign_id');
      const amount = Number(body.daily_budget);
      if (!(amount > 0)) throw new HttpError(400, 'daily_budget must be above zero.');
      const current = await campaignBudget(ads, campaignId);
      if (current.shared) throw new HttpError(409, 'This campaign uses a shared budget; change it in Google Ads so the other campaigns are not surprised.');
      const ceiling = requireCeiling(conn);
      const live = current.status === 'ENABLED' ? (await enabledBudgetTotal(ads, campaignId)) + amount : amount;
      if (live > ceiling) throw new HttpError(409, `That would put ${live.toFixed(2)} ${conn.currency_code ?? ''} per day live, above the workspace ceiling of ${ceiling}.`);
      await applyChange(db, { conn, userId, source }, {
        operation: 'set_campaign_budget', target: current.budgetResource, request: { from: current.amount, to: amount },
        summary: `Daily budget of "${current.name}" ${current.amount} → ${amount} ${conn.currency_code ?? ''}`,
        run: () => ads.mutate('campaignBudgets', { operations: [{ update: { resourceName: current.budgetResource, amountMicros: toMicros(amount) }, updateMask: 'amount_micros' }] }),
      });
      return json({ ok: true, campaign_id: campaignId, name: current.name, previous: current.amount, daily_budget: amount });
    }

    case 'update_campaign': {
      const { conn, ads } = await activeAds(db, workspaceId);
      const campaignId = id(body.campaign_id, 'campaign_id');
      const resourceName = `customers/${ads.customerId}/campaigns/${campaignId}`;
      const update: Record<string, unknown> = { resourceName };
      const mask: string[] = [];
      const said: string[] = [];
      if (typeof body.name === 'string' && body.name.trim()) { update.name = body.name.trim(); mask.push('name'); said.push(`renamed to "${update.name}"`); }
      if (Number(body.target_cpa) > 0) {
        update.maximizeConversions = { targetCpaMicros: toMicros(Number(body.target_cpa)) };
        mask.push('maximize_conversions.target_cpa_micros'); said.push(`target CPA ${body.target_cpa}`);
      }
      if (Number(body.target_roas) > 0) {
        update.maximizeConversionValue = { targetRoas: Number(body.target_roas) };
        mask.push('maximize_conversion_value.target_roas'); said.push(`target ROAS ${body.target_roas}`);
      }
      if (typeof body.search_partners === 'boolean' || typeof body.display === 'boolean') {
        const net: Record<string, boolean> = {};
        if (typeof body.search_partners === 'boolean') { net.targetSearchNetwork = body.search_partners; mask.push('network_settings.target_search_network'); }
        if (typeof body.display === 'boolean') { net.targetContentNetwork = body.display; mask.push('network_settings.target_content_network'); }
        update.networkSettings = net; said.push('network settings changed');
      }
      if (!mask.length) throw new HttpError(400, 'Nothing to change.');
      await applyChange(db, { conn, userId, source }, {
        operation: 'update_campaign', target: resourceName, request: update, summary: `Campaign ${campaignId}: ${said.join(', ')}`,
        run: () => ads.mutate('campaigns', { operations: [{ update, updateMask: mask.join(',') }] }),
      });
      return json({ ok: true, campaign_id: campaignId, changed: said });
    }

    case 'set_ad_status':
    case 'set_keyword_status': {
      const { conn, ads } = await activeAds(db, workspaceId);
      const isAd = action === 'set_ad_status';
      const adGroupId = id(body.ad_group_id, 'ad_group_id');
      const childId = id(isAd ? body.ad_id : body.criterion_id, isAd ? 'ad_id' : 'criterion_id');
      const status = String(body.status ?? '').toUpperCase();
      if (!(GOOGLE_ADS_ENTITY_STATUSES as readonly string[]).includes(status)) throw new HttpError(400, 'status must be ENABLED, PAUSED or REMOVED.');
      const resource = isAd ? 'adGroupAds' : 'adGroupCriteria';
      const resourceName = `customers/${ads.customerId}/${resource}/${adGroupId}~${childId}`;
      await applyChange(db, { conn, userId, source }, {
        operation: action, target: resourceName, request: { status },
        summary: `${isAd ? 'Ad' : 'Keyword'} ${childId} in ad group ${adGroupId} set to ${status}`,
        run: () => ads.mutate(resource, { operations: [status === 'REMOVED' ? { remove: resourceName } : { update: { resourceName, status }, updateMask: 'status' }] }),
      });
      return json({ ok: true, status });
    }

    case 'add_negative_keywords':
    case 'add_keywords': {
      const { conn, ads } = await activeAds(db, workspaceId);
      const negative = action === 'add_negative_keywords';
      const parentId = id(negative ? body.campaign_id : body.ad_group_id, negative ? 'campaign_id' : 'ad_group_id');
      const keywords = (Array.isArray(body.keywords) ? body.keywords : []).slice(0, 200).map((k) => {
        const o = (k && typeof k === 'object' ? k : { text: k }) as Record<string, unknown>;
        const mt = String(o.match_type ?? 'PHRASE').toUpperCase();
        return { text: String(o.text ?? '').replace(/\s+/g, ' ').trim(), matchType: (GOOGLE_ADS_MATCH_TYPES as readonly string[]).includes(mt) ? mt : 'PHRASE' };
      }).filter((k) => k.text);
      if (!keywords.length) throw new HttpError(400, 'Give at least one keyword.');
      const parent = `customers/${ads.customerId}/${negative ? 'campaigns' : 'adGroups'}/${parentId}`;
      const operations = keywords.map((keyword) => ({
        create: negative ? { campaign: parent, negative: true, keyword } : { adGroup: parent, status: 'ENABLED', keyword },
      }));
      await applyChange(db, { conn, userId, source }, {
        operation: action, target: parent, request: { keywords },
        summary: `Added ${keywords.length} ${negative ? 'negative keyword(s) to campaign' : 'keyword(s) to ad group'} ${parentId}: ${keywords.slice(0, 5).map((k) => k.text).join(', ')}`,
        run: () => ads.mutate(negative ? 'campaignCriteria' : 'adGroupCriteria', { operations }),
      });
      return json({ ok: true, added: keywords.length });
    }

    case 'create_conversion_action': {
      const { conn, ads } = await activeAds(db, workspaceId);
      const name = String(body.name ?? '').trim();
      const category = String(body.category ?? 'SUBMIT_LEAD_FORM').toUpperCase();
      if (!name) throw new HttpError(400, 'The conversion action needs a name.');
      if (!(GOOGLE_ADS_CONVERSION_CATEGORIES as readonly string[]).includes(category)) throw new HttpError(400, `Unknown category: ${category}`);
      const value = Number(body.default_value) > 0 ? Number(body.default_value) : null;
      const res = await applyChange(db, { conn, userId, source }, {
        operation: 'create_conversion_action', request: { name, category, default_value: value },
        summary: `Created website conversion action "${name}" (${category})`,
        run: () => ads.mutate('conversionActions', { operations: [{ create: {
          name, type: 'WEBPAGE', category, status: 'ENABLED', countingType: category === 'PURCHASE' ? 'MANY_PER_CLICK' : 'ONE_PER_CLICK',
          ...(value ? { valueSettings: { defaultValue: value, defaultCurrencyCode: conn.currency_code ?? undefined, alwaysUseDefaultValue: true } } : {}),
        } }] }),
      });
      const resourceName = String(res.results?.[0]?.resourceName ?? '');
      const actionId = resourceName.split('/').pop() ?? '';
      const snippets = DIGITS.test(actionId)
        ? await ads.search(`SELECT conversion_action.tag_snippets FROM conversion_action WHERE conversion_action.id = ${actionId}`, 1).catch(() => [])
        : [];
      return json({ ok: true, conversion_action_id: actionId, name, tag_snippets: snippets[0]?.conversionAction?.tagSnippets ?? [] });
    }

    default:
      throw new HttpError(400, `Unknown action: ${action}`);
  }
}));
