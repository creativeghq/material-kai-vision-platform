/** Mention Monitoring Tools — agent-chat surface for mention tracking. */

// `tool` is typed non-generically ON PURPOSE. Inferring it pulls @langchain/core's generic
// graph into every module that defines a tool, and that instantiation — not file size — is what
// makes agent-chat exceed 12 GB and drop out of the edge typecheck gate entirely (inbox-api is a
// comparable 2.8k lines and checks fine). Erasing it here costs the `tool()` config shape, which
// `npm run tools:manifest` + tests/unit/toolkitCoverage.test.ts already enforce from the AST, and
// buys a compiler over the tool bodies, which nothing had before.
const { tool } = await import('npm:@langchain/core@1.2.9/tools') as {
  tool: <S extends { _output: unknown }>(
    fn: (input: S['_output']) => unknown,
    cfg: { name: string; description: string; schema: S; [k: string]: unknown },
  // Return stays `any`: consumers pass these to bindTools()/registerTools(), and narrowing it
  // to `unknown` would break them. The INPUT is what we want typed, and S gives us that.
  ) => any;
};
const { z } = await import('npm:zod@3.25.76');
const { createClient } = await import('npm:@supabase/supabase-js@2');

const MIVAA_GATEWAY_URL = Deno.env.get('MIVAA_GATEWAY_URL') || 'https://v1api.materialshub.gr';

const MODULE_SLUG = 'mention-monitoring';
const LLM_PROBE_CREDITS = 2;

// ───────────────────────────────────────────────────────────────────────────
// Helpers
// ───────────────────────────────────────────────────────────────────────────

import { serviceClient as svcClient } from '../supabase-client.ts';
import { mivaaAuthHeaders, type MivaaActor } from '../mivaa-caller.ts';
import { moduleGate } from './module-gate.ts';
import { describeUpstreamError } from '../tool-result-shape.ts';
import { wrapUntrusted } from '../untrusted.ts';

async function debit(userId: string, workspaceId: string | null, amount: number, op: string, productId?: string): Promise<boolean> {
  if (amount <= 0) return true;
  try {
    const sb = svcClient();
    const { data, error } = await sb.rpc('debit_credits', {
      p_user_id: userId,
      p_amount: amount,
      p_operation_type: op,
      p_description: `${op} (mention monitoring agent tool)`,
      p_metadata: { feature: 'mention_monitoring_agent_tool', product_id: productId },
      p_workspace_id: null,
    });
    if (error) {
      console.warn(`mention-tools: debit error: ${error.message}`);
      return false;
    }
    // debit_credits returns a TABLE — first row carries .success + .error_message.
    // Boolean(data) on the array would always be true, treating "Insufficient credits"
    // as a successful debit. We must inspect the first row.
    const result = Array.isArray(data) ? data[0] : data;
    if (!result?.success) {
      console.warn(`mention-tools: debit declined for user ${userId}: ${result?.error_message || 'unknown reason'}`);
      return false;
    }

    // Mirror to ai_usage_logs for cost-attribution parity with the rest of
    // the platform (operations dashboard groups by operation_type).
    sb.from('ai_usage_logs').insert({
      user_id: userId,
      // Attribution, not payment: the fee below is charged personally on purpose. Without this
      // the mirrored row was owned by nobody and the operations dashboard could not group it
      // by tenant at all.
      workspace_id: workspaceId,
      product_id: productId ?? null,
      operation_type: op,
      model_name: 'mention-monitoring-agent-tool',
      api_provider: 'platform',
      input_tokens: 0,
      output_tokens: 0,
      input_cost_usd: 0,
      output_cost_usd: 0,
      raw_cost_usd: amount / 100,
      markup_multiplier: 1,
      billed_cost_usd: amount / 100,
      credits_debited: amount,
      metadata: { feature: 'mention_monitoring_agent_tool', module_slug: MODULE_SLUG, product_id: productId },
      created_at: new Date().toISOString(),
    }).then(({ error }) => {
      if (error) console.warn('mention-tools: ai_usage_logs insert failed (non-blocking):', error.message);
    });

    return true;
  } catch (e) {
    console.warn(`mention-tools: debit failed: ${e instanceof Error ? e.message : e}`);
    return false;
  }
}

