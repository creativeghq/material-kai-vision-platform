import { CLAUDE_HAIKU } from '../../_shared/claude-models.ts';
import { loadPrompt, renderPromptTemplate, z } from './runtime.ts';

// ── Orchestrator routing (Agent Fabric) ──────────────────────────────
// When the client sends the orchestrator agent id ('orchestrator'/'jarvis'/'auto'),
// JARVIS picks the specialist whose remit fits and the turn runs AS that agent —
// the user never switches agents manually. Only the runnable function-tier agents
// are routable (sandbox agents developer/qa-reviewer are not chat-executable here).
export const ORCHESTRATOR_IDS = new Set(['orchestrator', 'jarvis', 'auto']);
export const ROUTABLE_SPECIALISTS: { slug: string; name: string; blurb: string }[] = [
  { slug: 'interior-designer', name: 'Vision', blurb: 'interior design, designing a kitchen, bathroom or outdoor space from a written spec (dimensions, module layout, finishes) — even when it also asks for suppliers, room redesign, image or 3D generation, virtual staging, lighting, moodboards, presentation sheets' },
  // The knowledge-base clause is not padding: nearly every published kb_doc is product-as-
  // PRACTICE (discovery, roadmaps, JTBD) while every other blurb here says product-as-GOODS, so
  // without it "what is product discovery?" matches no specialist and is answered unsearched.
  { slug: 'product-business', name: 'Pepper', blurb: 'building or publishing catalogs, B2B manufacturer research, company/contact enrichment and CRM, product knowledge-graph (provenance, brand, related products, specs), tech radar, job research; ALSO any question answerable from the workspace knowledge base — product-management practice, product discovery, roadmaps, frameworks, internal playbooks and "what do our docs say about X"' },
  { slug: 'marketing', name: 'Edith', blurb: 'SEO keyword/SERP research and audits, backlinks, site crawls, SEO article writing, brand-mention monitoring, LLM visibility; Google Ads — account figures, audits, drafting and launching search campaigns, budgets, keywords and negatives; Creative Studio — turning a campaign brief into an approved plan of captions, images and videos and generating it' },
  { slug: 'erp', name: 'Trinity', blurb: 'creating client quotes and quote PDFs, pricing, customer or supplier financial overviews, price history, recording business expenses / supplier bills / payables (rent, utilities, fees); stock and warehouse levels — on-hand quantities, what is low or out of stock, reorder thresholds' },
  { slug: 'social-media', name: 'Hermes', blurb: 'publishing or scheduling social-media posts, social analytics, best time to post' },
  { slug: 'property-advisor', name: 'Baxter', blurb: 'real estate — property listings, instant valuations, viewings, offers, buyer/seller lead matching, portal syndication, lettings (tenancies, rent, maintenance)' },
];

/**
 * Classify the user message → a specialist slug (or null = generalist/JARVIS).
 * The answer is a server-constrained enum + confidence (invariant 9), logged to ai_usage_logs;
 * below `system_settings.agent_router.min_confidence` the generalist keeps the turn.
 */
export async function routeToSpecialist(
  supabase: any, userInput: string, ids: { userId?: string; workspaceId?: string; turnId?: string | null } = {}, earlier: string[] = [],
): Promise<{ specialist: { slug: string; name: string } | null; answeredFromRecords: boolean }> {
  // Every failure below keeps the document search: only a clear verdict may turn it off.
  const unrouted = { specialist: null, answeredFromRecords: false };
  try {
    if (!userInput || !userInput.trim()) return unrouted;
    const menu = ROUTABLE_SPECIALISTS.map((s) => `- ${s.slug}: ${s.blurb}`).join('\n');

    let routerPrompt: string;
    try {
      routerPrompt = renderPromptTemplate(
        await loadPrompt(supabase, 'tool', 'agent_router'),
        { menu },
      );
    } catch (promptErr) {
      // Missing row or unreachable store. Either way we cannot classify; say so loudly and let
      // the generalist take the turn rather than inventing an instruction here.
      console.error(
        '[agent-chat] orchestrator routing DISABLED — could not load the `agent_router` prompt. ' +
        'Every orchestrator turn will run on the generalist until it is restored ' +
        '(/admin/ai-configs → Agent Router):',
        promptErr,
      );
      return unrouted;
    }

    const { data: threshold, error: thresholdErr } = await supabase.rpc('agent_router_min_confidence');
    const minConfidence = Number(threshold?.min_confidence);
    if (thresholdErr || !Number.isFinite(minConfidence)) {
      console.error('[agent-chat] orchestrator routing DISABLED — agent_router_min_confidence():', thresholdErr?.message ?? 'no value');
      return unrouted;
    }

    const { generateStructuredWithClaude } = await import('../../_shared/ai-client.ts');
    const slugs = ROUTABLE_SPECIALISTS.map((s) => s.slug) as [string, ...string[]];
    const schema = z.object({
      specialist: z.enum(['none', ...slugs]),
      confidence: z.number().min(0).max(1),
      answer_source: z.enum(['documents', 'records']),
    });
    const question = earlier.length
      ? `Earlier messages from the same person:\n${earlier.map((m) => `- ${m.slice(0, 200)}`).join('\n')}\n\nRoute this message:\n${userInput.slice(0, 2000)}`
      : userInput.slice(0, 2000);
    const res = await generateStructuredWithClaude(question, schema, {
      model: CLAUDE_HAIKU, systemPrompt: routerPrompt, maxTokens: 200,
      task: 'agent_router', userId: ids.userId, workspaceId: ids.workspaceId,
    });
    const { specialist, confidence, answer_source } = res.output as { specialist: string; confidence: number; answer_source: 'documents' | 'records' };
    const answeredFromRecords = answer_source === 'records';
    if (ids.workspaceId) {
      const { recordClassifierVerdict } = await import('../../_shared/classifier-outcomes.ts');
      const { JUDGE_TASK, judgeVerdict } = await import('../../_shared/classifier-judge.ts');
      const verdict = {
        classifier: 'agent_router' as const, workspace_id: ids.workspaceId,
        subject_ref: `agent_turn:${ids.turnId ?? crypto.randomUUID()}`,
        model_verdict: specialist, model_confidence: confidence, model: CLAUDE_HAIKU,
        verdict_at: new Date().toISOString(),
        inputs: { question: question.slice(0, 600), min_confidence: minConfidence, options: ['none', ...slugs] },
      };
      await recordClassifierVerdict(supabase, verdict);
      judgeVerdict(supabase, verdict, async (model) => {
        const j = await generateStructuredWithClaude(question, schema, {
          model, systemPrompt: routerPrompt, maxTokens: 2000,
          task: JUDGE_TASK, workspaceId: ids.workspaceId, unbilledReason: 'system_initiated',
        });
        const out = j.output as { specialist: string; confidence: number };
        return { verdict: out.specialist, confidence: out.confidence };
      });
    }
    if (specialist === 'none' || confidence < minConfidence) return { specialist: null, answeredFromRecords };
    const hit = ROUTABLE_SPECIALISTS.find((s) => s.slug === specialist);
    return { specialist: hit ? { slug: hit.slug, name: hit.name } : null, answeredFromRecords };
  } catch (e) {
    console.error('[agent-chat] routing failed — generalist takes the turn:', e instanceof Error ? e.message : e);
    return unrouted;
  }
}
