/** Google Ads toolkit — reads, the audit and drafts run freely; every change to the live account waits for the user. */

// deno-lint-ignore-file no-explicit-any

// `tool` is typed non-generically on purpose: inferring it pulls @langchain/core's generic graph
// into every tool module, which is what pushes agent-chat past the edge typecheck's memory.
const { tool } = await import('npm:@langchain/core@1.2.9/tools') as {
  tool: <S extends { _output: unknown }>(
    fn: (input: S['_output']) => unknown,
    cfg: { name: string; description: string; schema: S; [k: string]: unknown },
  ) => any;
};
const { z } = await import('npm:zod@3.25.76');

import { countOf } from '../countOf.generated.ts';
import { moduleGate } from './module-gate.ts';
import { wrapUntrusted, UNTRUSTED_FIELDS_NOTE } from '../untrusted.ts';
import { serviceClient as svcClient } from '../supabase-client.ts';
import {
  GOOGLE_ADS_BIDDING_STRATEGIES, GOOGLE_ADS_CONVERSION_CATEGORIES, GOOGLE_ADS_MATCH_TYPES, GOOGLE_ADS_REPORT_KINDS,
  GOOGLE_ADS_REPORT_LABELS, normalizeGoogleAdsCampaignSpec,
} from '../google-ads/campaignSpec.generated.ts';
import { GOOGLE_ADS_AUDIT_STATUS_LABELS, type GoogleAdsAuditStatus } from '../google-ads/audit.generated.ts';

const MODULE_SLUG = 'google-ads';
const TOOLKIT_ID = 'google-ads';
const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';

type Chunk = (chunk: any) => void;
type Edge = { ok: true; data: any } | { ok: false; status?: number; error: string };

