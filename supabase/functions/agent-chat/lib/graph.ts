import type { BaseMessage } from '@langchain/core/messages';
import { rejectsForcedToolChoice } from '../../_shared/claude-models.ts';
import { shapeForModel, shapeToolResult, turnProducedWork } from '../../_shared/tool-result-shape.ts';
import { stripModelAuthoredApproval } from '../../_shared/tools/approval-gate.ts';
import type { OnChunk } from '../tools/binding.ts';
import { tokenUsage } from './billing.ts';
import { explainEmptyReply } from './emptyReply.ts';
import { productsFromSearch } from './foundProducts.ts';
import {
  AIMessage, Annotation, END, extractTextContent, HumanMessage, loadPrompt, START, StateGraph, supabase, SystemMessage,
} from './runtime.ts';
import { logToolRuns, type ToolRun, type TurnIdentity } from './toolLog.ts';

/** Once a render has started the agent may only talk about it, never start a second one. */
const GENERATION_TOOLS = ['generate_3d', 'generate_gemini'];

function withoutThinkingBlocks(message: any): any {
  if (!Array.isArray(message?.content)) return message;
  const kept = message.content.filter((b: any) => b?.type !== 'thinking' && b?.type !== 'redacted_thinking');
  if (kept.length === message.content.length) return message;
  // An assistant turn that only thought must still say something, or the request is a 400.
  return new AIMessage({
    content: kept.length || message.tool_calls?.length ? kept : '(no reply)',
    tool_calls: message.tool_calls,
    additional_kwargs: message.additional_kwargs,
    response_metadata: message.response_metadata,
    usage_metadata: message.usage_metadata,
    id: message.id,
  });
}

/** Every tool result reaches the model through here, in the one shape all toolkits share. */
function toolResultForModel(toolName: string, text: string): string {
  const shaped = shapeForModel(text);
  if (shaped.length < text.length * 0.5) {
    console.log(`[agent-chat] ${toolName}: ${text.length} → ${shaped.length} chars for the model`);
  }
  return shaped;
}

/**
 * The system prompt reaches Anthropic only as a SystemMessage sitting FIRST in the messages; as a
 * call option it is silently dropped. The part that never changes between turns is cached for an hour.
 */
function systemMessage(systemText: string, prefix: string) {
  const splitAt = prefix && systemText.length > prefix.length && systemText.startsWith(prefix) ? prefix.length : 0;
  return new SystemMessage({
    content: splitAt
      ? [
        { type: 'text', text: systemText.slice(0, splitAt), cache_control: { type: 'ephemeral', ttl: '1h' } },
        { type: 'text', text: systemText.slice(splitAt), cache_control: { type: 'ephemeral' } },
      ]
      : [{ type: 'text', text: systemText, cache_control: { type: 'ephemeral' } }],
  });
}

/** Every requested tool call needs an answer, or the next request is refused. */
function answerPendingCalls(messages: any[]): any[] {
  const pending = messages[messages.length - 1]?.tool_calls ?? [];
  return pending.map((call: any) => ({
    role: 'tool', tool_call_id: call.id, name: call.name, content: 'Not run: this turn is out of steps.',
  }));
}

let stateSchema: any;
/** Built on first use because `Annotation` arrives with the runtime. */
const opensForm = (m: any): boolean => !!m?.tool_calls?.some((c: any) => c?.name === 'request_input');

/** An answer written in the same step that opened a form is part of the reply, not thinking aloud. */
const writtenBesideForm = (messages: any[]): string[] =>
  messages.filter(opensForm).map((m) => extractTextContent(m.content).trim()).filter(Boolean);

/** Returned once in place of a form that would open over work the user has not been told about. */
const REPORT_BEFORE_FORM = JSON.stringify({
  success: true, shown: false,
  instruction: 'The form was NOT opened: tools already ran this turn and the user has read nothing about it. Call request_input again '
    + 'with the same fields, and in that SAME message write the answer first: what you made or found, and every failed check, '
    + 'assumption or open point the results name.',
});

