import { logAgentUsage } from './billing.ts';
import { longTermMemory, supabase } from './runtime.ts';

/**
 * Promotion gate — run the finished turn past the distiller and store what survives (#233).
 *
 * The gate itself is in `_shared/agent-memory.ts`. This wrapper exists to bill it: the
 * distiller is a real Haiku call, and its tokens go through the SAME `log_agent_usage`
 * path as the turn that produced them, so memory never becomes an unattributed line of
 * platform spend. One billing derivation, not a second one bolted onto the side.
 *
 * Fire-and-forget: memory is worth a turn's tokens, never a turn's failure.
 */
export async function promoteTurnToMemory(
  userId: string,
  workspaceId: string,
  agentId: string,
  userInput: string,
  agentResponse: string,
  conversationId?: string | null,
  turnDidWork = true,
  priorTurns: Array<{ role: string; content: unknown }> = [],
) {
  const result = await longTermMemory.promote({
    userId,
    workspaceId,
    agentId,
    userInput,
    agentResponse,
    conversationId: conversationId ?? null,
    turnDidWork,
    priorTurns,
  });

  if (result.usage && result.usage.totalTokens > 0) {
    await logAgentUsage(userId, workspaceId, `${agentId}:memory`, {
      ...result.usage,
      turnCount: 1,
    }, [], { conversationId: conversationId ?? null });
  }

  if (result.promoted > 0) {
    console.log(
      `🧠 Promoted ${result.promoted} memories (${result.superseded} superseding, ` +
      `${result.embedded} embedded, ${result.skipped} rejected) for ${agentId}`,
    );
  }
}

/** Runs every lesson review that is due in the workspace and bills each like the memory distiller (#640). */
export async function reflectOnAgentLessons(userId: string, workspaceId: string) {
  const { reflectOnDueAgents } = await import('../../_shared/agent-lessons.ts');
  for (const { agentId, result } of await reflectOnDueAgents(supabase, { workspaceId, userId })) {
    if (result.usage && result.usage.totalTokens > 0) {
      await logAgentUsage(userId, workspaceId, `${agentId}:lessons`, { ...result.usage, turnCount: 1 });
    }
    if (result.ran) {
      console.log(`[agent-lessons] ${agentId}: ${result.status} (+${result.added ?? 0}, ~${result.superseded ?? 0}, -${result.retired ?? 0})`);
    }
  }
}
