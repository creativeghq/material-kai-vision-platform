/** Construction Tools — agent-chat surface for the contractor money chain. */

// `tool` is typed non-generically ON PURPOSE — see the note in project-tools.ts. Inferring it
// pulls @langchain/core's generic graph into every module that defines a tool, which is what makes
// agent-chat exceed the edge typecheck gate's memory ceiling.
const { tool } = await import('npm:@langchain/core@1.2.9/tools') as {
  tool: <S extends { _output: unknown }>(
    fn: (input: S['_output']) => unknown,
    cfg: { name: string; description: string; schema: S; [k: string]: unknown },
  ) => any;
};
const { z } = await import('npm:zod@3.25.76');
import { callerDbClient } from '../caller-client.ts';

const MODULE_SLUG = 'projects';

import { serviceClient as svcClient } from '../supabase-client.ts';
import { moduleGate, roleGate, type WorkspaceRolePredicate } from './module-gate.ts';
import { resolveProjectId as sbResolveProjectId } from '../assessment.ts';
import { TAKEOFF_ELEMENT_TYPES } from '../takeoffVocabulary.generated.ts';
import { localISODateIn } from '../calendar.ts';

/** The database as the caller, so `_user_sees_project` applies; a money view also needs the finance-viewer role. */
async function asCaller(
  jwt: string | undefined, userId: string, workspaceId: string | null, gate: WorkspaceRolePredicate | null,
): Promise<{ db: ReturnType<typeof callerDbClient> } | { refusal: string }> {
  if (!jwt) return { refusal: JSON.stringify({ success: false, error: 'This report needs a signed-in user session.' }) };
  const db = callerDbClient(jwt, userId, workspaceId);
  if (gate) {
    const denied = await roleGate(db, workspaceId ?? '', gate);
    if (denied) return { refusal: denied };
  }
  return { db };
}

type ProjectView = 'pnl' | 'finance_summary' | 'cost_by_code' | 'labor' | 'inspections' | 'early_warning';

const PROJECT_VIEW_GATES: Record<ProjectView, WorkspaceRolePredicate | null> = {
  pnl: 'is_workspace_finance_viewer',
  finance_summary: 'is_workspace_finance_viewer',
  cost_by_code: 'is_workspace_finance_viewer',
  labor: 'is_workspace_finance_viewer',
  inspections: null,
  early_warning: 'is_workspace_finance_viewer',
};

function readView(db: ReturnType<typeof callerDbClient>, view: ProjectView, projectId: string) {
  switch (view) {
    case 'pnl': return db.rpc('get_project_pnl', { p_project_id: projectId });
    case 'finance_summary': return db.rpc('get_project_finance_summary', { p_project_id: projectId });
    case 'cost_by_code': return db.rpc('get_project_cost_by_code', { p_project_id: projectId });
    case 'labor': return db.rpc('get_project_labor', { p_project_id: projectId });
    case 'inspections': return db.rpc('get_project_inspections', { p_project_id: projectId });
    case 'early_warning': return db.rpc('get_project_command_centre', { p_project_id: projectId, p_today: localISODateIn('Europe/Athens') });
  }
}

async function readProjectView(
  jwt: string | undefined, userId: string, workspaceId: string, projectId: string, view: ProjectView,
): Promise<{ payload: Record<string, unknown> } | { refusal: string }> {
  if (!jwt) return { refusal: JSON.stringify({ success: false, error: 'This report needs a signed-in user session.' }) };
  const db = callerDbClient(jwt, userId, workspaceId);
  const gate = PROJECT_VIEW_GATES[view];
  if (gate) {
    const denied = await roleGate(db, workspaceId, gate);
    if (denied) return { refusal: denied };
  }
  const { data, error } = await readView(db, view, projectId);
  if (error) return { refusal: JSON.stringify({ success: false, error: error.message }) };
  if (view === 'early_warning') {
    const c = (data ?? {}) as Record<string, unknown>;
    return { payload: {
      success: true, project_id: projectId, view, url: `/projects/${projectId}`,
      flags: c.flags ?? [], contract: c.contract, retention: c.retention, open_items: c.open_items,
      how_to_read_this: 'Each flag is derived by the platform with its severity and value. Report them, highest severity first, and say what to look at; add no flag and work out no figure of your own. No flags means no derived warning, not that the job is certainly fine.',
    } };
  }
  return { payload: { success: true, project_id: projectId, view, url: `/projects/${projectId}?tab=finance`, data } };
}