function agentStateSchema() {
  return stateSchema ??= Annotation.Root({
  messages: Annotation<BaseMessage[]>({
    reducer: (prev, next) => [...prev, ...next],
    default: () => [],
  }),
  systemPrompt: Annotation<string>({
    reducer: (_, next) => next,
    default: () => '',
  }),
  systemCachePrefix: Annotation<string>({
    reducer: (_, next) => next,
    default: () => '',
  }),
  toolResults: Annotation<any[]>({
    reducer: (prev, next) => [...prev, ...next],
    default: () => [],
  }),
  collectedProducts: Annotation<any[]>({
    reducer: (prev, next) => [...prev, ...next],
    default: () => [],
  }),
  iteration: Annotation<number>({
    reducer: (_, next) => next,
    default: () => 0,
  }),
  inputTokens: Annotation<number>({
    reducer: (prev, next) => prev + next,
    default: () => 0,
  }),
  outputTokens: Annotation<number>({
    reducer: (prev, next) => prev + next,
    default: () => 0,
  }),
  // Anthropic reports cached prefix tokens alongside — not inside — input_tokens.
  cacheReadTokens: Annotation<number>({
    reducer: (prev, next) => prev + next,
    default: () => 0,
  }),
  cacheWriteTokens: Annotation<number>({
    reducer: (prev, next) => prev + next,
    default: () => 0,
  }),
  /** The part of cacheWriteTokens written with the 1h TTL, which bills at 2x instead of 1.25x. */
  cacheWrite1hTokens: Annotation<number>({
    reducer: (prev, next) => prev + next,
    default: () => 0,
  }),
  turnCount: Annotation<number>({
    reducer: (prev, next) => prev + next,
    default: () => 0,
  }),
  finalResponse: Annotation<string | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  generationJob: Annotation<any | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  generationToolsCalled: Annotation<boolean>({
    reducer: (prev, next) => prev || next,
    default: () => false,
  }),
  });
}

type AgentState = any;

export interface AgentGraphOptions {
  model: any;
  /** LIVE list: load_toolkit adds to it mid-turn and the next step binds what it added. */
  tools: any[];
  onChunk: OnChunk;
  forceToolCall: boolean;
  maxIterations: number;
  who: TurnIdentity;
  /**
   * Fires when the client goes away (#352 A16). Read BETWEEN steps, never mid-tool: a tool already
   * running has usually sent its request, and killing it leaves work done but not recorded.
   */
  abortSignal?: AbortSignal;
}

