/**
 * Price Tools: price_lookup (admin/owner only)
 *
 * Searches the Pricing category of the Knowledge Base and returns structured
 * matches so the agent can compose a reasoning chain (list price × discount rules).
 */

import { countOf } from '../countOf.generated.ts';
import { resolveContactPricingSource } from '../crm/party-inheritance.ts';
import { supplierLinesNote } from './price-supplier-lines.ts';
import { wrapUntrusted } from '../untrusted.ts';
import { stageApproval } from './approval-gate.ts';
import { callerDbClient } from '../caller-client.ts';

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
const { createClient } = await import('npm:@supabase/supabase-js@2');

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

type PriceDocType = 'price_list' | 'discount_rule' | 'contract_terms' | 'promotion' | 'supplier_cost_list';

interface CustomerDiscount {
  kind: 'company' | 'contact';
  id: string;
  name: string;
  discount_percent: number | null;
  discount_notes: string | null;
}

/**
 * Lookup the standing customer discount from CRM. Either the company OR the
 * contact will resolve, never both (matches the quotes.customer_company_id ⊕
 * customer_contact_id XOR constraint). Returns null when neither id is set,
 * the row is missing, or the row has no discount on file.
 */
async function loadCustomerDiscount(
  workspaceId: string,
  customer_company_id?: string,
  customer_contact_id?: string,
): Promise<CustomerDiscount | null> {
  if (!customer_company_id && !customer_contact_id) return null;
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) return null;
  // No workspace, no lookup. Failing closed matters more than usual here: the caller passes the
  // tool's server-derived workspace, so an empty one means something upstream changed shape, and
  // continuing would restore exactly the unscoped query this parameter exists to prevent.
  if (!workspaceId) return null;

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

  if (customer_company_id) {
    const { data } = await supabase
      .from('crm_companies')
      .select('id, name, discount_percent, discount_notes')
      .eq('id', customer_company_id)
      // BOLA (#352 A2, security invariant 1). Both ids are MODEL-supplied tool arguments and
      // this is a service-role client, which CLAUDE.md names as the recurring root cause of
      // pentest #250: "service-role client + trust a body-supplied id". Without this filter,
      // workspace A could pass a workspace B company UUID and get back B's name,
      // `discount_percent` and `discount_notes` — and A's pricing guidance was then computed
      // from B's discount.
      .eq('workspace_id', workspaceId)
      .maybeSingle();
    if (!data) return null;
    return {
      kind: 'company',
      id: data.id,
      name: data.name,
      discount_percent: data.discount_percent ?? null,
      discount_notes: data.discount_notes ?? null,
    };
  }

  const { data } = await supabase
    .from('crm_contacts')
    .select('id, name, discount_percent, discount_notes')
    .eq('id', customer_contact_id!)
    .eq('workspace_id', workspaceId)
    .maybeSingle();
  if (!data) return null;
  // A contact attached to a business uses that company's pricing; an unattached
  // contact uses its own. resolveContactPricingSource returns the right row.
  const source = await resolveContactPricingSource(supabase, data);
  return {
    kind: 'contact',
    id: data.id,
    name: data.name,
    discount_percent: source.discount_percent ?? null,
    discount_notes: source.discount_notes ?? null,
  };
}

interface PriceMatch {
  doc_id?: string;
  doc_title: string;
  doc_type: PriceDocType | 'unknown';
  snippet: string;
  relevance_score: number;
  category_slug?: string;
}

interface ReasoningHints {
  total_matches: number;
  by_type: Record<string, number>;
  has_price_list: boolean;
  has_discount_rule: boolean;
  has_contract_terms: boolean;
  has_promotion: boolean;
  manufacturer_hint?: string;
}

