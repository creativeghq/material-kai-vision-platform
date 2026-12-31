import { corsHeaders } from '../../_shared/cors.ts';
import { AgentTurnObserver, closeAgentTurn, openAgentTurn } from '../../_shared/agent-turns.ts';
import { runInBackground } from '../../_shared/background.ts';
import { autoApprovable } from '../../_shared/platformApiAccess.generated.ts';
import { turnProducedWork } from '../../_shared/tool-result-shape.ts';
import { logAgentUsage } from '../lib/billing.ts';
import { promoteTurnToMemory, reflectOnAgentLessons } from '../lib/memory.ts';
import { getModelNameForAgent } from '../lib/models.ts';
import { recoverAssistantMessage } from '../lib/recoverReply.ts';
import { aiCallLogger, emitFlowEvent, supabase } from '../lib/runtime.ts';
import { executeAgent } from './executeTurn.ts';
import type { TurnRequest, TurnResult } from './types.ts';

export interface StreamedTurn {
  turn: Omit<TurnRequest, 'onChunk' | 'abortSignal'>;
  /** A scored test run: it must not become a memory and nobody reads its suggestions. */
  isEvalRun: boolean;
  /** False when the client records the outcome itself, on the approval card. */
  recoverReply: boolean;
  /** Gives a partner's fee back when the turn died before anything was spent. */
  refund: (reason: string) => Promise<void>;
}

/** Chunks sent before any model or tool has cost anything. */
const NON_SPEND_CHUNK_TYPES = new Set(['status', 'heartbeat', 'iteration', 'agent_routed']);

type NextStep = { label: string; prompt: string };

