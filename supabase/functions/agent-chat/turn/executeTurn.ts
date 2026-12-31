import { describeProviderFailure } from '../../_shared/provider-failure.ts';
import { captureException } from '../../_shared/sentry.ts';
import { turnProducedWork } from '../../_shared/tool-result-shape.ts';
import { AGENT_CONFIGS } from '../agents.ts';
import { checkAgentAccess } from '../lib/access.ts';
import { billSideCall } from '../lib/billing.ts';
import { createAgentGraph } from '../lib/graph.ts';
import { getModelForAgent, getModelNameForAgent } from '../lib/models.ts';
import { ORCHESTRATOR_IDS, routeToSpecialist } from '../lib/routing.ts';
import { clampToolsForCustomer, loadPrompt, MAIN_MODEL, modelOpus, resolveTurnClock, supabase } from '../lib/runtime.ts';
import type { TurnIdentity } from '../lib/toolLog.ts';
import type { OnChunk } from '../tools/binding.ts';
import { askedBefore, prepareConversation } from './conversation.ts';
import { resolveCustomerThread } from './customerThread.ts';
import { demoReply } from './demo.ts';
import { muffler, runDirectTool } from './directTool.ts';
import { conversationPictures } from './media.ts';
import { buildSystemPrompt } from './systemPrompt.ts';
import { bindTools, describeBoundTools } from './toolBinder.ts';
import { auditAgentsOnce, selectTools } from './toolkits.ts';
import type { TurnRequest, TurnResult } from './types.ts';

/** Researching the open web takes more steps than answering from our own records. */
const RESEARCH_TOOLS = ['web_search', 'web_fetch', 'web_research_validate', 'b2b_company_search', 'b2b_manufacturer_search', 'b2b_research_validate', 'company_website_scrape', 'scrape_materials_from_url'];

