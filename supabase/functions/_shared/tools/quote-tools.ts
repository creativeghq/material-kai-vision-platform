/** Quote Tools — agent-chat surface for the Quotes module. */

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


import { serviceClient as svcClient } from '../supabase-client.ts';
import { moduleGate } from './module-gate.ts';
import { round2 } from '../money.ts';
import { foldForSearch, escapeLike } from '../searchFold.ts';
import { findExistingParty, normalizeEmail } from '../crm-party.ts';
import { attachPartyNames } from './record-labels.ts';

// One line item as the model supplies it. Either `product_id` (catalog, auto-priced),
// `configuration_id` (a saved configuration — priced WITH its options), or `name` + `unit_price`
// (custom). `unit_price` on a catalog line overrides pricing.
const itemSchema = z.object({
  product_id: z.string().uuid().optional().describe('Catalog product UUID. When set and no unit_price is given, the seller price is resolved automatically from the workspace pricing rules.'),
  configuration_id: z.string().uuid().optional().describe('Saved product configuration UUID (a product plus its chosen options, from the configurator). The line is priced from the configuration — base price PLUS the option deltas — and linked back to it. Use this instead of product_id whenever the customer picked options; passing the bare product_id quotes the base price and silently drops what they chose.'),
  name: z.string().optional().describe('The line name EXACTLY as the user wrote it (e.g. "Ceramica Euro Country Nut 120*30"). Required when product_id is not set. On a catalog line it is printed verbatim AND read for the colour and size when `variant` does not state them.'),
  description: z.string().optional().describe('Custom product description.'),
  sku: z.string().optional().describe('Custom SKU / code.'),
  unit: z.string().optional().describe("Unit of measure for a custom item, e.g. 'sqm', 'pcs', 'm'. Defaults to 'pcs'."),
  variant: z.record(z.string()).optional().describe('For a catalog product: which variant this line is, as axis → value, e.g. {"piece_type": "Step"} or {"piece_type": "Skirting", "color": "grey"}. A special piece (skirting, step, trim, mosaic) MUST name its piece_type, because it is sold in its own unit (often per piece) and priced on its own, never as the field tile per m2. Only values the product offers are accepted; an invalid one returns the valid options. Colour and size are REQUIRED when the product offers more than one: state them here or in `name`, and if the user did not say, ask them.'),
  quantity: z.number().positive().describe('Quantity in the line\'s unit of sale (e.g. 75 for 75 sqm of field tiles, 12 for 12 step pieces).'),
  unit_price: z.number().nonnegative().optional().describe('Unit price: ex-VAT, or the final VAT-included price when prices_include_vat is true. Required for custom items; on a catalog line it overrides the auto-resolved price.'),
  discounted_price: z.number().nonnegative().optional().describe('Optional per-line discounted unit price; wins over unit_price for the line total.'),
  image_url: z.string().optional().describe('Optional image URL for a custom item (ignored for catalog items, which use the product image).'),
  room: z.string().optional().describe('FF&E: room / area this item belongs to.'),
  dimensions: z.string().optional().describe('FF&E: dimensions, e.g. "120×60×45".'),
  installation_requirements: z.string().optional().describe('FF&E: installation notes shown in the Specifications section.'),
  delivery_date: z.string().optional().describe('FF&E: delivery date (YYYY-MM-DD).'),
});

// `z` is imported dynamically for its RUNTIME value, so it is not in scope as a type namespace.
// The schema's inferred output is reachable through the _output brand instead.
type QuoteItemInput = (typeof itemSchema)['_output'];

interface ResolvedLine {
  payload: Record<string, unknown>;
  /**
   * NULL for a call-for-price line — a product whose price the catalog does not carry. Every
   * consumer already coalesced it (`?? 0`, "call-for-price lines contribute 0 to the total");
   * only this declaration claimed otherwise. Widening it changes no behaviour, it stops the
   * type from asserting a number exists where the domain says one may not.
   */
  line_total: number | null;
  label: string;
  /** Procurement cost the resolver returned, written to `quote_item_costs` after the insert. */
  cost_snapshot: number | null;
  unit: string | null;
  note: string | null;
}

interface LineVariant {
  ok: boolean;
  complete: boolean;
  missing: Array<{ label: string; options: string[] }>;
  attributes: Record<string, string>;
  variant_key: string | null;
  selected_size: string | null;
  selected_color: string | null;
  errors: Array<{ label: string; value: string; options: string[] }>;
  ignored: Array<{ axis: string; value: string }>;
  offered: Record<string, { label: string; options: string[] }>;
}

/**
 * Resolve one input line into a quote_items insert payload + its line total.
 * Returns { error } when the line can't be priced (mirrors the PDF's rejection of
 * NULL-priced items — fail loudly rather than persist an unpriced quote).
 */
