// project-plan-engine — authoritative compute for the Blueprint estimating engine.
// The ONLY writer of persisted plan-line prices, plan versions, and plan→quote items.
// The frontend may edit plan_items directly (RLS-gated) for labels/quantities, then calls
// this function to (re)compute authoritative money.

import type { DbClient } from '../_shared/supabase-client.ts';
import { jsonResponse as json } from '../_shared/http.ts';
import { withApiLogging, HttpError } from '../_shared/api-logger.ts';
import { corsHeaders } from '../_shared/cors.ts';
import { authenticate, userHasWorkspaceCapability } from '../_shared/auth.ts';
import { evaluateFormula, computeLinePricing, round2 } from '../_shared/blueprint/formula.ts';
import {
  defaultComposition,
  derivePlanComposition,
  hasComposition,
  optionFlags,
  snapshotRateTables,
} from '../_shared/blueprint/composition.ts';
import type { Composition, DerivedComposition, PlanComposition, ZoneDef } from '../_shared/blueprint/composition.ts';
import { compositionRows } from '../_shared/blueprint/plan-rows.ts';
import { applyOptionDefaults, importSelection, prepareSectionImport, stripAbsorbed } from '../_shared/blueprint/section-import.ts';
import type { SupabaseClient } from '@supabase/supabase-js';

interface ItemRow {
  id: string;
  parent_id: string | null;
  sub_blueprint_id?: string | null;
  sort_order: number;
  kind: string;
  label: string;
  notes: string | null;
  unit: string | null;
  quantity_formula: string | null;
  default_quantity?: number;
  quantity?: number;
  line_kind: string;
  service_id: string | null;
  product_id: string | null;
  material_cost: number | null;
  labor_rate: number | null;
  margin_pct: number | null;
  unit_price?: number;
  line_total?: number;
  option_group: string | null;
  tier: string | null;
  is_selected?: boolean;
  /** blueprint_items only — whether a non-option line imports selected. See loadBlueprintTree. */
  default_selected?: boolean;
  /**
   * The blueprint_item this row was expanded from. loadBlueprintTree re-ids every row, so a
   * caller holding blueprint_item ids (a stored configuration) needs this to find its lines
   * again. In-memory only — never written to project_plan_items.
   */
  source_item_id?: string;
  is_allowance: boolean;
  allowance_amount: number | null;
  /** Quantity-only hardware line: counted here, priced when the plan becomes a quote. */
  is_schedule?: boolean;
  /** Stable slug on an option_group member; publishes `opt_<key>` for conditional lines. */
  option_key?: string | null;
  /** Formula for the quantity the composition IMPLIES. Seeds and flags; never drives. */
  suggests_quantity?: string | null;
  source: string;
}


// Resolve rates for service_id/product_id from product_prices (latest confirmed list_price).
async function buildRateMap(supabase: DbClient, items: ItemRow[]) {
  const ids = new Set<string>();
  for (const it of items) { if (it.service_id) ids.add(it.service_id); if (it.product_id) ids.add(it.product_id); }
  const map: Record<string, number> = {};
  if (ids.size === 0) return map;
  const { data, error } = await supabase
    .from('product_prices')
    .select('product_id, list_price, confirmed_at')
    .in('product_id', Array.from(ids))
    .order('confirmed_at', { ascending: false });
  if (error) throw new HttpError(502, `Failed to read linked prices: ${error.message}`);
  for (const row of (data ?? []) as { product_id: string; list_price: number | null }[]) {
    if (map[row.product_id] === undefined && row.list_price != null) map[row.product_id] = Number(row.list_price);
  }
  return map;
}

// Recompute quantity (from formula) + pricing for one item against the dimensions + rate map.
// A `is_schedule` row reports HOW MANY and adds nothing to the plan total — it is priced at quote
// conversion. Its rate rides along in unit_price when one exists; when none does it stays 0 AND the
// row keeps material_cost NULL, so "not priced yet" never reads as "costs nothing".
function resolveItem(it: ItemRow, dims: Record<string, number>, rates: Record<string, number>) {
  if (it.kind === 'section') return { quantity: 0, unit_price: 0, line_total: 0 };
  let qty: number;
  if (it.quantity_formula && String(it.quantity_formula).trim() !== '') {
    const r = evaluateFormula(it.quantity_formula, dims);
    qty = r.ok ? r.value : Number(it.quantity ?? it.default_quantity ?? 1);
  } else {
    qty = Number(it.quantity ?? it.default_quantity ?? 1);
  }
  qty = round2(qty);
  const { unit_price, line_total } = computeLinePricing({
    is_allowance: it.is_allowance,
    allowance_amount: it.allowance_amount,
    material_cost: it.material_cost,
    labor_rate: it.labor_rate,
    resolved_material: it.product_id ? rates[it.product_id] ?? null : null,
    resolved_labor: it.service_id ? rates[it.service_id] ?? null : null,
    margin_pct: it.margin_pct,
    quantity: qty,
    is_selected: it.is_selected,
  });
  if (it.is_schedule) return { quantity: qty, unit_price: it.material_cost != null ? unit_price : 0, line_total: 0 };
  return { quantity: qty, unit_price, line_total };
}

/** A blueprint the target workspace may read: a platform starter or its own. 404 otherwise. */
async function loadVisibleBlueprint(supabase: DbClient, blueprintId: string, workspaceId: string | null) {
  const { data, error } = await supabase.from('blueprints').select('*').eq('id', blueprintId).maybeSingle();
  if (error) throw new HttpError(400, error.message);
  if (!data || !(data.is_platform_starter === true || (workspaceId && data.workspace_id === workspaceId))) {
    throw new HttpError(404, 'Blueprint not found');
  }
  return data;
}

