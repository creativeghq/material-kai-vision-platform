/** Walks a flow's graph from its trigger, one node at a time, and records every step. */
import type { DbClient } from '../_shared/supabase-client.ts';
import { executeAction } from './actions/index.ts';
import { executeCondition } from './lib/conditions.ts';
import { getNestedValue } from './lib/templates.ts';
import type { ExecutionContext, Fields, FlowGraph, FlowNode, FlowScope } from './lib/types.ts';

/** The run row already says failed, so the caller must not write it again. */
export class RunFailed extends Error {}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function updateRun(supabase: DbClient, runId: string, patch: Fields): Promise<string | null> {
  const { error } = await supabase.from('flow_runs').update(patch).eq('id', runId);
  if (error) console.error('[flow-engine] run could not be updated', runId, patch.status, error.message);
  return error?.message ?? null;
}

const ended = (startedMs: number): Fields => ({ completed_at: new Date().toISOString(), duration_ms: Date.now() - startedMs });

export async function executeFlowGraph(
  supabase: DbClient,
  { nodes, edges }: FlowGraph,
  runId: string,
  triggerData: Fields,
  isTestRun: boolean,
  userId?: string,
  scope?: FlowScope,
  /** Continue a parked run: the saved context, starting at the delay's next nodes. */
  resume?: { context: ExecutionContext; startIds: string[] },
): Promise<{ waits: number }> {
  const context: ExecutionContext = resume?.context ?? { trigger: { data: triggerData } };
  const walkStart = Date.now();
  const outgoing = (id: string) => edges.filter((e) => e.source === id);

  // A flow with no trigger node is on-demand (Run Now): it starts at every node nothing feeds.
  const triggerNode = nodes.find((n) => n.type === 'triggerNode');
  const queue: string[] = resume
    ? [...resume.startIds]
    : triggerNode ? [triggerNode.id] : nodes.filter((n) => !edges.some((e) => e.target === n.id)).map((n) => n.id);
  if (queue.length === 0 && !resume) throw new Error('This flow has no nodes to run');

  const visited = new Set<string>();
  let waits = 0;
  let executionOrder = 0;
  // A failed node ends its own branch only: an email that cannot be sent must not hold back the bell beside it.
  let failure: { message: string; nodeId: string } | null = null;

  const stepRow = (node: FlowNode, more: Fields) => ({
    flow_run_id: runId, node_id: node.id, node_type: node.data.category, node_label: node.data.label, node_config: node.data.config,
    execution_order: executionOrder++, ...more,
  });

  /** The action nodes wired to a loop run once per item. One item failing never costs the others theirs. */
  const runLoop = async (loop: FlowNode): Promise<Fields> => {
    const cfg = loop.data.config as { collection_field?: string; item_variable?: string; max_iterations?: number };
    const collection = getNestedValue(context, String(cfg.collection_field || '').replace(/\{\{|\}\}/g, '').trim());
    const items = Array.isArray(collection) ? collection.slice(0, Math.min(Number(cfg.max_iterations) || 100, 1000)) : [];
    const itemVar = cfg.item_variable || 'item';
    const childIds = outgoing(loop.id).map((e) => e.target);
    const children = childIds.map((id) => nodes.find((n) => n.id === id)).filter((n): n is FlowNode => n?.type === 'actionNode');
    const failures: string[] = [];

    for (const [i, item] of items.entries()) {
      context[itemVar] = item;
      context.loop_index = i;
      for (const child of children) {
        const startedMs = Date.now();
        let result: Fields;
        try {
          const output = await executeAction(supabase, child, context, isTestRun, userId, scope);
          result = { status: output.skipped === true ? 'skipped' : 'completed', output_data: output };
        } catch (e) {
          failures.push(messageOf(e));
          result = { status: 'failed', error_message: messageOf(e) };
        }
        const { error } = await supabase.from('flow_run_steps').insert(stepRow(child, {
          node_type: 'action', node_label: `${child.data.label} [#${i}]`, started_at: new Date(startedMs).toISOString(), ...ended(startedMs), ...result,
        }));
        if (error) console.error('[flow-engine] looped step could not be recorded', runId, child.id, error.message);
      }
    }
    delete context[itemVar];
    delete context.loop_index;
    childIds.forEach((id) => visited.add(id));
    if (failures.length) throw new Error(`${failures.length} of ${items.length * children.length} repeats failed: ${failures[0]}`);
    // What follows the repeated step runs once, after the last item.
    queue.push(...childIds.flatMap((id) => outgoing(id).map((e) => e.target)));
    return { looped: true, item_count: items.length };
  };

  while (queue.length > 0) {
    const nodeId = queue.shift()!;
    if (visited.has(nodeId)) continue;
    visited.add(nodeId);
    const node = nodes.find((n) => n.id === nodeId);
    if (!node) continue;

    const startedMs = Date.now();
    const { data: step, error: stepError } = await supabase
      .from('flow_run_steps')
      .insert(stepRow(node, {
        status: 'running', input_data: node.type === 'triggerNode' ? triggerData : {}, started_at: new Date(startedMs).toISOString(),
      }))
      .select('id')
      .single();
    if (stepError) {
      console.error('[flow-engine] step could not be recorded, so it was not run', runId, nodeId, stepError.message);
      failure ??= { message: `This step could not be recorded, so it was not run: ${stepError.message}`, nodeId };
      continue;
    }
    const settleStep = async (patch: Fields) => {
      const { error } = await supabase.from('flow_run_steps').update({ ...patch, ...ended(startedMs) }).eq('id', step.id);
      if (error) console.error('[flow-engine] step could not be settled', step.id, error.message);
    };

    try {
      let output: Fields = {};
      let branch: string | undefined;

      if (node.type === 'triggerNode') {
        // Stored as context.trigger below, so it keeps both {{trigger.x}} and {{trigger.data.x}}.
        output = { ...triggerData, data: triggerData };
      } else if (node.type === 'actionNode') {
        output = await executeAction(supabase, node, context, isTestRun, userId, scope);
      } else if (node.data.conditionType === 'loop') {
        output = await runLoop(node);
      } else {
        ({ output, branch } = await executeCondition(node, context));

        if (branch === '__wait__' && isTestRun) {
          output = { ...output, waiting: false, skipped_in_test: true };
          branch = 'output';
        } else if (branch === '__wait__') {
          if (!scope?.flowId) throw new Error('A delay can only park a run of a saved flow.');
          context[nodeId] = output;
          const { error: waitErr } = await supabase.from('flow_run_waits').insert({
            flow_run_id: runId, flow_id: scope.flowId, workspace_id: scope.workspaceId, node_id: nodeId,
            next_node_ids: outgoing(nodeId).filter((e) => e.sourceHandle === 'output').map((e) => e.target),
            resume_at: output.resume_at, context: JSON.parse(JSON.stringify(context)),
            muted_actions: [...(scope.mutedActions ?? [])],
          });
          if (waitErr) throw new Error(`Could not park the run at this delay: ${waitErr.message}`);
          await settleStep({ status: 'waiting', output_data: output, branch_taken: 'waiting' });
          waits++;
          continue;
        }
        if (branch === '__stop__') {
          await settleStep({ status: 'skipped', output_data: output, branch_taken: 'filtered_out' });
          continue;
        }
      }

      context[nodeId] = output;
      await settleStep({ status: output.skipped === true ? 'skipped' : 'completed', output_data: output, branch_taken: branch ?? null });
      queue.push(...outgoing(nodeId).filter((e) => !branch || e.sourceHandle === branch).map((e) => e.target));
    } catch (error) {
      await settleStep({ status: 'failed', error_message: messageOf(error) });
      failure ??= { message: messageOf(error), nodeId };
    }
  }

  if (failure) {
    await updateRun(supabase, runId, {
      status: 'failed', error_message: failure.message, error_node_id: failure.nodeId, ...ended(walkStart),
    });
    throw new RunFailed(failure.message);
  }
  return { waits };
}
