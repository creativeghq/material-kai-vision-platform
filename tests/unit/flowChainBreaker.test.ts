import { describe, it, expect } from 'vitest';
import { flowAction, flowEngineFile, flowEngineSource } from '../helpers/flowEngineSource';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { stripComments } from '../helpers/stripComments';

/** A pair of flows triggering each other is bounded (#357 AE-3). */

const ROOT = join(__dirname, '..', '..');
const src = stripComments(
  flowEngineSource(),
);
const runs = stripComments(flowEngineFile('runs.ts'));
const edgeList = readFileSync(join(ROOT, 'src/config/flowEdgeFunctions.ts'), 'utf8').replace(/\r\n/g, '\n');

describe('#357 AE-3 — the chain has a bound, not just each flow', () => {
  it('there is a workspace-level cap alongside the per-flow one', () => {
    expect(src).toContain('MAX_FLOW_RUNS_PER_MINUTE = 120');
    expect(src).toMatch(/MAX_WORKSPACE_FLOW_RUNS_PER_MINUTE = \d+/);
  });

  it('the workspace cap counts ALL flows, not one', () => {
    expect(runs).toContain("overRunRate(supabase, 'flow_id', flow_id, MAX_FLOW_RUNS_PER_MINUTE)");
    expect(runs).toContain("overRunRate(supabase, 'workspace_id', effectiveWorkspaceId, MAX_WORKSPACE_FLOW_RUNS_PER_MINUTE)");
    const count = runs.slice(runs.indexOf('async function overRunRate('), runs.indexOf('export async function handleExecuteFlow('));
    expect(count).toContain('.eq(column, id)');
    expect(count.indexOf("return 'run_rate_unverifiable'"), 'a count that failed must refuse').toBeLessThan(count.indexOf('return null'));
  });

  it('the cap sits above the observed peak by a wide margin', () => {
    // Measured across 8,246 real runs: busiest workspace-minute 22, busiest single-flow minute
    // 15. A bound set near the peak turns a legitimate burst into an outage; one set near a
    // runaway never fires in time. This pins the number so a future edit is deliberate.
    const m = src.match(/MAX_WORKSPACE_FLOW_RUNS_PER_MINUTE = (\d+)/);
    const cap = Number(m?.[1]);
    expect(cap).toBeGreaterThanOrEqual(100);
    expect(cap).toBeLessThanOrEqual(500);
  });
});

describe('#357 AE-3 — the workspace is the EVENT\'s, not the flow\'s', () => {
  it('effectiveWorkspaceId falls back to the trigger data', () => {
    // A GLOBAL flow has `workspace_id IS NULL` and executes inside every tenant, so grouping by
    // the flow's own workspace would put every operator-flow run in one null bucket and never
    // match a tenant at all. Same trap CLAUDE.md records for the flow mute logic.
    const decl = runs.slice(runs.indexOf('const effectiveWorkspaceId')).slice(0, 300);
    expect(decl).toContain('flow.workspace_id');
    expect(decl).toContain('trigger_data');
  });

  it('the run records it, or there is nothing to count', () => {
    const insert = runs.slice(runs.indexOf('.insert({'), runs.indexOf('if (runError)'));
    expect(insert).toContain('workspace_id: effectiveWorkspaceId');
  });

  it('a run with no workspace is not blocked', () => {
    // A manual admin run and a test run carry no tenant context — and they are the two things an
    // operator reaches for while diagnosing a loop. Refusing them would remove the tool.
    expect(runs).toMatch(/if \(!refusal && effectiveWorkspaceId\)/);
  });

  it('the whole backstop is skipped on a test run', () => {
    expect(runs).toMatch(/if \(!isTestRun\) \{\s*let refusal = await overRunRate\(/);
  });
});

describe('#357 AE-2 — the service-role primitives are allowlisted', () => {
  /**
   * `log_event` was `supabase.from(<any table>).insert(<any row>)` and `run_edge_function` was
   * `functions.invoke(<any name>, <any payload>)`, both under the SERVICE ROLE and both
   * configured from a stored flow graph. Operator-only — neither is in
   * `tenant_flow_allowed_actions` — which is why the audit downgraded from Critical. But "an
   * admin can reach anything by editing a config row" is still an escalation living in a config:
   * `workspace_members`, `credit_transactions` and `roles` were all writable that way.
   */
  it('log_event checks its table against a list in CODE', () => {
    expect(src).toContain('LOG_EVENT_ALLOWED_TABLES');
    const action = flowAction('log_event');
    // The check must come BEFORE the insert, or it is decoration.
    const check = action.indexOf('LOG_EVENT_ALLOWED_TABLES.has(table)');
    const insert = action.indexOf('.from(table).insert(row)');
    expect(check).toBeGreaterThan(-1);
    expect(check < insert, 'log_event inserts before it checks the table').toBe(true);
  });

  it('run_edge_function checks its target before invoking', () => {
    expect(src).toContain('FLOW_RUNNABLE_EDGE_FUNCTION_NAMES');
    const action = flowAction('run_edge_function');
    const check = action.indexOf('FLOW_RUNNABLE_EDGE_FUNCTION_NAMES.has(fnName)');
    const invoke = action.indexOf('invokeFunction(supabase, fnName');
    expect(check).toBeGreaterThan(-1);
    expect(check < invoke, 'run_edge_function invokes before it checks the name').toBe(true);
  });

  it('the allowlists are literal sets, not derived from the config', () => {
    // A list read out of the flow graph, a settings table or an env var would be editable by the
    // same person the allowlist exists to constrain.
    expect(src).toMatch(/const LOG_EVENT_ALLOWED_TABLES = new Set<string>\(\[/);
    // The edge-function list is a literal in a mirrored source file the builder reads too.
    expect(src).toMatch(/import \{ FLOW_RUNNABLE_EDGE_FUNCTION_NAMES \} from '\.\.\/\.\.\/_shared\/flowEdgeFunctions\.generated\.ts'/);
    expect(edgeList).toMatch(/export const FLOW_RUNNABLE_EDGE_FUNCTIONS = \[\n\s*\{ name: '/);
  });

  it('the callable set still covers what live flows actually use', () => {
    // Read out of `graph_definition` across every flow in the database. If these two go, two
    // seeded flows start failing at the action rather than at review time.
    expect(edgeList).toContain("'real-estate-listing-social'");
    expect(edgeList).toContain("'finance-digest-aggregate'");
  });
});