async function resolveLine(
  sb: ReturnType<typeof svcClient>,
  workspaceId: string,
  quoteId: string,
  item: QuoteItemInput,
  customerCompanyId: string | null,
  customerContactId: string | null,
): Promise<ResolvedLine | { error: string }> {
  let label = item.name || item.product_id || 'item';
  let unitPrice = item.unit_price ?? null;
  let retailPrice: number | null = null;
  let costSnapshot: number | null = null;
  let unpriced = false;
  // Evidence of WHICH rung priced the line. quote_items has carried this column all along;
  // the agent path was writing lines without it, so a break that fired left no trace and
  // `finance.quantity_breaks_never_fire` would have reported the feature dead on a workspace
  // whose quotes all came from the agent.
  let priceSource: string | null = null;
  let productUnit: string | null = null;
  let variant: LineVariant | null = null;
  let note: string | null = null;
  if (item.product_id) {
    const { data: prod, error: prodErr } = await sb.from('products').select('name')
      .eq('id', item.product_id).eq('workspace_id', workspaceId).maybeSingle();
    if (prodErr) return { error: `Could not read product ${item.product_id}: ${prodErr.message}` };
    if (!prod) return { error: `Product ${item.product_id} is not in this workspace's catalogue.` };
    // The variant is checked against what the product offers (the quote picker's options), in SQL.
    const { data: v, error: vErr } = await sb.rpc('resolve_line_variant', {
      p_product_id: item.product_id, p_attrs: item.variant ?? {}, p_text: item.name ?? null,
    });
    if (vErr) return { error: `Could not read the variants of product ${item.product_id}: ${vErr.message}` };
    variant = v as LineVariant;
    const name = (prod as { name?: string } | null)?.name ?? label;
    if (!variant.ok) {
      const bad = variant.errors.map((e) => `${e.label} "${e.value}" is not offered (options: ${e.options.join(', ')})`).join('; ');
      return { error: `${name}: ${bad}. Pick one of the listed values, or leave that axis out.` };
    }
    if (!variant.complete) {
      const need = variant.missing.map((m) => `${m.label.toLowerCase()} (options: ${m.options.join(', ')})`).join('; ');
      return { error: `${item.name || name}: choose the ${need}. Ask the user which one; never pick it for them.` };
    }
    const parts = Object.values(variant.attributes);
    label = parts.length ? `${name} — ${parts.join(' · ')}` : name;
    const pieces = variant.offered.piece_type?.options ?? [];
    if (!variant.attributes.piece_type && pieces.some((p) => p.toLowerCase() !== 'field')) {
      note = `${name} also comes as ${pieces.filter((p) => p.toLowerCase() !== 'field').join(', ')}; this line was quoted as the main (Field) piece.`;
    }
    if (variant.ignored.length) {
      note = [note, `Ignored (not a choice on ${name}): ${variant.ignored.map((i) => `${i.axis}=${i.value}`).join(', ')}.`].filter(Boolean).join(' ');
    }
    // The unit of sale from SQL `product_sale_unit` (#580), the same read `QuotesService.addItem`
    // makes, so an agent-created line prices identically to a hand-typed one (#332 step 1c).
    try {
      const { data: sale } = await sb.rpc('product_sale_unit', {
        p_product_id: item.product_id, p_variant_key: variant.variant_key, p_workspace_id: workspaceId,
      });
      productUnit = (sale as { unit?: string | null } | null)?.unit ?? null;
    } catch { /* non-fatal — no unit simply means no break can match */ }
    if (!productUnit && variant.attributes.piece_type) {
      note = [note, `The unit of sale for ${variant.attributes.piece_type} is not stated for ${name}; the line has no unit and no price until it is.`].filter(Boolean).join(' ');
    }
  }

  // Catalog line without an explicit price → resolve the seller price the same way
  // QuotesService.addItem does (audience 'seller' folds in customer discounts).
  if (item.product_id && unitPrice == null) {
    // Together or not at all: `get_product_price_break` does
    // `coalesce(convert_to_base_unit(product, qty, unit), qty)`, so a quantity sent without its
    // unit is read as already being in base units and can match the wrong threshold — "5 pallets"
    // firing at 5 pieces is exactly what the UoM ladder exists to prevent.
    const breakArgs = productUnit && item.quantity > 0
      ? { p_quantity: item.quantity, p_unit: productUnit }
      : {};
    const { data: priced } = await sb.rpc('get_product_price_for_workspace', {
      p_workspace_id: workspaceId,
      p_product_id: item.product_id,
      p_company_id: customerCompanyId,
      p_contact_id: customerContactId,
      p_audience: 'seller',
      p_variant_key: variant?.variant_key ?? null,
      ...breakArgs,
    });
    const p = (priced || {}) as Record<string, unknown>;
    unitPrice = p.suggested_sell != null ? Number(p.suggested_sell) : null;
    retailPrice = p.retail != null ? Number(p.retail) : null;
    costSnapshot = p.cost_basis != null ? Number(p.cost_basis) : null;
    unpriced = p.unpriced === true;
    priceSource = (p.discount_source as string | null) ?? null;
  }

  // A catalog product the resolver can't price becomes a "call for price"
  // line (NULL price, excluded from totals, RFQ-able) rather than a hard error.
  const callForPrice = item.product_id != null && (unitPrice == null || Number.isNaN(unitPrice)) && (unpriced || item.unit_price == null);

  if (!callForPrice && (unitPrice == null || Number.isNaN(unitPrice))) {
    return {
      error: item.product_id
        ? `Could not resolve a price for product ${item.product_id}. Provide a unit_price for it.`
        : `Custom item "${label}" needs a unit_price.`,
    };
  }
  if (!item.product_id && !item.name) {
    return { error: 'Each custom line needs a name.' };
  }

  const effective = item.discounted_price != null ? item.discounted_price : unitPrice;
  const lineTotal = callForPrice ? null : round2((effective as number) * item.quantity);

  const payload: Record<string, unknown> = {
    quote_id: quoteId,
    quantity: item.quantity,
    unit_price: callForPrice ? null : round2(unitPrice as number),
    discounted_price: item.discounted_price != null ? round2(item.discounted_price) : null,
    // `line_total` is a generated column — SQL derives it from the prices above and the quantity.
    // `lineTotal` below is only what this tool REPORTS back to the model (#358 PQ-6).
    pricing_status: callForPrice ? 'call_for_price' : 'priced',
    added_from: 'agent',
    room: item.room ?? null,
    dimensions: item.dimensions ?? null,
    installation_requirements: item.installation_requirements ?? null,
    delivery_date: item.delivery_date ?? null,
  };
  if (item.product_id) {
    payload.product_id = item.product_id;
    if (item.name?.trim()) payload.custom_product_name = item.name.trim();
    if (productUnit) payload.custom_unit = productUnit;
    payload.selected_attributes = variant?.attributes ?? {};
    payload.selected_size = variant?.selected_size ?? null;
    payload.selected_color = variant?.selected_color ?? null;
    if (retailPrice != null) payload.retail_price = retailPrice;
    if (priceSource) payload.price_source = priceSource;
  } else {
    payload.custom_product_name = item.name;
    payload.custom_product_description = item.description ?? null;
    payload.custom_sku = item.sku ?? null;
    payload.custom_unit = item.unit || 'pcs';
    if (item.image_url) payload.custom_image_url = item.image_url;
  }
  return {
    payload, line_total: lineTotal, label, cost_snapshot: costSnapshot,
    unit: (payload.custom_unit as string | undefined) ?? null, note,
  };
}