/** LangChain Tool: Price Lookup from KB (admin-gated) */
export const createPriceLookupTool = (
  workspaceId: string,
  onChunk?: (chunk: any) => void,
) => {
  return tool(
    async ({
      product_name,
      sku,
      manufacturer,
      quantity,
      unit,
      category_slug = 'pricing',
      top_k = 8,
      product_id,
      customer_company_id,
      customer_contact_id,
    }) => {
      try {
        onChunk?.({
          type: 'tool_progress',
          status: `Searching price knowledge base for "${product_name}"...`,
          timestamp: Date.now(),
        });

        // Customer-side standing discount (CRM-managed). Looked up in parallel
        // with the KB search so the agent's reasoning chain can compose both
        // the supplier/contract layer (from KB docs) and the customer layer
        // (from crm_companies/contacts) into a single proposed unit price.
        const customerDiscountPromise = loadCustomerDiscount(
          // Server-derived, from the tool factory — never from the model's arguments.
          workspaceId,
          customer_company_id,
          customer_contact_id,
        ).catch((err) => {
          console.warn('price_lookup: customer discount lookup failed', err);
          return null;
        });

        const MIVAA_GATEWAY_URL = Deno.env.get('MIVAA_GATEWAY_URL') || 'https://v1api.materialshub.gr';

        // Build a tight query: prefer SKU if present, then manufacturer+name, else just name.
        const queryParts = [product_name];
        if (sku) queryParts.push(`SKU ${sku}`);
        if (manufacturer) queryParts.push(manufacturer);
        const query = queryParts.join(' ').trim();

        let resolvedPrices: any[] = [];
        let resolvedError: string | null = null;
        let supplierLines: any[] = [];
        if (SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY) {
          try {
            const sb = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
            const priceQuery = [product_name, manufacturer, sku].filter(Boolean).join(' ');
            const [{ data: rrows, error: rerr }, { data: hints }] = await Promise.all([
              sb.rpc('resolve_purchase_prices', {
                p_workspace_id: workspaceId,
                p_query: priceQuery,
                p_limit: 30,
                p_per_doc: 10,
                p_all_grades: true,
              }),
              sb.rpc('price_supplier_hints', { p_workspace_id: workspaceId, p_query: priceQuery }),
            ]);
            if (rerr) resolvedError = rerr.message;
            else resolvedPrices = (rrows ?? []).map((r: any) => ({ ...r, grade: r.row_grade, section: r.row_section }));
            if (!rerr) supplierLines = hints ?? [];
          } catch (e) {
            resolvedError = e instanceof Error ? e.message : String(e);
          }
        }
        const hasResolved = resolvedPrices.length > 0;
        const resolvedGuidance = hasResolved
          ? [
              'RESOLVED PRICES (derived in SQL from the structured price store — use these numbers verbatim, never recompute):',
              '- status purchase_price / discount_applied: final_net and final_gross are what we pay. Quote them as is and name the supplier, list and price_label.',
              '- status discount_applied: show the printed list price (printed_net), the discount as its text (applied_rules[].quote), and final_net / final_gross.',
              '- status list_price_conditional_rule or list_price_no_rule: the printed price is a LIST price. Do NOT present it as the purchase price. Show conditional_options (each with its own condition and net_if_applied) and say which condition decides it; if the same supplier has a purchase_price row for the same item, that row wins.',
              '- Every row that answers the question goes IN the table, one table per price basis: purchase prices (standard quality), purchase prices of lower qualities (grade lower, e.g. ECON / TTT), and discounted list prices (discount_applied) — two lists carrying the same discount are ONE table. Never only mention another list or its price in prose. A lower-quality row is its own option, never the price of the first-quality tile.',
              '- Always repeat the warnings array to the admin.',
              '- When you call submit_price_proposal, cite resolved_prices[].doc_id in source_doc_ids.',
            ].join('\n')
          : null;

        if (hasResolved) {
          onChunk?.({
            type: 'price_resolution',
            workspace_id: workspaceId,
            rows: resolvedPrices.map((r: any) => ({
              row_id: r.row_id,
              doc_id: r.doc_id,
              doc_slug: r.doc_slug,
              product_line: r.product_line,
              supplier: r.supplier,
              item_text: r.item_text,
              price_label: r.price_label,
              unit: r.unit,
              currency: r.currency,
              effective_date: r.effective_date,
              price_role: r.price_role,
              printed_net: r.printed_net,
              final_net: r.final_net,
              final_gross: r.final_gross,
              vat_rate: r.vat_rate,
              status: r.status,
              warnings: r.warnings,
              applied_rules: r.applied_rules,
              conditional_options: r.conditional_options,
              grade: r.grade,
              section: r.section,
            })),
            timestamp: Date.now(),
          });
        }
        const kbFailure = (msg: string): string =>
          hasResolved
            ? JSON.stringify({
                success: true,
                kb_search_error: msg,
                query_used: query,
                matches: [],
                resolved_prices: wrapUntrusted('resolved price rows', JSON.stringify(resolvedPrices)),
                resolved_prices_error: resolvedError,
                guidance: resolvedGuidance,
              })
            : JSON.stringify({ success: false, error: msg, matches: [] });

        const body: Record<string, any> = {
          query,
          workspace_id: workspaceId,
          search_types: ['kb_docs'],
          top_k,
          similarity_threshold: 0.35, // lower — price docs use different vocabulary than catalog
          caller: 'admin',
          category_slug,
        };

        const TIMEOUT_MS = 45000;
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);

        let data: any;
        try {
          // MIVAA KB search now requires auth — authenticate as the platform service.
          const mivaaKey = Deno.env.get('MIVAA_API_KEY') || Deno.env.get('MATERIAL_KAI_API_KEY') || '';
          const response = await fetch(`${MIVAA_GATEWAY_URL}/api/rag/search/knowledge-base`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(mivaaKey ? { Authorization: `Bearer ${mivaaKey}` } : {}),
            },
            body: JSON.stringify(body),
            signal: controller.signal,
          });
          clearTimeout(timeoutId);

          if (!response.ok) {
            const errorText = await response.text();
            console.error(`price_lookup: KB search failed: ${response.status} ${errorText}`);
            return kbFailure(`Knowledge Base search failed (${response.status}). Cannot determine price from documents.`);
          }

          data = await response.json();

          const kbBranch = data?.search_metadata?.branch_status?.kb_docs;
          if (typeof kbBranch === 'string' && kbBranch.startsWith('failed')) {
            console.error(`price_lookup: kb_docs branch failed: ${kbBranch}`);
            return kbFailure(`Knowledge Base search failed (${kbBranch.slice(0, 120)}). This is an error, not "no price on file" — retry before telling the user nothing exists.`);
          }
        } catch (fetchErr) {
          clearTimeout(timeoutId);
          const isAbort = fetchErr instanceof Error && fetchErr.name === 'AbortError';
          return kbFailure(isAbort ? 'Price lookup timed out.' : `Network error: ${String(fetchErr)}`);
        }

        // Procurement cost lists feed products.cost; they are confidential and are not a quote price.
        const rawChunks: any[] = (data?.chunks || []).filter((c: any) => c.price_doc_type !== 'supplier_cost_list');
        const matches: PriceMatch[] = rawChunks.map((c: any) => ({
          doc_id: c.id,
          doc_title: c.document_title || c.title || 'Untitled',
          doc_type: (c.price_doc_type as PriceDocType | undefined) || 'unknown',
          snippet: String(c.content || '').slice(0, 800),
          relevance_score: Number(c.relevance_score || c.similarity_score || 0),
          category_slug: c.category_slug,
        }));

        // Reasoning hints to guide Claude's response composition
        const byType: Record<string, number> = {};
        for (const m of matches) {
          byType[m.doc_type] = (byType[m.doc_type] || 0) + 1;
        }
        const hints: ReasoningHints = {
          total_matches: matches.length,
          by_type: byType,
          has_price_list: (byType['price_list'] || 0) > 0,
          has_discount_rule: (byType['discount_rule'] || 0) > 0,
          has_contract_terms: (byType['contract_terms'] || 0) > 0,
          has_promotion: (byType['promotion'] || 0) > 0,
          manufacturer_hint: manufacturer,
        };

        // Resolve the customer-side discount (await the parallel lookup we kicked off
        // before the KB search). Either company or contact, never both.
        const customerDiscount = await customerDiscountPromise;
        const hasCustomerDiscount =
          customerDiscount != null &&
          customerDiscount.discount_percent != null &&
          customerDiscount.discount_percent > 0;

        // Emit a progress update for the UI
        onChunk?.({
          type: 'tool_progress',
          status: `Found ${countOf(matches.length, 'price reference')}. Composing proposal...`,
          timestamp: Date.now(),
        });

        // Raw KB snippets are only shown when no structured price answered the question.
        if (!hasResolved && (matches.length > 0 || hasCustomerDiscount)) {
          onChunk?.({
            type: 'price_lookup_matches',
            product_name,
            sku,
            manufacturer,
            quantity,
            unit,
            product_id,
            matches: matches.map((m) => ({
              doc_id: m.doc_id,
              doc_title: m.doc_title,
              doc_type: m.doc_type,
              snippet: m.snippet,
              relevance_score: m.relevance_score,
            })),
            hints,
            customer_discount: customerDiscount,
            timestamp: Date.now(),
          });
        }

        const customerLine = hasCustomerDiscount
          ? `CUSTOMER DISCOUNT — ${customerDiscount!.name} (CRM ${customerDiscount!.kind}) has a standing discount of ${customerDiscount!.discount_percent}% on file${
              customerDiscount!.discount_notes ? ` ("${customerDiscount!.discount_notes}")` : ''
            }. Apply this AFTER any supplier/catalog discounts: final = list × (1 - supplier_discount) × (1 - customer_discount).`
          : null;

        const baseSteps = [
          '1. Identify the base LIST PRICE (from price_list docs). Prefer exact SKU matches.',
          '2. Identify any applicable SUPPLIER DISCOUNTS or CONTRACT TERMS (same manufacturer, from KB docs).',
          '3. Check effective dates — flag expired rules.',
          '4. Verify UNIT (€/m² vs €/piece) matches the quote line expected unit.',
          '5. Apply QUANTITY tiers / MOQ if present in snippets.',
        ];
        const compositionSteps = hasCustomerDiscount
          ? [
              '6. Compose the price in TWO layers: (a) supplier layer — list × (1 - supplier_discount); (b) customer layer — × (1 - customer_discount). Show both lines in the reasoning_chain so the admin can audit.',
              '7. If a conflict exists (specific SKU price vs general rule), prefer specific and flag the conflict.',
              '8. Call submit_price_proposal with: list_price, supplier_discount_percents[] (the cascade exactly as printed, e.g. [30,15,5,3]), the customer ids you were given, currency, unit, quantity, source_doc_ids[], reasoning_chain[] (show both layers as separate lines), warnings[], confidence (high|medium|low). The platform computes the final price and total - do not do the arithmetic yourself.',
              '9. If you cannot determine a reliable LIST PRICE, set confidence="low" and ask the admin to confirm or enter manually. The customer discount alone (without a list price) is not enough.',
            ]
          : [
              '6. If price list and discount both exist: final = list × (1 - discount).',
              '7. If there is a conflict (specific SKU price vs general rule), prefer specific and flag the conflict.',
              '8. Call submit_price_proposal with: list_price, supplier_discount_percents[] (the cascade exactly as printed, e.g. [30,15,5,3]), currency, unit, quantity, source_doc_ids[], reasoning_chain[], warnings[], confidence (high|medium|low). The platform computes the final price and total - do not do the arithmetic yourself.',
              '9. If you cannot determine a reliable price, set confidence="low" and ask the admin to confirm or enter manually.',
            ];

        const guidance = matches.length === 0 && !hasCustomerDiscount && !hasResolved
          ? 'No matching price documents found and no customer discount on file. Respond: "No pricing information found in the Knowledge Base for this product. Please enter price manually."'
          : matches.length === 0 && hasCustomerDiscount
            ? `No KB price documents matched, but ${customerDiscount!.name} has a ${customerDiscount!.discount_percent}% discount on file. Without a list price you cannot compute a final price. Respond: "No catalog price found in the Knowledge Base — please enter the list price manually. I will apply the ${customerDiscount!.discount_percent}% customer discount on top." Emit confidence="low".`
            : [
                resolvedGuidance,
                'Compose a reasoning chain using the matches below.',
                customerLine,
                'Steps:',
                ...baseSteps,
                ...compositionSteps,
              ]
                .filter(Boolean)
                .join('\n');

        return JSON.stringify({
          success: true,
          query_used: query,
          matches: wrapUntrusted('price document excerpts', JSON.stringify(matches)),
          resolved_prices: wrapUntrusted('resolved price rows', JSON.stringify(resolvedPrices)),
          resolved_prices_error: resolvedError,
          supplier_product_lines: supplierLines.length > 0 ? supplierLines : undefined,
          supplier_product_lines_note: supplierLinesNote(supplierLines, resolvedPrices),
          hints,
          guidance,
          customer_discount: customerDiscount,
          product_context: {
            product_name,
            sku,
            manufacturer,
            quantity,
            unit,
            product_id,
            customer_company_id,
            customer_contact_id,
          },
        });
      } catch (error) {
        console.error('price_lookup error:', error);
        return JSON.stringify({
          success: false,
          error: error instanceof Error ? error.message : 'Price lookup failed',
          matches: [],
        });
      }
    },
    {
      name: 'price_lookup',
      description: 'Look up a product price from the Pricing Knowledge Base (admin only). Returns structured chunks from price lists, discount rules, contract terms, and promotions — and, when a quote customer is in scope, the customer\'s standing CRM-managed discount. After this call, call submit_price_proposal with the list price and the supplier discount cascade you found; the platform applies the cascade and the customer layer and shows the proposal with its reasoning. Use when an admin asks for a price, or when triggered from the product detail page or a quote line.',
      schema: z.object({
        product_name: z.string().describe('Full product name to look up.'),
        sku: z.string().optional().describe('SKU if known — strongest match signal.'),
        manufacturer: z.string().optional().describe('Manufacturer name — narrows discount rule scope.'),
        quantity: z.number().optional().describe('Quote line quantity — used for MOQ/tier math.'),
        unit: z.string().optional().describe('Expected unit (e.g. "m²", "piece", "box") — used for sanity check.'),
        category_slug: z.string().default('pricing').describe('KB category slug to search. Defaults to "pricing".'),
        top_k: z.number().default(8).describe('Max number of price chunks to return.'),
        product_id: z.string().optional().describe('Product UUID — passed through to the price_proposal chunk so the UI can commit back to the right product.'),
        customer_company_id: z.string().optional().describe('CRM company UUID of the quote customer (B2B). When set, the tool reads crm_companies.discount_percent and folds the customer-side discount into the reasoning chain. Mutually exclusive with customer_contact_id.'),
        customer_contact_id: z.string().optional().describe('CRM contact UUID of the quote customer (B2C / private). When set, the tool reads crm_contacts.discount_percent and folds the customer-side discount into the reasoning chain. Mutually exclusive with customer_company_id.'),
      }),
    },
  );
};