// Load a blueprint's items, expanding sub_blueprint_id nodes into nested sections.
// Depth-guarded + cycle-guarded. Returns a flat list with remapped parent ids.
async function loadBlueprintTree(
  supabase: DbClient,
  blueprintId: string,
  parentId: string | null,
  depth: number,
  visited: Set<string>,
  out: ItemRow[],
  workspaceId: string,
): Promise<void> {
  if (depth > 3 || visited.has(blueprintId)) return;
  visited.add(blueprintId);
  if (depth > 0) await loadVisibleBlueprint(supabase, blueprintId, workspaceId);
  const { data, error } = await supabase
    .from('blueprint_items')
    .select('*')
    .eq('blueprint_id', blueprintId)
    .order('sort_order', { ascending: true });
  if (error) throw new HttpError(400, `Failed to load blueprint items: ${error.message}`);
  const rows = (data ?? []) as ItemRow[];
  // Build id->newId map preserving hierarchy within this blueprint
  const idMap: Record<string, string> = {};
  for (const r of rows) idMap[r.id] = crypto.randomUUID();
  for (const r of rows) {
    const newId = idMap[r.id];
    const newParent = r.parent_id ? (idMap[r.parent_id] ?? parentId) : parentId;
    out.push({
      ...r,
      id: newId,
      parent_id: newParent,
      source_item_id: r.id,
      is_selected: importSelection(r),
    });
    if (r.sub_blueprint_id) {
      await loadBlueprintTree(supabase, r.sub_blueprint_id, newId, depth + 1, new Set(visited), out, workspaceId);
    }
  }
  visited.delete(blueprintId);
}


// Persist resolved items for a plan (replace-all) and return the stored rows + subtotal.
// `comp` — when the plan is zone-driven, its derived lines are materialized alongside the tree and
// its variables are layered over the typed dimensions before any formula is evaluated.
async function writePlanItems(
  supabase: DbClient,
  planId: string,
  items: ItemRow[],
  dims: Record<string, number>,
  comp?: DerivedComposition | null,
) {
  if (comp) {
    dims = { ...dims, ...comp.vars };
    // Zones read first — a kitchen quote says what the units ARE before what is done to them.
    const zoneRows = compositionRows(comp, 0);
    const shift = zoneRows.filter((r) => r.kind === 'section').length;
    items = [
      ...zoneRows,
      ...items.map((it) => (it.parent_id ? it : { ...it, sort_order: (it.sort_order ?? 0) + shift })),
    ];
  }
  // Choice flags before any formula: a `= opt_gola * total_run_length` line evaluated while
  // `opt_gola` is undefined silently falls back to its default quantity instead of failing.
  dims = { ...dims, ...optionFlags(items.map((it) => ({ option_key: it.option_key, is_selected: it.is_selected !== false }))) };
  const rates = await buildRateMap(supabase, items);
  let subtotal = 0;
  const rows = items.map((it) => {
    const r = resolveItem(it, dims, rates);
    if (it.kind !== 'section') subtotal += r.line_total;
    return {
      id: it.id,
      plan_id: planId,
      parent_id: it.parent_id,
      sort_order: it.sort_order ?? 0,
      kind: it.kind,
      label: it.label,
      notes: it.notes ?? null,
      unit: it.unit ?? null,
      quantity_formula: it.quantity_formula ?? null,
      quantity: r.quantity,
      line_kind: it.line_kind ?? 'labor',
      service_id: it.service_id ?? null,
      product_id: it.product_id ?? null,
      material_cost: it.material_cost ?? null,
      labor_rate: it.labor_rate ?? null,
      margin_pct: it.margin_pct ?? 0,
      unit_price: r.unit_price,
      line_total: r.line_total,
      option_group: it.option_group ?? null,
      tier: it.tier ?? null,
      is_selected: it.is_selected !== false,
      is_allowance: it.is_allowance ?? false,
      allowance_amount: it.allowance_amount ?? null,
      is_schedule: it.is_schedule ?? false,
      option_key: it.option_key ?? null,
      suggests_quantity: it.suggests_quantity ?? null,
      source: it.source ?? 'manual',
    };
  });
  // Parents must exist before children — `parent_id` is a self-FK checked per row on insert — so
  // the topological sort is load-bearing and the RPC preserves the array order it is given.
  const ordered = topoOrder(rows);
  // ONE transaction. This used to be `delete()` then `insert()` as two statements over the wire:
  // the delete committed on its own, and a failing insert left the plan with ZERO items. The retry
  // could not undo it either — reprice rebuilds the composition lines from the stored composition,
  // but the MANUAL lines it preserves come from loadPlanItems, which by then returned nothing. A
  // hand-built section and everything under it was gone, reported as a write error rather than as
  // the data loss it was.
  const { error } = await supabase.rpc('replace_plan_items', { p_plan_id: planId, p_rows: ordered });
  if (error) throw new HttpError(400, `Failed to write plan items: ${error.message}`);
  return { subtotal: round2(subtotal) };
}

// Order rows so any row's parent appears before it (parent_id self-FK on insert).
function topoOrder<T extends { id: string; parent_id: string | null }>(rows: T[]): T[] {
  const byParent: Record<string, T[]> = {};
  for (const r of rows) {
    const k = r.parent_id ?? '__root__';
    (byParent[k] ||= []).push(r);
  }
  const out: T[] = [];
  const walk = (key: string) => {
    for (const r of byParent[key] ?? []) { out.push(r); walk(r.id); }
  };
  walk('__root__');
  // include any orphans (parent not present) to avoid dropping rows
  if (out.length !== rows.length) {
    const seen = new Set(out.map((r) => r.id));
    for (const r of rows) if (!seen.has(r.id)) out.push(r);
  }
  return out;
}

