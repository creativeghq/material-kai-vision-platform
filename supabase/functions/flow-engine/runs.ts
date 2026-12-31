/** Starts a flow, or picks it up again after a delay. */
import { userHasWorkspaceCapability } from '../_shared/auth.ts';
import { jsonResponse } from '../_shared/http.ts';
import type { MailActionScope } from '../_shared/mail-actions.ts';
import type { DbClient } from '../_shared/supabase-client.ts';
import { isPlatformAdmin } from './lib/access.ts';
import { debitCredits, FLOW_RUN_BASE_CREDITS } from './lib/billing.ts';
import type { ExecutionContext, Fields, FlowGraph, FlowScope } from './lib/types.ts';
import { executeFlowGraph, RunFailed, updateRun } from './walker.ts';

/** Backstop for one flow setting itself off again. */
const MAX_FLOW_RUNS_PER_MINUTE = 120;
/** Backstop for flows setting each other off, which no single flow's count sees (#357 AE-3). */
const MAX_WORKSPACE_FLOW_RUNS_PER_MINUTE = 200;

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

// deno-lint-ignore no-explicit-any
type FlowRow = Record<string, any>;

function mailScopeOf(flow: FlowRow): MailActionScope | undefined {
  if (flow.trigger_type !== 'mail.arrived' || !flow.workspace_id) return undefined;
  return { workspaceId: flow.workspace_id, privateTo: flow.private_to ?? null, ownerUserId: flow.created_by ?? null };
}

const scopeOf = (flow: FlowRow, raisedByServer: boolean, muted: string[] | null | undefined): FlowScope => ({
  flowId: flow.id,
  workspaceId: flow.workspace_id ?? null,
  isGlobal: flow.is_global === true,
  ownerUserId: flow.created_by ?? null,
  triggerType: flow.trigger_type ?? undefined,
  mail: raisedByServer ? mailScopeOf(flow) : undefined,
  mutedActions: muted?.length ? new Set(muted) : undefined,
});

/** Over the limit, or unable to tell: both refuse, because a loop is what would make this count fail. */
async function overRunRate(supabase: DbClient, column: 'flow_id' | 'workspace_id', id: string, limit: number): Promise<string | null> {
  const { count, error } = await supabase
    .from('flow_runs')
    .select('id', { count: 'exact', head: true })
    .eq(column, id)
    .gte('started_at', new Date(Date.now() - 60_000).toISOString())
    .or('error_message.is.null,error_message.not.like.refused:*');
  if (error) {
    console.error(`[flow-engine] could not count recent runs for ${column} ${id}, refusing:`, error.message);
    return 'run_rate_unverifiable';
  }
  if ((count ?? 0) < limit) return null;
  console.error(`[flow-engine] ${column} ${id} exceeded ${limit} runs/min, suspected loop, refusing`);
  return column === 'flow_id' ? 'run_rate_exceeded' : 'workspace_run_rate_exceeded';
}

export async function handleExecuteFlow(
  supabase: DbClient,
  { flow_id, trigger_data = {} }: { flow_id: string; trigger_data?: Fields },
  isTestRun: boolean,
  initiatedBy: string,
  /** Set for a direct request: a caller may run only what is theirs. Event dispatch matched the workspace already. */
  access?: { trusted: boolean; callerUserId: string | null },
  mutedActions?: string[],
): Promise<Response> {
  const { data: flow, error: flowError } = await supabase.from('flows').select('*').eq('id', flow_id).maybeSingle();
  if (flowError) return jsonResponse({ success: false, error: `Could not load the flow: ${flowError.message}` }, 500);
  const notFound = () => jsonResponse({ success: false, error: 'Flow not found' }, 404);
  if (!flow) return notFound();

  if (access && !access.trusted) {
    const { callerUserId } = access;
    if (!callerUserId || (flow.private_to && flow.private_to !== callerUserId)) return notFound();
    const allowed = flow.is_global === true || !flow.workspace_id
      ? await isPlatformAdmin(supabase, callerUserId)
      : await userHasWorkspaceCapability(supabase, callerUserId, flow.workspace_id, 'workspace.manage');
    if (!allowed) return notFound();
  }
  if (!isTestRun && flow.status !== 'active' && flow.status !== 'draft') {
    return jsonResponse({ success: false, error: `Flow is ${flow.status} and cannot be executed` }, 400);
  }
  const graph = flow.graph_definition as FlowGraph | null;
  if (!graph?.nodes?.length) return jsonResponse({ success: false, error: 'Flow has no nodes' }, 400);

  // The workspace this run ACTS IN. A global flow has none of its own, so the event's is the answer (#357 AE-3).
  const effectiveWorkspaceId: string | null = flow.workspace_id
    ?? (typeof trigger_data?.workspace_id === 'string' && trigger_data.workspace_id ? trigger_data.workspace_id : null);

  if (!isTestRun) {
    let refusal = await overRunRate(supabase, 'flow_id', flow_id, MAX_FLOW_RUNS_PER_MINUTE);
    // A manual admin run has no workspace, and is what an operator reaches for to diagnose a loop.
    if (!refusal && effectiveWorkspaceId) {
      refusal = await overRunRate(supabase, 'workspace_id', effectiveWorkspaceId, MAX_WORKSPACE_FLOW_RUNS_PER_MINUTE);
    }
    if (refusal) return jsonResponse({ success: false, error: refusal, data: { flow_id, workspace_id: effectiveWorkspaceId } }, 429);
  }

  const runStartTime = Date.now();
  const ended = () => ({ completed_at: new Date().toISOString(), duration_ms: Date.now() - runStartTime });
  const { data: run, error: runError } = await supabase
    .from('flow_runs')
    .insert({
      flow_id,
      flow_version: flow.version,
      status: 'running',
      trigger_type: flow.trigger_type,
      trigger_event_data: trigger_data,
      initiated_by: initiatedBy,
      is_test_run: isTestRun,
      workspace_id: effectiveWorkspaceId,
      started_at: new Date(runStartTime).toISOString(),
    })
    .select()
    .single();
  if (runError) return jsonResponse({ success: false, error: `Failed to create run: ${runError.message}` }, 500);

  const scope = scopeOf(flow, !access, mutedActions);
  if (!isTestRun && scope.workspaceId && !scope.isGlobal && scope.ownerUserId) {
    const refusal = await debitCredits(
      supabase, { userId: scope.ownerUserId, workspaceId: scope.workspaceId }, FLOW_RUN_BASE_CREDITS,
      'flow_run', `Automation "${flow.name}" run`, { flow_id, run_id: run.id, trigger_type: flow.trigger_type },
    );
    if (refusal) {
      await updateRun(supabase, run.id, { status: 'failed', error_message: refusal, ...ended() });
      return jsonResponse({ success: false, error: refusal.split(':')[0], data: { run_id: run.id } }, 402);
    }
  }

  try {
    const walk = await executeFlowGraph(supabase, graph, run.id, trigger_data, isTestRun, initiatedBy, scope);
    const finalStatus = walk.waits > 0 ? 'waiting' : 'completed';
    const finished = ended();
    await updateRun(supabase, run.id, finalStatus === 'completed' ? { status: finalStatus, ...finished } : { status: finalStatus });
    const { data: steps } = await supabase
      .from('flow_run_steps').select('*').eq('flow_run_id', run.id).order('execution_order', { ascending: true });
    return jsonResponse({ success: true, data: { ...run, status: finalStatus, duration_ms: finished.duration_ms, steps: steps ?? [] } });
  } catch (error) {
    if (!(error instanceof RunFailed)) await updateRun(supabase, run.id, { status: 'failed', error_message: messageOf(error), ...ended() });
    return jsonResponse({ success: false, error: messageOf(error), data: { run_id: run.id } }, 500);
  }
}

