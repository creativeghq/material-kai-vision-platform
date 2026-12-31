/** The two AI readings behind a corrected fact on the website, and the limit in front of them (#722). */

import { callClaudeMessages } from './ai-client.ts';
import { loadPrompt } from './prompt-utils.ts';
import { wrapUntrusted } from './untrusted.ts';

const FIELDS = ['material', 'thickness_mm', 'rectified', 'waterAbsorption', 'frostResistant', 'slip', 'pei', 'shadeVariation'] as const;
const nullable = (type: string) => ({ anyOf: [{ type }, { type: 'null' }] });
const READ_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['page_is_about_series', 'facts'],
  properties: {
    page_is_about_series: { type: 'boolean' },
    facts: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['field', 'value', 'quote', 'scope'],
        properties: { field: { type: 'string', enum: FIELDS }, value: { type: 'string' }, quote: { type: 'string' }, scope: { type: 'string', enum: ['whole_series', 'some_versions', 'unclear'] } },
      },
    },
  },
};
const CONFIRM_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['verdicts'],
  properties: {
    verdicts: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['field', 'agrees', 'why'],
        properties: { field: { type: 'string', enum: FIELDS }, agrees: { type: 'boolean' }, why: nullable('string') },
      },
    },
  },
};
const STEPS = {
  read: { prompt: 'website_facts_reader', schema: READ_SCHEMA },
  confirm: { prompt: 'website_facts_second_reader', schema: CONFIRM_SCHEMA },
} as const;
/** The dearest single reading: a page at its cap and a full answer. Kept free before each call. */
const RESERVE_USD = 0.12;
const PAGE_CHARS = 60_000;

export type ReadRequest = { step: keyof typeof STEPS; series: string; maker: string; page: string; url: string; claims?: unknown };

// deno-lint-ignore no-explicit-any
export async function readFacts(db: any, runId: string, r: ReadRequest): Promise<{ stopped: string } | { result: unknown; cost_usd: number | null }> {
  const { data: run, error } = await db.from('agent_runs').select('id, status, background_agents!inner(agent_type, model)').eq('id', runId).maybeSingle();
  if (error) throw new Error(`run lookup failed: ${error.message}`);
  if (!run || run.status !== 'processing' || run.background_agents.agent_type !== 'website-facts') return { stopped: 'This run is not open.' };
  const { data: budget, error: budgetErr } = await db.rpc('website_quality_ai_budget', { p_agent: 'website-facts' });
  if (budgetErr) throw new Error(`budget lookup failed: ${budgetErr.message}`);
  if (!(Number(budget?.left_usd) >= RESERVE_USD)) return { stopped: `The weekly limit of $${budget?.limit_usd} is reached.` };

  const step = STEPS[r.step];
  const system = await loadPrompt(db, 'tool', step.prompt);
  const about = JSON.stringify({ maker: r.maker, series: r.series, page: r.url, ...(r.step === 'confirm' ? { claims: r.claims } : {}) });
  const res = await callClaudeMessages({
    model: run.background_agents.model, max_tokens: 3000, system,
    output_config: { format: { type: 'json_schema', schema: step.schema } },
    messages: [{ role: 'user', content: `${about}\n\n${wrapUntrusted('maker page', r.page.slice(0, PAGE_CHARS))}` }],
  }, { task: `website-facts-${r.step}`, unbilledReason: 'system_initiated', agentRunId: runId, timeoutMs: 110_000 });
  if (res.stop_reason !== 'end_turn') throw new Error(`the model stopped with ${res.stop_reason}`);
  const text = res.content?.find((c) => c.type === 'text')?.text;
  return { result: JSON.parse(text ?? ''), cost_usd: res.cost?.rawUsd ?? null };
}