/** Runs one turn, from who should answer it to the answer itself. */
export async function executeAgent(request: TurnRequest): Promise<TurnResult> {
  // One muffler for the whole turn: the tools are built on it, so a trial run can be kept quiet.
  const quiet = muffler(request.onChunk);
  const turn: TurnRequest = { ...request, onChunk: quiet.onChunk };
  const { workspaceId, userId, userInput, userRole, images, conversationId, directTool, onChunk } = turn;
  const forCustomer = turn.audience === 'customer';
  auditAgentsOnce();

  const { agentId, answeredFromRecords } = await chooseAgent(turn);
  const config = AGENT_CONFIGS[agentId];
  // A customer turn keeps the agent's whole brain and loses almost all of its hands. The person's
  // toolkit choice cannot widen that.
  const permitted = forCustomer ? clampToolsForCustomer(config.tools) : config.tools;
  const selection = selectTools(agentId, permitted, forCustomer ? [] : turn.selectedToolkits ?? [], forCustomer);

  const [thread, pictures] = await Promise.all([
    resolveCustomerThread(forCustomer ? turn.customerThreadId : null, workspaceId),
    conversationPictures(turn.messages, images, userId),
  ]);
  if (agentId === 'demo') return { text: demoReply(userInput), routedAgentId: agentId };

  const clock = resolveTurnClock(turn.clientTimezone);
  const who: TurnIdentity = { userId, workspaceId, conversationId, agentId, turnId: turn.turnId };

  if (directTool) {
    const { tools } = await bindTools(turn, agentId, selection, thread, pictures, clock.today);
    const result = await runDirectTool(directTool, tools, quiet, who);
    return { ...result, boundTools: describeBoundTools(tools), routedAgentId: agentId };
  }

  const [prompt, bound] = await Promise.all([
    buildSystemPrompt(turn, agentId, selection, thread, pictures, clock),
    bindTools(turn, agentId, selection, thread, pictures, clock.today),
  ]);
  const { tools } = bound;
  const { systemCachePrefix, lessonsInjected, lessonIds } = prompt;
  let systemPrompt = prompt.systemPrompt + bound.promptBlock;
  systemPrompt += await knowledgeFor(turn, who, tools, answeredFromRecords);
  const conversation = await prepareConversation(turn, agentId);
  systemPrompt += conversation.block;

  const modelName = getModelNameForAgent(agentId, turn.modelOverride);
  const stepBudget = tools.some((t: any) => RESEARCH_TOOLS.includes(t?.name)) ? 20 : 10;
  const agentGraph = createAgentGraph({
    model: getModelForAgent(agentId, turn.modelOverride),
    tools,
    onChunk,
    // Vision answered in words when it was asked to draw.
    forceToolCall: agentId === 'interior-designer' && tools.length > 0,
    maxIterations: stepBudget,
    who,
    abortSignal: turn.abortSignal,
  });

  try {
    const result = await agentGraph.invoke({ messages: conversation.messages, systemPrompt, systemCachePrefix });
    const toolResults: any[] = result.toolResults ?? [];
    let finalText: string = result.finalResponse || unwrittenReply(result, stepBudget);
    const form = await askWithForm(turn, agentId, tools, systemPrompt, finalText, toolResults);
    if (form) {
      finalText = 'I need a couple of details — the form is on screen.';
      toolResults.push(form);
    }
    const { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, cacheWrite1hTokens, turnCount } = result;
    return {
      text: finalText,
      materialResults: result.collectedProducts.length > 0 ? { products: result.collectedProducts } : undefined,
      toolResults: toolResults.length > 0 ? toolResults : undefined,
      generationJob: result.generationJob,
      boundTools: describeBoundTools(tools),
      lessonsInjected,
      lessonIds,
      routedAgentId: agentId,
      usage: {
        inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, cacheWrite1hTokens, turnCount, modelName,
        // Cached tokens are reported beside input_tokens, not inside it.
        totalTokens: inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens,
      },
    };
  } catch (graphError) {
    // A disconnect is a cancellation for the handler, never a provider failure.
    if (turn.abortSignal?.aborted || (graphError instanceof Error && graphError.name === 'AbortError')) throw graphError;
    console.error('❌ LangGraph execution error:', graphError);
    // The failure is answered inside a 200, so nothing further up reports it.
    void captureException(
      graphError instanceof Error ? graphError : new Error(String(graphError)),
      { tags: { function_name: 'agent-chat', agent_id: agentId }, extra: { requestedAgentId: request.agentId } },
    ).catch(() => {});
    const failure = describeProviderFailure(graphError);
    return {
      text: failure.message,
      failed: true,
      failureCode: failure.code,
      routedAgentId: agentId,
      usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 0, modelName, turnCount: 0 },
    };
  }
}

/** Who answers: the agent that was asked, or the one JARVIS picks for the message. */
async function chooseAgent(turn: TurnRequest): Promise<{ agentId: string; answeredFromRecords: boolean }> {
  const { userInput, images, userRole, userId, workspaceId, turnId, onChunk } = turn;
  let agentId = turn.agentId;
  let answeredFromRecords = false;
  // A direct run names its tool, so there is nothing to classify; the generalist binds every toolkit.
  if (turn.directTool && ORCHESTRATOR_IDS.has(agentId)) {
    agentId = 'kai';
  } else if (ORCHESTRATOR_IDS.has(agentId)) {
    const verdict = await routeToSpecialist(supabase, userInput, { userId, workspaceId, turnId }, askedBefore(turn.messages).slice(-2));
    const routed = verdict.specialist;
    answeredFromRecords = verdict.answeredFromRecords;
    // The handler admitted the ORCHESTRATOR; a specialist this role may not open is not run.
    if (routed && AGENT_CONFIGS[routed.slug] && checkAgentAccess(userRole, routed.slug).allowed) {
      onChunk?.({ type: 'agent_routed', to: routed.slug, name: routed.name, timestamp: Date.now() });
      console.log(`[agent-chat] routed ${turn.agentId} → ${routed.slug} (${routed.name})`);
      agentId = routed.slug;
    } else if (images.length > 0 && userInput.trim().length < 20 && checkAgentAccess(userRole, 'interior-designer').allowed) {
      // The router reads only text, so a photo with barely a word goes to the image specialist.
      onChunk?.({ type: 'agent_routed', to: 'interior-designer', name: 'Vision', timestamp: Date.now() });
      agentId = 'interior-designer';
    } else {
      agentId = 'kai';
    }
  }
  const config = AGENT_CONFIGS[agentId];
  if (!config) throw new Error(`Unknown agent: ${agentId}`);
  // An old alias (search, insights, seo) carries the id of the agent it became.
  return { agentId: config.id, answeredFromRecords };
}