/**
 * The shared workspace-scoped resolver (#395, invariant 1). Deliberately the same one
 * `project-tools` and `assessment` use — two copies of a tenancy check is how that hole gets
 * reopened one file over.
 */
async function resolveProject(
  userId: string, workspaceId: string | null, projectId?: string, projectName?: string,
): Promise<string | null> {
  return await sbResolveProjectId(svcClient(), userId, workspaceId, projectId, projectName);
}

const notFound = (name?: string) => JSON.stringify({
  success: false,
  error: name
    ? `No project matching "${name}" was found in this workspace.`
    : 'Which project? Give its name or id.',
  next_step: 'Call find_project to look the project up, then retry with its id.',
});

const money = (v: unknown) => Number(v ?? 0);

// ───────────────────────────────────────────────────────────────────────────
// 1) project_cvr
// ───────────────────────────────────────────────────────────────────────────

export const createProjectCvrTool = (
  userId: string,
  workspaceId: string | null,
  onChunk?: (chunk: any) => void,
  jwt?: string,
) => {
  return tool(
    async ({ project_id, project_name, view }: { project_id?: string; project_name?: string; view?: 'cvr' | ProjectView }) => {
      const denied = await moduleGate(workspaceId, MODULE_SLUG);
      if (denied) return denied;

      const id = await resolveProject(userId, workspaceId, project_id, project_name);
      if (!id) return notFound(project_name);

      if (view && view !== 'cvr') {
        const read = await readProjectView(jwt, userId, workspaceId ?? '', id, view);
        if ('refusal' in read) return read.refusal;
        try {
          const p = read.payload as Record<string, unknown>;
          const shown = view === 'early_warning'
            ? { url: p.url, flags: p.flags, contract: p.contract, retention: p.retention, open_items: p.open_items }
            : p;
          onChunk?.({ type: 'project_report', ...shown, timestamp: Date.now() });
        } catch { /* stream may be closed */ }
        return JSON.stringify(read.payload);
      }

      const caller = await asCaller(jwt, userId, workspaceId, 'is_workspace_finance_viewer');
      if ('refusal' in caller) return caller.refusal;
      onChunk?.({ type: 'tool_progress', status: 'Reading the cost report…', timestamp: Date.now() });

      const sb = caller.db;
      const { data, error } = await sb.rpc('get_project_cvr', { p_project_id: id });
      if (error) return JSON.stringify({ success: false, error: error.message });

      const rows = (data ?? []) as Array<Record<string, unknown>>;
      // Summed from the SQL's own per-row totals. Never rebuilt from the components beside them.
      // The accumulator is typed explicitly: `Record<string, unknown>` rows make the seed's
      // properties `unknown` to the edge typechecker otherwise.
      const totals = rows.reduce<{ value: number; cost: number; margin: number }>(
        (a, r) => ({
          value: a.value + money(r.total_value),
          cost: a.cost + money(r.total_cost),
          margin: a.margin + money(r.margin),
        }),
        { value: 0, cost: 0, margin: 0 },
      );
      const uncoded = rows.find((r) => r.cost_code_id === null);

      const payload = {
        success: true,
        project_id: id,
        url: `/projects/${id}?tab=finance`,
        totals,
        // Stated rather than left for the reader to notice: money with no cost code is money the
        // report cannot attribute, and it is the number that says the report is incomplete.
        uncoded_value: uncoded ? money(uncoded.total_value) : 0,
        uncoded_cost: uncoded ? money(uncoded.total_cost) : 0,
        by_code: rows.map((r) => ({
          code: r.code ?? null,
          name: r.name ?? 'Not coded',
          contracted: money(r.contracted_value),
          variations: money(r.variation_value),
          value: money(r.total_value),
          actual_cost: money(r.actual_cost),
          committed_cost: money(r.committed_cost),
          cost: money(r.total_cost),
          margin: money(r.margin),
          // Null means there is no value to take a percentage of — a different fact from 0%.
          margin_pct: r.margin_pct === null ? null : Number(r.margin_pct),
        })),
      };

      // The DISPLAY chunk. A `run:` quick-start calls this tool deterministically with no
      // model turn, so nothing narrates the answer — without this the user gets the
      // quick-start's cheerful "done" line over an empty screen.
      try {
        onChunk?.({ type: 'construction_cvr', ...payload, timestamp: Date.now() });
      } catch { /* stream may be closed */ }

      return JSON.stringify(payload);
    },
    {
      name: 'project_cvr',
      description:
        'Cost value reconciliation for one construction project: contracted value plus approved '
        + 'client variations against actual cost, open commitments and approved subcontractor '
        + 'variations, broken down by cost code with the margin on each. Use this to answer "how '
        + 'is this job doing", "are we making money on it", or "where is the margin going". Only '
        + 'APPROVED variations are counted — anything still being argued about is excluded, so do '
        + 'not describe the result as the final account. Other views of the same project, for ANY '
        + 'kind of project: pnl (profit and loss — revenue, committed and actual cost, margin), '
        + 'finance_summary (receivables, payables and cost against budget — "is this project over '
        + 'budget"), cost_by_code (supplier, labour and expense cost per cost code), labor (hours and '
        + 'labour cost per person), inspections (site inspections with pass/fail counts and open '
        + 'failures), early_warning (the derived warnings on the job: forecast margin, budget, overbilling, unagreed variations, overdue certificates, late deliveries, critical snags — use for "what should I worry about"). All derived by the platform — report the figures, never recompute them.',
      schema: z.object({
        project_id: z.string().optional().describe('The project id, when you already have it'),
        project_name: z.string().optional().describe('The project name, if you do not have the id'),
        view: z.enum(['cvr', 'pnl', 'finance_summary', 'cost_by_code', 'labor', 'inspections', 'early_warning']).optional()
          .describe('Which report (default cvr — the construction cost value reconciliation).'),
      }),
    },
  );
};

