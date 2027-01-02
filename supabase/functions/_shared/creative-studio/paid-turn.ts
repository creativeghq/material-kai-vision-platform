import { callClaudeMessages } from '../ai-client.ts';
import { debitExternalServiceCredits } from '../credit-utils.ts';
import { refundCredits } from '../credit-reserve.ts';
import type { DbClient } from '../supabase-client.ts';

export interface TurnCtx { userId: string; workspaceId: string; meta: Record<string, unknown> }
export type TurnResult<T> = { ok: true; value: T; credits: number } | { ok: false; error: string; charged?: false; outOfCredits?: boolean };

export async function paidTurn<T>(
  db: DbClient, ctx: TurnCtx,
  turn: { service: string; operation: string; model: string; system: string; schema: Record<string, unknown>; content: unknown[]; maxTokens: number; timeoutMs?: number; units?: number },
  read: (answer: Record<string, unknown>) => T,
): Promise<TurnResult<T>> {
  const debit = await debitExternalServiceCredits(db, ctx.userId, turn.service, turn.operation, turn.units ?? 1, ctx.meta, ctx.workspaceId);
  if (!debit.success) {
    return { ok: false, charged: false, error: debit.error ?? 'Not enough credits.', outOfCredits: /insufficient|member_limit_exceeded/i.test(debit.error ?? '') };
  }
  try {
    const res = await callClaudeMessages({
      model: turn.model,
      max_tokens: turn.maxTokens,
      system: turn.system,
      output_config: { format: { type: 'json_schema', schema: turn.schema } },
      messages: [{ role: 'user', content: turn.content }],
    }, { task: turn.service, userId: ctx.userId, workspaceId: ctx.workspaceId, timeoutMs: turn.timeoutMs ?? 60_000, costLoggedByCaller: true });
    if (res.stop_reason === 'refusal') throw new Error('The reviewer declined to answer.');
    const text = (res.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('').trim();
    let answer: Record<string, unknown>;
    try { answer = JSON.parse(text); } catch { throw new Error('The answer could not be read.'); }
    return { ok: true, value: read(answer), credits: debit.credits_debited };
  } catch (e) {
    await refundCredits(db, ctx.userId, ctx.workspaceId, debit.credits_debited, `${turn.operation}_refund`, { ...ctx.meta, reason: (e as Error).message });
    return { ok: false, error: (e as Error).message };
  }
}