/** Resume every due parked branch once (the claim is the idempotency), then settle its run. */
export async function handleResumeWaits(supabase: DbClient): Promise<Response> {
  const { data: waits, error } = await supabase.rpc('claim_due_flow_waits', { p_limit: 20 });
  if (error) return jsonResponse({ success: false, error: `Could not claim waits: ${error.message}` }, 500);
  const results: Array<{ wait_id: string; outcome: string }> = [];
  for (const w of (waits ?? []) as FlowRow[]) results.push({ wait_id: w.id, outcome: await resumeWait(supabase, w) });
  return jsonResponse({ success: true, resumed: results.length, results });
}

async function resumeWait(supabase: DbClient, w: FlowRow): Promise<string> {
  const [{ data: run }, { data: flow }] = await Promise.all([
    supabase.from('flow_runs').select('id, status, trigger_event_data, initiated_by, started_at').eq('id', w.flow_run_id).maybeSingle(),
    supabase.from('flows').select('id, name, status, graph_definition, workspace_id, is_global, created_by, trigger_type, private_to').eq('id', w.flow_id).maybeSingle(),
  ]);
  if (!run || !flow) return 'run_or_flow_gone';
  const parkedStep = async (status: 'completed' | 'skipped') => {
    const { error } = await supabase.from('flow_run_steps').update({ status })
      .eq('flow_run_id', run.id).eq('node_id', w.node_id).eq('status', 'waiting');
    if (error) console.error('[flow-engine] parked step could not be settled', run.id, error.message);
  };

  const runnable = flow.status === 'active' || flow.status === 'draft';
  if (!runnable || run.status === 'cancelled' || run.status === 'failed') {
    const { error } = await supabase.from('flow_run_waits').update({ status: 'cancelled' }).eq('id', w.id);
    if (error) console.error('[flow-engine] wait could not be cancelled', w.id, error.message);
    await parkedStep('skipped');
    if (run.status === 'waiting') {
      await updateRun(supabase, run.id, {
        status: 'cancelled', error_message: 'The automation was paused while this run was waiting.', completed_at: new Date().toISOString(),
      });
    }
    return 'cancelled';
  }

  await updateRun(supabase, run.id, { status: 'running' });
  await parkedStep('completed');
  try {
    const walk = await executeFlowGraph(
      supabase, flow.graph_definition as FlowGraph, run.id, (run.trigger_event_data ?? {}) as Fields, false, run.initiated_by ?? 'system',
      scopeOf(flow, run.initiated_by === 'system', w.muted_actions),
      { context: w.context as ExecutionContext, startIds: (w.next_node_ids ?? []) as string[] },
    );
    const { count, error } = await supabase.from('flow_run_waits').select('id', { count: 'exact', head: true })
      .eq('flow_run_id', run.id).eq('status', 'waiting');
    if (error) throw new Error(`Could not tell whether other branches still wait: ${error.message}`);
    const done = walk.waits === 0 && (count ?? 0) === 0;
    const problem = await updateRun(supabase, run.id, done
      ? { status: 'completed', completed_at: new Date().toISOString(), duration_ms: Date.now() - new Date(run.started_at).getTime() }
      : { status: 'waiting' });
    return problem ? `settle_failed: ${problem}` : done ? 'completed' : 'waiting';
  } catch (e) {
    if (!(e instanceof RunFailed)) {
      await updateRun(supabase, run.id, { status: 'failed', error_message: messageOf(e), completed_at: new Date().toISOString() });
    }
    return 'failed';
  }
}