async function refund(userId: string, workspaceId: string | null, amount: number, op: string, productId?: string): Promise<void> {
  if (amount <= 0) return;
  try {
    const sb = svcClient();
    const { error: refundError } = await sb.rpc('refund_credits', {
      p_user_id: userId,
      p_amount: amount,
      p_operation_type: `${op}.refund`,
      p_description: `${op}.refund (mention monitoring agent tool)`,
      p_metadata: { feature: 'mention_monitoring_agent_tool', product_id: productId, reason: 'tool_call_failed' },
      p_workspace_id: null,
    });
    // supabase-js RESOLVES on an RPC error instead of throwing, so discarding this result made a
    // failed refund indistinguishable from a successful one. The user has already been debited
    // for a tool call that failed; a silent refund failure means they simply stay charged.
    if (refundError) {
      console.error(`mention-tools: refund_credits FAILED for ${op} — user ${userId} stays debited ${amount}:`, refundError.message);
    }

    // Mirror refund as a negative-credit row so dashboard nets out correctly.
    sb.from('ai_usage_logs').insert({
      user_id: userId,
      workspace_id: workspaceId,
      product_id: productId ?? null,
      operation_type: `${op}.refund`,
      model_name: 'mention-monitoring-agent-tool',
      api_provider: 'platform',
      input_tokens: 0,
      output_tokens: 0,
      input_cost_usd: 0,
      output_cost_usd: 0,
      raw_cost_usd: -amount / 100,
      markup_multiplier: 1,
      billed_cost_usd: -amount / 100,
      credits_debited: -amount,
      metadata: { feature: 'mention_monitoring_agent_tool', module_slug: MODULE_SLUG, product_id: productId, refund: true },
      created_at: new Date().toISOString(),
    }).then(({ error }) => {
      if (error) console.warn('mention-tools: refund ai_usage_logs insert failed (non-blocking):', error.message);
    });
  } catch (e) {
    console.error(`mention-tools: refund threw for ${op} — user ${userId} stays debited ${amount}:`, e);
  }
}

/** Read a product BY ID AND WORKSPACE (#352 A11, security invariant 1). */
async function getProductRow(productId: string, workspaceId: string) {
  const sb = svcClient();
  const { data } = await sb
    .from('products')
    // `products.manufacturer` does not exist — brand is the `brand_company_id` FK. It was
    // selected here and never read, but its presence made PostgREST reject the whole
    // statement, so this returned null and the tool told the user their product does not
    // exist. Dropped rather than embedded, since nothing consumes it.
    .select('id, name, metadata')
    .eq('id', productId)
    .eq('workspace_id', workspaceId)
    .maybeSingle();
  return data;
}