// ───────────────────────────────────────────────────────────────────────────
// 2) project_applications
// ───────────────────────────────────────────────────────────────────────────

export const createProjectApplicationsTool = (
  userId: string,
  workspaceId: string | null,
  onChunk?: (chunk: any) => void,
  jwt?: string,
) => {
  return tool(
    async ({ project_id, project_name }: { project_id?: string; project_name?: string }) => {
      const denied = await moduleGate(workspaceId, MODULE_SLUG);
      if (denied) return denied;

      const id = await resolveProject(userId, workspaceId, project_id, project_name);
      if (!id) return notFound(project_name);

      const caller = await asCaller(jwt, userId, workspaceId, 'is_workspace_finance_viewer');
      if ('refusal' in caller) return caller.refusal;
      onChunk?.({ type: 'tool_progress', status: 'Reading the payment applications…', timestamp: Date.now() });

      const sb = caller.db;
      const [{ data: apps, error }, { data: ret, error: retErr }] = await Promise.all([
        sb.rpc('get_project_applications', { p_project_id: id }),
        sb.rpc('get_project_retention', { p_project_id: id }),
      ]);
      if (error) return JSON.stringify({ success: false, error: error.message });
      if (retErr) return JSON.stringify({ success: false, error: retErr.message });

      const rows = (apps ?? []) as Array<Record<string, unknown>>;
      const retention = (ret ?? {}) as Record<string, unknown>;

      const payload = {
        success: true,
        project_id: id,
        url: `/projects/${id}?tab=billing`,
        // A certified application has been AGREED and NOT PAID. Reported as outstanding, because
        // calling it settled makes a job that is owed everything look square.
        outstanding: rows
          .filter((r) => r.status !== 'paid')
          .reduce((s, r) => s + (r.certified_amount === null ? money(r.net_due) : money(r.certified_amount)), 0),
        retention_held: money(retention.held),
        retention_released: money(retention.released),
        retention_outstanding: money(retention.outstanding),
        applications: rows.map((r) => ({
          reference: r.reference,
          valued_to: r.period_to,
          status: r.status,
          gross_to_date: money(r.gross_valuation),
          retention_held: money(r.retention_cumulative),
          claimed: money(r.net_due),
          // Null while unanswered rather than 0 — nobody has disagreed yet.
          certified: r.certified_amount === null ? null : money(r.certified_amount),
          variance: r.variance === null ? null : money(r.variance),
          due_on: r.due_on,
        })),
      };

      // The DISPLAY chunk. A `run:` quick-start calls this tool deterministically with no
      // model turn, so nothing narrates the answer — without this the user gets the
      // quick-start's cheerful "done" line over an empty screen.
      try {
        onChunk?.({ type: 'construction_applications', ...payload, timestamp: Date.now() });
      } catch { /* stream may be closed */ }

      return JSON.stringify(payload);
    },
    {
      name: 'project_applications',
      description:
        'Applications for payment on a construction project, with retention. Shows what was '
        + 'claimed, what the payer certified, the difference between them, and how much retention '
        + 'is held and released. Use for "what are we owed", "has it been certified", "how much '
        + 'retention is still held". Applications are CUMULATIVE — each states the work done to '
        + 'date and what is due is the difference from what was certified before, so never add '
        + 'the claims together.',
      schema: z.object({
        project_id: z.string().optional().describe('The project id, when you already have it'),
        project_name: z.string().optional().describe('The project name, if you do not have the id'),
      }),
    },
  );
};

