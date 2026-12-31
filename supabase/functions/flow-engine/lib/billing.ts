import { checkCreditBalance, debitExternalServiceCredits } from '../../_shared/credit-utils.ts';
import type { DbClient } from '../../_shared/supabase-client.ts';
import { isUuid, type ActionRun, type Fields, type FlowScope } from './types.ts';

/** Every run of a tenant flow. 1 credit is $0.01; operator flows and tests are free. */
export const FLOW_RUN_BASE_CREDITS = 20;

export interface Payer { userId: string; workspaceId: string | null }

/** Null = nobody pays (an operator flow with no acting person). */
export function resolveFlowDebit(userId: string | undefined, scope: FlowScope | undefined): Payer | null {
  if (isUuid(userId)) return { userId, workspaceId: scope?.workspaceId ?? null };
  if (scope?.workspaceId && !scope.isGlobal && scope.ownerUserId) return { userId: scope.ownerUserId, workspaceId: scope.workspaceId };
  return null;
}

/** For `created_by`: the acting person, else the flow's owner, never 'system'. */
export function flowActorId({ userId, scope }: ActionRun): string | null {
  if (isUuid(userId)) return userId;
  return isUuid(scope?.ownerUserId) ? scope.ownerUserId : null;
}

/** Takes credits before the work. Returns why it could not; an unanswered debit is a refusal. */
export async function debitCredits(
  supabase: DbClient, payer: Payer, amount: number, operation: string, description: string, metadata: Fields,
): Promise<string | null> {
  const { data, error } = await supabase.rpc('debit_credits', {
    p_user_id: payer.userId, p_amount: amount, p_operation_type: operation, p_description: description,
    p_metadata: metadata, p_workspace_id: payer.workspaceId,
  });
  if (error) return `credit_debit_error: ${error.message}`;
  const row = Array.isArray(data) ? data[0] : data;
  return row?.success ? null : `insufficient_credits: ${row?.error_message || 'workspace credit pool exhausted'}`;
}

export async function assertCanAfford(supabase: DbClient, payer: Payer | null, service: string): Promise<void> {
  if (!payer) return;
  const { sufficient } = await checkCreditBalance(supabase, payer.userId, service, 1, payer.workspaceId);
  if (!sufficient) throw new Error('insufficient_credits: not enough credits to run this automation action');
}

/** A paid outside lookup: affordable first, charged only when it answered. */
export async function metered<T>(run: ActionRun, service: string, operation: string, metadata: Fields, call: () => Promise<T>): Promise<T> {
  const payer = resolveFlowDebit(run.userId, run.scope);
  await assertCanAfford(run.supabase, payer, service);
  const answer = await call();
  if (payer) await debitExternalServiceCredits(run.supabase, payer.userId, service, operation, 1, metadata, payer.workspaceId);
  return answer;
}
