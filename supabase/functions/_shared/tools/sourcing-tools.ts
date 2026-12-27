/** Sourcing Tools — agent-chat surface for the sourcing/fulfillment spine. */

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
import { countOf } from '../countOf.generated.ts';
import { callerDbClient } from '../caller-client.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;

const BOARD_ROWS = 15;

// ───────────────────────────────────────────────────────────────────────────
// 1) source_product — rank supply options
// ───────────────────────────────────────────────────────────────────────────
export const createSourceProductTool = (
  userId: string,
  workspaceId: string,
  jwt: string | undefined,
  onChunk?: (chunk: any) => void,
) => {
  return tool(
    async ({ action, product_id, quantity, deliver_to_address_unit_id, mine, query, factory }) => {
      try {
        const sb = callerDbClient(jwt, userId, workspaceId);
        if (action === 'board') {
          const { data, error } = await sb.rpc('get_sourcing_board', { p_workspace_id: workspaceId, p_mine: mine === true });
          if (error) return JSON.stringify({ success: false, error: error.message });
          onChunk?.({ type: 'sourcing_board', board: data, timestamp: Date.now() });
          const bucket = (rows: any[] | undefined) => (rows ?? []).slice(0, BOARD_ROWS).map((a) => ({
            id: a.id, product_name: a.product_name, product_sku: a.product_sku, quantity: a.quantity,
            customer_name: a.customer_name, source_type: a.source_type, expected_at: a.expected_at,
            supply_order_number: a.supply_order_number, supplier_name: a.supplier_name, warehouse_name: a.warehouse_name,
          }));
          const counts = data?.counts ?? {};
          return JSON.stringify({
            success: true, counts,
            needs_ordering: bucket(data?.needs_ordering), on_order: bucket(data?.on_order), reserved: bucket(data?.reserved),
            message: `${countOf(counts.needs_ordering ?? 0, 'line needs', 'lines need')} ordering, ${counts.on_order ?? 0} are on order and ${counts.reserved ?? 0} are reserved from stock. Up to ${BOARD_ROWS} of each are listed here; the card shows all.`,
          });
        }
        if (action === 'suppliers') {
          if (product_id) {
            const { data: own } = await sb.from('products').select('id').eq('id', product_id).eq('workspace_id', workspaceId).maybeSingle();
            if (!own) return JSON.stringify({ success: false, error: 'product not found in this workspace' });
          }
          const { data, error } = product_id
            ? await sb.rpc('list_supplier_products', { p_product_id: product_id })
            : await sb.rpc('list_workspace_product_suppliers', { p_workspace_id: workspaceId });
          if (error) return JSON.stringify({ success: false, error: error.message });
          const all = (data ?? []) as any[];
          onChunk?.({ type: 'sourcing_suppliers', product_id: product_id ?? null, suppliers: all, timestamp: Date.now() });
          const suppliers = all.slice(0, BOARD_ROWS);
          return JSON.stringify({
            success: true, product_id: product_id ?? null, count: all.length, shown: suppliers.length, total: all.length, suppliers,
            message: all.length > suppliers.length ? `${all.length} suppliers; the first ${suppliers.length} are listed here and the card shows all.` : `${all.length} supplier${all.length === 1 ? '' : 's'}.`,
          });
        }
        if (action === 'granted_catalog') {
          const { data, error } = await sb.rpc('list_granted_catalog_products', {
            p_workspace_id: workspaceId, p_query: query ?? null, p_factory: factory ?? null, p_limit: 50,
          });
          if (error) return JSON.stringify({ success: false, error: error.message });
          const products = data ?? [];
          onChunk?.({ type: 'sourcing_granted_catalog', products, timestamp: Date.now() });
          return JSON.stringify({ success: true, count: products.length, products });
        }
        if (!product_id || !quantity) return JSON.stringify({ success: false, error: 'resolve needs product_id and quantity.' });
        onChunk?.({ type: 'tool_progress', status: 'Resolving supply options…', timestamp: Date.now() });
        const { data, error } = await sb.rpc('resolve_sourcing_options', {
          p_workspace_id: workspaceId,
          p_product_id: product_id,
          p_qty: quantity,
          p_deliver_to_address_unit_id: deliver_to_address_unit_id ?? null,
        });
        if (error) return JSON.stringify({ success: false, error: error.message });

        const opts = (data?.options ?? {}) as Record<string, any[]>;
        const counts = {
          warehouse: opts.warehouse?.length ?? 0,
          inbound_po: opts.inbound_po?.length ?? 0,
          supplier: opts.supplier?.length ?? 0,
          marketplace: opts.marketplace?.length ?? 0,
        };
        onChunk?.({ type: 'sourcing_options', product_id, quantity, result: data, counts, timestamp: Date.now() });
        return JSON.stringify({ success: true, counts, options: data?.options, sell_price: data?.sell_price });
      } catch (e) {
        return JSON.stringify({ success: false, error: e instanceof Error ? e.message : 'resolve failed' });
      }
    },
    {
      name: 'source_product',
      description:
        'Rank where stock for a product can come from (own warehouse by delivery proximity, uncommitted inbound purchase orders, and suppliers by cost/lead/MOQ). Returns the options + the operator sell price as a margin reference. Read-only, 0 credits. '
        + 'Other actions: board — the sourcing board, every open demand line and how it is being supplied (reserved, on a PO, still to source); mine=true for the lines you own. '
        + 'suppliers — with product_id, every supplier that offers that product with their SKU, cost, MOQ, lead time and which is preferred; without it, every supplier this workspace buys from and how many products each covers. '
        + 'granted_catalog — the factory products this workspace has been granted to sell, optionally filtered by query or factory, and whether each is already listed.',
      schema: z.object({
        action: z.enum(['resolve', 'board', 'suppliers', 'granted_catalog']).optional().describe('What to read (default resolve — rank supply options for product_id + quantity).'),
        product_id: z.string().optional().describe('Product UUID (resolve: required; suppliers: optional).'),
        quantity: z.number().positive().optional().describe('resolve: quantity required.'),
        mine: z.boolean().optional().describe('board: only the lines assigned to you.'),
        query: z.string().optional().describe('granted_catalog: search text over name / SKU.'),
        factory: z.string().optional().describe('granted_catalog: limit to one factory by name.'),
        deliver_to_address_unit_id: z.string().optional().describe('Optional crm_address_units id — ranks warehouses by proximity to this destination.'),
      }),
    },
  );
};