const round2 = (n: number) => Math.round(n * 100) / 100;

/** LangChain Tool: submit the price proposal the drawer shows (admin-gated). The server does the arithmetic. */
export const createSubmitPriceProposalTool = (
  workspaceId: string,
  onChunk?: (chunk: any) => void,
) => {
  return tool(
    async ({
      product_name,
      product_id,
      list_price,
      supplier_discount_percents,
      customer_company_id,
      customer_contact_id,
      currency,
      unit,
      quantity,
      source_doc_ids,
      reasoning_chain,
      warnings,
      confidence,
      effective_through,
    }) => {
      try {
        const warn: string[] = [...(warnings ?? [])];
        let confidenceOut: 'high' | 'medium' | 'low' = confidence === 'high' || confidence === 'low' ? confidence : 'medium';
        const capAtMedium = () => { if (confidenceOut === 'high') confidenceOut = 'medium'; };

        // Source documents come from the model: keep only the ones that exist in THIS workspace.
        const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
        const ids = Array.from(new Set(source_doc_ids ?? []));
        let docs: any[] = [];
        if (ids.length > 0 && workspaceId) {
          const { data } = await supabase
            .from('kb_docs')
            .select('id, title, status, price_doc_type, metadata')
            .eq('workspace_id', workspaceId)
            .in('id', ids);
          docs = data ?? [];
          const missing = ids.filter((id) => !docs.some((d) => d.id === id));
          if (missing.length > 0) {
            const { data: rows } = await supabase
              .from('kb_price_rows')
              .select('kb_doc_id, doc_slug')
              .eq('workspace_id', workspaceId)
              .in('kb_doc_id', missing)
              .limit(200);
            const bySrc = new Map((rows ?? []).map((r: any) => [r.kb_doc_id, r.doc_slug]));
            for (const [id, slug] of bySrc) docs.push({ id, title: slug, status: 'published', price_doc_type: null, metadata: { retrieval: 'structured' } });
          }
        }
        if (docs.length < ids.length) warn.push(`${countOf(ids.length - docs.length, 'cited source document was', 'cited source documents were')} not found in this workspace and were dropped.`);
        if (docs.some((d) => d.price_doc_type === 'supplier_cost_list')) {
          docs = docs.filter((d) => d.price_doc_type !== 'supplier_cost_list');
          warn.push('A cited procurement cost list was dropped: cost lists are confidential and are not a quote price source.');
        }
        if (docs.length === 0) {
          confidenceOut = 'low';
          warn.push('No verifiable source document is cited - confirm the price manually.');
        }
        if (docs.some((d) => d.status !== 'published' && d?.metadata?.retrieval !== 'structured')) {
          capAtMedium();
          warn.push('A cited source document is not published (archived or draft) - it may be outdated.');
        }

        const regimes = Array.from(new Set(docs.map((d) => d?.metadata?.vat_regime).filter(Boolean))) as string[];
        if (regimes.includes('unknown')) {
          capAtMedium();
          warn.push('VAT basis of the supplier price is not stated in the source - confirm before quoting.');
        }
        if (regimes.some((r) => r === 'eu_non_gr_net' || r === 'non_eu_net')) warn.push('Supplier price is NET with no VAT added (non-Greek supplier).');
        if (regimes.includes('gr_excl')) warn.push('Greek supplier price excludes VAT (24% is added on top).');
        if (regimes.includes('gr_incl')) warn.push('Greek supplier price already includes VAT.');
        if (docs.some((d) => d?.metadata?.supplier)) warn.push("This is the supplier's purchase price, not a customer price - apply your margin before quoting.");

        const isoDay = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
        const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
        const now = new Date();
        const cutoffDate = new Date(now);
        cutoffDate.setUTCMonth(cutoffDate.getUTCMonth() - 18);
        const [today, cutoff] = [isoDay(now), isoDay(cutoffDate)];
        const old = docs
          .map((d) => d?.metadata?.effective_date)
          .filter((d: unknown): d is string => typeof d === 'string' && ISO_DAY.test(d) && d < cutoff);
        if (old.length > 0) {
          capAtMedium();
          warn.push(`A cited price list is dated ${old.sort()[0]} (more than 18 months old).`);
        }
        if (effective_through && ISO_DAY.test(effective_through) && effective_through < today) {
          capAtMedium();
          warn.push(`The cited price validity ended on ${effective_through}.`);
        }

        let price = list_price;
        const lines: string[] = [`List price ${round2(list_price)} ${currency}${unit ? ` / ${unit}` : ''}`];
        for (const d of supplier_discount_percents ?? []) {
          price = price * (1 - d / 100);
          lines.push(`Supplier discount ${d}% -> ${round2(price)} ${currency}`);
        }
        if (customer_company_id || customer_contact_id) {
          const customer = await loadCustomerDiscount(workspaceId, customer_company_id, customer_contact_id).catch(() => undefined);
          const pct = customer?.discount_percent;
          if (customer === undefined || customer === null) {
            capAtMedium();
            warn.push('The customer discount could NOT be looked up (unknown customer for this workspace or a lookup error) - it is NOT applied.');
          } else if (pct != null && pct > 0 && pct < 100) {
            price = price * (1 - pct / 100);
            lines.push(`Customer discount ${pct}% (${customer.name}, CRM) -> ${round2(price)} ${currency}`);
          } else if (pct != null && (pct >= 100 || pct < 0)) {
            capAtMedium();
            warn.push(`The customer discount on file (${pct}%) is not a valid percentage - it is NOT applied.`);
          }
        }
        const finalUnit = round2(price);
        if (!(finalUnit > 0)) {
          confidenceOut = 'low';
          warn.push('The computed unit price is not positive - check the discounts.');
        }
        const discountPercent = round2((1 - price / list_price) * 100);
        const total = quantity != null ? round2(finalUnit * quantity) : null;

        const proposal = {
          type: 'price_proposal',
          product_id,
          product_name,
          list_price: round2(list_price),
          discount_percent: discountPercent,
          final_unit_price: finalUnit,
          currency,
          unit,
          quantity_applied: quantity ?? null,
          total,
          source_doc_ids: docs.map((d) => d.id),
          source_titles: docs.map((d) => d.title),
          reasoning_chain: [...(reasoning_chain ?? []), `Computed by the platform: ${lines.join(' | ')}`],
          warnings: warn,
          confidence: confidenceOut,
          effective_through: effective_through ?? null,
          timestamp: Date.now(),
        };
        onChunk?.(proposal);
        return JSON.stringify({ success: true, proposal });
      } catch (error) {
        console.error('submit_price_proposal error:', error);
        return JSON.stringify({ success: false, error: error instanceof Error ? error.message : 'Proposal failed' });
      }
    },
    {
      name: 'submit_price_proposal',
      description: 'Submit the final price proposal for the admin to review (admin only). Call it ONCE, after price_lookup, with the list price and the supplier discount cascade exactly as printed in the cited documents. The platform verifies the cited documents, applies the supplier cascade and the CRM customer discount, and shows the proposal with its reasoning and warnings. Do not compute the final price yourself.',
      schema: z.object({
        product_name: z.string().describe('Product name the proposal is for.'),
        product_id: z.string().optional().describe('Product UUID if known.'),
        list_price: z.number().positive().describe('Unit list price as printed in the cited document, before any discount.'),
        supplier_discount_percents: z.array(z.number().min(0).max(95)).max(6).default([]).describe('Supplier discount cascade as printed, in order, e.g. [30,15,5,3] for "30 15 5 3". Empty when the price is already net.'),
        customer_company_id: z.string().optional().describe('CRM company UUID of the quote customer; the platform reads its standing discount itself.'),
        customer_contact_id: z.string().optional().describe('CRM contact UUID of the quote customer (when there is no company).'),
        currency: z.string().length(3).default('EUR').describe('ISO currency of the printed price.'),
        unit: z.string().optional().describe('Unit of the printed price (m2, piece, box ...). Omit if the document does not say.'),
        quantity: z.number().positive().optional().describe('Quote line quantity, for the total.'),
        source_doc_ids: z.array(z.string()).max(12).default([]).describe('IDs (doc_id from price_lookup matches) of the documents the numbers came from.'),
        reasoning_chain: z.array(z.string().max(400)).max(12).default([]).describe('Short audit lines: which document, which row, which discount.'),
        warnings: z.array(z.string().max(300)).max(8).default([]).describe('Conflicts, expired validity, unit mismatches, missing data.'),
        confidence: z.string().default('medium').describe('One of: high, medium, low.'),
        effective_through: z.string().optional().describe('Validity end date (YYYY-MM-DD) if the document states one.'),
      }),
    },
  );
};