/** Runs the turn and streams it, line by line, to a client that may leave at any moment. */
export function streamTurn({ turn, isEvalRun, recoverReply, refund }: StreamedTurn): Response {
  const { agentId, userId, workspaceId, conversationId, userInput, turnId } = turn;
  const forCustomerTurn = turn.audience === 'customer';
  /** The person's own live conversation: what is remembered, suggested and recovered. */
  const isOwnTurn = !forCustomerTurn && !isEvalRun;
  const startedAt = Date.now();
  const turnStartedAtIso = new Date(startedAt).toISOString();

  const turnObserver = new AgentTurnObserver();
  const turnOpened = openAgentTurn(supabase, {
    id: turnId, conversationId, userId, workspaceId, requestedAgent: agentId, audience: turn.audience, isEval: isEvalRun,
    directTool: turn.directTool?.name ?? null, toolkits: turn.selectedToolkits,
  });
  let turnClosed = false;
  const closeTurn = (f: Parameters<typeof closeAgentTurn>[4]) => {
    if (turnClosed) return;
    turnClosed = true;
    void runInBackground(closeAgentTurn(supabase, turnOpened, turnId, turnObserver, f), 'agent-turn-close');
  };

  const encoder = new TextEncoder();
  const abortController = new AbortController();
  let streamClosed = false;
  let cancelRequested = false;
  let hasStreamedRealContent = false;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  /** Who is really answering: the router's pick, once it has picked. */
  let answeringAgent = agentId;
  let belled = false;
  // Pictures and videos cost money, so a message the server has to write itself still carries them.
  let lastGeminiImage: Record<string, unknown> | undefined;
  let lastVideo: { video_url: string; job_id: string; status: 'completed'; credits_used?: number } | undefined;

  const run = async (controller: ReadableStreamDefaultController) => {
    const send = (data: any) => {
      if (streamClosed) return;
      if (data?.type && !NON_SPEND_CHUNK_TYPES.has(data.type)) hasStreamedRealContent = true;
      try {
        // The client stamps the message it saves with this id, or the server would save it twice.
        const stamped = data?.type !== 'heartbeat' && !data?.turn_id ? { ...data, turn_id: turnId } : data;
        controller.enqueue(encoder.encode(JSON.stringify(stamped) + '\n'));
      } catch (error) {
        console.error(`❌ Could not send a ${data?.type} chunk:`, error);
        if (error instanceof Error && error.message.includes('cannot close or enqueue')) streamClosed = true;
      }
    };

    const onChunk = (chunk: any) => {
      turnObserver.observe(chunk);
      if (chunk?.type === 'gemini_image_ready' && chunk.image_url) {
        const { job_id, image_url, mode, model, credits_used } = chunk;
        lastGeminiImage = { job_id, image_url, mode, model, credits_used };
      }
      if (chunk?.type === 'video_generated' && chunk.video_url) {
        lastVideo = { video_url: chunk.video_url, job_id: chunk.job_id, status: 'completed', credits_used: chunk.credits_used };
      }
      if (chunk?.type === 'agent_routed' && typeof chunk.to === 'string') answeringAgent = chunk.to;
      if (chunk?.type === 'action_confirmation') {
        // An approval re-runs its tool on the agent that STAGED it.
        if (!chunk.agent_id) chunk.agent_id = answeringAgent;
        // One bell per turn, and none when Auto-approve will run it without the person.
        if (!belled && !(turn.autoApprove && autoApprovable(chunk))) {
          belled = true;
          ringForApproval(chunk, userId, conversationId);
        }
      }
      send(chunk);
    };

    const recover = (text: string, metadata: Record<string, unknown>) => {
      if (!conversationId || !isOwnTurn) return;
      void runInBackground(
        recoverAssistantMessage(supabase, conversationId, turnId, turnStartedAtIso, text, {
          turn_id: turnId, recovered_by_server: true, geminiImageData: lastGeminiImage, videoData: lastVideo, ...metadata,
        }),
        'agent-chat-message-recovery',
      );
    };

    send({ type: 'status', message: 'Initializing agent...' });
    send({ type: 'heartbeat', timestamp: Date.now() });
    heartbeat = setInterval(() => send({ type: 'heartbeat', timestamp: Date.now() }), 1000);

    try {
      const finalResult = await executeAgent({ ...turn, onChunk, abortSignal: abortController.signal });
      if (!finalResult.text) throw new Error('Agent execution failed to return a valid result');

      const ranAsAgentId = finalResult.routedAgentId || agentId;
      const routed = ranAsAgentId !== agentId;
      const model = finalResult.usage?.modelName || getModelNameForAgent(ranAsAgentId, turn.modelOverride);

      // Nothing true about the person lives inside an error, so a failed turn is never remembered.
      if (isOwnTurn && !finalResult.failed) {
        void runInBackground(
          promoteTurnToMemory(
            userId, workspaceId, ranAsAgentId, userInput, finalResult.text, conversationId,
            turnProducedWork(finalResult.toolResults), turn.messages.slice(0, -1),
          ),
          'agent-memory',
        );
        void runInBackground(reflectOnAgentLessons(userId, workspaceId), 'agent-lessons');
      }
      announceResults(finalResult, turn, ranAsAgentId);
      bookUsage(finalResult, turn, ranAsAgentId, Date.now() - startedAt);
      const nextSteps = isOwnTurn && !finalResult.failed ? await suggestNextSteps(finalResult, turn, ranAsAgentId) : [];

      closeTurn({
        status: turnObserver.statusForCompletedTurn(Boolean(finalResult.failed)),
        agent: ranAsAgentId,
        model,
        failureCode: finalResult.failureCode ?? null,
        error: finalResult.failed ? finalResult.text : null,
        toolCalls: finalResult.toolResults?.length ?? 0,
        lessonsInjected: finalResult.lessonsInjected ?? null,
        lessonIds: finalResult.lessonIds ?? null,
        inputTokens: finalResult.usage?.inputTokens ?? null,
        outputTokens: finalResult.usage?.outputTokens ?? null,
        cacheReadTokens: finalResult.usage?.cacheReadTokens ?? null,
        cacheWriteTokens: finalResult.usage?.cacheWriteTokens ?? null,
      });
      send({
        type: 'final_result',
        agentId: ranAsAgentId,
        requested_agent_id: agentId,
        routed,
        text: finalResult.text,
        model,
        failed: finalResult.failed ?? false,
        failure_code: finalResult.failureCode,
        materialResults: finalResult.materialResults,
        tool_results: finalResult.toolResults,
        generation_job: finalResult.generationJob,
        next_steps: nextSteps,
      });
      send({ type: 'done' });

      // A client that is still there saves the message itself within seconds; this waits, then looks.
      if (recoverReply) {
        recover(finalResult.text, {
          agentId: ranAsAgentId, requestedAgentId: agentId, routed, model,
          nextSteps: nextSteps.length > 0 ? nextSteps : undefined,
          generation_job: finalResult.generationJob ?? undefined,
        });
      }
    } catch (error) {
      const wasCancelled = cancelRequested || (error as { name?: string } | null)?.name === 'AbortError';
      const message = error instanceof Error ? error.message : String(error);
      const model = getModelNameForAgent(answeringAgent, turn.modelOverride);
      if (wasCancelled) {
        console.log('🛑 Turn cancelled — client disconnected; stopped between steps.');
        // Media finished before the disconnect is paid for and stored, so it is saved as the reply.
        if (lastVideo || lastGeminiImage) {
          const credits = lastVideo?.credits_used;
          recover(
            lastVideo ? `Your video is ready!${credits ? ` ${credits} credits used.` : ''}` : 'Your image is ready.',
            { agentId: answeringAgent, model, cancelled_by_client: true },
          );
        }
      } else {
        console.error('❌ Streaming error:', error);
      }
      closeTurn({
        status: wasCancelled ? 'cancelled' : 'error', agent: answeringAgent, model, error: wasCancelled ? null : message,
      });
      if (!hasStreamedRealContent) await refund(message);
      if (!streamClosed && !wasCancelled) {
        send({ type: 'final_result', text: `Error: ${message}`, agentId: answeringAgent, model, error: true, errorMessage: message });
        send({ type: 'done' });
      }
    } finally {
      clearInterval(heartbeat);
      if (!streamClosed) {
        streamClosed = true;
        try { controller.close(); } catch (e) { console.warn('⚠️ Stream already closed:', e); }
      }
    }
  };

  const stream = new ReadableStream({
    start(controller) { void run(controller); },
    /** The client went away (#352 A16). */
    cancel(reason) {
      cancelRequested = true;
      streamClosed = true;
      abortController.abort();
      clearInterval(heartbeat);
      console.log(`🛑 Client cancelled the stream${reason ? `: ${reason}` : ''} — aborting the turn.`);
    },
  });
  return new Response(stream, {
    headers: { ...corsHeaders, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive' },
  });
}

/** The card in the chat asks first; the bell is for whoever has already left the page. */
function ringForApproval(chunk: any, userId: string, conversationId: string | null) {
  void supabase.from('user_notifications').insert({
    user_id: userId,
    title: chunk.title || 'Action needs your approval',
    body: chunk.summary || 'The assistant has an action ready to run.',
    type: 'action_required',
    action_url: conversationId ? `/agent-hub?conversation=${conversationId}` : '/agent-hub',
    metadata: { tool: chunk.tool || null, toolkit_id: chunk.toolkit_id || null, source: 'agent_confirmation' },
    is_read: false,
  }).then(({ error }: any) => {
    if (error) console.warn('[agent-chat] confirmation bell insert failed:', error.message);
  });
}

type Turn = StreamedTurn['turn'];

/** Tells Automations what the turn found or made. */
function announceResults(result: TurnResult, turn: Turn, ranAsAgentId: string) {
  const who = { agent_id: ranAsAgentId, user_id: turn.userId, workspace_id: turn.workspaceId };
  const emit = (type: Parameters<typeof emitFlowEvent>[0], data: Record<string, unknown>) => {
    emitFlowEvent(type, { ...data, ...who }).catch((e) => console.warn(`[agent-chat] ${type} not sent:`, e));
  };
  for (const tr of result.toolResults ?? []) {
    if (tr.tool === 'material_search' && tr.result?.results?.length) {
      const found = { query: tr.args?.query || turn.userInput, result_count: tr.result.results.length };
      emit('agent_search_completed', found);
      emit('search_executed', { ...found, search_type: 'agent' });
    }
    if (tr.tool === 'generate_3d' && tr.result?.success) {
      emit('model_3d_created', { job_id: tr.result.job_id, model_count: tr.result.model_count, prompt: tr.args?.prompt });
    }
  }
}

/** Bills the turn to whoever ran it and records the call. */
function bookUsage(result: TurnResult, turn: Turn, ranAsAgentId: string, latencyMs: number) {
  const { usage } = result;
  if (!usage || usage.totalTokens <= 0) return;
  const { userId, workspaceId, conversationId } = turn;
  const toolsCalled = (result.toolResults ?? []).map((tr: any) => ({
    name: tr.tool,
    // null, not 0, when it was not measured: a missing timing is unknown, not instant.
    duration_ms: typeof tr.durationMs === 'number' ? tr.durationMs : null,
  }));
  logAgentUsage(userId, workspaceId, ranAsAgentId, usage, toolsCalled, { conversationId, latencyMs })
    .catch((err) => console.error('❌ Background usage logging failed:', err));
  aiCallLogger.logAICall({
    job_id: conversationId || undefined,
    task: `agent_chat_${ranAsAgentId}`,
    model: usage.modelName,
    user_id: userId,
    workspace_id: workspaceId,
    input_tokens: usage.inputTokens,
    output_tokens: usage.outputTokens,
    latency_ms: latencyMs,
    action: 'use_ai_result' as const,
    response_data: { agent_id: ranAsAgentId, turn_count: usage.turnCount, tools_called: toolsCalled.length },
  }).catch((e: any) => console.warn('ai_call_logs write failed:', e));
}

/** What to ask next, written against what was said and only from tools this agent really has. */
async function suggestNextSteps(result: TurnResult, turn: Turn, ranAsAgentId: string): Promise<NextStep[]> {
  try {
    const { proposeNextSteps } = await import('../../_shared/next-steps.ts');
    const firstTool = result.toolResults?.[0];
    const proposal = await proposeNextSteps(supabase, {
      userMessage: turn.userInput,
      agentReply: result.text,
      toolResult: firstTool?.result,
      toolName: firstTool?.tool,
      capabilities: result.boundTools ?? [],
    });
    if (proposal.usage && proposal.usage.totalTokens > 0) {
      void logAgentUsage(
        turn.userId, turn.workspaceId, `${ranAsAgentId}:next_steps`, { ...proposal.usage, turnCount: 1 }, [],
        { conversationId: turn.conversationId },
      );
    }
    return proposal.steps;
  } catch (nextStepsErr) {
    console.error('❌ next-steps generation failed:', nextStepsErr);
    return [];
  }
}
