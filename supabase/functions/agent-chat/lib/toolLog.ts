import { shapeToolResult } from '../../_shared/tool-result-shape.ts';
import { supabase } from './runtime.ts';

export interface TurnIdentity {
  userId: string;
  workspaceId: string;
  conversationId: string | null;
  agentId: string;
  turnId: string | null;
}

export interface ToolRun {
  tool: string;
  args: unknown;
  durationMs: number | null;
  /** What the tool returned, or why it threw. */
  outcome: { result: unknown } | { threw: unknown };
}

/** Writes one row per tool call and returns the row ids in order. Logging never fails a turn. */
export async function logToolRuns(who: TurnIdentity, runs: ToolRun[]): Promise<string[]> {
  try {
    const { data, error } = await supabase.from('agent_tool_call_logs').insert(runs.map((run) => {
      // A tool reports most failures by RETURNING `{success:false}`, so not throwing proves nothing.
      const shape = 'result' in run.outcome ? shapeToolResult(run.outcome.result) : null;
      const threw = 'threw' in run.outcome ? run.outcome.threw : null;
      return {
        conversation_id: who.conversationId,
        user_id: who.userId,
        workspace_id: who.workspaceId,
        agent_id: who.agentId,
        turn_id: who.turnId,
        tool_name: run.tool,
        tool_args: run.args || null,
        result_summary: shape?.summary ?? null,
        result_count: shape?.resultCount ?? null,
        zero_result: shape?.zeroResult ?? false,
        duration_ms: run.durationMs,
        success: shape?.ok ?? false,
        error_message: shape ? (shape.ok ? null : shape.errorMessage) : (threw instanceof Error ? threw.message : String(threw)),
      };
    })).select('id');
    if (error) console.warn('[agent-chat] tool call log insert error:', error.message);
    return (data ?? []).map((row: any) => row.id);
  } catch (e) {
    console.warn('[agent-chat] tool call logging failed:', e);
    return [];
  }
}