/** Calls google-ads-api AS the user, so its own capability, entitlement and ceiling checks apply. */
async function callAds(jwt: string | undefined, workspaceId: string, payload: Record<string, unknown>): Promise<Edge> {
  if (!jwt) return { ok: false, error: 'Google Ads tools need a signed-in user session.' };
  try {
    const resp = await fetch(`${SUPABASE_URL}/functions/v1/google-ads-api`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwt}`, apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, workspace_id: workspaceId, source: 'agent' }),
    });
    const text = await resp.text();
    let parsed: any = {};
    try { parsed = text ? JSON.parse(text) : {}; } catch { parsed = { error: text.slice(0, 300) }; }
    if (!resp.ok) return { ok: false, status: resp.status, error: parsed?.error || `Google Ads call failed (${resp.status})` };
    return { ok: true, data: parsed };
  } catch (e) {
    return { ok: false, error: `Google Ads call failed: ${(e as Error).message}` };
  }
}

const fail = (error: string, extra: Record<string, unknown> = {}) => JSON.stringify({ success: false, error, ...extra });
const titleCase = (s: string) => s.toLowerCase().split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');

const keywordSchema = z.object({
  text: z.string().describe('The keyword, without match-type punctuation.'),
  match_type: z.enum(GOOGLE_ADS_MATCH_TYPES).default('PHRASE'),
});

export const createGoogleAdsAccountTool = (workspaceId: string, jwt: string | undefined, onChunk?: Chunk) => tool(
  async ({ action, query, country_code }) => {
    const denied = await moduleGate(workspaceId, MODULE_SLUG);
    if (denied) return denied;

    if (action === 'status') {
      const res = await callAds(jwt, workspaceId, { action: 'status' });
      if (!res.ok) return fail(res.error);
      const c = res.data.connection;
      const account = c ? {
        state: c.status === 'active' ? 'Connected' : c.status === 'pending_account' ? 'Connected, No Account Chosen' : 'Needs Reconnect',
        account: c.account_name, customer_id: c.customer_id, currency: c.currency_code, time_zone: c.time_zone,
        test_account: c.is_test_account === true,
        daily_budget_ceiling: c.max_daily_budget ?? 'Not set — nothing can be launched or enabled until an admin sets it',
      } : { state: 'Not Connected' };
      onChunk?.({ type: 'google_ads_account', account, timestamp: Date.now() });
      return JSON.stringify({ success: true, connected: c?.status === 'active', account, setup: 'Google Ads → Settings' });
    }

    if (action === 'locations') {
      if (!query) return fail('locations needs `query` (a city, region or country name).');
      const res = await callAds(jwt, workspaceId, { action: 'suggest_locations', query, country_code });
      if (!res.ok) return fail(res.error);
      return JSON.stringify({ success: true, locations: (res.data.locations ?? []).slice(0, 15) });
    }

    if (action === 'languages') {
      const res = await callAds(jwt, workspaceId, { action: 'list_languages' });
      if (!res.ok) return fail(res.error);
      return JSON.stringify({ success: true, languages: res.data.languages ?? [] });
    }

    const { data, error } = await svcClient().from('google_ads_campaign_drafts')
      .select('id, name, status, spec, issues, campaign_id, last_error, updated_at')
      .eq('workspace_id', workspaceId).order('updated_at', { ascending: false }).limit(25);
    if (error) return fail(`Could not read the drafts: ${error.message}`);
    const drafts = (data ?? []).map((d: any) => ({
      id: d.id, name: d.name, status: titleCase(d.status), daily_budget: d.spec?.daily_budget ?? null,
      ad_groups: Array.isArray(d.spec?.ad_groups) ? d.spec.ad_groups.length : 0,
      problems: (d.issues ?? []).filter((i: any) => i.level === 'error').length, campaign_id: d.campaign_id, last_error: d.last_error,
    }));
    onChunk?.({ type: 'google_ads_drafts', drafts, timestamp: Date.now() });
    return JSON.stringify({ success: true, count: drafts.length, drafts });
  },
  {
    name: 'google_ads_account',
    description:
      'The workspace\'s Google Ads connection and the lookups a campaign draft needs. `status`: is an account connected, which one, and the '
      + 'daily budget ceiling. `locations`: turn a place name into Google location ids. `languages`: Google language ids. `drafts`: the '
      + 'saved campaign drafts. Read-only, 0 credits. Connecting an account is done by a person under Google Ads → Settings.',
    schema: z.object({
      action: z.enum(['status', 'locations', 'languages', 'drafts']).default('status'),
      query: z.string().optional().describe('locations: the place name to look up, e.g. "Athens".'),
      country_code: z.string().optional().describe('locations: two-letter country code to narrow the lookup, e.g. "GR".'),
    }),
  },
);

export const createGoogleAdsReportTool = (workspaceId: string, jwt: string | undefined, onChunk?: Chunk) => tool(
  async ({ kind, days, limit }) => {
    const denied = await moduleGate(workspaceId, MODULE_SLUG);
    if (denied) return denied;
    onChunk?.({ type: 'tool_progress', tool: 'google_ads_report', message: `Reading ${GOOGLE_ADS_REPORT_LABELS[kind]} from Google Ads`, timestamp: Date.now() });
    const res = await callAds(jwt, workspaceId, { action: 'report', kind, days, limit });
    if (!res.ok) return fail(res.error);
    const rows = res.data.rows ?? [];
    onChunk?.({
      type: 'google_ads_report', report: GOOGLE_ADS_REPORT_LABELS[kind], period: `Last ${res.data.days} days`,
      account: res.data.account_name, currency: res.data.currency_code, rows, timestamp: Date.now(),
    });
    const shown = kind === 'search_terms'
      ? rows.slice(0, 60).map((r: any) => ({ ...r, search_term: r.search_term == null ? null : wrapUntrusted('search query a member of the public typed', String(r.search_term), 200) }))
      : rows.slice(0, 60);
    return JSON.stringify({
      success: true, kind, days: res.data.days, currency: res.data.currency_code, count: rows.length, rows: shown,
      ...(kind === 'search_terms' ? { untrusted_note: UNTRUSTED_FIELDS_NOTE } : {}),
    });
  },
  {
    name: 'google_ads_report',
    description:
      'Live figures from the connected Google Ads account: cost, clicks, impressions, conversions, CTR, average CPC and cost per conversion. '
      + '`campaigns` also carries status, daily budget and impression share lost to budget and to rank; `keywords` carries quality score; '
      + '`search_terms` is what people actually typed. Rows carry the ids the change tool needs. Money is in the account currency. '
      + 'A failed call is UNKNOWN, never zero — say so. Read-only, 0 credits.',
    schema: z.object({
      kind: z.enum(GOOGLE_ADS_REPORT_KINDS).default('campaigns'),
      days: z.number().int().min(1).max(365).default(30).describe('Look-back window in days.'),
      limit: z.number().int().min(1).max(500).default(100).describe('Most rows to read, highest spend first.'),
    }),
  },
);

export const createGoogleAdsAuditTool = (workspaceId: string, jwt: string | undefined, onChunk?: Chunk) => tool(
  async ({ days }) => {
    const denied = await moduleGate(workspaceId, MODULE_SLUG);
    if (denied) return denied;
    onChunk?.({ type: 'tool_progress', tool: 'google_ads_audit', message: 'Auditing the Google Ads account', timestamp: Date.now() });
    const res = await callAds(jwt, workspaceId, { action: 'audit', days });
    if (!res.ok) return fail(res.error);
    const a = res.data;
    const label = GOOGLE_ADS_AUDIT_STATUS_LABELS[a.status as GoogleAdsAuditStatus] ?? a.status;
    const verdict = a.health === null || a.health === undefined
      ? `${label}: not enough of the account could be read to grade it (${a.coverage}% of the audit had evidence).`
      : `${label}: health ${a.health} of 100, with evidence for ${a.coverage}% of the audit.`;
    const controls = (a.controls ?? []).map((c: any) => ({
      control: c.label, area: titleCase(c.category), severity: titleCase(c.severity), result: titleCase(c.state),
      finding: c.finding, examples: (c.examples ?? []).join('; ') || null,
    }));
    onChunk?.({ type: 'google_ads_audit', verdict, period: `Last ${a.days} days`, account: a.account_name, controls, timestamp: Date.now() });
    return JSON.stringify({ success: true, status: a.status, health: a.health, coverage: a.coverage, verdict, controls });
  },
  {
    name: 'google_ads_audit',
    description:
      'Audit the connected Google Ads account: conversion tracking, wasted search-term spend, negatives that block the account\'s own keywords, '
      + 'idle keywords, impression share lost to budget and to rank, Search campaigns leaking onto Display, ad groups with no responsive ad, '
      + 'and ad strength. Each control answers Pass, Fail, Unknown or Not Applicable. Unknown means the evidence could not be read — report it '
      + 'as unknown, never as a pass. Health is null when too little could be read; do not invent a score. Read-only, 0 credits.',
    schema: z.object({ days: z.number().int().min(7).max(90).default(30).describe('Look-back window in days.') }),
  },
);

export const createGoogleAdsDraftCampaignTool = (workspaceId: string, jwt: string | undefined, onChunk?: Chunk) => tool(
  async ({ action, draft_id, ...fields }) => {
    const denied = await moduleGate(workspaceId, MODULE_SLUG);
    if (denied) return denied;

    if (action === 'check') {
      if (!draft_id) return fail('check needs draft_id.');
      const res = await callAds(jwt, workspaceId, { action: 'launch', draft_id, validate_only: true });
      if (!res.ok) return fail(res.error);
      const d = res.data;
      onChunk?.({
        type: 'google_ads_draft', draft_id,
        verdict: d.validated ? 'Google accepts this draft. Nothing was created.' : 'Google would refuse this draft.',
        problems: [...(d.issues ?? []).map((i: any) => ({ where: i.path, level: titleCase(i.level), problem: i.message })),
          ...(d.google_errors ?? []).map((m: string) => ({ where: 'Google', level: 'Error', problem: m }))],
        timestamp: Date.now(),
      });
      return JSON.stringify({ success: true, accepted_by_google: d.validated === true, issues: d.issues ?? [], google_errors: d.google_errors ?? [] });
    }

    const spec = normalizeGoogleAdsCampaignSpec(fields);
    const res = await callAds(jwt, workspaceId, { action: 'draft_save', draft_id, spec });
    if (!res.ok) return fail(res.error);
    const d = res.data.draft;
    const errors = (d.issues ?? []).filter((i: any) => i.level === 'error');
    onChunk?.({
      type: 'google_ads_draft', draft_id: d.id, campaign: d.name, daily_budget: spec.daily_budget, bidding: titleCase(spec.bidding.strategy),
      verdict: errors.length ? `Saved with ${countOf(errors.length, 'problem')} to fix before launch.` : 'Saved. Ready to check with Google and launch paused.',
      ad_groups: spec.ad_groups.map((g) => ({
        ad_group: g.name, keywords: g.keywords.map((k) => `${k.text} (${titleCase(k.match_type)})`).join(', '),
        headlines: g.ads[0]?.headlines.join(' | ') ?? null, descriptions: g.ads[0]?.descriptions.join(' | ') ?? null,
        landing_page: g.ads[0]?.final_url ?? null,
      })),
      problems: (d.issues ?? []).map((i: any) => ({ where: i.path, level: titleCase(i.level), problem: i.message })),
      timestamp: Date.now(),
    });
    return JSON.stringify({ success: true, draft_id: d.id, name: d.name, issues: d.issues ?? [], ready_to_launch: errors.length === 0 });
  },
  {
    name: 'google_ads_draft_campaign',
    description:
      'Write or revise a Search campaign DRAFT in the platform (nothing reaches Google), or `check` a saved draft with Google without creating '
      + 'anything. `save` replaces the whole draft, so send every field each time; pass draft_id to revise. The reply lists every problem Google '
      + 'would refuse: a responsive search ad needs 3–15 headlines of at most 30 characters with no exclamation marks, 2–4 descriptions of at '
      + 'most 90, display paths of at most 15; a callout at most 25. Location and language ids come from google_ads_account. Never invent a '
      + 'price, offer, certification or testimonial in ad copy. 0 credits.',
    schema: z.object({
      action: z.enum(['save', 'check']).default('save'),
      draft_id: z.string().optional().describe('The draft to revise or check. Omit to create a new draft.'),
      name: z.string().optional().describe('Campaign name; unique in the Google Ads account.'),
      daily_budget: z.number().positive().optional().describe('Average daily budget in the account currency.'),
      bidding: z.object({
        strategy: z.enum(GOOGLE_ADS_BIDDING_STRATEGIES).default('MAXIMIZE_CLICKS'),
        target_cpa: z.number().positive().optional().describe('TARGET_CPA: target cost per conversion.'),
        target_roas: z.number().positive().optional().describe('TARGET_ROAS: target return, where 4 means 400%.'),
        max_cpc: z.number().positive().optional().describe('MANUAL_CPC bid, or a bid cap for MAXIMIZE_CLICKS.'),
      }).optional(),
      locations: z.array(z.object({ id: z.string(), name: z.string() })).optional().describe('Google location ids from google_ads_account locations.'),
      languages: z.array(z.object({ id: z.string(), name: z.string() })).optional().describe('Google language ids from google_ads_account languages.'),
      networks: z.object({ search_partners: z.boolean().default(false), display: z.boolean().default(false) }).optional(),
      negative_keywords: z.array(keywordSchema).optional().describe('Campaign-level negatives.'),
      callouts: z.array(z.string()).optional().describe('Short benefit phrases, 25 characters at most.'),
      ad_groups: z.array(z.object({
        name: z.string(),
        max_cpc: z.number().positive().optional(),
        keywords: z.array(keywordSchema),
        ads: z.array(z.object({
          final_url: z.string().describe('Landing page on the advertiser\'s own site.'),
          headlines: z.array(z.string()),
          descriptions: z.array(z.string()),
          path1: z.string().optional(),
          path2: z.string().optional(),
        })),
      })).optional(),
    }),
  },
);

const MANAGE_ACTIONS = [
  'launch', 'set_campaign_status', 'set_campaign_budget', 'update_campaign', 'set_ad_status', 'set_keyword_status',
  'add_negative_keywords', 'add_keywords', 'create_conversion_action',
] as const;

export const createManageGoogleAdsTool = (workspaceId: string, jwt: string | undefined, onChunk?: Chunk) => tool(
  async (input) => {
    const denied = await moduleGate(workspaceId, MODULE_SLUG);
    if (denied) return denied;
    const { action, confirm, ...args } = input;
    const status = args.status ? String(args.status).toUpperCase() : undefined;

    let title = '';
    let summary = '';
    let payload: Record<string, unknown> = {};
    const campaignLine = async (): Promise<{ name: string; budget: number | null; currency: string } | string> => {
      const res = await callAds(jwt, workspaceId, { action: 'report', kind: 'campaigns', days: 7, limit: 500 });
      if (!res.ok) return res.error;
      const row = (res.data.rows ?? []).find((r: any) => String(r.campaign_id) === String(args.campaign_id));
      if (!row) return 'No campaign with that id in the connected account.';
      return { name: String(row.name), budget: row.daily_budget ?? null, currency: res.data.currency_code ?? '' };
    };

    if (action === 'launch') {
      if (!args.draft_id) return fail('launch needs draft_id.');
      const { data: draft, error } = await svcClient().from('google_ads_campaign_drafts')
        .select('id, name, spec, status').eq('id', args.draft_id).eq('workspace_id', workspaceId).maybeSingle();
      if (error) return fail(`Could not read the draft: ${error.message}`);
      if (!draft) return fail('Draft not found.');
      const spec = normalizeGoogleAdsCampaignSpec(draft.spec);
      const keywords = spec.ad_groups.reduce((s, g) => s + g.keywords.length, 0);
      title = 'Create this campaign in Google Ads?';
      summary = `"${spec.name}": ${spec.daily_budget} per day, ${countOf(spec.ad_groups.length, 'ad group')}, ${countOf(keywords, 'keyword')}, `
        + `${spec.locations.map((l) => l.name || l.id).join(', ') || 'no location'}. It is created PAUSED: nothing is spent until it is enabled.`;
      payload = { action: 'launch', draft_id: draft.id };
    } else if (action === 'set_campaign_status' || action === 'set_campaign_budget' || action === 'update_campaign') {
      if (!args.campaign_id) return fail(`${action} needs campaign_id.`);
      const c = await campaignLine();
      if (typeof c === 'string') return fail(c);
      if (action === 'set_campaign_status') {
        if (!status) return fail('set_campaign_status needs status.');
        title = status === 'ENABLED' ? 'Start spending on this campaign?' : status === 'PAUSED' ? 'Pause this campaign?' : 'Remove this campaign?';
        summary = status === 'ENABLED'
          ? `"${c.name}" goes live and Google starts charging up to ${c.budget ?? '?'} ${c.currency} per day.`
          : status === 'PAUSED' ? `"${c.name}" stops showing ads.` : `"${c.name}" is removed from the account. This cannot be undone.`;
        payload = { action, campaign_id: args.campaign_id, status };
      } else if (action === 'set_campaign_budget') {
        if (!args.daily_budget) return fail('set_campaign_budget needs daily_budget.');
        title = 'Change this daily budget?';
        summary = `"${c.name}": ${c.budget ?? '?'} → ${args.daily_budget} ${c.currency} per day.`;
        payload = { action, campaign_id: args.campaign_id, daily_budget: args.daily_budget };
      } else {
        const changes = [
          args.name && `rename to "${args.name}"`, args.target_cpa && `target CPA ${args.target_cpa} ${c.currency}`,
          args.target_roas && `target ROAS ${args.target_roas}`,
          typeof args.search_partners === 'boolean' && `search partners ${args.search_partners ? 'on' : 'off'}`,
          typeof args.display === 'boolean' && `Display Network ${args.display ? 'on' : 'off'}`,
        ].filter(Boolean);
        if (!changes.length) return fail('update_campaign needs at least one of name, target_cpa, target_roas, search_partners, display.');
        title = 'Change this campaign?';
        summary = `"${c.name}": ${changes.join(', ')}.`;
        payload = {
          action, campaign_id: args.campaign_id, name: args.name, target_cpa: args.target_cpa, target_roas: args.target_roas,
          search_partners: args.search_partners, display: args.display,
        };
      }
    } else if (action === 'set_ad_status' || action === 'set_keyword_status') {
      const isAd = action === 'set_ad_status';
      const child = isAd ? args.ad_id : args.criterion_id;
      if (!args.ad_group_id || !child || !status) return fail(`${action} needs ad_group_id, ${isAd ? 'ad_id' : 'criterion_id'} and status.`);
      title = `${titleCase(status).replace('Enabled', 'Enable').replace('Paused', 'Pause').replace('Removed', 'Remove')} this ${isAd ? 'ad' : 'keyword'}?`;
      summary = `${isAd ? 'Ad' : 'Keyword'} ${args.label ? `"${args.label}" ` : ''}(${child}) in ad group ${args.ad_group_id} → ${titleCase(status)}.`;
      payload = { action, ad_group_id: args.ad_group_id, [isAd ? 'ad_id' : 'criterion_id']: child, status };
    } else if (action === 'add_negative_keywords' || action === 'add_keywords') {
      const negative = action === 'add_negative_keywords';
      const parent = negative ? args.campaign_id : args.ad_group_id;
      if (!parent || !args.keywords?.length) return fail(`${action} needs ${negative ? 'campaign_id' : 'ad_group_id'} and keywords.`);
      const list = args.keywords.map((k: any) => `${k.text} (${titleCase(k.match_type)})`).join(', ');
      title = negative ? 'Add these negative keywords?' : 'Add these keywords?';
      summary = negative
        ? `Stop campaign ${parent} showing for: ${list}. Searches matching these will no longer trigger its ads.`
        : `Add to ad group ${parent}: ${list}. They start competing for searches at once if the campaign is enabled.`;
      payload = { action, [negative ? 'campaign_id' : 'ad_group_id']: parent, keywords: args.keywords };
    } else {
      if (!args.name) return fail('create_conversion_action needs name.');
      title = 'Create this conversion action?';
      summary = `Website conversion "${args.name}" (${titleCase(args.category ?? 'SUBMIT_LEAD_FORM')})`
        + `${args.default_value ? `, worth ${args.default_value} each` : ''}. It counts nothing until its tag is on the site.`;
      payload = { action, name: args.name, category: args.category, default_value: args.default_value };
    }

    // Invariant 9: the human gate sits before anything reaches the advertiser's account.
    if (confirm !== true) {
      onChunk?.({
        type: 'action_confirmation', tool: 'manage_google_ads', input: { ...args, action, ...(status ? { status } : {}) },
        title, summary, danger: true, toolkit_id: TOOLKIT_ID, timestamp: Date.now(),
      });
      return JSON.stringify({ success: true, awaiting_confirmation: true, message: "Awaiting the user's approval. Do not retry." });
    }

    const res = await callAds(jwt, workspaceId, payload);
    if (!res.ok) {
      const unknown = res.status === 502;
      onChunk?.({
        type: 'google_ads_change', result: unknown ? 'Unknown' : 'Failed', change: title.replace(/\?$/, ''), detail: res.error, timestamp: Date.now(),
      });
      return fail(res.error, unknown ? { outcome_unknown: true, note: 'Do not repeat the change blindly; read the account first.' } : {});
    }
    const d = res.data;
    if (action === 'launch' && d.launched !== true) {
      onChunk?.({
        type: 'google_ads_change', result: 'Failed', change: 'Create campaign', detail: d.error ?? 'The draft has problems.',
        problems: [...(d.issues ?? []).filter((i: any) => i.level === 'error').map((i: any) => ({ where: i.path, problem: i.message })),
          ...(d.google_errors ?? []).map((m: string) => ({ where: 'Google', problem: m }))],
        timestamp: Date.now(),
      });
      return fail(d.error ?? 'The draft could not be launched.', { issues: d.issues, google_errors: d.google_errors });
    }
    onChunk?.({
      type: 'google_ads_change', result: 'Applied', change: title.replace(/\?$/, ''),
      detail: action === 'launch'
        ? `Campaign ${d.campaign_id} exists in Google Ads and is PAUSED${d.recovered ? ' (it had already been created by the earlier attempt)' : ''}.`
        : summary,
      ...(d.tag_snippets?.length ? { tag: d.tag_snippets.map((s: any) => ({ type: titleCase(String(s.type ?? '')), page_format: titleCase(String(s.pageFormat ?? '')), global_site_tag: s.globalSiteTag, event_snippet: s.eventSnippet })) } : {}),
      timestamp: Date.now(),
    });
    return JSON.stringify({ success: true, applied: true, ...d });
  },
  {
    name: 'manage_google_ads',
    description:
      'Change the live Google Ads account. `launch` creates a saved draft as a PAUSED campaign (it spends nothing until enabled). '
      + '`set_campaign_status` enables, pauses or removes a campaign — ENABLED starts real spending and is refused above the workspace daily '
      + 'budget ceiling. `set_campaign_budget`, `update_campaign` (name, target CPA, target ROAS, networks), `set_ad_status`, '
      + '`set_keyword_status`, `add_negative_keywords` (only from a search terms report you have read), `add_keywords`, '
      + '`create_conversion_action`. EVERY action asks the user to Approve or Decline first; never set confirm yourself, and never present a '
      + 'change as done before the tool reports it applied. An answer of outcome_unknown means read the account before trying again. 0 credits.',
    schema: z.object({
      action: z.enum(MANAGE_ACTIONS),
      draft_id: z.string().optional().describe('launch: the saved draft.'),
      campaign_id: z.string().optional().describe('Campaign id from google_ads_report.'),
      ad_group_id: z.string().optional().describe('Ad group id from google_ads_report.'),
      ad_id: z.string().optional().describe('set_ad_status: ad id from the ads report.'),
      criterion_id: z.string().optional().describe('set_keyword_status: criterion id from the keywords report.'),
      label: z.string().optional().describe('set_ad_status / set_keyword_status: the keyword text or first headline, shown on the approval card.'),
      status: z.enum(['ENABLED', 'PAUSED', 'REMOVED']).optional(),
      daily_budget: z.number().positive().optional().describe('set_campaign_budget: new daily budget in the account currency.'),
      name: z.string().optional().describe('update_campaign: new name. create_conversion_action: its name.'),
      target_cpa: z.number().positive().optional(),
      target_roas: z.number().positive().optional(),
      search_partners: z.boolean().optional(),
      display: z.boolean().optional(),
      keywords: z.array(keywordSchema).optional(),
      category: z.enum(GOOGLE_ADS_CONVERSION_CATEGORIES).optional().describe('create_conversion_action: what the conversion is.'),
      default_value: z.number().positive().optional().describe('create_conversion_action: value of one conversion in the account currency.'),
      confirm: z.boolean().optional().describe('Do NOT set — the Approve/Decline card sets confirm:true on approval.'),
    }),
  },
);