// ───────────────────────────────────────────────────────────────────────────
// 3) list_variations
// ───────────────────────────────────────────────────────────────────────────

export const createListVariationsTool = (
  userId: string,
  workspaceId: string | null,
  onChunk?: (chunk: any) => void,
  jwt?: string,
) => {
  return tool(
    async ({ project_id, project_name, only_undecided }: {
      project_id?: string; project_name?: string; only_undecided?: boolean;
    }) => {
      const denied = await moduleGate(workspaceId, MODULE_SLUG);
      if (denied) return denied;

      const id = await resolveProject(userId, workspaceId, project_id, project_name);
      if (!id) return notFound(project_name);

      const caller = await asCaller(jwt, userId, workspaceId, 'is_workspace_finance_viewer');
      if ('refusal' in caller) return caller.refusal;
      onChunk?.({ type: 'tool_progress', status: 'Reading the variation register…', timestamp: Date.now() });

      const sb = caller.db;
      let q = sb
        .from('project_variations')
        .select('reference, direction, title, origin, status, value, currency, time_impact_days, raised_on, decided_at')
        .eq('project_id', id);
      if (only_undecided) q = q.in('status', ['draft', 'submitted']);
      const { data, error } = await q.order('direction').order('reference');
      if (error) return JSON.stringify({ success: false, error: error.message });

      const rows = (data ?? []) as Array<Record<string, unknown>>;
      const approved = rows.filter((r) => r.status === 'approved');

      const payload = {
        success: true,
        project_id: id,
        url: `/projects/${id}?tab=quotes`,
        // Two totals, never one. A client variation is money IN and a supplier variation money
        // OUT; netting them is the defect anti-regression rule 1 exists to prevent.
        approved_to_client: approved.filter((r) => r.direction === 'client').reduce((s, r) => s + money(r.value), 0),
        approved_to_subcontractors: approved.filter((r) => r.direction === 'supplier').reduce((s, r) => s + money(r.value), 0),
        undecided_count: rows.filter((r) => r.status === 'draft' || r.status === 'submitted').length,
        variations: rows.map((r) => ({
          reference: r.reference,
          direction: r.direction === 'client' ? 'to the client' : 'to a subcontractor',
          title: r.title,
          why: r.origin,
          status: r.status,
          value: money(r.value),
          currency: r.currency,
          extra_days: Number(r.time_impact_days ?? 0),
          raised_on: r.raised_on,
          decided_at: r.decided_at,
        })),
      };

      // The DISPLAY chunk. A `run:` quick-start calls this tool deterministically with no
      // model turn, so nothing narrates the answer — without this the user gets the
      // quick-start's cheerful "done" line over an empty screen.
      try {
        onChunk?.({ type: 'construction_variations', ...payload, timestamp: Date.now() });
      } catch { /* stream may be closed */ }

      return JSON.stringify(payload);
    },
    {
      name: 'list_variations',
      description:
        'Variations on a construction project: agreed changes to the scope, in both directions. '
        + 'Use for "what extras are on this job", "what has the client not agreed yet", "how much '
        + 'have the subcontractors claimed". Client and subcontractor variations are reported '
        + 'SEPARATELY and must never be added together — one is money coming in and the other '
        + 'money going out. Only approved ones reach the cost report; the rest are a pipeline.',
      schema: z.object({
        project_id: z.string().optional().describe('The project id, when you already have it'),
        project_name: z.string().optional().describe('The project name, if you do not have the id'),
        only_undecided: z.boolean().optional()
          .describe('Only those still draft or submitted — the ones needing a decision'),
      }),
    },
  );
};

// ───────────────────────────────────────────────────────────────────────────
// 4) tender_status
// ───────────────────────────────────────────────────────────────────────────