/** Save what we pay and what we sell for, as the signed-in owner/admin, after they approve. */
export const createSetProductPriceTool = (
  userId: string,
  workspaceId: string,
  userJwt: string | undefined,
  onChunk?: (chunk: any) => void,
) => tool(
  async (input) => {
    if (input.cost == null && input.retail == null) return JSON.stringify({ error: 'State a cost, a retail price, or both.' });
    const db = callerDbClient(userJwt, userId);
    const { data: list, error: readErr } = await db.rpc('product_supplier_prices', { p_product_id: input.product_id });
    if (readErr) return JSON.stringify({ error: readErr.message });
    const row = (list?.rows ?? []).find((r: any) => r.row_id === input.price_row_id);
    if (input.price_row_id != null && !row) return JSON.stringify({ error: 'That price list row does not apply to this product.' });
    const size = input.size?.trim().toLowerCase();
    const variant = size ? (list?.rows ?? []).map((r: any) => r.variant).find((v: any) => v && Object.values(v)[0] === size) : null;
    if (size && !variant) return JSON.stringify({ error: `This product has no size "${size}" to price on its own. Save it for the whole product, or use the Pricing tab.` });
    const { data: product } = await db.from('products').select('name').eq('id', input.product_id).maybeSingle();
    if (input.confirm !== true) {
      const { confirm: _confirm, ...args } = input;
      return stageApproval(onChunk ?? (() => {}), {
        tool: 'set_product_price', toolkit_id: 'admin-misc', input: args,
        title: `Save the price of ${product?.name ?? 'this product'}${size ? ` ${size}` : ''}?`,
        summary: [
          input.cost != null ? `Our cost ${input.cost} ${input.currency}` : null,
          input.retail != null ? `Retail ${input.retail} ${input.currency}` : null,
          row ? `From ${row.supplier}: ${row.item_text}` : null,
        ].filter(Boolean).join('. '),
      });
    }
    const { data, error } = await db.rpc('save_product_price', {
      p_workspace_id: workspaceId, p_product_id: input.product_id,
      p_variant_key: variant ? Object.entries(variant).map(([k, v]) => `${k}=${v}`)[0] : null,
      p_set_cost: input.cost != null, p_cost: input.cost ?? null,
      p_set_retail: input.retail != null, p_retail: input.retail ?? null,
      p_unit: input.unit ?? row?.unit ?? null, p_currency: input.currency,
      p_kb_doc_id: row?.doc_id ?? null, p_source: row ? `${row.supplier}: ${row.item_text}` : null,
    });
    if (error) return JSON.stringify({ error: error.message });
    return JSON.stringify({
      success: true, our_cost: data?.cost_basis, retail: data?.retail, margin_pct: data?.margin_pct, currency: data?.currency,
      note: data?.retail != null && data?.cost_basis != null && Number(data.retail) <= Number(data.cost_basis)
        ? 'Retail is not above cost: no markup is set. Tell the user.' : undefined,
    });
  },
  {
    name: 'set_product_price',
    description: 'Save the purchase cost and/or the retail price of one catalogue product, for the whole product or one size (owner/admin only). Use it when the user asks to set, save or use a price. A supplier net price is the COST; a supplier list price is the usual RETAIL. Never invent either: take them from price_lookup or from the user. The user approves before anything is saved.',
    schema: z.object({
      product_id: z.string().uuid().describe('The catalogue product.'),
      cost: z.number().nonnegative().optional().describe('What we pay per unit, before VAT.'),
      retail: z.number().nonnegative().optional().describe('What we sell for per unit. Omit to keep the current price.'),
      size: z.string().optional().describe('A size of this product in cm, like "60x120". Omit for the whole product.'),
      unit: z.string().optional().describe('Unit the price is per (m2, pcs). Omit when it is not stated.'),
      currency: z.string().length(3).default('EUR').describe('ISO currency.'),
      price_row_id: z.number().int().optional().describe('The supplier price list row the numbers came from.'),
      confirm: z.boolean().optional().describe('Do NOT set — the Approve/Decline card sets confirm:true on approval.'),
    }),
  },
);

