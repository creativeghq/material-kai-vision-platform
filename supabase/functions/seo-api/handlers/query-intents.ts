/** seo-api `query_intents` — sort the site's unsorted Search Console queries into buyers, researchers and the rest. */

import { createClient } from '@supabase/supabase-js';
import { jsonResponse } from '../../_shared/http.ts';
import { corsHeaders } from '../../_shared/cors.ts';
import { authenticate, userHasWorkspaceCapability } from '../../_shared/auth.ts';
import { assertEntitled } from '../../_shared/entitlement.ts';
import { callClaudeMessages } from '../../_shared/ai-client.ts';
import { getToolPrompt } from '../../_shared/prompt-utils.ts';
import type { DbClient } from '../../_shared/supabase-client.ts';
import { QUERY_INTENT_BATCH, QUERY_INTENT_PER_RUN, QUERY_INTENTS } from '../../_shared/seo/queryIntent.generated.ts';
import { refundStage, reserveStage, settleStage, tokenCeiling, tokenCredits, type StageWallet } from './stage-billing.ts';
import { serpValue } from './untrusted.ts';
import { wrapUntrusted } from '../../_shared/untrusted.ts';
import { inBatches, readVerdicts, type JudgedQuery } from './query-intent-rules.ts';

export const QUERY_INTENT_MODEL = 'claude-haiku-5-5';
const MAX_INPUT_TOKENS = 8000;
const MAX_OUTPUT_TOKENS = 5000;
const MAX_QUERY_CHARS = 100;

const SCHEMA = {
  type: 'object',
  properties: {
    queries: {
      type: 'array',
      items: {
        type: 'object',
        properties: { n: { type: 'integer' }, intent: { type: 'string', enum: [...QUERY_INTENTS] }, confidence: { type: 'integer' } },
        required: ['n', 'intent', 'confidence'],
        additionalProperties: false,
      },
    },
  },
  required: ['queries'],
  additionalProperties: false,
};

interface Open { norm: string; keyword: string }
interface BatchResult { judged: JudgedQuery[]; credits: number | null; error: string | null }

export async function handleQueryIntents(req: Request, body: any): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  const auth = await authenticate(req);
  if (!auth.success || !auth.userId) return jsonResponse({ success: false, error: auth.error || 'Unauthorized' }, 401);
  const userId = auth.userId;
  const supabase = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '') as DbClient;
  let wallet: StageWallet | null = null;
  let reserved = 0;
  try {
    const websiteId = typeof body.website_id === 'string' ? body.website_id : null;
    if (!websiteId) return jsonResponse({ success: false, error: 'website_id is required' }, 400);
    const { data: site } = await supabase.from('user_websites')
      .select('id, workspace_id, url, display_name').eq('id', websiteId).maybeSingle();
    if (!site || !(await userHasWorkspaceCapability(supabase, userId, site.workspace_id, 'marketing.seo'))) {
      return jsonResponse({ success: false, error: 'Website not found' }, 404);
    }
    const ent = await assertEntitled(supabase, site.workspace_id, 'seo-toolkit');
    if (!ent.ok) return ent.response;

    const { data: open, error: openErr } = await supabase.rpc('seo_queries_to_sort', {
      p_website_id: websiteId, p_days: Number.isInteger(body.days) ? body.days : 28, p_limit: QUERY_INTENT_PER_RUN,
    });
    if (openErr) throw new Error(`Could not read the site's queries: ${openErr.message}`);
    const queries = (open?.queries ?? []) as Open[];
    const total = Number(open?.total ?? 0);
    const batches = inBatches(queries, QUERY_INTENT_BATCH);
    const ceiling = batches.length
      ? await tokenCeiling(supabase, QUERY_INTENT_MODEL, MAX_INPUT_TOKENS * batches.length, MAX_OUTPUT_TOKENS * batches.length, 5 * batches.length)
      : 0;
    if (body.estimate === true) {
      return jsonResponse({ success: true, data: { unsorted: total, this_run: queries.length, max_credits: ceiling } });
    }
    if (!queries.length) {
      return jsonResponse({ success: true, data: { sorted: 0, buyers: 0, failed: 0, remaining: 0, credits_used: 0, note: 'Every query in this window is already sorted.' } });
    }

    const about = await aboutSite(supabase, site);
    const system = await getToolPrompt(supabase, 'seo_query_intent');
    wallet = { userId, workspaceId: site.workspace_id, opType: 'seo_query_intents' };
    const hold = await reserveStage(supabase, wallet, ceiling, `Sort search queries by buyer: ${site.url}`, { website_id: websiteId });
    if (!hold.ok) return jsonResponse({ success: false, code: 'insufficient_credits', error: hold.error }, 402);
    reserved = ceiling;

    const results = await Promise.all(batches.map((b) => judgeBatch(supabase, b, { about, system, userId, workspaceId: site.workspace_id })));
    const judged = results.flatMap((r) => r.judged);
    const firstError = results.find((r) => r.error)?.error ?? null;
    if (!judged.length) throw new Error(`No query could be sorted: ${firstError ?? 'the model returned no verdicts'}. Nothing was charged.`);

    const { error: saveErr } = await supabase.rpc('save_seo_query_intents', {
      p_website_id: websiteId, p_model: QUERY_INTENT_MODEL, p_rows: judged,
    });
    if (saveErr) throw new Error(`Could not save the verdicts: ${saveErr.message}`);
    const actual = results.some((r) => r.credits === null) ? null : results.reduce((s, r) => s + (r.credits ?? 0), 0);
    const charged = await settleStage(supabase, wallet, reserved, actual, { website_id: websiteId, sorted: judged.length });
    reserved = 0;

    return jsonResponse({
      success: true,
      data: {
        sorted: judged.length, buyers: judged.filter((j) => j.intent === 'buyer').length,
        failed: queries.length - judged.length, remaining: Math.max(total - judged.length, 0),
        credits_used: charged, note: firstError,
      },
    });
  } catch (error: any) {
    if (wallet && reserved > 0) await refundStage(supabase, wallet, reserved, String(error?.message ?? error));
    console.error('[seo-query-intents] Error:', error);
    return jsonResponse({ success: false, error: error?.message || 'Could not sort the queries' }, 500);
  }
}