/** What the workspace's own documents say about the question; an ungrounded answer beats none. */
async function knowledgeFor(turn: TurnRequest, who: TurnIdentity, tools: any[], answeredFromRecords: boolean): Promise<string> {
  try {
    const { groundTurnInWorkspaceKnowledge } = await import('../../_shared/knowledge-grounding.ts');
    const grounding = await groundTurnInWorkspaceKnowledge({
      tools,
      userInput: turn.userInput,
      isDirectToolRun: false,
      answeredFromRecords,
      onChunk: turn.onChunk,
      observability: { supabase, ...who },
    });
    console.log(
      `[grounding] ${grounding.checked ? `checked, ${grounding.sections} section(s) injected` : `skipped (${grounding.skippedReason})`}`,
    );
    return grounding.block || '';
  } catch (groundErr) {
    console.warn('[grounding] skipped after error:', groundErr);
    return '';
  }
}

/** The sentence for a turn that ended with no text, saying which of three different things happened. */
function unwrittenReply(result: any, stepBudget: number): string {
  const toolRuns = result.toolResults?.length ?? 0;
  console.warn('[agent-chat] the model ended the turn with no text', JSON.stringify({
    iteration: result.iteration, stepBudget, toolResults: toolRuns, outputTokens: result.outputTokens, turnCount: result.turnCount,
  }));
  if (result.iteration >= stepBudget) {
    return 'I ran out of processing steps on this turn and could not write up what I found. '
      + 'Ask me to continue and I will pick up from a narrower scope.';
  }
  if (toolRuns > 0) {
    return 'I ran the steps below but stopped before writing them up. The results are here -- '
      + 'ask me to summarise them and I will work from what I already have.';
  }
  return 'I stopped without writing a reply, and nothing here says why. Send that again, or '
    + 'narrow it, and if it happens twice tell the operator -- the turn is logged.';
}

/** A question asked in prose, on a turn that did nothing else, is asked again as a form. */
async function askWithForm(
  turn: TurnRequest, agentId: string, tools: any[], systemPrompt: string, finalText: string, toolResults: any[],
): Promise<{ tool: string; args: unknown; result: string } | null> {
  try {
    const requestInputTool = tools.find((t: any) => t?.name === 'request_input');
    if (!requestInputTool || !/\?/.test(finalText)) return null;
    if (toolResults.some((tr: any) => tr?.tool === 'request_input') || turnProducedWork(toolResults)) return null;

    console.log('[agent-chat] prose question detected with no work — running the request_input corrective pass');
    const corrective = await modelOpus.bindTools([requestInputTool]).invoke([
      { role: 'system', content: systemPrompt },
      { role: 'user', content: turn.userInput },
      { role: 'assistant', content: finalText },
      { role: 'user', content: await loadPrompt(supabase, 'tool', 'request_input_corrective') },
    ]);
    billSideCall(turn.userId, turn.workspaceId, `${agentId}:request_input_corrective`, corrective, MAIN_MODEL, turn.conversationId);
    const call = (corrective?.tool_calls ?? []).find((c: any) => c?.name === 'request_input');
    if (!call) {
      console.warn('[agent-chat] corrective pass did not produce a request_input call — leaving the prose reply');
      return null;
    }
    await requestInputTool.invoke(call.args);
    return { tool: 'request_input', args: call.args, result: '{"success":true}' };
  } catch (correctiveErr) {
    console.warn('[agent-chat] request_input corrective pass failed:', correctiveErr);
    return null;
  }
}
