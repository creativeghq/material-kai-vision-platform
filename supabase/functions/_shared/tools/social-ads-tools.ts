/** Facebook / Instagram ads: reads run freely; creating, starting or re-budgeting waits for the user. */

const { tool } = await import('npm:@langchain/core@1.2.9/tools') as {
  tool: <S extends { _output: unknown }>(
    fn: (input: S['_output']) => unknown,
    cfg: { name: string; description: string; schema: S; [k: string]: unknown },
  ) => any;
};
const { z } = await import('npm:zod@3.25.76');

import { moduleGate } from './module-gate.ts';

const MODULE_SLUG = 'google-ads';
const TOOLKIT_ID = 'google-ads';
const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';

type Chunk = (chunk: any) => void;
type Edge = { ok: true; data: any } | { ok: false; status?: number; error: string };

async function callAds(jwt: string | undefined, workspaceId: string, payload: Record<string, unknown>): Promise<Edge> {
  if (!jwt) return { ok: false, error: 'Ads tools need a signed-in user session.' };
  try {
    const resp = await fetch(`${SUPABASE_URL}/functions/v1/social-ads-api`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwt}`, apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, workspace_id: workspaceId, source: 'agent' }),
    });
    const parsed = await resp.json().catch(() => ({})) as any;
    if (!resp.ok) return { ok: false, status: resp.status, error: parsed?.error || `The ads call failed (${resp.status})` };
    return { ok: true, data: parsed };
  } catch (e) {
    return { ok: false, status: 502, error: `The ads call failed: ${(e as Error).message}` };
  }
}

const fail = (error: string, extra: Record<string, unknown> = {}) => JSON.stringify({ success: false, error, ...extra });

export const createSocialAdsTool = (workspaceId: string, jwt: string | undefined, onChunk?: Chunk) => tool(
  async ({ action, days, query, country_code, goal }) => {
    const denied = await moduleGate(workspaceId, MODULE_SLUG);
    if (denied) return denied;
    if (action === 'status') {
      const [status, live] = await Promise.all([callAds(jwt, workspaceId, { action: 'status' }), callAds(jwt, workspaceId, { action: 'live_totals' })]);
      if (!status.ok) return fail(status.error);
      const { connection: c, limit } = status.data;
      const account = {
        facebook_and_instagram: c?.status === 'active' ? 'Connected' : c ? 'Connected, No Ad Account Chosen' : 'Not Connected',
        ad_account: c?.account_name ?? null, currency: c?.currency_code ?? null, page: c?.page_name ?? null, advertiser_name: c?.advertiser_name ?? null,
        daily_spending_limit: limit?.max_daily_budget ? `${limit.max_daily_budget} ${limit.currency_code}` : 'Not set: nothing can be started until an admin sets it',
      };
      const live_per_day = live.ok
        ? live.data.networks.map((n: any) => ({ network: n.network === 'meta' ? 'Facebook & Instagram' : 'Google', live_per_day: n.daily_total ?? 'Unknown', currency: n.currency_code, problem: n.error }))
        : `Unknown: ${live.error}`;
      onChunk?.({ type: 'social_ads_account', account, live_per_day, timestamp: Date.now() });
      return JSON.stringify({ success: true, account, live_per_day, setup: 'Ads → Settings' });
    }
    if (action === 'prepared') {
      const res = await callAds(jwt, workspaceId, { action: 'plan_ads' });
      if (!res.ok) return fail(res.error);
      const ads = (res.data.ads ?? []).map((a: any) => ({
        plan_id: a.plan_id, group: a.group, plan: a.plan_title, headline: a.ad.headline, goal: a.ad.goal, area: a.ad.area ?? null, countries: a.ad.countries,
        daily_budget: a.ad.daily_budget ?? null, generated: a.ready, status: a.status, campaign_id: a.campaign_id, last_error: a.last_error,
      }));
      onChunk?.({
        type: 'social_ads_prepared',
        ads: ads.map((a: any) => ({ ad: a.headline ?? a.group, plan: a.plan, daily_budget: a.daily_budget, ready: a.generated ? 'Yes' : 'Not Generated Yet', sent: a.status === 'created' ? 'In Your Account' : a.status === 'draft' ? 'Not Sent' : a.status })),
        timestamp: Date.now(),
      });
      return JSON.stringify({ success: true, count: ads.length, ads });
    }
    if (action === 'places') {
      if (!query) return fail('places needs `query` (a city or region name, best in English).');
      const res = await callAds(jwt, workspaceId, { action: 'search_places', query, country_code });
      return res.ok ? JSON.stringify({ success: true, places: res.data.places }) : fail(res.error);
    }
    if (action === 'options') {
      if (!goal) return fail('options needs `goal`.');
      const res = await callAds(jwt, workspaceId, { action: 'launch_options', goal });
      return res.ok ? JSON.stringify({ success: true, options: res.data.options }) : fail(res.error);
    }
    onChunk?.({ type: 'tool_progress', tool: 'social_ads', message: 'Reading campaigns from Facebook and Instagram', timestamp: Date.now() });
    const res = await callAds(jwt, workspaceId, { action: 'report', days });
    if (!res.ok) return fail(res.error);
    const rows = res.data.rows ?? [];
    onChunk?.({ type: 'social_ads_report', period: `Last ${res.data.days} days`, account: res.data.account_name, currency: res.data.currency_code, rows, timestamp: Date.now() });
    return JSON.stringify({ success: true, days: res.data.days, currency: res.data.currency_code, count: rows.length, rows: rows.slice(0, 60) });
  },
  {
    name: 'social_ads',
    description:
      'Read the workspace\'s Facebook and Instagram ads. `status`: is an ad account connected, the ONE daily spending limit shared by Google and Meta, '
      + 'and what is live per day on each network. `prepared`: the ads drafted in Creative Studio plans, whether their picture and text exist, and whether '
      + 'they were sent. `campaigns`: every campaign with cost, impressions, clicks, status and daily budget. `places`: city and region keys an ad needs. '
      + '`options`: the lead forms (goal lead_generation) or pixels (goal conversions) an ad needs. A null figure or a failed call is UNKNOWN, never zero. '
      + 'TikTok ads cannot be read or started here. Connecting an account is done by a person under Ads → Settings. Read-only, 0 credits.',
    schema: z.object({
      action: z.enum(['status', 'prepared', 'campaigns', 'places', 'options']).default('status'),
      days: z.number().int().min(1).max(365).default(30).describe('campaigns: look-back window in days.'),
      query: z.string().optional().describe('places: the city or region, best in English, e.g. "Athens".'),
      country_code: z.string().optional().describe('places: two-letter country code, e.g. "GR".'),
      goal: z.enum(['lead_generation', 'conversions']).optional().describe('options: the goal of the ad.'),
    }),
  },
);

export const createManageSocialAdsTool = (workspaceId: string, jwt: string | undefined, onChunk?: Chunk) => tool(
  async (input) => {
    const denied = await moduleGate(workspaceId, MODULE_SLUG);
    if (denied) return denied;
    const { action, confirm, ...args } = input;
    let title = '';
    let summary = '';
    let payload: Record<string, unknown> = {};

    if (action === 'create_paused' || action === 'check') {
      if (!args.plan_id || !args.group) return fail(`${action} needs plan_id and group, from social_ads prepared.`);
      const listed = await callAds(jwt, workspaceId, { action: 'plan_ads' });
      if (!listed.ok) return fail(listed.error);
      const ad = (listed.data.ads ?? []).find((a: any) => a.plan_id === args.plan_id && a.group === args.group);
      if (!ad) return fail('No prepared ad with that plan and group.');
      payload = {
        action: 'launch', plan_id: args.plan_id, group: args.group, daily_budget: args.daily_budget, places: args.places,
        whole_country: args.whole_country === true, lead_form_id: args.lead_form_id, pixel_id: args.pixel_id,
      };
      const verdict = await callAds(jwt, workspaceId, { ...payload, validate_only: true });
      if (!verdict.ok) return fail(verdict.error);
      const accepted = verdict.data.validated === true;
      if (action === 'check' || !accepted) {
        onChunk?.({
          type: 'social_ads_change', result: accepted ? 'Accepted' : 'Not Ready', change: `Check "${ad.ad.headline ?? ad.group}"`,
          detail: accepted ? 'Facebook accepts this ad. Nothing was created.' : 'Nothing was created.', problems: (verdict.data.problems ?? []).map((problem: string) => ({ problem })), timestamp: Date.now(),
        });
        return JSON.stringify({ success: accepted, accepted, problems: verdict.data.problems ?? [] });
      }
      const where = args.whole_country || !args.places?.length ? ad.ad.countries.join(', ') : args.places.map((p: any) => p.name).join(', ');
      title = 'Create this ad on Facebook and Instagram?';
      summary = `"${ad.ad.headline ?? ad.group}" from "${ad.plan_title}": ${args.daily_budget ?? ad.ad.daily_budget} per day, ${where}. It is created PAUSED: nothing is spent until it is started.`;
    } else {
      if (!args.campaign_id) return fail(`${action} needs campaign_id, from social_ads campaigns.`);
      const report = await callAds(jwt, workspaceId, { action: 'report', days: 7 });
      if (!report.ok) return fail(report.error);
      const c = (report.data.rows ?? []).find((r: any) => r.campaign_id === args.campaign_id);
      if (!c) return fail('No campaign with that id in the connected ad account.');
      const currency = report.data.currency_code ?? '';
      if (action === 'set_budget') {
        if (!args.daily_budget) return fail('set_budget needs daily_budget.');
        title = 'Change this daily budget?';
        summary = `"${c.name}": ${c.daily_budget ?? '?'} → ${args.daily_budget} ${currency} per day.`;
        payload = { action: 'set_campaign_budget', campaign_id: args.campaign_id, daily_budget: args.daily_budget };
      } else {
        const start = action === 'start';
        title = start ? 'Start spending on this campaign?' : 'Pause this campaign?';
        summary = start ? `"${c.name}" goes live and Meta starts charging about ${c.daily_budget ?? '?'} ${currency} per day.` : `"${c.name}" stops showing ads.`;
        payload = { action: 'set_campaign_status', campaign_id: args.campaign_id, name: c.name, status: start ? 'ACTIVE' : 'PAUSED' };
      }
    }

    if (confirm !== true) {
      onChunk?.({
        type: 'action_confirmation', tool: 'manage_social_ads', input: { ...args, action },
        title, summary, danger: true, toolkit_id: TOOLKIT_ID, timestamp: Date.now(),
      });
      return JSON.stringify({ success: true, awaiting_confirmation: true, message: "Awaiting the user's approval. Do not retry." });
    }

    const res = await callAds(jwt, workspaceId, payload);
    const change = title.replace(/\?$/, '');
    if (!res.ok) {
      const unknown = res.status === 502;
      onChunk?.({ type: 'social_ads_change', result: unknown ? 'Unknown' : 'Failed', change, detail: res.error, timestamp: Date.now() });
      return fail(res.error, unknown ? { outcome_unknown: true, note: 'Do not repeat the change blindly; read the campaigns first.' } : {});
    }
    if (action === 'create_paused' && res.data.launched !== true) {
      const pending = res.data.pending === true;
      const detail = pending ? 'Facebook is still creating it. Ask again in a minute; it continues the same attempt.' : 'Facebook refused the ad.';
      onChunk?.({ type: 'social_ads_change', result: pending ? 'Still Working' : 'Failed', change, detail, problems: (res.data.problems ?? []).map((problem: string) => ({ problem })), timestamp: Date.now() });
      return fail(detail, { pending, problems: res.data.problems });
    }
    onChunk?.({
      type: 'social_ads_change', result: 'Applied', change,
      detail: action === 'create_paused' ? `Campaign ${res.data.campaign_id ?? ''} exists in the ad account and is PAUSED.` : summary, timestamp: Date.now(),
    });
    return JSON.stringify({ success: true, applied: true, ...res.data });
  },
  {
    name: 'manage_social_ads',
    description:
      'Change the live Facebook and Instagram ad account. `check` asks Facebook whether a prepared ad is acceptable and creates nothing. `create_paused` puts '
      + 'a prepared Creative Studio ad in the account, PAUSED. `start` begins real spending and is refused above the workspace\'s daily spending limit, which '
      + 'counts Google too. `pause`, `set_budget`. Every change asks the user to Approve or Decline first; never set confirm yourself, and never present a '
      + 'change as done before the tool reports it applied. Creating and starting are two separate approvals. An answer of outcome_unknown means read the '
      + 'campaigns before trying again. When the plan names an area, pass its `places` or ask the user whether the whole country is meant. 0 credits.',
    schema: z.object({
      action: z.enum(['check', 'create_paused', 'start', 'pause', 'set_budget']),
      plan_id: z.string().optional().describe('check / create_paused: from social_ads prepared.'),
      group: z.string().optional().describe('check / create_paused: the ad\'s group in that plan.'),
      daily_budget: z.number().positive().optional().describe('In the ad account\'s currency. Omit to use the plan\'s.'),
      places: z.array(z.object({
        key: z.string(), name: z.string(), type: z.enum(['city', 'region']), country_code: z.string().nullable().optional(),
      })).optional().describe('From social_ads places, unchanged.'),
      whole_country: z.boolean().optional().describe('True only when the user said the whole country, though the plan names an area.'),
      lead_form_id: z.string().optional().describe('Goal lead_generation: from social_ads options.'),
      pixel_id: z.string().optional().describe('Goal conversions: from social_ads options.'),
      campaign_id: z.string().optional().describe('start / pause / set_budget: from social_ads campaigns.'),
      confirm: z.boolean().optional().describe('Do NOT set — the Approve/Decline card sets confirm:true on approval.'),
    }),
  },
);