export const createTenderStatusTool = (
  userId: string,
  workspaceId: string | null,
  onChunk?: (chunk: any) => void,
  jwt?: string,
) => {
  return tool(
    async ({ project_id, project_name }: { project_id?: string; project_name?: string }) => {
      const denied = await moduleGate(workspaceId, MODULE_SLUG);
      if (denied) return denied;

      const id = await resolveProject(userId, workspaceId, project_id, project_name);
      if (!id) return notFound(project_name);

      const caller = await asCaller(jwt, userId, workspaceId, null);
      if ('refusal' in caller) return caller.refusal;
      onChunk?.({ type: 'tool_progress', status: 'Reading the tender packages…', timestamp: Date.now() });

      const sb = caller.db;
      const { data: packages, error } = await sb
        .from('tender_packages')
        .select('id, reference, name, status, currency, due_at, awarded_order_id')
        .eq('project_id', id)
        .order('reference');
      if (error) return JSON.stringify({ success: false, error: error.message });

      const pkgs = (packages ?? []) as Array<Record<string, unknown>>;
      if (pkgs.length === 0) {
        return JSON.stringify({ success: true, project_id: id, packages: [], count: 0 });
      }

      const { data: bids, error: bidsErr } = await sb
        .from('tender_bids')
        .select('package_id, status, sent_at, company_id, crm_companies(name)')
        .in('package_id', pkgs.map((p) => p.id as string));
      if (bidsErr) return JSON.stringify({ success: false, error: bidsErr.message });

      const byPackage = new Map<string, Array<Record<string, unknown>>>();
      for (const b of (bids ?? []) as Array<Record<string, unknown>>) {
        const k = String(b.package_id);
        byPackage.set(k, [...(byPackage.get(k) ?? []), b]);
      }

      const payload = {
        success: true,
        project_id: id,
        url: `/projects/${id}?tab=purchases`,
        count: pkgs.length,
        packages: pkgs.map((p) => {
          const bs = byPackage.get(String(p.id)) ?? [];
          return {
            reference: p.reference,
            name: p.name,
            status: p.status,
            bids_due: p.due_at,
            awarded: p.status === 'awarded',
            // Sent but silent is the state a buyer chases, so it is reported rather than folded
            // into a single "invited" count.
            invited: bs.filter((b) => b.status === 'invited').length,
            awaiting_reply: bs.filter((b) => b.status === 'invited' && b.sent_at).length,
            not_yet_sent: bs.filter((b) => b.status === 'invited' && !b.sent_at).length,
            received: bs.filter((b) => b.status === 'received').length,
            declined: bs.filter((b) => b.status === 'declined').length,
            bidders: bs.map((b) => ({
              name: (b.crm_companies as { name?: string } | null)?.name ?? 'Unnamed',
              status: b.status,
              enquiry_sent: !!b.sent_at,
            })),
          };
        }),
      };

      // The DISPLAY chunk. A `run:` quick-start calls this tool deterministically with no
      // model turn, so nothing narrates the answer — without this the user gets the
      // quick-start's cheerful "done" line over an empty screen.
      try {
        onChunk?.({ type: 'construction_tenders', ...payload, timestamp: Date.now() });
      } catch { /* stream may be closed */ }

      return JSON.stringify(payload);
    },
    {
      name: 'tender_status',
      description:
        'Tender packages on a construction project: what is out to subcontractors, who has been '
        + 'asked, who has replied, and what has been awarded. Use for "where are we on the '
        + 'plumbing tender", "who has not come back yet", "what still needs awarding". Reports '
        + 'separately whether an enquiry has actually been SENT versus merely invited, because a '
        + 'subcontractor who was never emailed is not late.',
      schema: z.object({
        project_id: z.string().optional().describe('The project id, when you already have it'),
        project_name: z.string().optional().describe('The project name, if you do not have the id'),
      }),
    },
  );
};


/**
 * Bid analysis — the numbers a package's bids actually say, so the model can talk about them
 * without ever producing one.
 */