/** What the site itself says it sells: its name and its homepage titles and descriptions. */
async function aboutSite(supabase: DbClient, site: { id: string; url: string; display_name: string | null }): Promise<string> {
  const root = site.url.replace(/\/+$/, '');
  const { data } = await supabase.from('user_website_pages').select('title, description')
    .eq('website_id', site.id).in('url', [root, `${root}/`, `${root}/el`, `${root}/en`]);
  const lines = ((data ?? []) as { title: string | null; description: string | null }[])
    .map((p) => serpValue([p.title, p.description].filter(Boolean).join(': '), 400)).filter(Boolean);
  return [`Site: ${serpValue(site.display_name ?? root, 200)} (${serpValue(root, 200)})`, ...new Set(lines)].join('\n');
}

async function judgeBatch(
  supabase: DbClient, batch: Open[], ctx: { about: string; system: string; userId: string; workspaceId: string },
): Promise<BatchResult> {
  try {
    const list = batch.map((q, i) => `${i + 1}. ${serpValue(q.keyword, MAX_QUERY_CHARS)}`).join('\n');
    const res = await callClaudeMessages({
      model: QUERY_INTENT_MODEL,
      max_tokens: MAX_OUTPUT_TOKENS,
      system: ctx.system,
      messages: [{ role: 'user', content: wrapUntrusted('site text and search queries', `<site>\n${ctx.about}\n</site>\n\n<search_queries>\n${list}\n</search_queries>`) }],
      output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
    }, { task: 'seo_query_intents', userId: ctx.userId, workspaceId: ctx.workspaceId, timeoutMs: 90_000 });
    const credits = await tokenCredits(supabase, QUERY_INTENT_MODEL, res.usage ?? {});
    if (res.stop_reason === 'refusal' || res.stop_reason === 'max_tokens') {
      return { judged: [], credits, error: `A batch of ${batch.length} queries stopped early (${res.stop_reason})` };
    }
    const out = JSON.parse(res.content?.find((b) => b.type === 'text')?.text ?? '');
    return { judged: readVerdicts(out?.queries, batch), credits, error: null };
  } catch (e) {
    return { judged: [], credits: 0, error: `A batch of ${batch.length} queries failed: ${(e as Error).message.slice(0, 200)}` };
  }
}