// Build quote_item rows from a plan's selected leaf tasks, grouped by section→room.
/**
 * Plan lines → quote items.
 *
 * An ordinary line collapses to one row at its line total. A SCHEDULE line does not: it crosses
 * with its real QUANTITY (30 hinges, not "1 × hinges") and its rate, because the schedule exists to
 * be priced at exactly this moment — the plan counts what the kitchen needs, the quote puts a
 * number on it. A schedule line with no rate yet arrives at 0 and says so in `dimensions`, so it
 * reads as an unpriced row waiting for you rather than as a fitting that costs nothing.
 */
function buildQuoteItems(quoteId: string, items: ItemRow[]) {
  const sectionLabel: Record<string, string> = {};
  for (const it of items) if (it.kind === 'section') sectionLabel[it.id] = it.label;
  const leaf = items.filter((it) => it.kind !== 'section' && it.is_selected !== false);
  return leaf.map((it) => {
    const qty = Number(it.quantity ?? 1);
    if (it.is_schedule) {
      const rate = it.material_cost != null ? Number(it.unit_price ?? 0) : null;
      return {
        quote_id: quoteId,
        product_id: null,
        custom_product_name: it.label,
        custom_unit: it.unit ?? null,
        quantity: qty,
        unit_price: Number(rate ?? 0),
        // `quote_items.line_total` is generated (qty x price) — never sent (#358 PQ-6).
        room: it.parent_id ? sectionLabel[it.parent_id] ?? null : null,
        dimensions: rate == null
          ? `${qty}${it.unit ? ` ${it.unit}` : ''} — needs a price`
          : `${qty}${it.unit ? ` ${it.unit}` : ''} × ${rate.toFixed(2)}`,
        notes: it.notes ?? null,
        added_from: 'manual',
      };
    }
    const lineTotal = Number(it.line_total ?? 0);
    const dimsText = it.is_allowance ? 'Allowance' : `${qty}${it.unit ? ` ${it.unit}` : ''} × ${Number(it.unit_price ?? 0).toFixed(2)}`;
    return {
      quote_id: quoteId,
      product_id: null,
      custom_product_name: it.label,
      custom_unit: it.unit ?? null,
      quantity: 1,
      unit_price: lineTotal,
      room: it.parent_id ? sectionLabel[it.parent_id] ?? null : null,
      dimensions: dimsText,
      notes: it.notes ?? null,
      added_from: 'manual',
    };
  });
}

/** Caller-supplied measurements: only finite, non-negative numbers survive. */
function mergeDims(base: Record<string, unknown>, input: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(base ?? {})) { const n = Number(v); if (Number.isFinite(n)) out[k] = n; }
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      const n = Number(v);
      if (Number.isFinite(n) && n >= 0) out[k] = n;
    }
  }
  return out;
}

async function loadPlan(supabase: DbClient, planId: string) {
  const { data, error } = await supabase.from('project_plans').select('*').eq('id', planId).maybeSingle();
  if (error) throw new HttpError(400, error.message);
  if (!data) throw new HttpError(404, 'Plan not found');
  return data;
}

/** Resolve the project's client so a plan-generated quote carries the customer (pricing / email /
 *  invoicing) — CreateQuoteModal does this from the project too, so the paths agree. */
async function projectCustomer(supabase: DbClient, projectId: string | null): Promise<{ customer_company_id: string | null; customer_contact_id: string | null }> {
  if (!projectId) return { customer_company_id: null, customer_contact_id: null };
  const { data } = await supabase.from('projects').select('client_company_id, client_contact_id').eq('id', projectId).maybeSingle();
  return {
    customer_company_id: (data as any)?.client_company_id ?? null,
    customer_contact_id: (data as any)?.client_contact_id ?? null,
  };
}

async function loadPlanItems(supabase: DbClient, planId: string): Promise<ItemRow[]> {
  const { data, error } = await supabase.from('project_plan_items').select('*').eq('plan_id', planId).order('sort_order');
  if (error) throw new HttpError(400, error.message);
  return (data ?? []) as ItemRow[];
}

/** Same predicate as SQL `_user_is_project_team`: the owner, or a listed member who is active in the workspace. */
async function userIsProjectTeam(supabase: DbClient, userId: string, projectId: string): Promise<boolean> {
  const { data: proj, error } = await supabase.from('projects').select('user_id, workspace_id').eq('id', projectId).maybeSingle();
  if (error) throw new HttpError(400, error.message);
  if (!proj) return false;
  if (proj.user_id === userId) return true;
  const { data: pm, error: pmErr } = await supabase
    .from('project_members').select('user_id').eq('project_id', projectId).eq('user_id', userId).maybeSingle();
  if (pmErr) throw new HttpError(400, pmErr.message);
  if (!pm) return false;
  const { data: wm, error: wmErr } = await supabase
    .from('workspace_members').select('user_id')
    .eq('workspace_id', proj.workspace_id).eq('user_id', userId).eq('status', 'active').maybeSingle();
  if (wmErr) throw new HttpError(400, wmErr.message);
  return !!wm;
}

async function requireWorkspace(
  supabase: DbClient,
  userId: string | null,
  workspaceId: string,
  isService: boolean,
  projectId?: string | null,
) {
  if (isService) return;
  const ok = await userHasWorkspaceCapability(supabase, userId, workspaceId, 'projects.use');
  if (!ok || !userId) throw new HttpError(404, 'Not found');
  if (projectId && !(await userIsProjectTeam(supabase, userId, projectId))) throw new HttpError(404, 'Not found');
}