/** create_quote */
export const createCreateQuoteTool = (
  userId: string,
  workspaceId: string,
  userJwt: string | undefined,
  onChunk?: (chunk: any) => void,
) => {
  return tool(
    async (input: {
      name?: string;
      items: QuoteItemInput[];
      customer_company_id?: string;
      customer_contact_id?: string;
      notes?: string;
      vat_rate?: number;
      paid_upfront?: boolean;
      part_payment_pct?: number;
      pay_bank_transfer?: boolean;
      pay_online?: boolean;
      prices_include_vat?: boolean;
      generate_pdf?: boolean;
    }) => {
      // `quotes` is a paid addon (public.modules: is_addon, price_tier 'pro'). Every one of these
      // four tools reached the quotes tables without asking — the page is behind an
      // EntitlementGuard and the agent went around it, which is invariant #395's whole subject.
      const denied = await moduleGate(workspaceId, 'quotes');
      if (denied) return denied;
      const sb = svcClient();
      try {
        if (!workspaceId) {
          return JSON.stringify({ success: false, error: 'No active workspace for this user.' });
        }
        const items = input.items || [];
        if (items.length === 0) {
          return JSON.stringify({ success: false, error: 'A quote needs at least one line item.' });
        }
        if (input.customer_company_id && input.customer_contact_id) {
          return JSON.stringify({ success: false, error: 'Set only one customer — a company OR a contact, not both.' });
        }
        // Refuse a configured line that also carries a price or a product, rather than silently
        // preferring one. A configuration IS the product plus its options, and its price comes from
        // the derivation — so a `unit_price` next to it is a number that would have been dropped,
        // and dropping the wrong one of those two is how a customer gets quoted the base and
        // invoiced the upgrade.
        for (const it of items as QuoteItemInput[]) {
          if (!it.configuration_id) continue;
          if (it.unit_price != null || it.discounted_price != null) {
            return JSON.stringify({
              success: false,
              error: 'A configured line is priced from its configuration — remove unit_price / discounted_price, or drop configuration_id and quote it as a custom line.',
            });
          }
          if (it.product_id) {
            return JSON.stringify({
              success: false,
              error: 'Pass configuration_id OR product_id, not both — the configuration already names its product.',
            });
          }
        }
        const vatRate = input.vat_rate ?? 24;
        let pricesInclVat = input.prices_include_vat;
        if (pricesInclVat == null) {
          const { data: fsRow } = await sb.from('finance_settings').select('quote_prices_include_vat')
            .eq('workspace_id', workspaceId).maybeSingle();
          pricesInclVat = (fsRow as { quote_prices_include_vat?: boolean } | null)?.quote_prices_include_vat === true;
        }
        const generatePdf = input.generate_pdf !== false; // default true
        if (generatePdf && !userJwt) {
          return JSON.stringify({ success: false, error: 'Rendering the quote PDF needs a signed-in user session. Retry with generate_pdf: false to save the quote without one.' });
        }
        const customerCompanyId = input.customer_company_id ?? null;
        const customerContactId = input.customer_contact_id ?? null;

        // Verify any customer reference belongs to THIS workspace before linking it —
        // a body-supplied id must not create a cross-tenant linkage (CLAUDE.md invariant 1).
        if (customerCompanyId) {
          const { data: co } = await sb.from('crm_companies').select('id')
            .eq('id', customerCompanyId).eq('workspace_id', workspaceId).maybeSingle();
          if (!co) return JSON.stringify({ success: false, error: 'Customer company not found in this workspace.' });
        }
        if (customerContactId) {
          const { data: ct } = await sb.from('crm_contacts').select('id')
            .eq('id', customerContactId).eq('workspace_id', workspaceId).maybeSingle();
          if (!ct) return JSON.stringify({ success: false, error: 'Customer contact not found in this workspace.' });
        }

        onChunk?.({ type: 'tool_progress', status: 'Creating quote…', timestamp: Date.now() });

        // 1) Insert the draft quote. Trust/identity fields are server-set.
        const { data: quote, error: quoteErr } = await sb
          .from('quotes')
          .insert({
            user_id: userId,
            workspace_id: workspaceId,
            name: input.name || 'New Quote',
            notes: input.notes ?? null,
            status: 'draft',
            customer_company_id: customerCompanyId,
            customer_contact_id: customerContactId,
            vat_rate: vatRate,
            show_prices_incl_vat: pricesInclVat,
            paid_upfront: Boolean(input.paid_upfront),
            deposit_pct: input.part_payment_pct ?? null,
            pay_bank_transfer: input.pay_bank_transfer ?? null,
            pay_providers: input.pay_online === false ? [] : null,
            currency: 'EUR',
          })
          .select('id')
          .single();
        if (quoteErr || !quote) {
          return JSON.stringify({ success: false, error: `Failed to create quote: ${quoteErr?.message || 'unknown error'}` });
        }
        const quoteId = (quote as any).id as string;

        // 2) Resolve + insert line items. On any pricing failure, roll back the quote
        //    so we never leave a half-built empty quote lying around.
        const rollback = async () => { await sb.from('quotes').delete().eq('id', quoteId); };
        const payloads: Record<string, unknown>[] = [];
        // Parallel to `payloads`: the cost basis for each line, written to `quote_item_costs`
        // after the insert. It is NOT a column on quote_items any more — that row is readable by
        // the customer and RLS cannot withhold a column (#358 PQ-2).
        const costBases: Array<number | null> = [];
        // Compact per-line summary for the canvas card's line-items accordion
        // (the branded PDF already shows full detail; this surfaces it as data too).
        const lineSummaries: Array<{ label: string; line_total: number; pricing_status?: string; room?: string | null; quantity?: number; unit?: string | null }> = [];
        const lineNotes: string[] = [];
        let subtotal = 0;
        // A configured line is NOT resolved here. `add_configuration_to_quote` reads the chosen
        // options, checks the option rules, prices through the same derivation and inserts the row
        // in ONE statement — so the price is frozen in the same breath it is read. Pricing it here
        // would be a second path to a configured price, and the quantity this tool must get right
        // is exactly the one the platform has already been burned by.
        const configuredItems = items.filter((i: QuoteItemInput) => i.configuration_id);
        for (const it of items) {
          if (it.configuration_id) continue;
          const resolved = await resolveLine(sb, workspaceId, quoteId, it, customerCompanyId, customerContactId);
          if ('error' in resolved) {
            await rollback();
            return JSON.stringify({ success: false, error: resolved.error });
          }
          payloads.push(pricesInclVat && (resolved.payload as any).unit_price != null
            ? { ...resolved.payload, gross_unit_price: (resolved.payload as any).unit_price }
            : resolved.payload);
          costBases.push(resolved.cost_snapshot);
          lineSummaries.push({
            label: resolved.label,
            line_total: resolved.line_total ?? 0,
            pricing_status: (resolved.payload as any).pricing_status,
            room: ((resolved.payload as any).room ?? null) as string | null,
            quantity: it.quantity,
            unit: resolved.unit,
          });
          if (resolved.note) lineNotes.push(resolved.note);
          subtotal += resolved.line_total ?? 0; // call-for-price lines contribute 0 to the total
        }
        if (payloads.length > 0) {
          const { data: inserted, error: itemsErr } = await sb.from('quote_items').insert(payloads).select('id, pricing_status');
          if (itemsErr) {
            await rollback();
            return JSON.stringify({ success: false, error: `Failed to add items: ${itemsErr.message}` });
          }
          // The database leaves a line unpriced rather than store it below our cost.
          (inserted ?? []).forEach((row: { pricing_status: string }, i: number) => {
            if (payloads[i].pricing_status !== 'priced' || row.pricing_status === 'priced') return;
            subtotal -= lineSummaries[i].line_total;
            lineSummaries[i].line_total = 0;
            lineSummaries[i].pricing_status = row.pricing_status;
            lineNotes.push(`${lineSummaries[i].label} was left without a price: the price given is below what we pay. Ask for a higher one.`);
          });
          const costRows = (inserted ?? [])
            .map((row: { id: string }, i: number) => ({
              quote_item_id: row.id,
              quote_id: quoteId,
              workspace_id: workspaceId,
              cost_snapshot: costBases[i],
              cost_snapshot_currency: 'EUR',
              cost_snapshot_at: new Date().toISOString(),
              cost_snapshot_source: 'price_resolver',
            }))
            .filter((r) => r.cost_snapshot != null);
          if (costRows.length > 0) {
            // Additive: a quote that priced correctly is not rolled back because the margin
            // record did not land. It is logged, not swallowed.
            const { error: costErr } = await sb.from('quote_item_costs').insert(costRows);
            if (costErr) console.error('[quote-tools] quote_item_costs insert failed:', costErr.message);
          }
        }

        // Configured lines, each inserted and priced by the RPC. It also enforces the option rules
        // (`excludes` / `requires`) and refuses a configuration from a different workspace than the
        // quote — both raise, and both messages are worth showing: "this combination is not
        // available: Oak cannot be combined with Brass" is the answer the customer needs, not a
        // generic failure.
        let configuredCount = 0;
        for (const it of configuredItems) {
          const { data: added, error: cfgErr } = await sb.rpc('add_configuration_to_quote', {
            p_quote_id: quoteId,
            p_configuration_id: it.configuration_id,
            p_quantity: Math.max(1, Math.round(it.quantity ?? 1)),
          });
          if (cfgErr || !added) {
            await rollback();
            return JSON.stringify({
              success: false,
              error: cfgErr?.message || 'Could not add the configured product to the quote.',
            });
          }
          const r = added as {
            unit_price: number | null;
            line_total: number | null;
            pricing_status: string;
            options: Record<string, string>;
          };
          configuredCount += 1;
          const optionLabel = Object.entries(r.options ?? {}).map(([k, v]) => `${k}: ${v}`).join(' · ');
          lineSummaries.push({
            label: [it.name || 'Configured product', optionLabel].filter(Boolean).join(' — '),
            line_total: r.line_total ?? 0,
            pricing_status: r.pricing_status,
            room: it.room ?? null,
          });
          // An unpriced configuration contributes 0, exactly as a call-for-price catalog line does.
          subtotal += r.line_total ?? 0;
        }

        // Every count from here on is BOTH kinds of line — a quote that says "1 item"
        // while the PDF shows two is the same class of lie as a wrong total.
        const lineCount = payloads.length + configuredCount;

        // 3) Totals — replicate QuotePDFService.saveItemPrices (cash discount → VAT).
        // One SQL source for the paid-upfront discount (#347 phase 1.1b). This used to be a
        // hand-copy of the same query in `financeService.getActiveCashDiscountPct` — the agent
        // and the UI asking the same question in two places, waiting to disagree.
        let cashPct = 0;
        if (input.paid_upfront) {
          const { data: pct } = await sb.rpc('get_workspace_cash_discount_pct', {
            p_workspace_id: workspaceId,
          });
          cashPct = Number(pct) || 0;
        }
        let netAfterCash = subtotal * (1 - cashPct / 100);
        let vatAmount = netAfterCash * (vatRate / 100);
        let grandTotal = netAfterCash + vatAmount;
        if (pricesInclVat) {
          const { data: tot } = await sb.rpc('get_quote_totals', { p_quote_ids: [quoteId] });
          const t = (tot as Array<{ subtotal: number; vat_amount: number; grand_total: number }> | null)?.[0];
          if (t) {
            subtotal = Number(t.subtotal);
            vatAmount = Number(t.vat_amount);
            grandTotal = Number(t.grand_total);
            netAfterCash = subtotal;
          }
        }
        await sb.from('quotes').update({
          subtotal: round2(subtotal),
          vat_rate: vatRate,
          vat_amount: round2(vatAmount),
          grand_total: round2(grandTotal),
          cash_discount_pct: cashPct,
          total_items: lineCount,
          updated_at: new Date().toISOString(),
        }).eq('id', quoteId);

        // 4) Generate the branded PDF via the shared edge fn (user JWT → membership check passes).
        let pdfUrl: string | null = null;
        let quoteNumber: string | null = null;
        if (generatePdf) {
          onChunk?.({ type: 'tool_progress', status: 'Rendering the quote PDF…', timestamp: Date.now() });
          const { data: pdfRes, error: pdfErr } = await sb.functions.invoke('generate-quote-pdf', {
            body: { quote_id: quoteId },
            headers: { Authorization: `Bearer ${userJwt}` },
          });
          if (pdfErr || !pdfRes?.success) {
            // Quote + items are saved; only the PDF failed. Surface it but don't roll back.
            onChunk?.({
              type: 'quote_created',
              quote_id: quoteId,
              name: input.name || 'New Quote',
              currency: 'EUR',
              subtotal: round2(subtotal),
              cash_discount_pct: cashPct,
              vat_rate: vatRate,
              vat_amount: round2(vatAmount),
              grand_total: round2(grandTotal),
              item_count: lineCount,
              items: lineSummaries,
              pdf_url: null,
              pdf_error: pdfErr?.message || pdfRes?.error || 'PDF generation failed',
            });
            return JSON.stringify({
              success: true,
              quote_id: quoteId,
              grand_total: round2(grandTotal),
              warning: `Quote saved but PDF generation failed: ${pdfErr?.message || pdfRes?.error || 'unknown'}. It can be regenerated from the Quotes page.`,
            });
          }
          pdfUrl = pdfRes.pdf_url ?? null;
          quoteNumber = pdfRes.quote_number ?? null;
        }

        // 5) Open it on the canvas.
        onChunk?.({
          type: 'quote_created',
          quote_id: quoteId,
          quote_number: quoteNumber,
          name: input.name || 'New Quote',
          currency: 'EUR',
          subtotal: round2(subtotal),
          cash_discount_pct: cashPct,
          vat_rate: vatRate,
          vat_amount: round2(vatAmount),
          grand_total: round2(grandTotal),
          item_count: lineCount,
          items: lineSummaries,
          pdf_url: pdfUrl,
        });

        return JSON.stringify({
          success: true,
          quote_id: quoteId,
          quote_number: quoteNumber,
          item_count: lineCount,
          subtotal: round2(subtotal),
          vat_rate: vatRate,
          grand_total: round2(grandTotal),
          currency: 'EUR',
          pdf_generated: Boolean(pdfUrl),
          lines: lineSummaries.map((l) => ({ label: l.label, quantity: l.quantity ?? null, unit: l.unit ?? null, line_total: l.line_total, pricing_status: l.pricing_status })),
          ...(lineNotes.length ? { notes: lineNotes } : {}),
          message: `Created quote${quoteNumber ? ` ${quoteNumber}` : ''} with ${countOf(lineCount, 'item')}, total €${round2(grandTotal).toFixed(2)}. You can review it beside this chat or any time under Quotes.`,
        });
      } catch (e) {
        return JSON.stringify({ success: false, error: e instanceof Error ? e.message : String(e) });
      }
    },
    {
      name: 'create_quote',
      description:
        'Create a real, editable quote from a list of products and generate its branded PDF, then open it on the canvas. ' +
        'Use for "make/create/build a quote" requests. Each item is either a catalog product (pass product_id — the seller ' +
        'price is resolved automatically; for a special piece such as a step or skirting add variant:{piece_type:"Step"}, ' +
        'since it is sold and priced in its own unit), a CONFIGURED product (pass configuration_id — priced with the chosen options ' +
        'and linked to them; use this whenever the customer picked options, because a bare product_id quotes the base ' +
        'price and drops what they chose), or a custom item (pass name + unit_price + unit, e.g. 75 sqm at €34/sqm → ' +
        '{name:"Tagina", unit:"sqm", quantity:75, unit_price:34}). Optionally link a CRM customer (company OR contact). ' +
        'ASK the user whether the prices are FINAL (VAT included) or NET (VAT added on top) unless they already said — never guess; pass prices_include_vat accordingly. ' +
        'The quote is saved to the Quotes module and can be refined there. Returns the quote id, totals, and PDF.',
      schema: z.object({
        name: z.string().optional().describe('Quote title, e.g. "Tagina & Keros — Living room".'),
        items: z.array(itemSchema).min(1).describe('The line items. At least one.'),
        customer_company_id: z.string().uuid().optional().describe('CRM company UUID (B2B customer). Mutually exclusive with customer_contact_id.'),
        customer_contact_id: z.string().uuid().optional().describe('CRM contact UUID (B2C customer). Mutually exclusive with customer_company_id.'),
        notes: z.string().optional().describe('Free-text notes shown on the quote.'),
        vat_rate: z.number().optional().describe('VAT percentage. Defaults to 24.'),
        paid_upfront: z.boolean().optional().describe('When true, applies the workspace cash-payment discount before VAT.'),
        part_payment_pct: z.number().gt(0).lt(100).optional().describe('Allow part payment: the smallest first payment as a percentage of the total. Omit for full payment only.'),
        pay_bank_transfer: z.boolean().optional().describe('Show (true) or hide (false) the bank account on the customer page. Omit for the workspace default.'),
        pay_online: z.boolean().optional().describe('false hides card and online payment on the customer page. Omit for the workspace default.'),
        prices_include_vat: z.boolean().optional().describe('true = every unit_price is the FINAL price with VAT inside (VAT is carved out, total = sum of lines); false = prices are net and VAT is added on top. Omit only when the user has not said — the workspace default then applies, so ask first.'),
        generate_pdf: z.boolean().optional().describe('Generate the PDF immediately (default true).'),
      }),
    },
  );
};