/** Same rule as `getProductRow` — the tracking row is workspace-scoped too. */
async function getTrackedForProduct(productId: string, workspaceId: string) {
  const sb = svcClient();
  const { data } = await sb
    .from('tracked_mentions')
    .select('*')
    .eq('product_id', productId)
    .eq('workspace_id', workspaceId)
    .is('api_key_id', null)
    .maybeSingle();
  return data;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Turn whatever the agent was given into the MIVAA path prefix for that subject. */
async function resolveSubjectBase(
  args: { product_id?: string; subject?: string },
  userId: string,
  workspaceId: string | null,
): Promise<{ base: string; label: string; trackedMentionId?: string } | { error: string; candidates?: string[] }> {
  const sb = svcClient();
  if (args.product_id) {
    /** A product id from the MODEL is proven to be in this workspace first (#395). */
    if (workspaceId) {
      const { data: prod } = await sb
        .from('products')
        .select('id')
        .eq('id', args.product_id)
        .eq('workspace_id', workspaceId)
        .maybeSingle();
      if (!prod) return { error: `No product ${args.product_id} in this workspace.` };
    }
    return { base: `/api/v1/mention-monitoring/products/${args.product_id}`, label: args.product_id };
  }
  const subject = (args.subject || '').trim();
  if (!subject) return { error: 'Give either a product_id or a subject (brand / keyword name).' };

  if (UUID_RE.test(subject)) {
    let q = sb
      .from('tracked_mentions')
      .select('id, subject_label')
      .eq('id', subject)
      .eq('user_id', userId);
    // The workspace as well as the owner: a subject you track in another workspace is not this
    // workspace's to report on.
    if (workspaceId) q = q.eq('workspace_id', workspaceId);
    const { data } = await q.maybeSingle();
    if (!data) return { error: `No tracked subject ${subject} belongs to you.` };
    return {
      base: `/api/v1/mention-monitoring/track/${data.id}`,
      label: data.subject_label as string,
      trackedMentionId: data.id as string,
    };
  }

  // Scoped to the caller: the service-role client bypasses RLS, so ownership is checked
  // here or not at all (invariant 1). Scoped to the WORKSPACE too, for the same reason (#395).
  let lq = sb
    .from('tracked_mentions')
    .select('id, subject_label')
    .eq('user_id', userId)
    .is('api_key_id', null);
  if (workspaceId) lq = lq.eq('workspace_id', workspaceId);
  const { data: rows } = await lq
    .ilike('subject_label', `${subject}%`)
    .limit(10);
  const matches = rows || [];
  const exact = matches.filter(
    (r: { subject_label: string }) => r.subject_label.toLowerCase() === subject.toLowerCase(),
  );
  const picked = exact.length === 1 ? exact[0] : matches.length === 1 ? matches[0] : null;
  if (!picked) {
    if (matches.length > 1) {
      return {
        error: `"${subject}" matches ${matches.length} tracked subjects — name one exactly.`,
        candidates: matches.map((r: { subject_label: string }) => r.subject_label),
      };
    }
    return { error: `Nothing tracked matches "${subject}". Track it first, or check the spelling.` };
  }
  return {
    base: `/api/v1/mention-monitoring/track/${picked.id}`,
    label: picked.subject_label as string,
    trackedMentionId: picked.id as string,
  };
}

async function callMivaa(
  path: string,
  init: RequestInit & { jwt?: string; actor?: MivaaActor } = {},
): Promise<{ ok: boolean; status: number; data?: any; error?: string }> {
  const headers = new Headers(init.headers);
  headers.set('Content-Type', 'application/json');
  for (const [k, v] of Object.entries(mivaaAuthHeaders(init.jwt, init.actor))) headers.set(k, v);
  try {
    const resp = await fetch(`${MIVAA_GATEWAY_URL}${path}`, { ...init, headers });
    const text = await resp.text();
    let parsed: any = null;
    try { parsed = JSON.parse(text); } catch { parsed = text; }
    return { ok: resp.ok, status: resp.status, data: parsed, error: resp.ok ? undefined : describeUpstreamError(resp.status, parsed) };
  } catch (e) {
    return { ok: false, status: 0, error: e instanceof Error ? e.message : 'network error' };
  }
}

// ───────────────────────────────────────────────────────────────────────────
// 1) track_product_mentions
// ───────────────────────────────────────────────────────────────────────────

export const createTrackProductMentionsTool = (
  userId: string,
  workspaceId: string,
  jwt: string | undefined,
  onChunk?: (chunk: any) => void,
) => {
  return tool(
    async ({ product_id, subject_label, subject_type, action, aliases, auto_expand_aliases, sources_enabled, language_codes, country_codes, alert_on_spike, alert_on_negative_sentiment, alert_on_new_outlet, alert_on_llm_visibility_change, confirm }) => {
      const denied = await moduleGate(workspaceId, MODULE_SLUG);
      if (denied) return denied;
      /** A SUBJECT is trackable from chat, not only a product (#395). */
      const wantsSubject = !!subject_label?.trim();
      if (!product_id && !wantsSubject) {
        return JSON.stringify({
          success: false,
          error: 'Give either a product_id (to monitor a catalogue product) or a subject_label (to monitor a brand or keyword).',
        });
      }
      if (product_id && wantsSubject) {
        return JSON.stringify({
          success: false,
          error: 'Give a product_id OR a subject_label, not both — they enrol different kinds of subject.',
        });
      }
      const askToStop = (input: Record<string, unknown>, name: string) => {
        onChunk?.({
          type: 'action_confirmation', tool: 'track_product_mentions', input,
          title: `Stop monitoring mentions of "${name}"?`,
          summary: 'Stops collecting mentions and alerts for this subject.',
          danger: false, toolkit_id: 'mentions', timestamp: Date.now(),
        });
        return JSON.stringify({ success: true, awaiting_confirmation: true, message: 'Awaiting the user\'s approval. Do not retry.' });
      };

      // ── brand / keyword subject ────────────────────────────────────────────
      if (wantsSubject) {
        const label = subject_label!.trim();
        const kind = subject_type === 'keyword' ? 'keyword' : 'brand';
        if (action === 'stop') {
          // Resolve the label to the row it belongs to — the DELETE is by id, and the resolver
          // is already the one place that proves the subject is this caller's and this
          // workspace's.
          const found = await resolveSubjectBase({ subject: label }, userId, workspaceId);
          if ('error' in found) return JSON.stringify({ success: false, ...found });
          if (confirm !== true) return askToStop({ action, subject_label: label, subject_type: kind }, label);
          const r = await callMivaa(`/api/v1/mention-monitoring/track/${found.trackedMentionId}`, { method: 'DELETE', jwt, actor: { userId, workspaceId } });
          return JSON.stringify({ success: r.ok, error: r.error, ...r.data });
        }
        onChunk?.({ type: 'tool_progress', status: `Starting mention monitoring for "${label}"...`, timestamp: Date.now() });
        const subjectBody: Record<string, any> = {
          subject_type: kind,
          subject_label: label,
          // The table's CHECK requires a brand_name on any subject with no product; the route
          // derives it from the label when omitted, and sending it explicitly keeps the two
          // from disagreeing about what was asked for.
          brand_name: label,
          run_first_refresh: true,
        };
        if (aliases?.length) subjectBody.aliases = aliases;
        if (auto_expand_aliases !== undefined) subjectBody.auto_expand_aliases = auto_expand_aliases;
        if (sources_enabled) subjectBody.sources_enabled = sources_enabled;
        if (language_codes?.length) subjectBody.language_codes = language_codes;
        if (country_codes?.length) subjectBody.country_codes = country_codes;
        if (alert_on_spike !== undefined) subjectBody.alert_on_spike = alert_on_spike;
        if (alert_on_negative_sentiment !== undefined) subjectBody.alert_on_negative_sentiment = alert_on_negative_sentiment;
        if (alert_on_new_outlet !== undefined) subjectBody.alert_on_new_outlet = alert_on_new_outlet;
        if (alert_on_llm_visibility_change !== undefined) subjectBody.alert_on_llm_visibility_change = alert_on_llm_visibility_change;

        const r = await callMivaa('/api/v1/mention-monitoring/track', { method: 'POST', body: JSON.stringify(subjectBody), jwt, actor: { userId, workspaceId } });
        if (!r.ok) return JSON.stringify({ success: false, error: r.error || `backend ${r.status}` });
        onChunk?.({
          type: 'mention_tracking_started',
          subject_label: label,
          subject_type: kind,
          product_name: label,
          tracked: r.data?.data,
          timestamp: Date.now(),
        });
        return JSON.stringify({ success: true, data: r.data?.data });
      }

      // ── product enrolment (unchanged) ─────────────────────────────────────
      // Server-derived workspace, from the factory — never a model argument.
      const product = await getProductRow(product_id!, workspaceId);
      if (!product) return JSON.stringify({ success: false, error: `product ${product_id} not found` });

      onChunk?.({ type: 'tool_progress', status: `${action} mention monitoring for "${product.name}"...`, timestamp: Date.now() });

      if (action === 'stop') {
        if (confirm !== true) return askToStop({ action, product_id }, product.name);
        const r = await callMivaa(
          `/api/v1/mention-monitoring/products/${product_id}/track`,
          { method: 'DELETE', jwt, actor: { userId, workspaceId } },
        );
        return JSON.stringify({ success: r.ok, ...r.data });
      }
      // start
      const body: Record<string, any> = {
        run_first_refresh: true,
      };
      if (aliases?.length) body.aliases = aliases;
      if (auto_expand_aliases !== undefined) body.auto_expand_aliases = auto_expand_aliases;
      if (sources_enabled) body.sources_enabled = sources_enabled;
      if (language_codes?.length) body.language_codes = language_codes;
      if (country_codes?.length) body.country_codes = country_codes;
      if (alert_on_spike !== undefined) body.alert_on_spike = alert_on_spike;
      if (alert_on_negative_sentiment !== undefined) body.alert_on_negative_sentiment = alert_on_negative_sentiment;
      if (alert_on_new_outlet !== undefined) body.alert_on_new_outlet = alert_on_new_outlet;
      if (alert_on_llm_visibility_change !== undefined) body.alert_on_llm_visibility_change = alert_on_llm_visibility_change;

      const r = await callMivaa(
        `/api/v1/mention-monitoring/products/${product_id}/track`,
        { method: 'POST', body: JSON.stringify(body), jwt, actor: { userId, workspaceId } },
      );
      if (!r.ok) {
        return JSON.stringify({ success: false, error: r.error || `backend ${r.status}` });
      }
      onChunk?.({
        type: 'mention_tracking_started',
        product_id,
        product_name: product.name,
        tracked: r.data?.data,
        timestamp: Date.now(),
      });
      return JSON.stringify({ success: true, data: r.data?.data });
    },
    {
      name: 'track_product_mentions',
      description:
        'Start or stop mention monitoring on a catalogue PRODUCT (product_id) or on a free BRAND '
        + 'or KEYWORD subject (subject_label) — exactly one of the two. Returns the tracked_mentions '
        + 'row including alert preferences and the first-refresh outcome.',
      schema: z.object({
        product_id: z.string().optional().describe('Product UUID to track. Omit when tracking a brand or keyword.'),
        subject_label: z.string().optional().describe('Brand or keyword to track, e.g. "Materials Hub" or "porcelain tiles". Omit when tracking a product.'),
        subject_type: z.enum(['brand', 'keyword']).optional().describe('What subject_label is. Default brand.'),
        action: z.enum(['start', 'stop']).default('start'),
        confirm: z.boolean().optional().describe('Do NOT set — stop shows the user an Approve/Decline card, which sets confirm:true on approval.'),
        aliases: z.array(z.string()).optional().describe('Alternate spellings/SKUs/abbreviations to use as additional discovery queries.'),
        auto_expand_aliases: z.boolean().optional().describe('Default false. When true, an LLM (Haiku) expands the subject_label into per-word aliases on first refresh — broader recall on multi-word labels but higher cost.'),
        sources_enabled: z.record(z.boolean()).optional().describe('Per-source toggles e.g. { news:true, blogs:true, youtube:false, rss:true, llm:true }'),
        language_codes: z.array(z.string()).optional(),
        country_codes: z.array(z.string()).optional(),
        alert_on_spike: z.boolean().optional(),
        alert_on_negative_sentiment: z.boolean().optional(),
        alert_on_new_outlet: z.boolean().optional(),
        alert_on_llm_visibility_change: z.boolean().optional(),
      }),
    },
  );
};

// ───────────────────────────────────────────────────────────────────────────
// 2) get_mention_summary
// ───────────────────────────────────────────────────────────────────────────

export const createGetMentionSummaryTool = (
  userId: string,
  workspaceId: string | null,
  jwt: string | undefined,
  onChunk?: (chunk: any) => void,
) => {
  return tool(
    async ({ product_id, subject, days = 30 }) => {
      const denied = await moduleGate(workspaceId, MODULE_SLUG);
      if (denied) return denied;
      const resolved = await resolveSubjectBase({ product_id, subject }, userId, workspaceId);
      if ('error' in resolved) return JSON.stringify({ success: false, ...resolved });
      const { base, label } = resolved;
      onChunk?.({ type: 'tool_progress', status: `Loading ${days}d mention summary...`, timestamp: Date.now() });
      const r = await callMivaa(
        `${base}/summary?days=${days}`,
        { method: 'GET', jwt, actor: { userId, workspaceId } },
      );
      if (!r.ok) return JSON.stringify({ success: false, error: r.error || `backend ${r.status}` });
      const summary = r.data?.data;
      if (!summary) return JSON.stringify({ success: true, data: null, message: 'product not enrolled in mention monitoring' });
      onChunk?.({
        type: 'mention_summary',
        product_id,
        subject_label: label,
        days,
        summary,
        timestamp: Date.now(),
      });
      return JSON.stringify({ success: true, summary });
    },
    {
      name: 'get_mention_summary',
      description: 'Fetch the rolling mention summary for a product, brand or keyword: total count, sentiment breakdown, top outlets. Give EITHER product_id OR subject. 0 credits.',
      schema: z.object({
        product_id: z.string().optional().describe('Product UUID, for a product enrolment.'),
        subject: z.string().optional().describe('A tracked brand or keyword — its name, or its tracked-subject UUID.'),
        days: z.number().int().min(1).max(180).default(30),
      }),
    },
  );
};

// ───────────────────────────────────────────────────────────────────────────
// 3) check_llm_visibility
// ───────────────────────────────────────────────────────────────────────────

/** A null share of voice is NO VERDICT (no probe answered), never 0%. */
// deno-lint-ignore no-explicit-any
function summarizeVisibilitySnapshot(s: any): unknown {
  if (!s || s.present === false) return { present: false, ...(s?.error ? { error: s.error } : {}) };
  const perModel = Object.entries((s.per_model ?? {}) as Record<string, any>).map(([model, d]) => ({
    model,
    status: d.status,
    share_of_voice: d.share_of_voice ?? null,
    avg_rank: Array.isArray(d.positions) && d.positions.length
      ? Math.round((d.positions.reduce((a: number, b: number) => a + b, 0) / d.positions.length) * 10) / 10
      : null,
    answered: d.answered, failed: d.failed,
    sentiment: d.sentiment?.score ?? d.sentiment?.label ?? null,
    ...(d.error ? { error: String(d.error).slice(0, 160) } : {}),
  }));
  return {
    present: true,
    run_at: s.run_at,
    probes: { total: s.total_probes, answered: s.answered_probes, failed: s.failed_probes },
    share_of_voice: s.share_of_voice ?? null,
    avg_rank: s.avg_position ?? null,
    sentiment: s.sentiment?.score ?? s.sentiment?.label ?? null,
    ghost_citations: s.citations?.ghost_citations ?? null,
    brand_cited: s.citations?.brand_cited ?? null,
    per_model: perModel,
    top_competitors: (s.top_competitors ?? []).slice(0, 5).map((c: any) => Array.isArray(c) ? { name: c[0], mentions: c[1] } : c),
    ...(s.probe_error_sample ? { probe_error_sample: String(s.probe_error_sample).slice(0, 200) } : {}),
  };
}

// deno-lint-ignore no-explicit-any
function summarizeVisibilityTrend(t: any): unknown {
  if (!t || t.present === false || !Array.isArray(t.points) || t.points.length === 0) {
    return { present: false, ...(t?.error ? { error: t.error } : {}) };
  }
  const first = t.points[0];
  const last = t.points[t.points.length - 1];
  const delta = t.change?.share_of_voice;
  const direction = delta == null ? 'not comparable' : delta > 0.02 ? 'up' : delta < -0.02 ? 'down' : 'flat';
  return {
    present: true,
    days: t.days,
    runs: t.points.length,
    first: { run_at: first.run_at, share_of_voice: first.share_of_voice, avg_rank: first.avg_position },
    last: { run_at: last.run_at, share_of_voice: last.share_of_voice, avg_rank: last.avg_position },
    direction,
    share_of_voice_change: delta ?? null,
    avg_rank_change: t.change?.avg_position ?? null,
    ...(t.change?.not_comparable_reason ? { not_comparable_reason: t.change.not_comparable_reason } : {}),
  };
}

export const createCheckLlmVisibilityTool = (
  userId: string,
  /** Attribution for the usage row; the probe fee stays on the personal balance. */
  workspaceId: string | null,
  jwt: string | undefined,
  onChunk?: (chunk: any) => void,
) => {
  return tool(
    async ({ product_id, subject, models, force_run }) => {
      const denied = await moduleGate(workspaceId, MODULE_SLUG);
      if (denied) return denied;
      const resolved = await resolveSubjectBase({ product_id, subject }, userId, workspaceId);
      if ('error' in resolved) return JSON.stringify({ success: false, ...resolved });
      const { base, label } = resolved;
      // If force_run, debit + run probe; otherwise return latest cached snapshot
      if (force_run) {
        const ok = await debit(userId, workspaceId, LLM_PROBE_CREDITS, 'mention.llm_probe', product_id);
        if (!ok) return JSON.stringify({ success: false, error: 'insufficient credits' });
        onChunk?.({ type: 'tool_progress', status: 'Running LLM visibility probe across models...', timestamp: Date.now() });
        let r: { ok: boolean; status: number; data?: any; error?: string };
        try {
          r = await callMivaa(`${base}/probe-llm`, { method: 'POST', body: JSON.stringify({ models }), jwt, actor: { userId, workspaceId } });
        } catch (probeErr) {
          // Network or unexpected error — refund and surface
          await refund(userId, workspaceId, LLM_PROBE_CREDITS, 'mention.llm_probe', product_id);
          return JSON.stringify({ success: false, error: probeErr instanceof Error ? probeErr.message : 'probe-llm failed' });
        }
        if (!r.ok) {
          await refund(userId, workspaceId, LLM_PROBE_CREDITS, 'mention.llm_probe', product_id);
          return JSON.stringify({ success: false, error: r.error || `backend ${r.status}` });
        }
      }
      // Read latest snapshot
      const sn = await callMivaa(`${base}/llm-visibility`, { method: 'GET', jwt, actor: { userId, workspaceId } });
      if (!sn.ok) return JSON.stringify({ success: false, error: sn.error || `backend ${sn.status}` });
      const snapshot = sn.data?.data;
      // The trend is the answer to "is that better or worse than last month", which is the
      // question anybody asking about visibility is actually asking. Free — it reads the
      // same rows the snapshot came from.
      const tr = await callMivaa(`${base}/llm-visibility-trend?days=90`, { method: 'GET', jwt, actor: { userId, workspaceId } });
      const trend = tr.ok ? tr.data?.data : null;
      onChunk?.({
        type: 'llm_visibility_result',
        product_id,
        subject_label: label,
        snapshot,
        trend,
        forced: !!force_run,
        credits_used: force_run ? LLM_PROBE_CREDITS : 0,
        timestamp: Date.now(),
      });
      return JSON.stringify({
        success: true,
        subject: label,
        visibility: wrapUntrusted('AI answers and the sources they cited', JSON.stringify(summarizeVisibilitySnapshot(snapshot))),
        trend: summarizeVisibilityTrend(trend),
        credits_used: force_run ? LLM_PROBE_CREDITS : 0,
      });
    },
    {
      name: 'check_llm_visibility',
      description: 'Inspect how a product, brand or keyword appears in AI answers (Haiku, GPT-5 mini, Gemini, Sonar). Returns share-of-voice, average rank, sentiment per model, which sources the answers cited, ghost citations (our page used as a source without naming us), competitors, and the 90-day trend. Give EITHER product_id OR subject (the tracked brand/keyword name). Set force_run:true to fire a fresh probe (2 credits); otherwise reads the most recent snapshot (0 credits).',
      schema: z.object({
        product_id: z.string().optional().describe('Product UUID, for a product enrolment.'),
        subject: z.string().optional().describe('A tracked brand or keyword — its name, or its tracked-subject UUID. Use this for anything that is not a catalog product.'),
        models: z.array(z.string()).optional().describe('Subset of the tier configured for this subject. Cheap: claude-haiku-5-5, gemini-4-hydrogen, sonar. Frontier: claude-opus-5-5, gemini-4-carbon, sonar-pro.'),
        force_run: z.boolean().default(false).describe('If true, fires a new probe run instead of reading the latest snapshot.'),
      }),
    },
  );
};

// ───────────────────────────────────────────────────────────────────────────
// 4) find_negative_mentions
// ───────────────────────────────────────────────────────────────────────────

export const createFindNegativeMentionsTool = (
  userId: string,
  workspaceId: string | null,
  jwt: string | undefined,
  onChunk?: (chunk: any) => void,
) => {
  return tool(
    async ({ product_id, subject, days = 30, limit = 25 }) => {
      const denied = await moduleGate(workspaceId, MODULE_SLUG);
      if (denied) return denied;
      const resolved = await resolveSubjectBase({ product_id, subject }, userId, workspaceId);
      if ('error' in resolved) return JSON.stringify({ success: false, ...resolved });
      const { base, label } = resolved;
      onChunk?.({ type: 'tool_progress', status: 'Loading negative-sentiment mentions...', timestamp: Date.now() });
      const r = await callMivaa(
        `${base}/history?days=${days}&sentiment=negative&limit=${limit}`,
        { method: 'GET', jwt, actor: { userId, workspaceId } },
      );
      if (!r.ok) return JSON.stringify({ success: false, error: r.error || `backend ${r.status}` });
      const rows = r.data?.data || [];
      onChunk?.({
        type: 'mention_feed',
        product_id,
        subject_label: label,
        days,
        sentiment_filter: 'negative',
        rows,
        timestamp: Date.now(),
      });
      return JSON.stringify({
        success: true,
        count: rows.length,
        rows: wrapUntrusted('mentions found on third-party pages', JSON.stringify(rows.slice(0, 10))),
        all_returned_via_chunk: rows.length > 10,
      });
    },
    {
      name: 'find_negative_mentions',
      description: 'List recent negative-sentiment mentions for a product, brand or keyword. Useful for reputation triage. Give EITHER product_id OR subject.',
      schema: z.object({
        product_id: z.string().optional().describe('Product UUID, for a product enrolment.'),
        subject: z.string().optional().describe('A tracked brand or keyword — its name, or its tracked-subject UUID.'),
        days: z.number().int().min(1).max(180).default(30),
        limit: z.number().int().min(1).max(100).default(25),
      }),
    },
  );
};