export const createBidAnalysisTool = (
  userId: string,
  workspaceId: string | null,
  onChunk?: (chunk: any) => void,
  jwt?: string,
) => {
  return tool(
    async (
      { package_reference, package_name, project_id, project_name, include_line_comparison }:
      { package_reference?: string; package_name?: string; project_id?: string; project_name?: string; include_line_comparison?: boolean },
    ) => {
      const denied = await moduleGate(workspaceId, MODULE_SLUG);
      if (denied) return denied;

      const id = await resolveProject(userId, workspaceId, project_id, project_name);
      if (!id) return notFound(project_name);

      const caller = await asCaller(jwt, userId, workspaceId, 'is_workspace_finance_viewer');
      if ('refusal' in caller) return caller.refusal;
      onChunk?.({ type: 'tool_progress', status: 'Comparing the bids…', timestamp: Date.now() });

      const sb = caller.db;
      const { data: packages, error } = await sb
        .from('tender_packages')
        .select('id, reference, name, status, currency')
        .eq('project_id', id)
        .order('reference');
      if (error) return JSON.stringify({ success: false, error: error.message });

      let pkgs = (packages ?? []) as Array<Record<string, unknown>>;
      const needle = (package_reference ?? package_name ?? '').trim().toLowerCase();
      if (needle) {
        pkgs = pkgs.filter((p) =>
          String(p.reference ?? '').toLowerCase() === needle
          || String(p.name ?? '').toLowerCase().includes(needle));
      }
      if (pkgs.length === 0) {
        return JSON.stringify({
          success: true, project_id: id, packages: [], count: 0,
          note: needle
            ? `No tender package on this project matches "${package_reference ?? package_name}".`
            : 'This project has no tender packages yet.',
        });
      }

      let lineDb: ReturnType<typeof callerDbClient> | null = null;
      if (include_line_comparison) {
        if (!jwt) return JSON.stringify({ success: false, error: 'The line-by-line comparison needs a signed-in user session.' });
        lineDb = callerDbClient(jwt, userId, workspaceId);
        const gated = await roleGate(lineDb, workspaceId ?? '', 'is_workspace_sell_side');
        if (gated) return gated;
      }

      const out: Array<Record<string, unknown>> = [];
      for (const p of pkgs.slice(0, 6)) {
        const pid = String(p.id);
        const [{ data: summary }, { data: lines }] = await Promise.all([
          sb.rpc('get_tender_bid_summary', { p_package_id: pid }),
          sb.rpc('get_tender_bid_analysis', { p_package_id: pid }),
        ]);
        const rows = (summary ?? []) as Array<Record<string, unknown>>;
        const flagged = ((lines ?? []) as Array<Record<string, unknown>>)
          .filter((l) => l.flag !== 'ok');

        out.push({
          reference: p.reference,
          name: p.name,
          status: p.status,
          currency: p.currency,
          comparable_bids: rows.length,
          // Said explicitly rather than left to be inferred from an empty list: "nobody has come
          // back yet" and "everybody came back at the same price" are different situations, and an
          // empty array reads as neither.
          note: rows.length === 0
            ? 'No bids have been received on this package yet, so there is nothing to compare.'
            : undefined,
          bids: rows.map((b) => ({
            subcontractor: b.company_name,
            submitted_total: b.submitted_total,
            unpriced_lines: b.lines_unpriced,
            unpriced_value_at_others_rates: b.unpriced_value,
            comparable_total: b.comparable_total,
            covers_the_whole_scope: b.is_complete,
            lines_well_under_the_others: b.lines_low_outlier,
            lines_well_over_the_others: b.lines_high_outlier,
          })),
          queries: flagged.slice(0, 25).map((l) => ({
            subcontractor: l.company_name,
            item: l.item_ref ? `${l.item_ref} ${l.description}` : l.description,
            issue: l.flag,
            their_amount: l.amount,
            median_of_the_others: l.median_amount,
            variance_pct: l.variance_pct,
            priced_by: l.bidders_priced,
          })),
        });
        if (lineDb) {
          const { data: comparison, error: cmpErr } = await lineDb.rpc('get_package_bid_comparison', { p_package_id: pid });
          const all = (comparison ?? []) as Array<Record<string, unknown>>;
          out[out.length - 1].line_comparison = cmpErr ? { error: cmpErr.message } : all.slice(0, 200);
          if (!cmpErr) out[out.length - 1].line_comparison_total = all.length;
        }
      }

      const payload = {
        success: true,
        project_id: id,
        url: `/projects/${id}?tab=purchases`,
        count: out.length,
        packages: out,
        how_to_read_this:
          'Rank on comparable_total, never on submitted_total: a bid is only comparable once it '
          + 'covers the same scope, and unpriced_value_at_others_rates is what a bidder left out '
          + 'valued at what everybody else charged. An unpriced line is an omission, never a zero. '
          + 'Every figure here is already derived — report them, do not recompute or total them.',
      };

      // The DISPLAY chunk. A `run:` quick-start calls this tool deterministically with no
      // model turn, so nothing narrates the answer — without this the user gets the
      // quick-start's cheerful "done" line over an empty screen.
      try {
        onChunk?.({ type: 'construction_bid_analysis', ...payload, timestamp: Date.now() });
      } catch { /* stream may be closed */ }

      const LINE_ROWS = 50;
      return JSON.stringify({
        ...payload,
        packages: out.map((pkg) => {
          const cmp = pkg.line_comparison;
          if (!Array.isArray(cmp) || cmp.length <= LINE_ROWS) return pkg;
          const total = Number(pkg.line_comparison_total ?? cmp.length);
          return {
            ...pkg,
            line_comparison: cmp.slice(0, LINE_ROWS),
            line_comparison_note: `Showing ${LINE_ROWS} of ${total} comparison lines; the card shows the first ${cmp.length}.`,
          };
        }),
      });
    },
    {
      name: 'tender_bid_analysis',
      description:
        'Compare the bids on a construction tender package: what each subcontractor submitted, '
        + 'what they left unpriced and what that omission is worth at the other bidders\' rates, '
        + 'and which line prices are well under or well over the rest. Use for "which groundworks '
        + 'bid should we take", "is the cheapest bid actually the cheapest", "what should I ask '
        + 'them before we award". Reports a COMPARABLE total alongside the submitted one, because '
        + 'the lowest submitted figure is regularly the one with a hole in it. Set '
        + 'include_line_comparison for the side-by-side grid: every package line with each bidder\'s '
        + 'rate and amount and which is lowest.',
      schema: z.object({
        package_reference: z.string().optional()
          .describe('The package reference, e.g. PKG-003, when you know it'),
        package_name: z.string().optional()
          .describe('Part of the package name, e.g. "groundworks". Omit both to compare every package.'),
        include_line_comparison: z.boolean().optional()
          .describe('Add the line-by-line grid of every bidder\'s rate per package item.'),
        project_id: z.string().optional().describe('The project id, when you already have it'),
        project_name: z.string().optional().describe('The project name, if you do not have the id'),
      }),
    },
  );
};