/** generate_quote_pdf — (re)generate the PDF for an existing quote the user owns. */
export const createGenerateQuotePdfTool = (
  userId: string,
  workspaceId: string,
  userJwt: string | undefined,
  onChunk?: (chunk: any) => void,
) => {
  return tool(
    async (input: { quote_id: string; regenerate?: boolean }) => {
      const denied = await moduleGate(workspaceId, 'quotes');
      if (denied) return denied;
      if (!userJwt) return JSON.stringify({ success: false, error: 'Generating a quote PDF needs a signed-in user session.' });
      const sb = svcClient();
      try {
        // Ownership: the quote must be in the caller's workspace (defence in depth on
        // top of generate-quote-pdf's own membership check).
        const { data: q } = await sb
          .from('quotes')
          .select('id, name, workspace_id, grand_total, currency')
          .eq('id', input.quote_id)
          .maybeSingle();
        if (!q || (q as any).workspace_id !== workspaceId) {
          return JSON.stringify({ success: false, error: 'Quote not found.' }); // 404-style, no enumeration
        }
        onChunk?.({ type: 'tool_progress', status: 'Rendering the quote PDF…', timestamp: Date.now() });
        const { data: pdfRes, error: pdfErr } = await sb.functions.invoke('generate-quote-pdf', {
          body: { quote_id: input.quote_id, regenerate: input.regenerate === true },
          headers: { Authorization: `Bearer ${userJwt}` },
        });
        if (pdfErr || !pdfRes?.success) {
          return JSON.stringify({ success: false, error: pdfErr?.message || pdfRes?.error || 'PDF generation failed' });
        }
        onChunk?.({
          type: 'quote_created',
          quote_id: input.quote_id,
          quote_number: pdfRes.quote_number ?? null,
          name: (q as any).name || 'Quote',
          currency: (q as any).currency || 'EUR',
          grand_total: (q as any).grand_total ?? null,
          pdf_url: pdfRes.pdf_url ?? null,
        });
        return JSON.stringify({ success: true, quote_id: input.quote_id, quote_number: pdfRes.quote_number ?? null, pdf_generated: true });
      } catch (e) {
        return JSON.stringify({ success: false, error: e instanceof Error ? e.message : String(e) });
      }
    },
    {
      name: 'generate_quote_pdf',
      description: 'Generate (or regenerate) the branded PDF for an existing quote by id and open it on the canvas. Use after editing a quote or when the user asks to see/re-render a quote PDF.',
      schema: z.object({
        quote_id: z.string().uuid().describe('The quote id.'),
        regenerate: z.boolean().optional().describe('Force a fresh render even if a PDF already exists.'),
      }),
    },
  );
};

