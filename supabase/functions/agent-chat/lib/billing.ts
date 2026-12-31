import { captureException } from '../../_shared/sentry.ts';
import { supabase } from './runtime.ts';

export interface TokenUsage {
  /** Uncached input only; cached tokens are priced on their own. */
  inputTokens: number;
  outputTokens: number;
  /** Served from Anthropic's cache, billed at 0.1x. */
  cacheReadTokens?: number;
  /** Written to the cache, billed at 1.25x. */
  cacheWriteTokens?: number;
  /** The part of those written with the 1h TTL, billed at 2x. */
  cacheWrite1hTokens?: number;
}

export interface AgentUsage extends TokenUsage {
  totalTokens: number;
  modelName: string;
  turnCount: number;
}

/**
 * What one model reply cost. `usage_metadata.input_tokens` INCLUDES the cached prefix while the
 * raw `response_metadata.usage` figure excludes it, so the cache terms are taken out of the first
 * and never added on top, which would bill the prefix twice.
 */
export function tokenUsage(response: any): Required<TokenUsage> {
  const um = response?.usage_metadata;
  const usage = response?.response_metadata?.usage;
  const cacheReadTokens = um?.input_token_details?.cache_read ?? usage?.cache_read_input_tokens ?? 0;
  const cacheWriteTokens = um?.input_token_details?.cache_creation ?? usage?.cache_creation_input_tokens ?? 0;
  return {
    inputTokens: um?.input_tokens != null
      ? Math.max(0, um.input_tokens - cacheReadTokens - cacheWriteTokens)
      : (usage?.input_tokens ?? 0),
    outputTokens: um?.output_tokens ?? usage?.output_tokens ?? 0,
    cacheReadTokens,
    cacheWriteTokens,
    cacheWrite1hTokens: Math.min(cacheWriteTokens, usage?.cache_creation?.ephemeral_1h_input_tokens ?? 0),
  };
}

/** Books a model call made beside the turn's own (summarising, asking again). */
export function billSideCall(
  userId: string, workspaceId: string, agentType: string, response: any, modelName: string,
  conversationId?: string | null,
) {
  const usage = tokenUsage(response);
  const totalTokens = usage.inputTokens + usage.outputTokens + usage.cacheReadTokens + usage.cacheWriteTokens;
  if (!userId || !workspaceId || totalTokens <= 0) return;
  logAgentUsage(userId, workspaceId, agentType, { ...usage, totalTokens, modelName, turnCount: 1 }, [], { conversationId: conversationId ?? null })
    .catch((e) => console.error(`[agent-chat] ${agentType} usage logging failed:`, e));
}

/**
 * Log agent usage and debit credits with retry
 * Uses the log_agent_usage RPC function for atomic logging + credit debit
 * Retries up to 3 times on failure to prevent free usage from RPC errors
 */
export async function logAgentUsage(
  userId: string,
  workspaceId: string,
  agentType: string,
  usage: AgentUsage,
  toolsCalled: Array<{ name: string; duration_ms?: number | null }> = [],
  attribution: { conversationId?: string | null; latencyMs?: number | null } = {},
) {
  const MAX_RETRIES = 3;
  const RETRY_DELAY_MS = 1000;

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      const { data, error } = await supabase.rpc('log_agent_usage', {
        p_user_id: userId,
        p_workspace_id: workspaceId,
        p_conversation_id: attribution.conversationId ?? null,
        p_agent_type: agentType,
        p_turn_number: usage.turnCount,
        p_model_name: usage.modelName,
        p_input_tokens: usage.inputTokens,
        p_output_tokens: usage.outputTokens,
        p_cache_read_tokens: usage.cacheReadTokens ?? 0,
        p_cache_write_tokens: usage.cacheWriteTokens ?? 0,
        p_cache_write_1h_tokens: usage.cacheWrite1hTokens ?? 0,
        p_tools_called: toolsCalled,
        p_latency_ms: attribution.latencyMs ?? null,
      });

      // The RPC swallows its own exceptions into `{success:false}` with a 200, so that is a failure too.
      if (error || data?.success === false) {
        console.error(`❌ Error logging agent usage (attempt ${attempt}):`, error ?? data?.error);
        if (attempt < MAX_RETRIES) {
          await new Promise(resolve => setTimeout(resolve, RETRY_DELAY_MS * attempt));
          continue;
        }
        reportUnbilledTurn(agentType, userId, workspaceId, error?.message ?? data?.error);
        return;
      }
      return;
    } catch (error) {
      console.error(`❌ Failed to log agent usage (attempt ${attempt}):`, error);
      if (attempt < MAX_RETRIES) {
        await new Promise(resolve => setTimeout(resolve, RETRY_DELAY_MS * attempt));
        continue;
      }
      reportUnbilledTurn(agentType, userId, workspaceId, error instanceof Error ? error.message : String(error));
    }
  }
}

/** `null` when the setting is missing or not a positive number — the caller refuses rather than guessing. */
export async function agentTurnPreflightMinimum(db: any): Promise<number | null> {
  const { data, error } = await db.from('system_settings').select('setting_value')
    .eq('setting_key', 'agent_turn_preflight').maybeSingle();
  const min = Number(data?.setting_value?.min_credits);
  if (error || !Number.isFinite(min) || min <= 0) {
    console.error('[agent-chat] system_settings.agent_turn_preflight.min_credits is missing or invalid:', error?.message);
    return null;
  }
  return min;
}

/** A turn that ran and could not be booked is unbilled spend; it must reach Sentry, not only a log line. */
function reportUnbilledTurn(agentType: string, userId: string, workspaceId: string, reason: unknown) {
  console.error('❌ All retry attempts exhausted for agent usage logging');
  void captureException(new Error(`agent usage not booked: ${String(reason ?? 'unknown')}`), {
    tags: { function_name: 'agent-chat', area: 'agent-billing', agent_type: agentType },
    extra: { user_id: userId, workspace_id: workspaceId },
    fingerprint: ['agent-chat', 'usage-not-booked'],
  }).catch(() => {});
}