// ───────────────────────────────────────────────────────────────────────────
// 2) create_purchase_order — commit a sourcing plan
// ───────────────────────────────────────────────────────────────────────────
export const createCreatePurchaseOrderTool = (
  userId: string,
  workspaceId: string,
  jwt: string | undefined,
  onChunk?: (chunk: any) => void,
) => {
  return tool(
    async ({ demand_type, demand_id, selections, customer_company_id, customer_contact_id, deliver_to_address_unit_id, currency, confirm }) => {
      if (confirm !== true) {
        const cur = currency ?? 'EUR';
        const bySupplier = new Map<string, number>();
        let reserved = 0, onOrder = 0;
        for (const s of selections) {
          if (s.source_type === 'warehouse') reserved += s.quantity;
          else if (s.source_type === 'inbound_po') onOrder += s.quantity;
          else if (s.supplier_company_id) {
            bySupplier.set(s.supplier_company_id, (bySupplier.get(s.supplier_company_id) ?? 0) + s.quantity * (s.unit_cost ?? 0));
          }
        }
        const parts = [
          reserved ? `reserve ${reserved} from warehouse stock` : '',
          onOrder ? `allocate ${onOrder} against inbound purchase orders` : '',
          bySupplier.size
            ? `open ${countOf(bySupplier.size, 'draft purchase order')} totalling ${[...bySupplier.values()].reduce((a, b) => a + b, 0).toFixed(2)} ${cur}`
            : '',
        ].filter(Boolean);
        onChunk?.({
          type: 'action_confirmation',
          tool: 'create_purchase_order',
          input: { demand_type, demand_id, selections, customer_company_id, customer_contact_id, deliver_to_address_unit_id, currency },
          title: 'Commit this sourcing plan?',
          summary: `For this ${demand_type === 'order_item' ? 'order' : 'quote'} line: ${parts.join('; ')}. Nothing is sent to a supplier yet.`,
          danger: false,
          toolkit_id: 'sourcing',
          timestamp: Date.now(),
        });
        return JSON.stringify({ success: true, awaiting_confirmation: true, message: 'Awaiting the user\'s approval. Do not retry.' });
      }
      onChunk?.({ type: 'tool_progress', status: 'Committing sourcing plan…', timestamp: Date.now() });
      try {
        const sb = callerDbClient(jwt, userId, workspaceId);
        const { data, error } = await sb.rpc('commit_sourcing_options', {
          p_workspace_id: workspaceId,
          p_demand_type: demand_type,
          p_demand_id: demand_id,
          p_selections: selections,
          p_customer_company_id: customer_company_id ?? null,
          p_customer_contact_id: customer_contact_id ?? null,
          p_deliver_to_address_unit_id: deliver_to_address_unit_id ?? null,
          p_currency: currency ?? 'EUR',
        });
        if (error) {
          const friendly = error.message?.includes('finance manager')
            ? 'You need the finance-manager role to create purchase orders.'
            : error.message;
          return JSON.stringify({ success: false, error: friendly });
        }
        onChunk?.({ type: 'purchase_order_created', result: data, timestamp: Date.now() });
        return JSON.stringify({ success: true, ...data });
      } catch (e) {
        return JSON.stringify({ success: false, error: e instanceof Error ? e.message : 'commit failed' });
      }
    },
    {
      name: 'create_purchase_order',
      description:
        'Commit a sourcing decision for one demand line: reserves warehouse stock, allocates against inbound POs, and groups supplier picks into draft purchase orders. Shows the user a confirmation card first; a demand line that is already sourced is refused. Requires the finance-manager role. 0 credits.',
      schema: z.object({
        demand_type: z.enum(['order_item', 'quote_item']).describe('What the demand line is.'),
        demand_id: z.string().describe('The order_items.id or quote_items.id being sourced.'),
        selections: z.array(z.object({
          source_type: z.enum(['warehouse', 'inbound_po', 'supplier']),
          product_id: z.string().optional(),
          quantity: z.number().positive(),
          warehouse_item_id: z.string().optional().describe('Required when source_type=warehouse.'),
          supply_order_item_id: z.string().optional().describe('Required when source_type=inbound_po.'),
          supplier_company_id: z.string().optional().describe('Required when source_type=supplier (groups the draft PO).'),
          supplier_contact_id: z.string().optional(),
          unit_cost: z.number().optional().describe('Supplier unit cost (source_type=supplier).'),
          description: z.string().optional(),
        })).min(1).describe('Chosen supply options (from source_product).'),
        customer_company_id: z.string().optional().describe('Customer the demand is for (reserved-to-customer).'),
        customer_contact_id: z.string().optional(),
        deliver_to_address_unit_id: z.string().optional().describe('Deliver-to address (carried on the draft PO).'),
        currency: z.string().optional().describe('Defaults to EUR.'),
        confirm: z.boolean().optional().describe('Set only by the user\'s Approve on the confirmation card.'),
      }),
    },
  );
};