/** One quote with its lines, and the order and invoices it already became. */
async function readQuote(sb: any, workspaceId: string, ref: string, onChunk?: (chunk: any) => void) {
  const isId = /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(ref);
  const { data: quote, error } = await sb.from('quotes')
    .select('id, name, status, quote_number, currency, created_at, expires_at, accepted_at, customer_company_id, customer_contact_id')
    .eq('workspace_id', workspaceId).eq(isId ? 'id' : 'quote_number', ref).maybeSingle();
  if (error) return { success: false, error: error.message };
  if (!quote) return { success: false, error: `No quote ${ref} in this workspace.` };
  const [lines, totals, orders, invoices] = await Promise.all([
    sb.from('quote_items')
      .select('id, product_id, custom_product_name, custom_product_description, custom_unit, selected_size, selected_color, quantity, unit_price, discounted_price, line_total, pricing_status, products(name)')
      .eq('quote_id', quote.id).order('added_at', { ascending: true }),
    sb.rpc('get_quote_totals', { p_quote_ids: [quote.id] }),
    sb.from('orders').select('id, order_number, status, total').eq('workspace_id', workspaceId).eq('source_quote_id', quote.id),
    sb.from('invoices').select('id, display_number, status, total').eq('workspace_id', workspaceId).eq('quote_id', quote.id),
  ]);
  const failed = lines.error ?? totals.error ?? orders.error ?? invoices.error;
  if (failed) return { success: false, error: failed.message };
  const [named] = await attachPartyNames(sb, [quote], [
    { idField: 'customer_company_id', nameField: 'customer' },
    { idField: 'customer_contact_id', nameField: 'customer', table: 'crm_contacts' },
  ]);
  const t = totals.data?.[0];
  onChunk?.({
    type: 'quotes_list',
    quotes: [{ quote_id: quote.id, name: quote.name, status: quote.status, quote_number: quote.quote_number, currency: quote.currency || 'EUR', grand_total: t?.grand_total ?? null, item_count: lines.data?.length ?? 0, created_at: quote.created_at }],
  });
  return {
    success: true, quote: named, totals: t ?? null,
    lines: ((lines.data ?? []) as any[]).map(({ products, id, ...l }, i) => ({
      line: i + 1, quote_item_id: id, in_catalogue: !!l.product_id, ...l, custom_product_name: undefined, name: l.custom_product_name ?? products?.name ?? null,
    })),
    orders: orders.data ?? [], invoices: invoices.data ?? [],
    note: orders.data?.length ? 'This quote already has the order listed here: never create another one from it.' : undefined,
  };
}

