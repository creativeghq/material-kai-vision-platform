import { autoApprovable } from '../../_shared/platformApiAccess.generated.ts';
import { logToolRuns, type TurnIdentity } from '../lib/toolLog.ts';
import type { OnChunk } from '../tools/binding.ts';
import type { DirectTool, TurnResult } from './types.ts';

/** Lets a trial run speak to nobody: its chunks are kept back until it is clear what it does. */
export interface Muffler {
  onChunk: OnChunk;
  listen: () => void;
  release: () => any[];
}

export function muffler(onChunk: OnChunk): Muffler {
  let held: any[] | null = null;
  return {
    onChunk: (chunk) => { if (held) held.push(chunk); else onChunk?.(chunk); },
    listen: () => { held = []; },
    release: () => { const chunks = held ?? []; held = null; return chunks; },
  };
}

/** Runs one named tool with no model call: a quick-start, or an action somebody approved. */
export async function runDirectTool(
  directTool: DirectTool, tools: any[], quiet: Muffler, who: TurnIdentity,
): Promise<TurnResult> {
  const emit = (chunk: any) => { try { quiet.onChunk?.(chunk); } catch { /* the stream may be closed */ } };
  const matched = tools.find((t: any) => t.name === directTool.name);
  if (!matched) {
    emit({
      type: 'error',
      error: 'tool_not_available',
      message: `Tool "${directTool.name}" is not available for this agent or your role.`,
    });
    return {
      text: "That action isn't available for your role or current agent.",
      toolResults: [], failed: true, failureCode: 'tool_not_available',
    };
  }

  let previewResult: string | null = null;
  if (directTool.autoApproved) {
    const preview = await previewAutoApproved(directTool, matched, quiet);
    if (preview.refusal) {
      emit({ type: 'error', error: 'auto_approve_refused', tool: directTool.name, message: preview.refusal });
      return { text: preview.refusal, toolResults: [] };
    }
    previewResult = preview.result;
    preview.chunks.forEach(emit);
  }

  emit({ type: 'tool_call', tool: directTool.name, args: directTool.input, message: `Running ${directTool.name}...` });
  const startedAt = Date.now();
  const log = (outcome: { result: unknown } | { threw: unknown }) => void logToolRuns(who, [{
    tool: directTool.name,
    args: { ...directTool.input, _via: 'direct_tool' },
    durationMs: Date.now() - startedAt,
    outcome,
  }]);

  let toolResult: string;
  try {
    toolResult = previewResult ?? await matched.invoke(directTool.input);
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Tool execution failed';
    log({ threw: msg });
    emit({ type: 'error', error: 'tool_execution_failed', tool: directTool.name, message: msg });
    return {
      text: `The "${directTool.name}" run failed: ${msg}`, toolResults: [], failed: true, failureCode: 'tool_execution_failed',
    };
  }
  log({ result: toolResult });

  let parsed: any = null;
  try { parsed = JSON.parse(toolResult); } catch { /* not every tool answers in JSON */ }
  emit({ type: 'tool_result', tool: directTool.name, result: toolResult, message: `${directTool.name} completed` });

  // The card on screen is the answer; this line is what the transcript keeps.
  const said = typeof parsed?.message === 'string' ? parsed.message.trim() : '';
  return {
    text: said || 'Done.',
    toolResults: [{ tool: directTool.name, args: directTool.input, result: parsed ?? toolResult }],
  };
}

/**
 * Asks the tool what it is about to do, without `confirm`. If it answers with an approval card, the
 * card decides whether Auto-approve covers it; if it simply did the work, that result stands.
 */
async function previewAutoApproved(directTool: DirectTool, matched: any, quiet: Muffler) {
  const refused = (refusal: string) => ({ refusal, result: null, chunks: [] });
  if (!autoApprovable({ tool: directTool.name, input: directTool.input })) {
    return refused('This action calls an endpoint that always needs your own click. Approve it on its card.');
  }
  const { confirm: _confirm, ...previewInput } = directTool.input;
  let result: string;
  let chunks: any[] = [];
  quiet.listen();
  try {
    result = await matched.invoke(previewInput);
  } catch (e) {
    return refused(`The action could not be checked: ${e instanceof Error ? e.message : 'it failed'}.`);
  } finally {
    chunks = quiet.release();
  }
  const card = chunks.find((c) => c?.type === 'action_confirmation');
  if (!card) return { refusal: null, result, chunks };
  if (!autoApprovable({ tool: card.tool, input: card.input, danger: card.danger })) {
    return refused('Auto-approve does not run this kind of action. Approve it on its card.');
  }
  return { refusal: null, result: null, chunks: [] };
}