// ───────────────────────────────────────────────────────────────────────────
// 3) send_purchase_order — email the PO to the supplier
// ───────────────────────────────────────────────────────────────────────────
export const createSendPurchaseOrderTool = (
  userId: string,
  workspaceId: string,
  jwt: string | undefined,
  onChunk?: (chunk: any) => void,
) => {
  return tool(
    async ({ order_id, to, message, confirm }) => {
      if (!jwt) return JSON.stringify({ success: false, error: 'Sending a purchase order needs a signed-in user.' });
      try {
        if (confirm !== true) {
          const sb = callerDbClient(jwt, userId, workspaceId);
          const { data: order } = await sb.from('orders')
            .select('id, order_number, total, currency, supplier_company_id, supplier_contact_id')
            .eq('id', order_id).eq('workspace_id', workspaceId).eq('order_type', 'purchase').maybeSingle();
          if (!order) return JSON.stringify({ success: false, error: 'purchase order not found' });
          const onFile = new Set<string>();
          let supplierName = 'the supplier';
          let defaultTo: string | null = null;
          if (order.supplier_contact_id) {
            const { data: c } = await sb.from('crm_contacts').select('name, email')
              .eq('id', order.supplier_contact_id).eq('workspace_id', workspaceId).maybeSingle();
            if (c?.email) { onFile.add(c.email.trim().toLowerCase()); defaultTo = c.email.trim(); }
            if (c?.name) supplierName = c.name;
          }
          if (order.supplier_company_id) {
            const { data: co } = await sb.from('crm_companies').select('name, email')
              .eq('id', order.supplier_company_id).eq('workspace_id', workspaceId).maybeSingle();
            if (co?.email) { onFile.add(co.email.trim().toLowerCase()); defaultTo ??= co.email.trim(); }
            if (co?.name) supplierName = co.name;
          }
          const recipient = (to ?? defaultTo ?? '').trim();
          if (!recipient) return JSON.stringify({ success: false, error: 'No supplier email on file — add one to the supplier contact or company first.' });
          const override = !onFile.has(recipient.toLowerCase());
          const total = `${Number(order.total ?? 0).toFixed(2)} ${order.currency ?? 'EUR'}`;
          onChunk?.({
            type: 'action_confirmation',
            tool: 'send_purchase_order',
            input: { order_id, to: recipient, ...(message ? { message } : {}) },
            title: override ? 'Send this purchase order to an address NOT on file?' : 'Send this purchase order?',
            summary: `Email purchase order ${order.order_number ?? order_id.slice(0, 8)} (${total}) to ${recipient}`
              + (override ? ` — this address is NOT on file for ${supplierName}.` : ` (${supplierName}).`)
              + ' The order is marked placed and the supplier receives it immediately.',
            danger: true,
            toolkit_id: 'sourcing',
            timestamp: Date.now(),
          });
          return JSON.stringify({ success: true, awaiting_confirmation: true, recipient, not_on_file: override, message: 'Awaiting the user\'s approval. Do not retry.' });
        }
        onChunk?.({ type: 'tool_progress', status: 'Sending purchase order to supplier…', timestamp: Date.now() });
        const resp = await fetch(`${SUPABASE_URL}/functions/v1/generate-purchase-sheet-pdf`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            apikey: SUPABASE_ANON_KEY,
            Authorization: `Bearer ${jwt}`,
          },
          body: JSON.stringify({ order_id, send: true, to, message }),
        });
        const text = await resp.text();
        let data: any = null;
        try { data = JSON.parse(text); } catch { data = text; }
        if (!resp.ok || !data?.success) {
          return JSON.stringify({ success: false, error: data?.error || `send failed (${resp.status})` });
        }
        onChunk?.({
          type: 'purchase_order_sent',
          order_id,
          order_number: data.order_number,
          recipient: data.recipient,
          pdf_url: data.pdf_url,
          timestamp: Date.now(),
        });
        return JSON.stringify({ success: true, order_number: data.order_number, recipient: data.recipient, pdf_url: data.pdf_url });
      } catch (e) {
        return JSON.stringify({ success: false, error: e instanceof Error ? e.message : 'send failed' });
      }
    },
    {
      name: 'send_purchase_order',
      description:
        'Render a purchase order as a PDF and email it to the supplier, then mark the order placed. The supplier email is resolved from the order\'s own supplier contact/company; the user approves a card naming the recipient and total before anything is sent. 0 credits.',
      schema: z.object({
        order_id: z.string().describe('The purchase order (orders.id with order_type=purchase) to send.'),
        to: z.string().optional().describe('Override recipient email — the card warns when it is not on file for the supplier.'),
        message: z.string().optional().describe('Optional note to include in the email.'),
        confirm: z.boolean().optional().describe('Set only by the user\'s Approve on the confirmation card.'),
      }),
    },
  );
};