/** list_my_quotes — the user's recent quotes, or one of them in full. */
export const createListMyQuotesTool = (
  userId: string,
  workspaceId: string,
  onChunk?: (chunk: any) => void,
  jwt?: string,
) => {
  return tool(
    async (input: { limit?: number; status?: string; quote?: string }) => {
      const denied = await moduleGate(workspaceId, 'quotes');
      if (denied) return denied;
      if (!jwt) return JSON.stringify({ success: false, error: 'Listing quotes needs a signed-in user session.' });
      const sb = callerDbClient(jwt, userId, workspaceId);
      if (input.quote?.trim()) return JSON.stringify(await readQuote(sb, workspaceId, input.quote.trim(), onChunk));
      try {
        let q = sb
          .from('quotes')
          .select('id, name, status, quote_number, currency, total_items, created_at')
          .eq('workspace_id', workspaceId)
          .order('created_at', { ascending: false })
          .limit(Math.min(input.limit ?? 10, 50));
        if (input.status) q = q.eq('status', input.status);
        const { data, error } = await q;
        if (error) return JSON.stringify({ success: false, error: error.message });
        const ids = (data || []).map((r: any) => r.id as string);
        const [totals, billing, econ] = ids.length
          ? await Promise.all([
            sb.rpc('get_quote_totals', { p_quote_ids: ids }),
            sb.rpc('get_quote_billing_progress', { p_quote_ids: ids }),
            sb.rpc('get_quote_economics', { p_quote_ids: ids }),
          ])
          : [{ data: [], error: null }, { data: [], error: null }, { data: [], error: null }];
        if (totals.error || billing.error) return JSON.stringify({ success: false, error: (totals.error ?? billing.error)!.message });
        const pipeline = await sb.rpc('get_quote_pipeline_summary', { p_workspace_id: workspaceId });
        const totalsById = new Map(((totals.data ?? []) as any[]).map((t) => [t.quote_id, t]));
        const billingById = new Map(((billing.data ?? []) as any[]).map((b) => [b.quote_id, b]));
        const econById = new Map(((econ.data ?? []) as any[]).map((e) => [e.quote_id, e]));
        const quotes = (data || []).map((r: any) => {
          const t = totalsById.get(r.id);
          const b = billingById.get(r.id);
          const e = econById.get(r.id);
          return {
            quote_id: r.id,
            name: r.name,
            status: r.status,
            quote_number: r.quote_number,
            currency: r.currency || 'EUR',
            subtotal: t?.subtotal ?? null,
            discount: t?.discount ?? null,
            vat_amount: t?.vat_amount ?? null,
            grand_total: t?.grand_total ?? null,
            billed_pct: b?.billed_pct ?? null,
            remaining_pct: b?.remaining_pct ?? null,
            net_revenue: e?.revenue_net ?? null,
            cost: e?.cost ?? null,
            gross_profit: e?.gross_profit ?? null,
            margin_pct: e?.margin_pct ?? null,
            uncosted_revenue: e?.uncosted_revenue ?? null,
            cost_status: e ? e.cost_status : (econ.error ? 'unknown' : 'not_permitted'),
            invoice_count: b?.invoice_count ?? 0,
            item_count: r.total_items,
            created_at: r.created_at,
          };
        });
        onChunk?.({ type: 'quotes_list', quotes });
        const pipeline_summary = pipeline.error ? { status: 'unknown', error: pipeline.error.message } : pipeline.data;
        return JSON.stringify({ success: true, count: quotes.length, quotes, pipeline_summary });
      } catch (e) {
        return JSON.stringify({ success: false, error: e instanceof Error ? e.message : String(e) });
      }
    },
    {
      name: 'list_my_quotes',
      description: "List the workspace's quotes, or open one by number to read its lines and what became of it. With `quote`: every line (with the `quote_item_id` other tools take), quantity and price of that quote, and the order and invoices it became. Without it: the recent quotes with status, their derived totals (subtotal, discount, VAT, grand total) and how much of each has been invoiced so far (billed_pct / remaining_pct). Use to reference or pick an existing quote (returns quote ids usable by generate_quote_pdf), or for \"how much of this quote have we billed\". Each quote also carries net_revenue / cost / gross_profit / margin_pct (over lines WITH a buy price; cost_status 'partial' or 'no_cost' means some or all revenue has no buy price, so the margin is incomplete — say so, never treat it as zero cost). pipeline_summary gives open pipeline value, expected-to-win value and profit, won value, and win rate (null with win_rate_status 'not_enough_history' when fewer than 5 decided quotes) — use it for \"how much money do we expect from quotes\" or \"what profit is in our quotes\".",
      schema: z.object({
        quote: z.string().optional().describe('A quote number (MK-…) or id: returns that ONE quote with every line, its totals, and the order and invoices it became.'),
        limit: z.number().optional().describe('Max quotes to return (default 10, max 50).'),
        status: z.string().optional().describe("Optional status filter: draft / submitted / quoted / accepted / rejected / expired."),
      }),
    },
  );
};

// ── raise_quote_request (#341 join 1 — the bottom rung, writable from chat) ────────────────────