const APPLY_LIMIT = 400;

async function findFactory(db: any, workspaceId: string, name: string) {
  const { data, error } = await db.rpc('list_workspace_makers', { p_workspace_id: workspaceId });
  if (error) return { error: error.message };
  const q = name.trim().toLowerCase();
  const all = ((data ?? []) as Array<{ factory_name: string; brand_company_id: string | null }>).filter((m) => m.brand_company_id);
  const exact = all.filter((m) => m.factory_name.toLowerCase() === q);
  const hits = exact.length ? exact : all.filter((m) => m.factory_name.toLowerCase().includes(q));
  if (hits.length === 1) return { id: hits[0].brand_company_id as string, name: hits[0].factory_name };
  return { error: hits.length ? `Several factories match: ${hits.slice(0, 8).map((m) => m.factory_name).join(', ')}. Ask which one.` : `No factory with products here is called "${name}".` };
}

async function applyFactoryPrices(db: any, workspaceId: string, companyId: string, dryRun: boolean, onlyApplied: boolean) {
  const { data: products, error } = await db.from('products').select('id')
    .eq('workspace_id', workspaceId).eq('brand_company_id', companyId).order('id').limit(APPLY_LIMIT + 1);
  if (error) throw new Error(error.message);
  if ((products ?? []).length > APPLY_LIMIT) throw new Error('This factory has too many products for the chat. Use Price Lists on its CRM page.');
  const counts: Record<string, number> = {};
  for (let i = 0; i < products.length; i += 10) {
    const { data, error: applyErr } = await db.rpc('apply_factory_prices', {
      p_workspace_id: workspaceId, p_company_id: companyId, p_product_ids: products.slice(i, i + 10).map((p: any) => p.id),
      p_dry_run: dryRun, p_only_applied: onlyApplied,
    });
    if (applyErr) throw new Error(applyErr.message);
    for (const r of data ?? []) counts[r.status] = (counts[r.status] ?? 0) + 1;
  }
  return counts;
}