/**
 * Drawing takeoff (#532): what the drawings say, start reading one, and confirm PRINTED rows.
 * A measured or counted figure is never confirmed from chat — only a person looking at the sheet does that.
 */
export const createDrawingTakeoffTool = (
  userId: string,
  workspaceId: string | null,
  onChunk?: (chunk: any) => void,
  jwt?: string,
) => {
  return tool(
    async (
      { action, project_id, project_name, drawing, element_type, confirm }:
      { action?: 'status' | 'analyze' | 'confirm_printed'; project_id?: string; project_name?: string; drawing?: string; element_type?: string; confirm?: boolean },
    ) => {
      const denied = await moduleGate(workspaceId, MODULE_SLUG);
      if (denied) return denied;
      if (!jwt) return JSON.stringify({ success: false, error: 'The takeoff needs a signed-in user session.' });
      const id = await resolveProject(userId, workspaceId, project_id, project_name);
      if (!id) return notFound(project_name);

      const db = callerDbClient(jwt, userId, workspaceId);
      const { data: summary, error } = await db.rpc('get_project_takeoff_summary', { p_project_id: id });
      if (error) return JSON.stringify({ success: false, error: error.message });
      const drawings = ((summary as any)?.drawings ?? []) as Array<Record<string, any>>;
      const url = `/projects/${id}?tab=takeoff`;
      const needle = (drawing ?? '').toLowerCase();
      const pick = needle
        ? drawings.filter((d) => String(d.label).toLowerCase().includes(needle)
          || String(d.title).toLowerCase().includes(needle) || d.revision_id === drawing)
        : drawings;
      if (!action || action === 'status') {
        const payload = {
          success: true, project_id: id, url,
          drawings: pick.map((d) => ({
            label: d.label, rev: d.rev_label, revision_id: d.revision_id, status: d.takeoff_status ?? 'not_analysed',
            problem: d.takeoff_error, pages: d.pages, cad_pages: d.vector_pages, scanned_pages: d.scan_pages,
            to_review: d.proposed, confirmed: d.confirmed, needs_scale: d.needs_scale, groups: d.groups,
          })),
          quote_lines_to_check: (summary as any)?.remeasure ?? [],
          note: 'Totals are derived by the platform. Confirmed figures reach a quote only when someone adds them there in the Takeoff screen.',
        };
        try { onChunk?.({ type: 'construction_takeoff', ...payload, timestamp: Date.now() }); } catch { /* stream may be closed */ }
        return JSON.stringify(payload);
      }

      if (pick.length !== 1) {
        return JSON.stringify({
          success: false,
          error: pick.length ? 'More than one drawing matches. Name it exactly.' : 'No drawing on this project matches. Upload the PDF in Specification → Takeoff.',
          drawings: drawings.map((d) => d.label),
        });
      }
      const target = pick[0];

      if (action === 'analyze') {
        onChunk?.({ type: 'tool_progress', status: `Starting to read ${target.label}…`, timestamp: Date.now() });
        const resp = await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/takeoff-from-drawing`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}` },
          body: JSON.stringify({ action: 'analyze', revision_id: target.revision_id }),
        });
        const out = await resp.json().catch(() => ({}));
        if (!resp.ok) return JSON.stringify({ success: false, error: out?.error ?? `The takeoff could not start (${resp.status}).` });
        const payload = {
          success: true, project_id: id, url: `${url}&revision=${target.revision_id}`, drawing: target.label,
          status: out?.status ?? 'running',
          message: 'Reading has started. Proposals appear in Specification → Takeoff for review in a minute or two.',
        };
        try { onChunk?.({ type: 'construction_takeoff', ...payload, timestamp: Date.now() }); } catch { /* stream may be closed */ }
        return JSON.stringify(payload);
      }

      if (action === 'confirm_printed') {
        let q = db.from('project_drawing_measurements').select('id, label, value, unit')
          .eq('revision_id', target.revision_id).eq('review_status', 'proposed').eq('source', 'printed');
        if (element_type) q = q.eq('element_type', element_type);
        const { data: rows, error: rowsError } = await q.limit(500);
        if (rowsError) return JSON.stringify({ success: false, error: rowsError.message });
        const list = (rows ?? []) as Array<{ id: string; label: string; value: number; unit: string }>;
        if (!list.length) return JSON.stringify({ success: true, confirmed: 0, message: 'No printed rows are waiting for review on that drawing.' });
        if (confirm !== true) {
          onChunk?.({
            type: 'action_confirmation',
            tool: 'drawing_takeoff',
            input: { action: 'confirm_printed', project_id: id, drawing: target.revision_id, element_type, confirm: true },
            title: `Confirm ${list.length} printed row${list.length === 1 ? '' : 's'} on ${target.label}?`,
            summary: list.slice(0, 8).map((r) => `${r.label}: ${r.value} ${r.unit}`).join(' · ')
              + (list.length > 8 ? ` … and ${list.length - 8} more` : '')
              + '. Transcribed from tables printed on the drawing; counted and measured figures are not included.',
            toolkit_id: 'construction',
            timestamp: Date.now(),
          });
          return JSON.stringify({ success: true, awaiting_confirmation: true, message: 'Awaiting the user approval. Do not retry.' });
        }
        const { error: updError } = await db.from('project_drawing_measurements')
          .update({ review_status: 'confirmed' })
          .in('id', list.map((r) => r.id)).eq('source', 'printed').eq('review_status', 'proposed');
        if (updError) return JSON.stringify({ success: false, error: updError.message });
        const payload = {
          success: true, project_id: id, url: `${url}&revision=${target.revision_id}`, drawing: target.label, confirmed: list.length,
          message: 'Confirmed. Add them to a quote from the Takeoff screen.',
        };
        try { onChunk?.({ type: 'construction_takeoff', ...payload, timestamp: Date.now() }); } catch { /* stream may be closed */ }
        return JSON.stringify(payload);
      }

      return JSON.stringify({ success: false, error: `unknown action: ${action}` });
    },
    {
      name: 'drawing_takeoff',
      description:
        'Quantities taken off a project drawing PDFs. status: per drawing, what was read (CAD-exported vs '
        + 'scanned pages), how many proposals wait for review, confirmed totals per element (doors, windows, '
        + 'rooms m², walls m), what needs a scale, and quote lines whose drawings have since changed. analyze: start '
        + 'reading one uploaded drawing (costs a credit). confirm_printed: confirm the rows transcribed from '
        + 'tables PRINTED on a drawing; it always asks the user to Approve first, never set confirm yourself. '
        + 'Counted and measured figures are confirmed only by a person on the sheet, so never offer to confirm '
        + 'those. Report the platform figures; never compute a quantity yourself. A group with source "schedule" '
        + 'and one with source "plan" count the SAME items two ways: report them side by side, never add them.',
      schema: z.object({
        action: z.enum(['status', 'analyze', 'confirm_printed']).optional().describe('Default status.'),
        project_id: z.string().optional().describe('The project id, when you already have it'),
        project_name: z.string().optional().describe('The project name, if you do not have the id'),
        drawing: z.string().optional().describe('analyze/confirm_printed: the drawing number or title (or revision id).'),
        element_type: z.enum(TAKEOFF_ELEMENT_TYPES).optional()
          .describe('confirm_printed: only rows of this element.'),
        confirm: z.boolean().optional().describe('Do NOT set: the Approve/Decline card sets confirm:true on approval.'),
      }),
    },
  );
};

