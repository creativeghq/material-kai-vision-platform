// Stock Management agent toolkit. Lets a workspace owner/admin (or finance manager) ask the KAI agent
// natural-language inventory questions ("what's low on stock?", "how many X do we have?", "receive 20
// units of Y") from chat, instead of navigating the /stock module UI.
// DESIGN: a thin natural-language front-end over the existing `stock-api` edge function.

// deno-lint-ignore-file no-explicit-any

// `tool` is typed non-generically ON PURPOSE. Inferring it pulls @langchain/core's generic
// graph into every module that defines a tool, and that instantiation — not file size — is what
// makes agent-chat exceed 12 GB and drop out of the edge typecheck gate entirely (inbox-api is a
// comparable 2.8k lines and checks fine). Erasing it here costs the `tool()` config shape, which
// `npm run tools:manifest` + tests/unit/toolkitCoverage.test.ts already enforce from the AST, and
// buys a compiler over the tool bodies, which nothing had before.
const { tool } = await import('npm:@langchain/core@1.2.9/tools') as {
  tool: <S extends { _output: unknown }>(
    fn: (input: S['_output']) => unknown,
    cfg: { name: string; description: string; schema: S; [k: string]: unknown },
  // Return stays `any`: consumers pass these to bindTools()/registerTools(), and narrowing it
  // to `unknown` would break them. The INPUT is what we want typed, and S gives us that.
  ) => any;
};
const { z } = await import('npm:zod@3.25.76');

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';

const MODULE_SLUG = 'stock';
const DIRECTIONS = ['in', 'out', 'adjust'] as const;