async function storeSubtotal(supabase: DbClient, planId: string, patch: Record<string, unknown>) {
  const { error } = await supabase.from('project_plans').update(patch).eq('id', planId);
  if (error) throw new HttpError(400, `Failed to store plan totals: ${error.message}`);
}

/** Rebuild a DRAFT quote's lines from the plan. quotes.subtotal / total_items are trigger-derived. */
async function writeQuoteItems(supabase: DbClient, quoteId: string, items: ItemRow[], replace: boolean) {
  if (replace) {
    const { error } = await supabase.from('quote_items').delete().eq('quote_id', quoteId);
    if (error) throw new HttpError(400, `Failed to clear quote items: ${error.message}`);
  }
  const rows = buildQuoteItems(quoteId, items);
  if (rows.length) {
    const { error } = await supabase.from('quote_items').insert(rows);
    if (error) throw new HttpError(400, `Failed to add quote items: ${error.message}`);
  }
}

/**
 * Point the plan at `quoteId` only if it still points at `expected`. False = another press won;
 * the caller drops the quote it minted and answers with the winner's.
 */
async function claimPlanQuote(supabase: DbClient, planId: string, expected: string | null, quoteId: string): Promise<boolean> {
  let q = supabase.from('project_plans').update({ quote_id: quoteId, status: 'quoted' }).eq('id', planId);
  q = expected ? q.eq('quote_id', expected) : q.is('quote_id', null);
  const { data, error } = await q.select('id');
  if (error) throw new HttpError(400, `Failed to link the quote to the plan: ${error.message}`);
  return (data ?? []).length === 1;
}

/** A draft revision IS a pending change order: refuse once its variation is decided, else rebuild and re-record. */
async function rebuildDraftRevision(
  supabase: DbClient, quoteId: string, items: ItemRow[], userId: string | null,
) {
  const { data: decided, error: dErr } = await supabase.from('project_variations')
    .select('reference, status').eq('quote_id', quoteId)
    .not('status', 'in', '(draft,submitted)').maybeSingle();
  if (dErr) throw new HttpError(400, dErr.message);
  if (decided) {
    throw new HttpError(409, `Change order ${decided.reference ?? ''} is already ${decided.status}; send or close its quote before raising another.`);
  }
  await writeQuoteItems(supabase, quoteId, items, true);
  return recordChangeOrderVariation(supabase, quoteId, userId);
}

async function recordChangeOrderVariation(supabase: DbClient, quoteId: string, userId: string | null) {
  const { data, error } = await supabase.rpc('record_plan_change_order_variation', { p_quote_id: quoteId, p_user_id: userId });
  if (error) throw new HttpError(error.code === '22023' ? 409 : 400, `The change order was not recorded as a variation: ${error.message}`);
  return data as { variation_id: string; reference: string | null; value: number; status: string };
}

async function dropUnclaimedQuote(supabase: DbClient, quoteId: string, planId: string): Promise<string> {
  const { error } = await supabase.from('quotes').delete().eq('id', quoteId);
  if (error) throw new HttpError(409, `Another request linked a quote first; could not discard ${quoteId}: ${error.message}`);
  const winner = await loadPlan(supabase, planId);
  return winner.quote_id;
}

/**
 * Merge `patch` into the thread's kitchen_estimate (read-modify-write: metadata also carries the
 * channel binding). `claim` writes only while no plan_id is stamped; false = another press won.
 */
async function stampKitchenEstimate(
  supabase: DbClient, threadId: string, patch: Record<string, unknown>, claim: boolean,
): Promise<boolean> {
  const { data: fresh, error: readErr } = await supabase.from('inbox_threads').select('metadata').eq('id', threadId).maybeSingle();
  if (readErr) throw new HttpError(400, readErr.message);
  const current = (fresh?.metadata ?? {}) as Record<string, unknown>;
  const currentEst = (current.kitchen_estimate ?? {}) as Record<string, unknown>;
  let q = supabase.from('inbox_threads')
    .update({ metadata: { ...current, kitchen_estimate: { ...currentEst, ...patch } } })
    .eq('id', threadId);
  if (claim) q = q.is('metadata->kitchen_estimate->>plan_id', null);
  const { data, error } = await q.select('id');
  if (error) throw new HttpError(400, `Failed to stamp the estimate: ${error.message}`);
  return (data ?? []).length === 1;
}