export const createFactoryPricingTool = (
  userId: string,
  workspaceId: string,
  userJwt: string | undefined,
  onChunk?: (chunk: any) => void,
) => tool(
  async (input) => {
    const db = callerDbClient(userJwt, userId);
    const factory = await findFactory(db, workspaceId, input.factory);
    if ('error' in factory) return JSON.stringify({ error: factory.error });
    const { data: now, error } = await db.rpc('get_factory_pricing', { p_workspace_id: workspaceId, p_company_id: factory.id, p_supplier: null });
    if (error) return JSON.stringify({ error: error.message });
    if (input.action === 'view') return JSON.stringify({ factory: factory.name, ...now });
    if (!now.lists?.length) return JSON.stringify({ error: 'No price list is linked to this factory. Link one under Price Lists on its CRM page.' });

    const list = input.price_list ? now.lists.filter((l: any) => l.title.toLowerCase().includes(input.price_list!.trim().toLowerCase())) : [];
    if (input.price_list && list.length !== 1) return JSON.stringify({ error: 'Name exactly one price list.', price_lists: now.lists.map((l: any) => l.title) });
    if (input.action === 'set_discount' && !input.our_discounts) return JSON.stringify({ error: 'State our discount.' });
    if (input.action === 'set_discount' && !list.length && now.suppliers.length > 1) return JSON.stringify({ error: 'This factory has lists from several suppliers. Name the price list.', price_lists: now.lists.map((l: any) => l.title) });
    if (input.action === 'set_retail' && input.retail_basis === 'markup' && input.margin_pct == null) return JSON.stringify({ error: 'State the margin.' });

    const what = input.action === 'set_discount'
      ? `Our discount ${input.our_discounts!.length ? `${input.our_discounts!.join('% + ')}%` : 'removed'} on ${list.length ? list[0].title : 'every list without its own discount'}`
      : input.action === 'set_retail'
        ? (input.retail_basis === 'markup' ? `Retail is our cost plus ${input.margin_pct}%` : 'Retail is the factory list price')
        : 'Save cost and retail on its products from the price lists. Prices typed by hand are kept.';
    try {
      if (input.confirm !== true) {
        const { confirm: _confirm, ...args } = input;
        const counts = input.action === 'apply_prices' ? await applyFactoryPrices(db, workspaceId, factory.id, true, false) : null;
        return stageApproval(onChunk ?? (() => {}), {
          tool: 'factory_pricing', toolkit_id: 'admin-misc', input: args,
          title: `Change the pricing of ${factory.name}?`,
          summary: counts ? `${what} New: ${counts.new ?? 0}, changed: ${counts.change ?? 0}, need a choice: ${counts.choose ?? 0}, not in the list: ${counts.none ?? 0}.` : `${what}.`,
        });
      }
      if (input.action === 'set_discount') {
        const { error: e } = await db.rpc('set_price_list_terms', {
          p_workspace_id: workspaceId, p_supplier: list[0]?.supplier ?? now.suppliers[0], p_doc_id: list[0]?.doc_id ?? null,
          p_percents: input.our_discounts, p_role: null,
        });
        if (e) return JSON.stringify({ error: e.message });
      }
      if (input.action === 'set_retail') {
        const { error: e } = await db.rpc('save_factory_price_terms', {
          p_workspace_id: workspaceId, p_company_id: factory.id, p_retail_basis: input.retail_basis ?? now.retail_basis,
          p_markup_pct: input.margin_pct ?? now.markup_pct, p_price_label: now.price_label, p_suppliers: now.linked_by_hand ? now.suppliers : null,
        });
        if (e) return JSON.stringify({ error: e.message });
      }
      const all = input.action === 'apply_prices';
      const counts = all || now.applied > 0 ? await applyFactoryPrices(db, workspaceId, factory.id, false, !all) : {};
      return JSON.stringify({ success: true, factory: factory.name, change: what, product_prices: counts });
    } catch (e) {
      return JSON.stringify({ error: e instanceof Error ? e.message : 'The prices could not be updated.' });
    }
  },
  {
    name: 'factory_pricing',
    description: 'View or change how a factory is priced from its ingested price lists (owner/admin only): the discount we buy at, whether retail is the factory list price or our cost plus a margin, and saving those prices on its products. Never invent a discount or margin: the user states it. The user approves every change.',
    schema: z.object({
      action: z.enum(['view', 'set_discount', 'set_retail', 'apply_prices']).describe('view; set_discount = what the factory takes off its list for us; set_retail = how our selling price is set; apply_prices = save the list prices on its products.'),
      factory: z.string().min(2).describe('Factory name.'),
      our_discounts: z.array(z.number().gt(0).lt(100)).max(6).optional().describe('Our discount steps in order, e.g. [50] or [50,10]. An empty list removes the discount.'),
      price_list: z.string().optional().describe('Part of one price list title. Omit for the default of the whole supplier.'),
      retail_basis: z.enum(['list_price', 'markup']).optional().describe('list_price = sell at the factory list price; markup = our cost plus margin_pct.'),
      margin_pct: z.number().nonnegative().optional().describe('Margin on our cost, in percent.'),
      confirm: z.boolean().optional().describe('Do NOT set — the Approve/Decline card sets confirm:true on approval.'),
    }),
  },
);