/** The turn as a graph: the model speaks, its tools run, it speaks again, until it answers. */
export function createAgentGraph({ model, tools, onChunk, forceToolCall, maxIterations, who, abortSignal }: AgentGraphOptions) {
  let askedToReport = false;
  const emit = (chunk: any) => {
    try { onChunk?.(chunk); } catch (e) { console.warn('[agent-chat] onChunk callback threw:', e); }
  };

  /** Streamed so the first words arrive in about a second instead of after the whole reply. */
  async function streamReply(target: any, messages: any[], iteration: number): Promise<any> {
    const stream = await target.stream(messages, abortSignal ? { signal: abortSignal } : undefined);
    let response: any = null;
    for await (const part of stream) {
      response = response === null ? part : response.concat(part);
      const delta = extractTextContent(part.content);
      if (delta) emit({ type: 'text_delta', delta, iteration });
    }
    if (response === null) throw new Error('Model stream produced no chunks');
    return response;
  }

  // A thinking block replayed after the bound tool set changes (load_toolkit adds, generation
  // tools drop) is a 400 on the 5.5 models, so once it changes the earlier blocks go.
  let boundToolKey: string | null = null;
  let toolSetChanged = false;
  // Where forcing is a 400 the first-step tool call is asked for in the prompt instead. Fixed for
  // the whole turn: changing the system prompt between steps is itself a prefix edit.
  const forcedInPrompt = !!forceToolCall && rejectsForcedToolChoice(model.model);

  // Agent node: calls the model
  async function agentNode(state: AgentState): Promise<Partial<AgentState>> {
    // The client has gone. Stop before spending another model call (#352 A16).
    if (abortSignal?.aborted) throw new DOMException('Client disconnected', 'AbortError');
    const iteration = state.iteration + 1;

    // Send iteration status
    emit({ type: 'iteration', iteration, maxIterations, message: `Processing step ${iteration}/${maxIterations}...` });

    // Invoke model — force tool use only on the first iteration to avoid infinite tool loops
    // After generation tools have been called, remove them so the agent can only respond
    const availableTools = state.generationToolsCalled
      ? tools.filter((t: any) => !GENERATION_TOOLS.includes(t.name))
      : tools;
    const modelWithTools = availableTools.length > 0
      ? model.bindTools(
        availableTools,
        (forceToolCall && state.iteration === 0 && !forcedInPrompt) ? { tool_choice: 'any' } : undefined,
      )
      : model;
    const toolKey = availableTools.map((t: any) => t.name).join(',');
    if (boundToolKey !== null && toolKey !== boundToolKey) toolSetChanged = true;
    boundToolKey = toolKey;

    const systemText = forcedInPrompt
      ? `${state.systemPrompt}\n\n${await loadPrompt(supabase, 'tool', 'agent_first_step_tool')}` : state.systemPrompt;
    const history = toolSetChanged ? state.messages.map(withoutThinkingBlocks) : state.messages;

    const response = await streamReply(modelWithTools, [systemMessage(systemText, state.systemCachePrefix), ...history], iteration);
    const usage = tokenUsage(response);
    // The text has already gone out as `text_delta`s. This still fires because it is what
    // closes the streaming bubble on the client and tells it whether the turn continues into
    // tools — `hasToolCalls:false` means the text just streamed IS the answer.
    emit({
      type: 'assistant_thinking',
      content: extractTextContent(response.content),
      hasToolCalls: !!(response.tool_calls && response.tool_calls.length > 0),
      withForm: opensForm(response),
      streamed: true,
      iteration,
      stopReason: response.response_metadata?.stop_reason ?? response.additional_kwargs?.stop_reason ?? null,
      invalidToolCalls: Array.isArray(response.invalid_tool_calls) ? response.invalid_tool_calls.length : 0,
    });

    // Check if done (no tool calls)
    if (!response.tool_calls || response.tool_calls.length === 0) {
      const finalResponse = extractTextContent(response.content)
        || explainEmptyReply(response, iteration, usage.outputTokens, state.toolResults?.length ?? 0);
      return {
        messages: [response],
        iteration,
        ...usage,
        turnCount: 1,
        finalResponse: [...writtenBesideForm(state.messages), finalResponse].join('\n\n'),
      };
    }

    return {
      messages: [response],
      iteration,
      ...usage,
      turnCount: 1,
    };
  }

  // Tools node: executes tool calls
  async function toolsNode(state: AgentState): Promise<Partial<AgentState>> {
    const lastMessage = state.messages[state.messages.length - 1] as any;
    const toolCalls = lastMessage.tool_calls || [];

    if (toolCalls.length === 0) {
      return {};
    }

    const newToolResults: any[] = [];
    const newProducts: any[] = [];
    let generationJob = null;

    const formHidesResult = !askedToReport && opensForm(lastMessage)
      && !extractTextContent(lastMessage.content).trim() && turnProducedWork(state.toolResults);
    if (formHidesResult) askedToReport = true;

    const DEFAULT_TOOL_TIMEOUT_MS = 90_000;
    const LONG_RUNNING_TOOL_TIMEOUT_MS: Record<string, number> = {
      // Multi-company web-search sweep: ~52s measured for 6 companies, 68.3s average overall.
      b2b_company_search: 110_000,
      b2b_manufacturer_search: 110_000,
      // Whole-PDF translation + restructure into a catalog; timed out once at 90s.
      translate_pdf_to_catalog: 110_000,
    };
    const timeoutFor = (name: string) => LONG_RUNNING_TOOL_TIMEOUT_MS[name] ?? DEFAULT_TOOL_TIMEOUT_MS;
    const toolTimings: Record<string, number> = {};
    const toolSettled = await Promise.allSettled(
      toolCalls.map(async (toolCall: any) => {
        // SECURITY INVARIANT 9 (#352 A1): these arguments are written by the model, and untrusted
        // content (pages, PDFs, supplier files) can steer it, so it may never set its own approval.
        const { args: safeArgs, removed: strippedApproval } = stripModelAuthoredApproval(toolCall.args);
        if (toolCall.name === 'request_input' && formHidesResult) return { toolCall, toolResult: REPORT_BEFORE_FORM };
        emit({ type: 'tool_call', tool: toolCall.name, args: safeArgs, message: `Calling ${toolCall.name}...` });

        const matchedTool = tools.find((t: any) => t.name === toolCall.name);
        if (!matchedTool) {
          throw new Error(`Tool not found: ${toolCall.name}`);
        }

        if (strippedApproval.length > 0) {
          // Worth seeing. A model asking to skip a human gate is either an injection attempt or
          // a prompt bug, and silently discarding it would hide both.
          console.warn(
            `[agent-chat] SECURITY: stripped model-authored ${strippedApproval.join(', ')} from `
            + `${toolCall.name} — the approval gate is not the model's to set`,
          );
        }

        // Same check, one level down (#352 A16): a turn that was cancelled while the model was
        // writing must not then run the tools it asked for — several of them mutate.
        if (abortSignal?.aborted) throw new DOMException('Client disconnected', 'AbortError');

        const _t_start = Date.now();
        const timeoutMs = timeoutFor(toolCall.name);
        const toolAbort = new AbortController();
        const onTurnAbort = () => toolAbort.abort();
        abortSignal?.addEventListener('abort', onTurnAbort, { once: true });
        let toolTimer: ReturnType<typeof setTimeout> | undefined;
        const toolResult = await Promise.race([
          matchedTool.invoke(safeArgs, { signal: toolAbort.signal }),
          new Promise<never>((_, reject) => {
            toolTimer = setTimeout(() => {
              toolAbort.abort();
              reject(new Error(
                `Tool '${toolCall.name}' timed out after ${timeoutMs / 1000}s. It may still be running and may `
                + 'already have made its change. Check before repeating it — do not simply retry a write.',
              ));
            }, timeoutMs);
          }),
        ]).finally(() => {
          clearTimeout(toolTimer);
          abortSignal?.removeEventListener('abort', onTurnAbort);
        });
        toolTimings[toolCall.id || toolCall.name] = Date.now() - _t_start;

        // `shapeToolResult` also feeds the tool log and the memory gate, so they agree on what a call produced.
        const shape = shapeToolResult(toolResult);
        emit({
          type: 'tool_result',
          tool: toolCall.name,
          result: toolResult,
          resultCount: shape.resultCount,
          zeroResult: shape.zeroResult,
          failed: !shape.ok,
          durationMs: toolTimings[toolCall.id || toolCall.name],
          message: `${toolCall.name} completed`,
        });

        return { toolCall, toolResult };
      })
    );

    // Collect results in original order (preserves message ordering for LLM)
    const toolMessages: any[] = [];
    for (let i = 0; i < toolCalls.length; i++) {
      const settled = toolSettled[i];
      const toolCall = toolCalls[i];

      if (settled.status === 'fulfilled') {
        const { toolResult } = settled.value;

        // Parse and collect results
        try {
          const resultStr = typeof toolResult === 'string' ? toolResult : JSON.stringify(toolResult);
          const parsedResult = JSON.parse(resultStr);

          newToolResults.push({
            tool: toolCall.name,
            result: parsedResult,
            args: toolCall.args,
            durationMs: toolTimings[toolCall.id || toolCall.name] ?? null,
          });

          newProducts.push(...productsFromSearch(toolCall.name, parsedResult));

          // Detect 3D generation job
          if (toolCall.name === 'generate_3d' && parsedResult.success && parsedResult.async_job) {
            generationJob = {
              job_id: parsedResult.job_id,
              model_count: parsedResult.model_count,
              models: parsedResult.models,
              prompt: toolCall.args?.prompt || '',
              room_type: toolCall.args?.roomType,
              style: toolCall.args?.style
            };
          }
        } catch (parseError) {
          console.warn('Could not parse tool result:', parseError);
        }

        toolMessages.push({
          role: 'tool',
          content: toolResultForModel(toolCall.name, typeof toolResult === 'string' ? toolResult : JSON.stringify(toolResult)),
          tool_call_id: toolCall.id,
          name: toolCall.name,
        });

      } else {
        const error = settled.reason;
        console.error(`❌ Tool ${toolCall.name} failed:`, error);

        emit({
          type: 'tool_error',
          tool: toolCall.name,
          error: error instanceof Error ? error.message : 'Unknown error',
        });

        toolMessages.push({
          role: 'tool',
          content: `Error: ${error instanceof Error ? error.message : 'Unknown error'}`,
          tool_call_id: toolCall.id,
          name: toolCall.name,
        });
      }
    }

    const generationToolsCalled = toolCalls.some((tc: any) => GENERATION_TOOLS.includes(tc.name));

    // Not awaited: the reply never waits on the log. The ids let the client tie a committed price
    // back to the call that proposed it.
    void logToolRuns(who, toolCalls.map((toolCall: any, i: number): ToolRun => {
      const settled = toolSettled[i];
      return {
        tool: toolCall.name,
        args: toolCall.args,
        durationMs: toolTimings[toolCall.id || toolCall.name] || null,
        outcome: settled.status === 'fulfilled' ? { result: settled.value.toolResult } : { threw: settled.reason },
      };
    })).then((ids) => {
      if (ids.length !== toolCalls.length) return;
      emit({
        type: 'tool_call_ids',
        mapping: toolCalls.map((tc: any, i: number) => ({ tool_name: tc.name, tool_call_id: tc.id || null, log_id: ids[i] })),
      });
    });

    return {
      messages: toolMessages,
      toolResults: newToolResults,
      collectedProducts: newProducts,
      generationJob: generationJob || state.generationJob,
      generationToolsCalled,
    };
  }

  /** Last turn of a run that ran out of budget: report what was actually found. */
  async function finalizeNode(state: AgentState): Promise<Partial<AgentState>> {
    emit({ type: 'iteration', iteration: state.iteration, maxIterations, message: 'Wrapping up with what I found...' });

    try {
      const wrapUp = new HumanMessage(await loadPrompt(supabase, 'tool', 'agent_step_limit_wrap_up'));
      // The tools stay bound but may not be called: the transcript holds tool blocks.
      const response = await streamReply(tools.length > 0 ? model.bindTools(tools, { tool_choice: 'none' }) : model, [
        systemMessage(state.systemPrompt, state.systemCachePrefix),
        ...state.messages.map(withoutThinkingBlocks),
        ...answerPendingCalls(state.messages),
        wrapUp,
      ], state.iteration);
      emit({
        type: 'assistant_thinking',
        content: extractTextContent(response.content),
        hasToolCalls: false,
        streamed: true,
        iteration: state.iteration,
      });
      return {
        messages: [response],
        turnCount: 1,
        ...tokenUsage(response),
        // An empty wrap-up leaves the fixed "ran out of steps" sentence standing.
        finalResponse: extractTextContent(response.content) || null,
      };
    } catch (err) {
      // The wrap-up itself failing must not take the turn down — fall back to the fixed message
      // by leaving finalResponse null.
      console.error('[agent-chat] finalize turn failed:', err);
      return {};
    }
  }

  // Routing function: decide next node
  function shouldContinue(state: AgentState): string {
    // Check if we have a final response
    if (state.finalResponse !== null) {
      return END;
    }

    // Out of steps — go and report the partial result rather than discarding it.
    if (state.iteration >= maxIterations) {
      console.warn(`⚠️ Agent reached max iterations (${maxIterations}) — finalizing with partial findings`);
      return 'finalize';
    }

    // Check if last message has tool calls
    const lastMessage = state.messages[state.messages.length - 1] as any;
    if (lastMessage?.tool_calls && lastMessage.tool_calls.length > 0) {
      return 'tools';
    }

    return END;
  }

  const AGENT_NODE_TIMEOUT_MS = 115_000;
  // Above the longest single-tool limit, or that tool ends the whole turn instead of itself.
  const TOOLS_NODE_TIMEOUT_MS = 118_000;
  // Short: it writes over an existing transcript, on a turn that is already long.
  const FINALIZE_NODE_TIMEOUT_MS = 45_000;
  const graph = new StateGraph(agentStateSchema())
    .addNode('agent', agentNode, { timeout: AGENT_NODE_TIMEOUT_MS })
    .addNode('tools', toolsNode, { timeout: TOOLS_NODE_TIMEOUT_MS })
    .addNode('finalize', finalizeNode, { timeout: FINALIZE_NODE_TIMEOUT_MS })
    .addEdge(START, 'agent')
    .addConditionalEdges('agent', shouldContinue, {
      tools: 'tools',
      finalize: 'finalize',
      [END]: END,
    })
    .addEdge('tools', 'agent')
    .addEdge('finalize', END);

  // LangGraph throws at 25 node visits by default, and one step is two: agent, then tools.
  return graph.compile().withConfig({ recursionLimit: maxIterations * 2 + 5 });
}