import { serviceClient as svcClient } from '../supabase-client.ts';
import { callerDbClient } from '../caller-client.ts';
/** Call a stock-api action AS the user (so all stock-api RBAC/entitlement applies). */
async function callStockApi(jwt: string, workspaceId: string, action: string, extra: Record<string, unknown> = {}): Promise<any> {
  try {
    const resp = await fetch(`${SUPABASE_URL}/functions/v1/stock-api`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwt}`, apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, workspace_id: workspaceId, ...extra }),
    });
    const bodyText = await resp.text();
    let parsed: any = {};
    try { parsed = bodyText ? JSON.parse(bodyText) : {}; } catch { parsed = { error: bodyText }; }
    if (!resp.ok) return { ok: false, status: resp.status, error: parsed?.error || `stock-api ${action} failed (${resp.status})` };
    return { ok: true, data: parsed };
  } catch (e) {
    return { ok: false, error: `stock-api ${action} call failed: ${(e as Error).message}` };
  }
}

export const createManageStockTool = (
  userId: string,
  workspaceId: string | undefined,
  jwt: string | undefined,
  onChunk?: (chunk: any) => void,
) => {
  async function moduleReady(): Promise<{ ok: boolean; error?: string }> {
    try {
      if (!workspaceId) return { ok: false, error: 'No active workspace for the current user.' };
      if (!jwt) return { ok: false, error: 'Stock tools require an authenticated user session.' };
      const svc = svcClient();
      const { data: mod } = await svc.from('modules').select('enabled').eq('slug', MODULE_SLUG).maybeSingle();
      if (!mod?.enabled) return { ok: false, error: 'The Stock module is not enabled on this platform.' };
      const { data: entitled } = await svc.rpc('is_workspace_entitled', { p_workspace_id: workspaceId, p_module_slug: MODULE_SLUG });
      if (entitled !== true) return { ok: false, error: 'This workspace has not activated the Stock module. Activate it under Profile → Modules.' };
      return { ok: true };
    } catch (e) {
      return { ok: false, error: `Stock availability check failed: ${(e as Error).message}` };
    }
  }

  /** Resolve an item by id or fuzzy name/SKU → one row, or a clarification error. */
  async function resolveItem(ws: string, item_id?: string, query?: string): Promise<
    { ok: true; item: any } | { ok: false; error: string; candidates?: any[] }
  > {
    const res = await callStockApi(jwt!, ws, 'list-items', {});
    if (!res.ok) return { ok: false, error: res.error };
    const items: any[] = res.data?.items ?? [];
    if (item_id) {
      const hit = items.find((i) => i.id === item_id);
      if (!hit) return { ok: false, error: 'No stock item with that id in this workspace.' };
      return { ok: true, item: hit };
    }
    if (query) {
      const q = query.trim().toLowerCase();
      const matches = items.filter((i) => `${i.name} ${i.sku ?? ''}`.toLowerCase().includes(q));
      if (matches.length === 0) return { ok: false, error: `No stock item matching "${query}".` };
      if (matches.length > 1) {
        return {
          ok: false,
          error: `Multiple items match "${query}". Ask the user which one.`,
          candidates: matches.slice(0, 8).map((i) => ({ id: i.id, name: i.name, sku: i.sku, qty_on_hand: i.qty_on_hand })),
        };
      }
      return { ok: true, item: matches[0] };
    }
    return { ok: false, error: 'Provide item_id or item_query.' };
  }

  /** Resolve a warehouse by id or fuzzy name → one row, or a clarification error. */
  async function resolveWarehouse(ws: string, warehouse_id?: string, query?: string): Promise<
    { ok: true; warehouse: any } | { ok: false; error: string; candidates?: any[] }
  > {
    const res = await callStockApi(jwt!, ws, 'list-warehouses', {});
    if (!res.ok) return { ok: false, error: res.error };
    const whs: any[] = res.data?.warehouses ?? [];
    if (warehouse_id) {
      const hit = whs.find((w) => w.id === warehouse_id);
      if (!hit) return { ok: false, error: 'No warehouse with that id in this workspace.' };
      return { ok: true, warehouse: hit };
    }
    if (query) {
      const q = query.trim().toLowerCase();
      const matches = whs.filter((w) => `${w.name} ${w.code ?? ''}`.toLowerCase().includes(q));
      if (matches.length === 0) return { ok: false, error: `No warehouse matching "${query}".` };
      if (matches.length > 1) return { ok: false, error: `Multiple warehouses match "${query}". Ask the user which one.`, candidates: matches.slice(0, 8).map((w) => ({ id: w.id, name: w.name, code: w.code })) };
      return { ok: true, warehouse: matches[0] };
    }
    return { ok: false, error: 'Provide to_warehouse_id or warehouse_query.' };
  }

  return tool(
    async ({ action, item_id, item_query, direction, quantity, reason, to_warehouse_id, warehouse_query, pending_id, project_id, project_name, confirm }: any) => {
      const gate = await moduleReady();
      if (!gate.ok) return JSON.stringify({ success: false, error: gate.error });
      const ws = workspaceId!;
      const askFirst = (input: Record<string, unknown>, title: string, summary: string, danger: boolean) => {
        onChunk?.({ type: 'action_confirmation', tool: 'manage_stock', input, title, summary, danger, toolkit_id: 'stock', timestamp: Date.now() });
        return JSON.stringify({ success: true, awaiting_confirmation: true, message: 'Awaiting the user approval. Do not retry.' });
      };

      if (action === 'overview') {
        const res = await callStockApi(jwt!, ws, 'overview');
        if (!res.ok) return JSON.stringify({ success: false, error: res.error });
        onChunk?.({ type: 'stock_overview', overview: res.data?.overview ?? {}, timestamp: Date.now() });
        return JSON.stringify({ success: true, overview: res.data?.overview ?? {} });
      }

      if (action === 'project_holds') {
        const db = callerDbClient(jwt, userId, ws);
        let pq = db.from('projects').select('id, name').eq('workspace_id', ws);
        if (project_id) pq = pq.eq('id', String(project_id));
        else if (project_name) pq = pq.ilike('name', `%${String(project_name).trim()}%`);
        else return JSON.stringify({ success: false, error: 'project_holds needs project_id or project_name.' });
        const { data: projects, error: pErr } = await pq.limit(5);
        if (pErr) return JSON.stringify({ success: false, error: pErr.message });
        if (!projects?.length) return JSON.stringify({ success: false, error: 'No matching project in this workspace.' });
        if (projects.length > 1) return JSON.stringify({ success: false, error: 'Several projects match — ask which one.', candidates: projects });
        const project = projects[0];
        const { data, error } = await db.rpc('get_project_stock_holds', { p_project_id: project.id });
        if (error) return JSON.stringify({ success: false, error: error.message });
        const holds = data ?? [];
        onChunk?.({ type: 'stock_project_holds', project, holds, timestamp: Date.now() });
        return JSON.stringify({ success: true, project, count: holds.length, holds });
      }

      if (action === 'list_low_stock') {
        const res = await callStockApi(jwt!, ws, 'list-low-stock');
        if (!res.ok) return JSON.stringify({ success: false, error: res.error });
        const items = (res.data?.items ?? []).map((i: any) => ({ id: i.id, name: i.name, sku: i.sku, unit: i.unit, qty_on_hand: i.qty_on_hand, reorder_point: i.reorder_point }));
        onChunk?.({ type: 'stock_low', items, timestamp: Date.now() });
        return JSON.stringify({ success: true, count: items.length, items });
      }

      if (action === 'check_stock') {
        const res = await callStockApi(jwt!, ws, 'list-items', item_query ? { search: String(item_query) } : {});
        if (!res.ok) return JSON.stringify({ success: false, error: res.error });
        const items = (res.data?.items ?? []).slice(0, 50).map((i: any) => ({
          id: i.id, name: i.name, sku: i.sku, unit: i.unit,
          qty_on_hand: i.qty_on_hand, qty_reserved: i.qty_reserved,
          // `available` is defined in SQL (forecast_demand: qty_on_hand - qty_reserved).
          // Prefer the server's value and only fall back to computing it here, so the two
          // cannot disagree the moment that definition changes — e.g. if reservations start
          // excluding dispatched allocations. The old unconditional subtraction also produced
          // NaN rather than null when either column arrived null.
          available: i.available ?? (
            i.qty_on_hand == null || i.qty_reserved == null
              ? null
              : Number(i.qty_on_hand) - Number(i.qty_reserved)
          ),
          reorder_point: i.reorder_point, location: i.location,
        }));
        onChunk?.({ type: 'stock_items', items, query: item_query ?? null, timestamp: Date.now() });
        return JSON.stringify({ success: true, count: items.length, items });
      }

      if (action === 'list_movements') {
        const res = await callStockApi(jwt!, ws, 'list-movements', { limit: 50 });
        if (!res.ok) return JSON.stringify({ success: false, error: res.error });
        const movements = (res.data?.movements ?? []).map((m: any) => ({
          item: m.item?.name ?? null, sku: m.item?.sku ?? null, direction: m.direction,
          quantity: m.quantity, reason: m.reason, source_type: m.source_type, occurred_at: m.occurred_at,
        }));
        onChunk?.({ type: 'stock_movements', movements, timestamp: Date.now() });
        return JSON.stringify({ success: true, count: movements.length, movements });
      }

      if (action === 'forecast') {
        if (confirm !== true) {
          return askFirst({ action }, 'Run the AI resupply forecast?', 'Rank every stock item by stock-out risk and suggest order quantities. Costs 5 credits.', false);
        }
        const res = await callStockApi(jwt!, ws, 'ai-forecast');
        if (!res.ok) return JSON.stringify({ success: false, error: res.error });
        const fc = res.data?.forecast ?? {};
        const recs = (fc.recommendations ?? []).slice(0, 15).map((r: any) => ({
          item: r.name, sku: r.sku, priority: r.priority, days_of_cover: r.days_of_cover,
          trend: r.trend, lead_time_days: r.lead_time_days, recommended_order_qty: r.recommended_order_qty,
          order_by_days: r.order_by_days, reason: r.reason, warehouse_item_id: r.warehouse_item_id,
        }));
        onChunk?.({ type: 'stock_forecast', recommendations: recs, timestamp: Date.now() });
        if (recs.length === 0) {
          return JSON.stringify({ success: true, recommendations: [], message: 'No resupply needed right now — nothing is on track to stock out before it can be reordered.' });
        }
        return JSON.stringify({ success: true, count: recs.length, recommendations: recs, message: `Top resupply priorities identified (5 credits). Use "reorder" to draft a PO for any of them.` });
      }

      if (action === 'reorder') {
        const resolved = await resolveItem(ws, item_id, item_query);
        if (!resolved.ok) return JSON.stringify({ success: false, error: resolved.error, candidates: (resolved as any).candidates });
        if (confirm !== true) {
          return askFirst(
            { action, item_id: resolved.item.id, ...(quantity != null ? { quantity: Number(quantity) } : {}) },
            'Draft a purchase order?',
            `Draft a purchase order for ${quantity != null ? `${Number(quantity)} ${resolved.item.unit}` : 'the suggested quantity'} of ${resolved.item.name} from its preferred supplier. Costs 2 credits; nothing is sent until you send it from Finance → Orders.`,
            false,
          );
        }
        const res = await callStockApi(jwt!, ws, 'reorder', {
          item_id: resolved.item.id,
          ...(quantity != null ? { quantity: Number(quantity) } : {}),
        });
        if (!res.ok) return JSON.stringify({ success: false, error: res.error });
        const r = res.data?.reorder;
        if (!r?.ok) return JSON.stringify({ success: false, error: r?.message ?? 'No supplier configured for this product.' });
        onChunk?.({ type: 'stock_reordered', reorder: r, timestamp: Date.now() });
        const channel = r.supplier_is_app_user ? 'in-app supplier (portal)' : 'supplier (email)';
        return JSON.stringify({
          success: true, reorder: r,
          message: `Drafted a purchase order for ${r.quantity} ${resolved.item.unit} of ${r.item_name} from ${r.supplier_name ?? 'supplier'} → ${channel}. Costs 2 credits. Review & send it in Finance → Orders.`,
        });
      }

      if (action === 'adjust_stock') {
        if (!DIRECTIONS.includes(direction)) return JSON.stringify({ success: false, error: `direction must be one of ${DIRECTIONS.join(', ')} (in=receive, out=issue, adjust=set exact on-hand).` });
        const qty = Number(quantity);
        if (!Number.isFinite(qty) || qty < 0) return JSON.stringify({ success: false, error: 'quantity must be a non-negative number.' });
        const resolved = await resolveItem(ws, item_id, item_query);
        if (!resolved.ok) return JSON.stringify({ success: false, error: resolved.error, candidates: (resolved as any).candidates });
        if (confirm !== true) {
          const what = direction === 'in' ? `Receive ${qty}` : direction === 'out' ? `Issue ${qty}` : `Set on-hand to ${qty}`;
          return askFirst(
            { action, item_id: resolved.item.id, direction, quantity: qty, ...(reason ? { reason: String(reason) } : {}) },
            'Change stock on hand?',
            `${what} ${resolved.item.unit} of ${resolved.item.name} (on hand now: ${resolved.item.qty_on_hand ?? '—'})${reason ? ` — ${String(reason)}` : ''}.`,
            direction === 'adjust',
          );
        }
        const res = await callStockApi(jwt!, ws, 'adjust-stock', { item_id: resolved.item.id, direction, quantity: qty, reason: reason ? String(reason) : undefined });
        if (!res.ok) return JSON.stringify({ success: false, error: res.error });
        const verb = direction === 'in' ? 'Received' : direction === 'out' ? 'Issued' : 'Set';
        onChunk?.({ type: 'stock_adjusted', item: resolved.item.name, direction, quantity: qty, qty_on_hand: res.data?.qty_on_hand, timestamp: Date.now() });
        return JSON.stringify({ success: true, item: resolved.item.name, direction, quantity: qty, qty_on_hand: res.data?.qty_on_hand, message: `${verb} ${qty} ${resolved.item.unit} of ${resolved.item.name}. On hand: ${res.data?.qty_on_hand}.` });
      }

      if (action === 'forecast_preview') {
        // FREE deterministic forecast (no Claude ranking, no credits) — a quick preview before the
        // user opts into the credit-metered AI forecast.
        const res = await callStockApi(jwt!, ws, 'forecast');
        if (!res.ok) return JSON.stringify({ success: false, error: res.error });
        const cands = (res.data?.forecast?.candidates ?? []).slice(0, 20).map((c: any) => ({
          item: c.name, sku: c.sku, qty_on_hand: c.qty_on_hand, reorder_point: c.reorder_point,
          // forecast_demand emits `velocity_per_day`, not `avg_daily_usage`. Reading the wrong
          // key made the property `undefined` on every candidate, and JSON.stringify drops
          // undefined — so the free preview silently reported NO consumption rate at all,
          // pushing users onto the 5-credit AI forecast for information this path already
          // had. `trend` was dropped the same way.
          days_of_cover: c.days_of_cover, velocity_per_day: c.velocity_per_day,
          trend: c.trend, below_reorder: c.below_reorder,
          warehouse_item_id: c.warehouse_item_id,
        }));
        onChunk?.({ type: 'stock_forecast_preview', candidates: cands, timestamp: Date.now() });
        return JSON.stringify({ success: true, count: cands.length, candidates: cands, message: cands.length ? 'Free forecast preview (deterministic). Run "forecast" for the AI-ranked resupply plan (5 credits).' : 'Nothing is trending toward a stock-out.' });
      }

      if (action === 'transfer') {
        const qty = Number(quantity);
        if (!Number.isFinite(qty) || qty <= 0) return JSON.stringify({ success: false, error: 'quantity must be a positive number.' });
        const from = await resolveItem(ws, item_id, item_query);
        if (!from.ok) return JSON.stringify({ success: false, error: from.error, candidates: (from as any).candidates });
        const to = await resolveWarehouse(ws, to_warehouse_id, warehouse_query);
        if (!to.ok) return JSON.stringify({ success: false, error: to.error, candidates: (to as any).candidates });
        if (confirm !== true) {
          return askFirst(
            { action, item_id: from.item.id, to_warehouse_id: to.warehouse.id, quantity: qty },
            'Transfer stock?',
            `Move ${qty} ${from.item.unit} of ${from.item.name} to ${to.warehouse.name}.`,
            false,
          );
        }
        const res = await callStockApi(jwt!, ws, 'transfer', { from_item_id: from.item.id, to_warehouse_id: to.warehouse.id, quantity: qty });
        if (!res.ok) return JSON.stringify({ success: false, error: res.error });
        onChunk?.({ type: 'stock_transferred', item: from.item.name, to_warehouse: to.warehouse.name, quantity: qty, timestamp: Date.now() });
        return JSON.stringify({ success: true, item: from.item.name, to_warehouse: to.warehouse.name, quantity: qty, message: `Transferred ${qty} ${from.item.unit} of ${from.item.name} to ${to.warehouse.name}.` });
      }

      if (action === 'list_pending') {
        const res = await callStockApi(jwt!, ws, 'list-pending', { limit: 25 });
        if (!res.ok) return JSON.stringify({ success: false, error: res.error });
        const rows = (res.data?.pending ?? []).slice(0, 25);
        const total = Number(res.data?.total ?? rows.length);
        const pending = rows.map((p: any) => ({
          id: p.id, name: p.name, sku: p.sku, unit: p.unit, quantity: p.quantity, unit_cost: p.unit_cost,
        }));
        onChunk?.({ type: 'stock_pending', pending: pending.map((p: any, i: number) => ({ ...p, raw_description: rows[i].raw_description })), total, timestamp: Date.now() });
        return JSON.stringify({
          success: true, count: pending.length, shown: pending.length, total, pending,
          message: total
            ? `${total} delivery line${total === 1 ? ' is' : 's are'} waiting to be checked into stock${total > pending.length ? `; showing the ${pending.length} most recent` : ''}.`
            : 'Nothing is waiting to be checked into stock.',
          ...(total ? { next_step: 'To add or dismiss a line, call manage_stock approve_pending / dismiss_pending with its id; both ask the user to confirm. Never do this unprompted.' } : {}),
        });
      }

      if (action === 'approve_pending' || action === 'dismiss_pending') {
        if (!pending_id) return JSON.stringify({ success: false, error: 'pending_id is required (get it from list_pending).' });
        // Rule 6: the intake queue is real deliveries a person works. The agent proposes; the user decides.
        if (confirm !== true) {
          const approving = action === 'approve_pending';
          onChunk?.({
            type: 'action_confirmation',
            tool: 'manage_stock',
            input: { action, pending_id },
            title: approving ? 'Add this delivery line to stock?' : 'Dismiss this pending delivery line?',
            summary: approving
              ? 'Approving books the pending intake item into the warehouse catalog and stock.'
              : 'Dismissing removes the pending intake item from the queue.',
            danger: approving,
            toolkit_id: 'stock',
            timestamp: Date.now(),
          });
          return JSON.stringify({ success: true, awaiting_confirmation: true, message: 'Awaiting the user approval. Do not retry.' });
        }
        const res = await callStockApi(jwt!, ws, action === 'approve_pending' ? 'approve-pending' : 'dismiss-pending', { pending_id: String(pending_id) });
        if (!res.ok) return JSON.stringify({ success: false, error: res.error });
        onChunk?.({ type: 'stock_pending_resolved', pending_id, action, timestamp: Date.now() });
        return JSON.stringify({ success: true, pending_id, action, message: action === 'approve_pending' ? 'Approved — the item was added to the warehouse catalog.' : 'Dismissed the pending intake item.' });
      }

      return JSON.stringify({ success: false, error: `unknown action: ${action}` });
    },
    {
      name: 'manage_stock',
      description: [
        'Answer inventory questions and take stock actions for the current user\'s workspace.',
        'Requires the Stock module active for the workspace; write actions (adjust_stock) require',
        'finance-manager permission (owner/admin) — enforced server-side.',
        'adjust_stock, transfer, reorder and forecast show the user an Approve/Decline card first — never set confirm yourself.',
        '',
        'Actions:',
        '  overview        → warehouse count, items, units on hand/reserved, low-stock, out-of-stock, pending intake.',
        '  check_stock     → find items by name/SKU (item_query) with on-hand / reserved / available quantities.',
        '  list_low_stock  → items at or below their reorder point (need restocking).',
        '  project_holds   → stock held for ONE project: reservations and inbound allocations against its sales',
        '                    orders, per product, with status and expected date. Give project_id OR project_name.',
        '  list_movements  → the most recent stock movements (receive/issue/adjust) across the warehouse.',
        '  adjust_stock    → change on-hand for ONE item. Give item_id OR item_query, direction, quantity.',
        '                    direction: in = receive/add, out = issue/remove, adjust = set the exact on-hand.',
        '  reorder         → draft a replenishment PURCHASE ORDER for ONE item from its supplier (preferred/',
        '                    cheapest). Give item_id OR item_query, optional quantity (else tops back up above the',
        '                    reorder point, rounded to MOQ). Routes to the in-app supplier portal if the supplier',
        '                    is a tenant, else email. COSTS 2 CREDITS. Confirm with the user before calling.',
        '  forecast_preview → FREE deterministic resupply preview (days-of-cover per item). No credits.',
        '  forecast        → AI resupply forecast: ranks which items will run out soonest (consumption velocity',
        '                    + trend vs supplier lead time) and recommends order quantities. COSTS 5 CREDITS.',
        '                    Confirm with the user before calling. (Suggest forecast_preview first — it\'s free.)',
        '  transfer        → move stock of ONE item into another warehouse. Give item_id OR item_query,',
        '                    to_warehouse_id OR warehouse_query, and quantity.',
        '  list_pending    → intake items (AI-extracted from supplier expenses) awaiting approval.',
        '  approve_pending → approve a pending intake item into the catalog. Give pending_id (from list_pending).',
        '  dismiss_pending → dismiss a pending intake item. Give pending_id (from list_pending).',
        '',
        'Examples:',
        '  "what\'s low on stock?"          → action=list_low_stock',
        '  "how many oak planks do we have?" → action=check_stock, item_query="oak plank"',
        '  "receive 50 white tiles"          → action=adjust_stock, item_query="white tile", direction="in", quantity=50',
        '  "set stock of SKU-123 to 12"      → action=adjust_stock, item_query="SKU-123", direction="adjust", quantity=12',
        '  "reorder the white tiles"         → action=reorder, item_query="white tile"',
        '  "move 10 oak planks to the annex"  → action=transfer, item_query="oak plank", warehouse_query="annex", quantity=10',
        '  "what needs reordering?" (free)    → action=forecast_preview',
        '  "approve the pending intake items" → action=list_pending, then approve_pending per id',
        'If a query matches multiple items/warehouses, ask the user which one before writing.',
      ].join('\n'),
      schema: z.object({
        action: z.enum(['overview', 'check_stock', 'list_low_stock', 'project_holds', 'list_movements', 'adjust_stock', 'reorder', 'forecast', 'forecast_preview', 'transfer', 'list_pending', 'approve_pending', 'dismiss_pending']),
        item_id: z.string().uuid().optional().describe('Target stock item id (adjust_stock, transfer).'),
        item_query: z.string().optional().describe('Fuzzy name or SKU to search/resolve (check_stock, adjust_stock, transfer).'),
        direction: z.enum(DIRECTIONS as unknown as [string, ...string[]]).optional().describe('in=receive, out=issue, adjust=set exact on-hand (adjust_stock).'),
        quantity: z.number().optional().describe('Quantity for adjust_stock / transfer.'),
        reason: z.string().optional().describe('Optional movement reason note.'),
        to_warehouse_id: z.string().uuid().optional().describe('Destination warehouse id (transfer).'),
        warehouse_query: z.string().optional().describe('Fuzzy destination warehouse name/code to resolve (transfer).'),
        pending_id: z.string().uuid().optional().describe('Pending intake item id (approve_pending / dismiss_pending).'),
        confirm: z.boolean().optional().describe('Do NOT set — the Approve/Decline card sets confirm:true on approval.'),
        project_id: z.string().uuid().optional().describe('project_holds: the project id.'),
        project_name: z.string().optional().describe('project_holds: project name fragment to resolve when you have no id.'),
      }),
    },
  );
};