/** Record "we could not price this, but they still want it" as a real lead. */
export const createRaiseQuoteRequestTool = (
  userId: string,
  workspaceId: string,
  onChunk?: (chunk: any) => void,
) => {
  return tool(
    async (input: {
      spec?: Record<string, string>;
      product_type?: string;
      contact_id?: string;
      contact_name?: string;
      contact_email?: string;
      notes?: string;
      items_count?: number;
    }) => {
      const denied = await moduleGate(workspaceId, 'quotes');
      if (denied) return denied;
      const sb = svcClient();
      try {
        if (!workspaceId) {
          return JSON.stringify({ success: false, error: 'No active workspace.' });
        }

        // The noun travels inside the spec, the same shape `price_my_spec` sends to
        // `resolve_product_spec` — so a request raised after a miss carries exactly what was asked
        // for, and the demand signal planned over this column reads one shape, not two.
        const spec: Record<string, string> = { ...(input.spec ?? {}) };
        if (input.product_type) spec.product_type = input.product_type;
        if (Object.keys(spec).length === 0 && !input.notes) {
          return JSON.stringify({
            success: false,
            error: 'Nothing to record. Pass the specification you discussed (spec / product_type), or notes describing it.',
          });
        }

        const rawEmail = (input.contact_email ?? '').trim();
        const email = rawEmail ? normalizeEmail(rawEmail) : null;
        if (rawEmail && !email) {
          return JSON.stringify({ success: false, error: `"${rawEmail}" does not look like an email address.` });
        }
        const contactName = (input.contact_name ?? '').trim();

        // Resolve, then create — never create blind. Each step is workspace-scoped, so a contact id
        // the model invented or remembered from another tenant resolves to nothing rather than
        // attaching this workspace's lead to a stranger.
        let contactId: string | null = null;
        if (input.contact_id) {
          const { data: byId } = await sb.from('crm_contacts')
            .select('id').eq('id', input.contact_id).eq('workspace_id', workspaceId).maybeSingle();
          if (!byId) {
            return JSON.stringify({ success: false, error: 'That contact does not exist in this workspace.' });
          }
          contactId = (byId as { id: string }).id;
        }
        if (!contactId && email) {
          const byEmail = await findExistingParty(sb, 'crm_contacts', workspaceId, { email }, { nameFallback: 'never' });
          if (byEmail.status === 'unavailable') {
            return JSON.stringify({ success: false, error: `Could not check for an existing contact: ${byEmail.message}` });
          }
          if (byEmail.status === 'duplicate') contactId = byEmail.existing.id;
        }
        if (!contactId && contactName) {
          // The FOLDED haystack with a FOLDED term, exactly as the CRM list endpoints search.
          // `ilike` is case-insensitive but not accent-insensitive, so "Κώστας" would not have
          // found "ΚΩΣΤΑΣ" — and the miss does not surface as an error, it surfaces as a second
          // contact for a person already in the CRM.
          const { data: byName } = await sb.from('crm_contacts')
            .select('id')
            .eq('workspace_id', workspaceId)
            .ilike('search_fold', `%${escapeLike(foldForSearch(contactName))}%`)
            .limit(2);
          // Only an unambiguous hit. Two people called "Γιώργος Παπαδόπουλος" is a question for a
          // human, not a coin flip that silently attributes the lead to one of them.
          if (byName && byName.length === 1) contactId = (byName[0] as { id: string }).id;
        }
        let contactCreated = false;
        if (!contactId && email) {
          const { data: created, error: cErr } = await sb.from('crm_contacts')
            .insert({
              workspace_id: workspaceId,
              name: (contactName || email).slice(0, 200),
              email,
            })
            .select('id').single();
          if (cErr || !created) {
            return JSON.stringify({ success: false, error: 'Could not create the contact for this request.' });
          }
          contactId = (created as { id: string }).id;
          contactCreated = true;
        }

        const { data: request, error } = await sb.from('quote_requests').insert({
          workspace_id: workspaceId,
          user_id: userId,
          customer_contact_id: contactId,
          source: 'agent',
          status: 'pending',
          items_count: Math.max(1, Math.min(input.items_count ?? 1, 999)),
          // NO total_estimated — see the note above. This is the whole point of the tool.
          spec,
          notes: input.notes ? input.notes.slice(0, 1000) : null,
        }).select('id, created_at').single();
        if (error) return JSON.stringify({ success: false, error: error.message });

        const row = request as { id: string; created_at: string };
        onChunk?.({
          type: 'quote_request_raised',
          request_id: row.id,
          workspace_id: workspaceId,
          spec,
          contact_id: contactId,
          contact_created: contactCreated,
          notes: input.notes ?? null,
          // Where it landed, stated rather than implied — this is the payoff the customer is told
          // about ("someone will come back to you"), so it must be true.
          destination: 'Quotes → Requests → Incoming',
          timestamp: Date.now(),
        });

        return JSON.stringify({
          success: true,
          request_id: row.id,
          spec,
          contact_id: contactId,
          contact_created: contactCreated,
          guidance:
            'Recorded as an unpriced request in Quotes → Requests → Incoming. Tell the customer it has been '
            + 'passed on and someone will come back with a price. Do NOT give them a figure — nothing here has '
            + 'been priced, and inventing one commits the workspace to a number it never agreed to.',
        });
      } catch (e) {
        return JSON.stringify({ success: false, error: e instanceof Error ? e.message : String(e) });
      }
    },
    {
      name: 'raise_quote_request',
      description:
        'Record an unpriced customer request as a real lead, for when the catalogue cannot satisfy a specification — '
        + 'the follow-up to a `price_my_spec` verdict of "near" or "none". Lands in Quotes → Requests → Incoming with '
        + 'the spec, the contact and no price. Use whenever a customer wants something you could not price: a miss '
        + 'means "let me get that quoted for you", never "we do not do that". Do NOT use it for a specification that '
        + 'matched exactly — quote that price and use create_quote.',
      schema: z.object({
        spec: z.record(z.string()).optional().describe(
          'What they asked for, as key/value — the same spec you sent to price_my_spec, e.g. {"fabric":"linen","color":"sunset"}',
        ),
        product_type: z.string().optional().describe('What the thing IS, e.g. "lounge armchair", "floor tile"'),
        contact_id: z.string().uuid().optional().describe('Existing CRM contact id, when the customer is already known.'),
        contact_name: z.string().optional().describe("The customer's name, when they are not already a CRM contact."),
        contact_email: z.string().optional().describe('Their email. Required to create a new contact; without it the request is attributed to you.'),
        notes: z.string().optional().describe('What they said in their own words — dimensions, deadline, budget, anything the facets cannot carry.'),
        items_count: z.number().optional().describe('How many of the thing they want (default 1).'),
      }),
    },
  );
};

// ── convert_quote_to_order — the agent's half of "create an order" ────────────────────────────

export const createConvertQuoteToOrderTool = (
  userId: string,
  workspaceId: string,
  jwt: string | undefined,
  onChunk?: (chunk: any) => void,
) => {
  return tool(
    async (input: { quote_id: string; confirm?: boolean }) => {
      const denied = await moduleGate(workspaceId, 'quotes');
      if (denied) return denied;
      if (!jwt) return JSON.stringify({ success: false, error: 'Creating an order needs a signed-in user.' });
      const sb = svcClient();
      const { data: q } = await sb.from('quotes')
        .select('id, workspace_id, name, quote_number, status, currency, grand_total, total_items')
        .eq('id', input.quote_id).maybeSingle();
      if (!q || q.workspace_id !== workspaceId) return JSON.stringify({ success: false, error: 'No such quote in this workspace.' });
      if (input.confirm !== true) {
        onChunk?.({
          type: 'action_confirmation',
          tool: 'convert_quote_to_order',
          input: { quote_id: input.quote_id },
          title: `Turn quote ${q.quote_number ?? q.name ?? ''} into an order?`,
          summary: `${countOf(q.total_items ?? 0, 'line')}, ${q.grand_total ?? 0} ${q.currency ?? 'EUR'}. This marks the quote accepted, which creates the sales order and its draft pre-invoice, exactly as accepting it in Sales does.`,
          danger: true,
          toolkit_id: 'quotes',
          timestamp: Date.now(),
        });
        return JSON.stringify({ success: true, awaiting_confirmation: true, message: 'Awaiting the user\'s approval to create the order. Do not retry.' });
      }
      const asUser = callerDbClient(jwt, userId, workspaceId);
      if (q.status !== 'accepted') {
        const { data: accepted, error: accErr } = await asUser.from('quotes').update({ status: 'accepted' }).eq('id', input.quote_id).select('id');
        if (accErr) return JSON.stringify({ success: false, error: `Could not accept the quote: ${accErr.message}` });
        if (!accepted?.length) return JSON.stringify({ success: false, error: 'You are not allowed to accept this quote, so no order was created.' });
      }
      const { data: orderId, error } = await asUser.rpc('generate_order_from_quote', { p_quote_id: input.quote_id });
      if (error) return JSON.stringify({ success: false, error: error.message });
      if (!orderId) return JSON.stringify({ success: false, error: 'The quote was accepted but no order came back. Open it in Sales to check.' });
      return JSON.stringify({ success: true, order_id: orderId, message: `Order created from quote ${q.quote_number ?? q.name ?? ''}.` });
    },
    {
      name: 'convert_quote_to_order',
      description: 'Turn an existing quote into a sales order (accepts it; the order is created by the platform, and the invoice is made later from the order). Asks the user to Approve first. This is how the agent "creates an order": build the quote with create_quote (lines from the customer\'s email, attachment or message), then convert it.',
      schema: z.object({
        quote_id: z.string().uuid().describe('The quote to convert (create_quote or list_my_quotes return it).'),
        confirm: z.boolean().optional().describe('Do NOT set — the Approve/Decline card sets confirm:true on approval.'),
      }),
    },
  );
};