const handler = withApiLogging('project-plan-engine', async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders });
  if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed');

  const auth = await authenticate(req, { requireUser: false });
  if (!auth.success) return json({ error: auth.error || 'Unauthorized' }, 401);
  const supabase = auth.supabase;
  const userId = auth.userId;
  const isService = auth.level === 'secret';

  const body = await req.json().catch(() => ({}));
  const action = body?.action as string;
  if (!action) throw new HttpError(400, 'Missing action');

  switch (action) {
    case 'create-from-blueprint': {
      const { project_id, blueprint_id, dimensions, title } = body;
      if (!blueprint_id) throw new HttpError(400, 'blueprint_id required');
      // WHO THE PLAN BELONGS TO, when nobody is signed in (#382 Phase 4).
      const bodyUserId = isService && typeof body?.user_id === 'string' ? body.user_id : null;
      // Resolve the target workspace + user. project_id (when given) determines workspace.
      let workspaceId: string;
      let planUserId = userId ?? bodyUserId;
      if (project_id) {
        const { data: proj, error: pErr } = await supabase.from('projects').select('id, workspace_id, user_id').eq('id', project_id).maybeSingle();
        if (pErr) throw new HttpError(400, pErr.message);
        if (!proj) throw new HttpError(404, 'Project not found');
        workspaceId = proj.workspace_id;
        planUserId = planUserId ?? proj.user_id;
      } else {
        const { data: own, error: oErr } = await supabase.from('blueprints').select('workspace_id').eq('id', blueprint_id).maybeSingle();
        if (oErr) throw new HttpError(400, oErr.message);
        if (!own) throw new HttpError(404, 'Blueprint not found');
        if (!own.workspace_id) throw new HttpError(400, 'project_id required when importing a platform-starter blueprint');
        workspaceId = own.workspace_id;
      }
      await requireWorkspace(supabase, userId, workspaceId, isService, project_id ?? null);
      const bp = await loadVisibleBlueprint(supabase, blueprint_id, workspaceId);

      // default dimensions from the blueprint schema
      const dims: Record<string, number> = {};
      for (const d of (bp.dimensions_schema ?? []) as { key: string; default?: number }[]) {
        dims[d.key] = Number(d.default ?? 0);
      }
      Object.assign(dims, mergeDims({}, dimensions));

      // build plan item tree from the blueprint (with sub-blueprint expansion)
      const tree: ItemRow[] = [];
      await loadBlueprintTree(supabase, blueprint_id, null, 0, new Set(), tree, workspaceId);
      applyOptionDefaults(tree); // one tier per option_group selected by default

      // Zone-driven blueprint: snapshot the schema + the absorbed rate tables onto the plan, seed a
      // default configuration, and drop the absorbed rows from the imported tree.
      const schema = (bp.composition_schema ?? []) as ZoneDef[];
      const planComp: PlanComposition | null = hasComposition(schema)
        ? {
          schema,
          config: (body.composition as Composition | undefined) ?? defaultComposition(schema, tree),
          rate_tables: snapshotRateTables(schema, tree),
        }
        : null;
      const scoped = stripAbsorbed(tree, schema);
      const derived = derivePlanComposition(planComp);

      const { data: plan, error: planErr } = await supabase.from('project_plans').insert({
        project_id: project_id ?? null,
        workspace_id: workspaceId,
        user_id: planUserId,
        blueprint_id,
        title: title || bp.title,
        dimensions: dims,
        composition: planComp ?? {},
        source_currency: bp.source_currency || 'EUR',
        status: 'draft',
        created_by: userId,
      }).select().single();
      if (planErr) throw new HttpError(400, `Failed to create plan: ${planErr.message}`);

      const { subtotal } = await writePlanItems(supabase, plan.id, scoped, dims, derived);
      await storeSubtotal(supabase, plan.id, { subtotal });
      const items = await loadPlanItems(supabase, plan.id);
      return json({ plan: { ...plan, subtotal }, items });
    }

    /**
     * A kitchen estimate captured by the public calculator becomes a real project plan, which the
     * existing `create-quote-from-plan` then turns into a quote. Mirrors order intake (#342): the
     * jsonb on the thread is a PROPOSAL and untrusted input — nothing exists until a member calls
     * this, and the plan is rebuilt FROM THE BLUEPRINT rather than from the stored numbers, so a
     * tampered proposal can change which options were picked but never what they cost.
     */
    case 'create-plan-from-kitchen-estimate': {
      const { thread_id } = body;
      if (!thread_id) throw new HttpError(400, 'thread_id required');
      if (!userId) throw new HttpError(400, 'A signed-in member must approve an estimate');

      const { data: thread, error: thErr } = await supabase
        .from('inbox_threads').select('id, workspace_id, metadata').eq('id', thread_id).maybeSingle();
      if (thErr) throw new HttpError(400, thErr.message);
      if (!thread) throw new HttpError(404, 'Thread not found');
      await requireWorkspace(supabase, userId, thread.workspace_id, isService);

      const metadata = (thread.metadata ?? {}) as Record<string, unknown>;
      const est = metadata.kitchen_estimate as {
        blueprint_id?: string; reference?: string; dimensions?: Record<string, number>;
        selected_item_ids?: string[]; plan_id?: string; project_id?: string; approved_at?: string;
        composition?: Composition;
        contact?: { name?: string };
      } | undefined;
      if (!est?.blueprint_id) throw new HttpError(404, 'No kitchen estimate on this thread');
      if (est.plan_id && (est.approved_at || !est.project_id)) {
        return json({ plan_id: est.plan_id, project_id: est.project_id ?? null, already_exists: true });
      }

      const bp = await loadVisibleBlueprint(supabase, est.blueprint_id, thread.workspace_id);

      const schema = (bp.dimensions_schema ?? []) as { key: string; default?: number }[];
      const dims: Record<string, number> = {};
      for (const d of schema) dims[d.key] = Number(d.default ?? 0);
      for (const [k, v] of Object.entries(est.dimensions ?? {})) {
        const n = Number(v);
        if (Number.isFinite(n) && n >= 0 && k in dims) dims[k] = n;
      }

      const tree: ItemRow[] = [];
      await loadBlueprintTree(supabase, est.blueprint_id, null, 0, new Set(), tree, thread.workspace_id);
      applyOptionDefaults(tree);

      // The visitor's zone configuration is a PROPOSAL like the rest of the estimate: it says how
      // many units of what kind and which door model, and the rate tables are re-snapshotted from
      // the blueprint here — so a tampered composition can change the spec but never its prices.
      const compSchema = (bp.composition_schema ?? []) as ZoneDef[];
      const planComp: PlanComposition | null = hasComposition(compSchema)
        ? {
          schema: compSchema,
          config: est.composition ?? defaultComposition(compSchema, tree),
          rate_tables: snapshotRateTables(compSchema, tree),
        }
        : null;

      // Replay the visitor's choices onto the freshly-expanded tree, matched by source_item_id.
      // Same trust rule as the public function: a group honours the choice only when exactly one
      // of its members was picked, otherwise the tier default stands.
      const chosen = new Set((est.selected_item_ids ?? []).map(String));
      if (chosen.size > 0) {
        const groups: Record<string, ItemRow[]> = {};
        for (const it of tree) {
          if (it.kind === 'section') continue;
          if (it.option_group) (groups[it.option_group] ||= []).push(it);
          else it.is_selected = chosen.has(String(it.source_item_id));
        }
        for (const members of Object.values(groups)) {
          const picked = members.filter((m) => chosen.has(String(m.source_item_id)));
          if (picked.length === 1) for (const m of members) m.is_selected = m === picked[0];
        }
      }

      // The ids are claimed on the thread BEFORE anything is created, so a retry after a partial
      // failure resumes onto the same project and plan instead of minting a second pair.
      let projectId = est.project_id ?? null;
      let planId = est.plan_id ?? null;
      if (!planId || !projectId) {
        projectId = crypto.randomUUID();
        planId = crypto.randomUUID();
        const claimed = await stampKitchenEstimate(supabase, thread_id, { plan_id: planId, project_id: projectId }, true);
        if (!claimed) {
          const { data: won, error: wonErr } = await supabase.from('inbox_threads').select('metadata').eq('id', thread_id).maybeSingle();
          if (wonErr) throw new HttpError(400, wonErr.message);
          const wonEst = (((won?.metadata ?? {}) as Record<string, unknown>).kitchen_estimate ?? {}) as { plan_id?: string; project_id?: string };
          return json({ plan_id: wonEst.plan_id ?? null, project_id: wonEst.project_id ?? null, already_exists: true });
        }
      }

      const projectName = `Kitchen — ${est.contact?.name || est.reference || 'website enquiry'}`;
      const { error: projErr } = await supabase.from('projects').upsert({
        id: projectId,
        workspace_id: thread.workspace_id,
        user_id: userId,
        name: projectName,
        status: 'planning',
        budget_currency: bp.source_currency || 'EUR',
      }, { onConflict: 'id', ignoreDuplicates: true });
      if (projErr) throw new HttpError(400, `Failed to create project: ${projErr.message}`);

      const { error: planErr } = await supabase.from('project_plans').upsert({
        id: planId,
        project_id: projectId,
        workspace_id: thread.workspace_id,
        user_id: userId,
        blueprint_id: est.blueprint_id,
        title: est.reference ? `${bp.title} (${est.reference})` : bp.title,
        dimensions: dims,
        composition: planComp ?? {},
        source_currency: bp.source_currency || 'EUR',
        status: 'draft',
        created_by: userId,
      }, { onConflict: 'id', ignoreDuplicates: true });
      if (planErr) throw new HttpError(400, `Failed to create plan: ${planErr.message}`);
      const plan = await loadPlan(supabase, planId);
      if (plan.workspace_id !== thread.workspace_id || plan.project_id !== projectId) throw new HttpError(409, 'Claimed plan id belongs to another record');

      const { subtotal } = await writePlanItems(
        supabase, plan.id, stripAbsorbed(tree, compSchema), dims, derivePlanComposition(planComp),
      );
      await storeSubtotal(supabase, plan.id, { subtotal });
      await stampKitchenEstimate(supabase, thread_id, { approved_by: userId, approved_at: new Date().toISOString() }, false);

      return json({ plan_id: planId, project_id: projectId, subtotal });
    }

    case 'rescale':
    case 'reprice': {
      const { plan_id } = body;
      if (!plan_id) throw new HttpError(400, 'plan_id required');
      const plan = await loadPlan(supabase, plan_id);
      await requireWorkspace(supabase, userId, plan.workspace_id, isService, plan.project_id);
      const dims: Record<string, number> = action === 'rescale'
        ? mergeDims(plan.dimensions ?? {}, body.dimensions)
        : (plan.dimensions ?? {});
      // The schema and the frozen rate tables stay the plan's; only the CONFIG is caller-supplied,
      // so a client can move a cabinet or change a door model but never re-write its own prices.
      const stored = (plan.composition ?? {}) as PlanComposition;
      const planComp: PlanComposition | null = hasComposition(stored.schema)
        ? { ...stored, config: (action === 'rescale' && body.composition ? body.composition as Composition : stored.config) }
        : null;
      const derived = derivePlanComposition(planComp);
      // Composition lines are regenerated wholesale — carrying the previous ones over would stack
      // a second copy of every cabinet on each reprice.
      const items = (await loadPlanItems(supabase, plan_id)).filter((it) => it.source !== 'composition');
      const { subtotal } = await writePlanItems(supabase, plan_id, items, dims, derived);
      await storeSubtotal(supabase, plan_id, { dimensions: dims, subtotal, ...(planComp ? { composition: planComp } : {}) });
      const fresh = await loadPlanItems(supabase, plan_id);
      return json({ plan: { ...plan, dimensions: dims, subtotal, ...(planComp ? { composition: planComp } : {}) }, items: fresh });
    }

    case 'save-version': {
      const { plan_id, note } = body;
      if (!plan_id) throw new HttpError(400, 'plan_id required');
      const plan = await loadPlan(supabase, plan_id);
      await requireWorkspace(supabase, userId, plan.workspace_id, isService, plan.project_id);
      const items = await loadPlanItems(supabase, plan_id);
      const { data: maxV } = await supabase.from('project_plan_versions').select('version').eq('plan_id', plan_id).order('version', { ascending: false }).limit(1).maybeSingle();
      const nextV = (maxV?.version ?? 0) + 1;
      const { error } = await supabase.from('project_plan_versions').insert({
        plan_id, version: nextV, note: note ?? null, created_by: userId,
        // The composition is part of what a version IS: restoring one without it would bring back
        // the lines but not the zones that generate them, and the next reprice would erase them.
        snapshot: { dimensions: plan.dimensions, composition: plan.composition ?? {}, subtotal: plan.subtotal, items },
      });
      if (error) throw new HttpError(400, error.message);
      await supabase.from('project_plans').update({ version: nextV }).eq('id', plan_id);
      return json({ version: nextV });
    }

    case 'restore-version': {
      const { plan_id, version } = body;
      if (!plan_id || version == null) throw new HttpError(400, 'plan_id and version required');
      const plan = await loadPlan(supabase, plan_id);
      await requireWorkspace(supabase, userId, plan.workspace_id, isService, plan.project_id);
      const { data: ver, error } = await supabase.from('project_plan_versions').select('*').eq('plan_id', plan_id).eq('version', version).maybeSingle();
      if (error) throw new HttpError(400, error.message);
      if (!ver) throw new HttpError(404, 'Version not found');
      const snap = ver.snapshot as { dimensions: Record<string, number>; composition?: PlanComposition; items: ItemRow[] };
      // re-id the snapshot items so self-FKs are fresh. Composition lines are dropped and
      // regenerated from the restored composition — re-inserting them would double every zone.
      const restorable = (snap.items ?? []).filter((it) => it.source !== 'composition');
      const idMap: Record<string, string> = {};
      for (const it of restorable) idMap[it.id] = crypto.randomUUID();
      const reIded = restorable.map((it) => ({ ...it, id: idMap[it.id], parent_id: it.parent_id ? idMap[it.parent_id] ?? null : null }));
      const dims = snap.dimensions ?? plan.dimensions ?? {};
      const planComp = (snap.composition ?? plan.composition ?? {}) as PlanComposition;
      const derived = derivePlanComposition(planComp);
      const { subtotal } = await writePlanItems(supabase, plan_id, reIded, dims, derived);
      await storeSubtotal(supabase, plan_id, { dimensions: dims, composition: planComp, subtotal });
      const items = await loadPlanItems(supabase, plan_id);
      return json({ plan: { ...plan, dimensions: dims, composition: planComp, subtotal }, items });
    }

    case 'create-quote-from-plan': {
      const { plan_id } = body;
      if (!plan_id) throw new HttpError(400, 'plan_id required');
      const plan = await loadPlan(supabase, plan_id);
      await requireWorkspace(supabase, userId, plan.workspace_id, isService, plan.project_id);
      const items = await loadPlanItems(supabase, plan_id);

      // A plan's DRAFT quote is rebuilt in place; a sent/accepted one is left alone and a fresh draft
      // minted. The plan is claimed before the lines are written, so a retry reuses the quote.
      if (plan.quote_id) {
        const { data: existing, error: exErr } = await supabase.from('quotes').select('id, status, parent_quote_id').eq('id', plan.quote_id).maybeSingle();
        if (exErr) throw new HttpError(400, exErr.message);
        if (existing && existing.status === 'draft' && existing.parent_quote_id) {
          return json({ quote_id: existing.id, variation: await rebuildDraftRevision(supabase, existing.id, items, userId) });
        }
        if (existing && existing.status === 'draft') {
          const { error: nErr } = await supabase.from('quotes').update({ name: plan.title }).eq('id', existing.id);
          if (nErr) throw new HttpError(400, `Failed to update quote: ${nErr.message}`);
          await writeQuoteItems(supabase, existing.id, items, true);
          if (plan.status !== 'quoted') await storeSubtotal(supabase, plan_id, { status: 'quoted' });
          return json({ quote_id: existing.id });
        }
      }
      const cust = await projectCustomer(supabase, plan.project_id);
      const { data: created, error: qErr } = await supabase.from('quotes').insert({
        user_id: plan.user_id,
        workspace_id: plan.workspace_id,
        project_id: plan.project_id,
        ...cust,
        name: plan.title,
        status: 'draft',
        currency: plan.source_currency || 'EUR',
        notes: `Created from project plan${plan.brief ? `: ${plan.brief}` : ''}`,
      }).select('id').single();
      if (qErr) throw new HttpError(400, `Failed to create quote: ${qErr.message}`);
      if (!(await claimPlanQuote(supabase, plan_id, plan.quote_id ?? null, created.id))) {
        return json({ quote_id: await dropUnclaimedQuote(supabase, created.id, plan_id) });
      }
      await writeQuoteItems(supabase, created.id, items, false);
      return json({ quote_id: created.id });
    }

    case 'add-section-from-blueprint': {
      // Append a single premade section (+ its tasks) from any blueprint into an
      // existing plan, then reprice. Lets a project be built from parts without
      // importing a whole blueprint.
      const { plan_id, source_blueprint_id, section_id } = body;
      if (!plan_id || !source_blueprint_id || !section_id) throw new HttpError(400, 'plan_id, source_blueprint_id, section_id required');
      const plan = await loadPlan(supabase, plan_id);
      await requireWorkspace(supabase, userId, plan.workspace_id, isService, plan.project_id);

      await loadVisibleBlueprint(supabase, source_blueprint_id, plan.workspace_id);
      const { data: srcItems, error } = await supabase.from('blueprint_items').select('*').eq('blueprint_id', source_blueprint_id);
      if (error) throw new HttpError(400, error.message);
      const existing = await loadPlanItems(supabase, plan_id);
      const maxSort = existing.filter((i) => i.kind === 'section').reduce((m, i) => Math.max(m, i.sort_order ?? 0), -1);
      const appended = prepareSectionImport(
        (srcItems ?? []) as ItemRow[], section_id, ((plan.composition ?? {}) as PlanComposition).schema, maxSort + 1,
      );
      if (!appended) throw new HttpError(404, 'Section not found');

      const dims = plan.dimensions ?? {};
      // Composition lines are regenerated, never carried: keeping the old ones and adding a fresh
      // set is how a plan silently doubles its cabinets.
      const kept = existing.filter((i) => i.source !== 'composition');
      const derived = derivePlanComposition((plan.composition ?? {}) as PlanComposition);
      const { subtotal } = await writePlanItems(supabase, plan_id, [...kept, ...appended], dims, derived);
      await storeSubtotal(supabase, plan_id, { subtotal });
      const items = await loadPlanItems(supabase, plan_id);
      return json({ plan: { ...plan, subtotal }, items });
    }

    case 'generate-material-list': {
      // Derive a material shopping list from the plan's selected material-bearing
      // leaf tasks → project_purchase_items (existing finance/PDF surface).
      const { plan_id } = body;
      if (!plan_id) throw new HttpError(400, 'plan_id required');
      const plan = await loadPlan(supabase, plan_id);
      if (!plan.project_id) throw new HttpError(400, 'Plan is not attached to a project');
      await requireWorkspace(supabase, userId, plan.workspace_id, isService, plan.project_id);
      const items = await loadPlanItems(supabase, plan_id);
      const sectionLabel: Record<string, string> = {};
      for (const it of items) if (it.kind === 'section') sectionLabel[it.id] = it.label;

      const materialRows = items.filter((it) =>
        it.kind !== 'section' && it.is_selected !== false &&
        // A schedule row IS the ordering list — hinges, runners, gola profile. It carries no money
        // in the plan, so none of the money-shaped tests below would let it through.
        (it.is_schedule || it.is_allowance || it.line_kind === 'materials' || it.line_kind === 'both' || it.material_cost != null || it.product_id != null));

      const purchaseItems = materialRows.map((it, idx) => {
        // A schedule row's quantity is the count itself and must survive verbatim — rounding 30
        // hinges to an allowance of 1 is how a workshop orders one hinge.
        const qty = (it.is_allowance && !it.is_schedule) ? 1 : Math.max(Number(it.quantity ?? 1), 0.0001);
        const unitCost = it.is_allowance
          ? Number(it.allowance_amount ?? 0)
          : (it.material_cost != null ? Number(it.material_cost) : null);
        return {
          project_id: plan.project_id,
          workspace_id: plan.workspace_id,
          created_by: userId,
          item_type: 'other',
          name: it.label,
          category: it.parent_id ? sectionLabel[it.parent_id] ?? null : null,
          quantity: qty,
          unit_cost: unitCost,
          currency: plan.source_currency || 'EUR',
          status: 'draft',
          details: { source: 'blueprint_plan', plan_id, unit: it.unit ?? null, is_allowance: !!it.is_allowance, is_schedule: !!it.is_schedule },
          sort_order: idx,
        };
      });
      const { data: count, error: piErr } = await supabase.rpc('replace_plan_purchase_items', {
        p_plan_id: plan_id, p_rows: purchaseItems,
      });
      if (piErr) throw new HttpError(piErr.code === 'PT409' ? 409 : 400, `Failed to write material list: ${piErr.message}`);
      return json({ count: Number(count ?? purchaseItems.length) });
    }

    case 'create-change-order': {
      // A revision quote for re-approval, recorded in the variation register as a client variation
      // worth the delta. Keyed on the quote, so a retry or a rebuild updates the same VO row.
      const { plan_id } = body;
      if (!plan_id) throw new HttpError(400, 'plan_id required');
      const plan = await loadPlan(supabase, plan_id);
      await requireWorkspace(supabase, userId, plan.workspace_id, isService, plan.project_id);
      if (!plan.quote_id) throw new HttpError(400, 'Plan has no quote to revise');
      const { data: prevQuote, error: pqErr } = await supabase.from('quotes')
        .select('id, status, revision_number, parent_quote_id').eq('id', plan.quote_id).maybeSingle();
      if (pqErr) throw new HttpError(400, pqErr.message);
      if (!prevQuote) throw new HttpError(404, 'Quote not found');
      const items = await loadPlanItems(supabase, plan_id);

      // A revision still in draft IS the pending change order: rebuild it, never stack another.
      if (prevQuote.status === 'draft' && prevQuote.parent_quote_id) {
        return json({ quote_id: prevQuote.id, variation: await rebuildDraftRevision(supabase, prevQuote.id, items, userId) });
      }

      const coCust = await projectCustomer(supabase, plan.project_id);
      const { data: quote, error: qErr } = await supabase.from('quotes').insert({
        user_id: plan.user_id,
        workspace_id: plan.workspace_id,
        project_id: plan.project_id,
        ...coCust,
        name: `${plan.title} (revised)`,
        status: 'draft',
        currency: plan.source_currency || 'EUR',
        parent_quote_id: plan.quote_id,
        revision_number: (prevQuote.revision_number ?? 1) + 1,
        notes: 'Change order generated from updated project plan',
      }).select('id').single();
      if (qErr) throw new HttpError(400, `Failed to create change order: ${qErr.message}`);
      if (!(await claimPlanQuote(supabase, plan_id, plan.quote_id, quote.id))) {
        return json({ quote_id: await dropUnclaimedQuote(supabase, quote.id, plan_id) });
      }
      await writeQuoteItems(supabase, quote.id, items, false);
      return json({ quote_id: quote.id, variation: await recordChangeOrderVariation(supabase, quote.id, userId) });
    }

    default:
      throw new HttpError(400, `Unknown action: ${action}`);
  }
});

Deno.serve(handler);