export const createCustomerDiscountsTool = (
  userId: string,
  workspaceId: string,
  userJwt: string | undefined,
  onChunk?: (chunk: any) => void,
) => tool(
  async (input) => {
    const db = callerDbClient(userJwt, userId);
    const { data: before, error } = await db.rpc('list_customer_price_terms', { p_subject_type: input.customer_type, p_subject_id: input.customer_id });
    if (error) return JSON.stringify({ error: error.message });
    if (input.action === 'view') return JSON.stringify(before);
    if (!input.factory && !input.category_key) return JSON.stringify({ error: 'State a factory, a category, or both.' });
    if (input.action === 'set' && input.discount_pct == null) return JSON.stringify({ error: 'State the discount.' });
    const factory = input.factory ? await findFactory(db, workspaceId, input.factory) : null;
    if (factory && 'error' in factory) return JSON.stringify({ error: factory.error });
    const pct = input.action === 'set' ? input.discount_pct! : null;
    if (input.confirm !== true) {
      const { confirm: _confirm, ...args } = input;
      const { data: room } = await db.rpc('discount_floor_check', {
        p_workspace_id: workspaceId, p_factory_company_id: factory?.id ?? null, p_category_key: input.category_key ?? null, p_pct: pct,
      });
      const scope = [factory?.name, input.category_key?.replace(/_/g, ' ')].filter(Boolean).join(', ');
      return stageApproval(onChunk ?? (() => {}), {
        tool: 'customer_discounts', toolkit_id: 'admin-misc', input: args,
        title: pct == null ? `Remove the discount on ${scope}?` : `Give ${pct}% off ${scope}?`,
        summary: pct != null && Number(room?.below_cost) > 0
          ? `${room.below_cost} of ${room.priced} prices would fall below our cost. The most for all of them is ${room.max_pct}%.`
          : 'Taken off our retail price for this customer.',
      });
    }
    const { error: saveErr } = await db.rpc('set_customer_price_term', {
      p_subject_type: input.customer_type, p_subject_id: input.customer_id, p_factory_company_id: factory?.id ?? null,
      p_category_key: input.category_key ?? null, p_discount_pct: pct,
    });
    if (saveErr) return JSON.stringify({ error: saveErr.message });
    return JSON.stringify({ success: true });
  },
  {
    name: 'customer_discounts',
    description: 'View, set or remove the discount one customer gets on a factory or a product category, off our retail price (owner/admin only). The customer is a CRM company, a CRM contact, or a sub-account workspace. Never invent a percentage: the user states it. The user approves every change.',
    schema: z.object({
      action: z.enum(['view', 'set', 'remove']).describe('What to do.'),
      customer_type: z.enum(['company', 'contact', 'workspace']).describe('company or contact from the CRM, or workspace for a sub-account.'),
      customer_id: z.string().uuid().describe('Id of that company, contact or workspace.'),
      factory: z.string().optional().describe('Factory name. Omit for every factory.'),
      category_key: z.string().optional().describe('Product category key, e.g. tiles. Omit for every category.'),
      discount_pct: z.number().min(0).max(100).optional().describe('Percent off retail.'),
      confirm: z.boolean().optional().describe('Do NOT set — the Approve/Decline card sets confirm:true on approval.'),
    }),
  },
);