// ── add_quote_amendment — new items on a submitted quote go in an amendment, never into it ────

export const createAddQuoteAmendmentTool = (
  userId: string,
  workspaceId: string,
  jwt: string | undefined,
  onChunk?: (chunk: any) => void,
) => {
  return tool(
    async (input: { quote_id: string; name?: string; confirm?: boolean }) => {
      const denied = await moduleGate(workspaceId, 'quotes');
      if (denied) return denied;
      if (!jwt) return JSON.stringify({ success: false, error: 'Creating an amendment needs a signed-in user.' });
      const sb = svcClient();
      const { data: q } = await sb.from('quotes')
        .select('id, workspace_id, name, quote_number, status, amends_quote_id')
        .eq('id', input.quote_id).maybeSingle();
      if (!q || q.workspace_id !== workspaceId) return JSON.stringify({ success: false, error: 'No such quote in this workspace.' });
      if (q.status === 'draft' && !q.amends_quote_id) {
        return JSON.stringify({ success: false, error: 'This quote is still a draft, so its lines can be edited directly. Amendments are for quotes already submitted, sent or accepted.' });
      }
      if (input.confirm !== true) {
        onChunk?.({
          type: 'action_confirmation',
          tool: 'add_quote_amendment',
          input: { quote_id: input.quote_id, ...(input.name ? { name: input.name } : {}) },
          title: `Start an amendment to quote ${q.quote_number ?? q.name ?? ''}?`,
          summary: 'Creates a new draft quote for the additional items only. The original quote and its lines stay locked as quoted; the amendment is sent and accepted on its own and creates its own order.',
          danger: false,
          toolkit_id: 'quotes',
          timestamp: Date.now(),
        });
        return JSON.stringify({ success: true, awaiting_confirmation: true, message: 'Awaiting the user\'s approval to start the amendment. Do not retry.' });
      }
      const asUser = callerDbClient(jwt, userId, workspaceId);
      const { data: amendmentId, error } = await asUser.rpc('create_quote_amendment', { p_quote_id: input.quote_id, p_name: input.name ?? null });
      if (error) return JSON.stringify({ success: false, error: error.message });
      const { data: a } = await sb.from('quotes').select('quote_number, amendment_number').eq('id', amendmentId).maybeSingle();
      return JSON.stringify({
        success: true,
        quote_id: amendmentId,
        quote_number: a?.quote_number ?? null,
        amendment_number: a?.amendment_number ?? null,
        url: `/quotes/${amendmentId}`,
        message: `Amendment ${a?.amendment_number ?? ''} created as ${a?.quote_number ?? 'a new draft'}. Add the new items on it in Sales → Quotes.`,
      });
    },
    {
      name: 'add_quote_amendment',
      description: 'Start an amendment to a quote that is already submitted, sent or accepted: a new draft quote for ADDITIONAL items or extras only. The original quote is locked and never edited; the amendment is priced, sent and accepted on its own and creates its own order. Use it whenever the customer wants more on a quote that is no longer a draft. Asks the user to Approve first.',
      schema: z.object({
        quote_id: z.string().uuid().describe('The locked quote being added to (list_my_quotes returns it). An amendment id also works: the new one amends the same original.'),
        name: z.string().optional().describe('Name for the amendment, e.g. "Extra bathroom tiles". Defaults to "<quote name> — Amendment N".'),
        confirm: z.boolean().optional().describe('Do NOT set — the Approve/Decline card sets confirm:true on approval.'),
      }),
    },
  );
};

export const createQuoteRoadFreightTool = (
  userId: string,
  workspaceId: string,
  jwt: string | undefined,
  onChunk?: (chunk: any) => void,
) => {
  return tool(
    async (input: { quote_id: string; origin?: string; apply?: boolean; confirm?: boolean }) => {
      const denied = await moduleGate(workspaceId, 'quotes');
      if (denied) return denied;
      if (!jwt) return JSON.stringify({ success: false, error: 'Pricing transport needs a signed-in user.' });
      const asUser = callerDbClient(jwt, userId, workspaceId);
      const origin = input.origin ? input.origin.trim().toUpperCase() : null;
      const { data: est, error } = await asUser.rpc('quote_road_freight_estimate', { p_quote_id: input.quote_id, p_origin: origin });
      if (error) return JSON.stringify({ success: false, error: error.message });
      onChunk?.({ type: 'quote_road_freight', ...(est as Record<string, unknown>), timestamp: Date.now() });
      if (input.apply !== true) return JSON.stringify({ success: true, estimate: est });
      if (!origin) return JSON.stringify({ success: false, error: 'Say where the goods ship from (origin) before adding transport.', origins: (est as any)?.origins });
      if ((est as any)?.amount == null) return JSON.stringify({ success: false, error: `No transport cost: ${(est as any)?.status}`, estimate: est });
      if (input.confirm !== true) {
        onChunk?.({
          type: 'action_confirmation',
          tool: 'quote_road_freight',
          input: { quote_id: input.quote_id, origin, apply: true },
          title: `Add road transport from ${(est as any).origin_label ?? origin} to this quote?`,
          summary: `${(est as any).total_kg} kg, ${(est as any).amount} ${(est as any).currency ?? 'EUR'} at cost, added as an included extra. ${(est as any).lines_excluded ? `${countOf((est as any).lines_excluded, 'line has', 'lines have')} no weight and are not counted.` : ''}`.trim(),
          danger: false,
          toolkit_id: 'quotes',
          timestamp: Date.now(),
        });
        return JSON.stringify({ success: true, awaiting_confirmation: true, message: 'Awaiting the user\'s approval to add transport. Do not retry.' });
      }
      const { data: applied, error: applyErr } = await asUser.rpc('apply_quote_road_freight', { p_quote_id: input.quote_id, p_origin: origin });
      if (applyErr) return JSON.stringify({ success: false, error: applyErr.message });
      return JSON.stringify({ success: true, applied });
    },
    {
      name: 'quote_road_freight',
      description: 'Price road transport for a quote from the weight of its lines and the carrier price on file (Italy, Spain, …), at cost. Without apply it only estimates and shows the per-line weights; with apply it adds or updates ONE "Road Transport From <origin>" extra on the quote after the user approves.',
      schema: z.object({
        quote_id: z.string().uuid().describe('The quote (create_quote or list_my_quotes return it).'),
        origin: z.string().optional().describe('Country code the goods ship from, e.g. IT or ES. Omit to list the origins on file.'),
        apply: z.boolean().optional().describe('Add the transport to the quote as an extra (asks the user to Approve).'),
        confirm: z.boolean().optional().describe('Do NOT set — the Approve/Decline card sets confirm:true on approval.'),
      }),
    },
  );
};
