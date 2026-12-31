import { supabase } from '@/integrations/supabase/client';
import { pageAll } from './readAll';
import { edgeError } from '@/utils/edgeError';
import { EmailSendError } from '@/modules/email/services/emailService';
import { unwrapEmailSendError } from '@/modules/email/lib/emailSenderGate';
import { compareInvoicesNewestFirst } from '@/modules/finance/lib/invoiceOrder';
import type {
  InvoiceStatus, Invoice, InvoiceItem, InvoiceWithItems, CreditNote, InvoiceLineCost,
} from './types/invoice';
import type { Payment, PaymentAllocation, PaymentWithAllocation } from './types/payment';
import { SETTLED_OUTSIDE_LABEL } from './labels';

/**
 * Fire the invoice_issued / receipt_issued flow (notify workspace + email customer) for a
 * freshly-issued document. These are SERVER_ONLY_EVENTS in flow-engine — the browser is
 * forbidden from emitting them (a client emit 403s and is silently dropped), so we relay through
 * the finance-issue-invoice edge function, which emits from trusted server code. Fire-and-forget:
 * a flow hiccup must never break issuance.
 */
async function emitDocumentIssuedEvent(invoiceId: string): Promise<void> {
  try {
    await supabase.functions.invoke('finance-issue-invoice', {
      body: { emit_issued: { invoice_id: invoiceId } },
    });
  } catch { /* flow emit is best-effort */ }
}

/**
 * Every `invoice_items` column the browser may select. `unit_cost_snapshot`, `line_cost` and
 * `line_margin` are NOT among them — not selectable by `authenticated` at all since #358, so
 * `select('*')` fails outright rather than over-sharing. Cost arrives via `invoiceItemCosts()`.
 */
const INVOICE_ITEM_SELECT = [
  'id', 'invoice_id', 'product_id', 'source_quote_item_id', 'description', 'sku', 'unit',
  'quantity', 'unit_price', 'discounted_price', 'line_total', 'added_at', 'vat_category',
  'net_value', 'vat_amount', 'income_classification_type', 'income_classification_category',
  'measurement_unit_code', 'selected_attributes', 'selected_color', 'selected_size',
  'withheld_amount', 'withheld_category', 'fees_amount', 'fees_category', 'stamp_duty_amount',
  'stamp_duty_category', 'other_taxes_amount', 'other_taxes_category', 'deductions_amount',
  'line_comments', 'vat_exemption_category', 'taric_code', 'country_of_origin', 'net_mass_kg',
  'invoice_detail_type', 'rec_type', 'configured_options', 'product_configuration_id', 'cost_code_id',
].join(', ');

export const invoicesMethods = {
  async listInvoices(opts: {
    workspaceId?: string;
    status?: InvoiceStatus[];
    customerContactId?: string;
    customerCompanyId?: string;
    limit?: number;
  } = {}): Promise<Invoice[]> {
    const build = () => {
      let q = supabase.from('invoices').select('*').order('issued_at', { ascending: false, nullsFirst: false }).order('id');
      if (opts.workspaceId) q = q.eq('workspace_id', opts.workspaceId);
      if (opts.status && opts.status.length > 0) q = q.in('status', opts.status);
      if (opts.customerContactId) q = q.eq('customer_contact_id', opts.customerContactId);
      if (opts.customerCompanyId) q = q.eq('customer_company_id', opts.customerCompanyId);
      return q;
    };
    if (!opts.limit) return (await pageAll<Invoice>((from, to) => build().range(from, to))).sort(compareInvoicesNewestFirst);
    const { data, error } = await build().limit(opts.limit);
    if (error) throw error;
    return ((data ?? []) as Invoice[]).sort(compareInvoicesNewestFirst);
  },

  /** "Send email" — email the invoice summary + MARK/QR to the customer. */
  async sendInvoiceEmail(invoiceId: string, to?: string): Promise<{ data: any; error: any }> {
    const { data, error } = await supabase.functions.invoke('finance-send-invoice-email', { body: { invoice_id: invoiceId, to } });
    // Surface a typed error so UI can open the Connect-email gate on `workspace_sender_required`.
    if (error) { const { code, message } = await unwrapEmailSendError(error); throw new EmailSendError(message, (code as any) ?? 'unknown'); }
    return { data, error };
  },

  async sendInvoiceReminder(invoiceId: string): Promise<{ sent_to: string }> {
    const { data, error } = await supabase.functions.invoke('finance-send-invoice-email', { body: { invoice_id: invoiceId, mode: 'reminder' } });
    if (error) { const { code, message } = await unwrapEmailSendError(error); throw new EmailSendError(message, (code as any) ?? 'unknown'); }
    if (data?.ok === false) throw new Error(data.error ?? 'Reminder not sent');
    return { sent_to: data?.sent_to };
  },

  async sendDocumentEmail(kind: 'credit_note' | 'delivery_note', id: string, to?: string): Promise<{ sent_to: string }> {
    const { data, error } = await supabase.functions.invoke('finance-send-document-email', { body: { [`${kind}_id`]: id, to } });
    if (error) { const { code, message } = await unwrapEmailSendError(error); throw new EmailSendError(message, (code as any) ?? 'unknown'); }
    if (data?.ok === false) throw new Error(data.error ?? 'Email not sent');
    return { sent_to: data?.sent_to };
  },

  /** Render (or fetch cached) the customer-facing invoice PDF. Returns a 7-day signed URL. */
  async generateInvoicePdf(invoiceId: string, regenerate = false): Promise<{ pdf_url: string | null; pdf_storage_path: string | null }> {
    const { data, error } = await supabase.functions.invoke('finance-invoice-pdf', { body: { invoice_id: invoiceId, regenerate } });
    if (error) throw await edgeError(error);
    if (data && data.ok === false) throw new Error(data.error || 'PDF generation failed');
    return { pdf_url: data?.pdf_url ?? null, pdf_storage_path: data?.pdf_storage_path ?? null };
  },

  /** The EN 16931 UBL file for an invoice or credit note, built from the same derivation as the myDATA envelope. */
  async fetchInvoiceEn16931(id: string, kind: 'invoice' | 'credit_note' = 'invoice'): Promise<{ file_name: string; xml: string; warnings: string[] }> {
    const { data, error } = await supabase.functions.invoke('finance-invoice-pdf', {
      body: { ...(kind === 'invoice' ? { invoice_id: id } : { credit_note_id: id }), format: 'en16931' },
    });
    if (error) throw await edgeError(error);
    if (!data?.xml) throw new Error(data?.error || 'EN 16931 file not available');
    return { file_name: data.file_name, xml: data.xml, warnings: data.warnings ?? [] };
  },

  /** Render (or fetch cached) the credit-note PDF (5.1/5.2). */
  async generateCreditNotePdf(creditNoteId: string, regenerate = false): Promise<{ pdf_url: string | null }> {
    const { data, error } = await supabase.functions.invoke('finance-invoice-pdf', { body: { credit_note_id: creditNoteId, regenerate } });
    if (error) throw await edgeError(error);
    if (data && data.ok === false) throw new Error(data.error || 'PDF generation failed');
    return { pdf_url: data?.pdf_url ?? null };
  },

  async deleteDraftInvoice(invoiceId: string): Promise<void> {
    const { error } = await supabase.rpc('delete_draft_invoice', { p_invoice_id: invoiceId });
    if (error) throw error;
  },

  /** "Use as template" — clone an invoice into a fresh DRAFT (no fiscal/MARK). */
  async duplicateInvoice(invoiceId: string): Promise<string> {
    const src = await invoicesMethods.getInvoice(invoiceId);
    const row = src as unknown as Record<string, unknown>;
    const { data: taxes, error: taxReadErr } = await supabase.from('invoice_taxes')
      .select('tax_type, tax_category, underlying_value, tax_amount, reduces_payable, label, sort_order')
      .eq('invoice_id', invoiceId);
    if (taxReadErr) throw taxReadErr;
    // Derived draft number only — the gapless myDATA series/aa is allocated at issue by
    // mark_invoice_issued, never when a draft (or template clone) is created.
    const { data: draftNumber, error: numErr } = await supabase.rpc('next_invoice_number', {
      p_workspace_id: src.workspace_id,
    });
    if (numErr) throw numErr;
    const { data: inv, error: insErr } = await supabase
      .from('invoices')
      .insert({
        workspace_id: src.workspace_id,
        internal_number: draftNumber as string,
        series: null,
        series_number: null,
        status: 'draft',
        customer_contact_id: src.customer_contact_id,
        customer_company_id: src.customer_company_id,
        currency: src.currency,
        vat_rate: src.vat_rate,
        document_type: row.document_type ?? null,
        branch_code: row.branch_code ?? 0,
        payment_terms_days: src.payment_terms_days,
        payment_method_code: row.payment_method_code ?? null,
        payment_method_info: row.payment_method_info ?? null,
        prices_include_vat: row.prices_include_vat,
        paid_upfront: row.paid_upfront,
        cash_discount_pct: row.cash_discount_pct,
        category_id: src.category_id,
        doc_language: row.doc_language,
        print_terms: row.print_terms,
        customer_address_unit_id: row.customer_address_unit_id ?? null,
        template_id: src.template_id,
        template_colors: src.template_colors,
        subtotal_net: src.subtotal_net,
        vat_amount: src.vat_amount,
        total: src.total,
        notes: src.notes,
        custom_fields: row.custom_fields ?? {},
      } as any)
      .select()
      .single();
    if (insErr) throw insErr;
    // The whole line, minus its identity and the two generated columns. `unit_cost_snapshot` rides
    // along from getInvoice: without it the copy would show 100% margin.
    const items = src.items.map((item) => {
      const { id: _id, added_at: _added, source_quote_item_id: _quoteLine, line_cost: _cost, line_margin: _margin, ...line } = item;
      return { ...line, invoice_id: inv.id };
    });
    const { error: itemsErr } = items.length ? await supabase.from('invoice_items').insert(items) : { error: null };
    const { error: taxErr } = itemsErr ? { error: null } : await supabase.rpc('set_invoice_document_taxes', {
      p_invoice_id: inv.id, p_rows: taxes ?? [],
    });
    const cause = itemsErr ?? taxErr;
    if (cause) {
      const { error: undoErr } = await supabase.rpc('delete_draft_invoice', { p_invoice_id: inv.id });
      throw undoErr ? new Error(`${cause.message}. The incomplete draft ${draftNumber as string} is still in Invoices; delete it there.`) : cause;
    }
    return inv.id as string;
  },

  async getInvoice(invoiceId: string): Promise<InvoiceWithItems> {
    const { data: invoice, error: invErr } = await supabase
      .from('invoices')
      .select('*')
      .eq('id', invoiceId)
      .single();
    if (invErr) throw invErr;

    // Listed, not starred: `unit_cost_snapshot`, `line_cost` and `line_margin` are not selectable
    // by the browser (#358), so `select('*')` fails outright. The cost comes back through the
    // gated RPC below and is merged in — dropping it would make a duplicated invoice read as 100%
    // margin, which is the failure the clone comment already warns about.
    const { data: items, error: itemsErr } = await supabase
      .from('invoice_items')
      .select(INVOICE_ITEM_SELECT)
      .eq('invoice_id', invoiceId)
      .order('added_at', { ascending: true });
    if (itemsErr) throw itemsErr;
    const lineCosts = await invoicesMethods.invoiceItemCosts([invoiceId]);
    const itemsWithCost = (items ?? []).map((it: any) => {
      const cost = lineCosts.get(it.id);
      return {
        ...it,
        unit_cost_snapshot: cost?.unit_cost_snapshot ?? null,
        // SQL counts an unknown cost as 0, which would read as 100% profit.
        line_cost: cost?.unit_cost_snapshot == null ? null : cost.line_cost,
        line_margin: cost?.unit_cost_snapshot == null ? null : cost.line_margin,
      };
    });

    const { data: allocs, error: allocsErr } = await supabase
      .from('payment_allocations')
      .select('*, payment:payments(*, bank_account:finance_bank_accounts(name))')
      .eq('invoice_id', invoiceId);
    if (allocsErr) throw allocsErr;

    const payments: PaymentWithAllocation[] = [];
    if (allocs) {
      const byPayment = new Map<string, PaymentWithAllocation>();
      for (const a of allocs as Array<PaymentAllocation & { payment: Payment & { bank_account?: { name: string } | null } }>) {
        if (!a.payment) continue;
        const existing = byPayment.get(a.payment.id);
        if (existing) {
          existing.allocations.push({ ...a, payment: undefined } as unknown as PaymentAllocation);
        } else {
          byPayment.set(a.payment.id, {
            ...a.payment,
            bank_account_name: a.payment.settled_outside ? SETTLED_OUTSIDE_LABEL : (a.payment.bank_account?.name ?? null),
            allocations: [{ ...a, payment: undefined } as unknown as PaymentAllocation],
          });
        }
      }
      payments.push(...byPayment.values());
    }

    const { data: creditNotes, error: creditNotesErr } = await supabase
      .from('credit_notes')
      .select('*')
      .eq('invoice_id', invoiceId)
      .order('issued_at', { ascending: false });
    if (creditNotesErr) throw creditNotesErr;

    return {
      ...(invoice as Invoice),
      items: itemsWithCost as InvoiceItem[],
      payments,
      credit_notes: (creditNotes ?? []) as CreditNote[],
    };
  },

  /** Our cost of one unit on an invoice line; null clears it. Internal, so allowed after issue too. */
  async setInvoiceLineCost(itemId: string, unitCost: number | null): Promise<InvoiceLineCost> {
    const { data, error } = await (supabase as any).rpc('set_invoice_line_cost', { p_item_id: itemId, p_unit_cost: unitCost });
    if (error) throw error;
    const r = (data as InvoiceLineCost[] | null)?.[0];
    if (!r) throw new Error('The line was not found.');
    return r.unit_cost_snapshot == null
      ? { unit_cost_snapshot: null, line_cost: null, line_margin: null }
      : { unit_cost_snapshot: Number(r.unit_cost_snapshot), line_cost: Number(r.line_cost), line_margin: Number(r.line_margin) };
  },

  /** Per-line COGS for a set of invoices, keyed by invoice_item id. */
  async invoiceItemCosts(invoiceIds: string[]): Promise<Map<string, InvoiceLineCost>> {
    const ids = [...new Set(invoiceIds.filter(Boolean))];
    if (ids.length === 0) return new Map();
    const { data, error } = await (supabase as any).rpc('get_invoice_item_costs', { p_invoice_ids: ids });
    if (error) {
      console.error('[financeService] get_invoice_item_costs failed - cost is unknown, not zero:', error);
      return new Map();
    }
    const out = new Map<string, InvoiceLineCost>();
    for (const r of (data ?? []) as Array<InvoiceLineCost & { invoice_item_id: string }>) {
      out.set(r.invoice_item_id, {
        unit_cost_snapshot: r.unit_cost_snapshot != null ? Number(r.unit_cost_snapshot) : null,
        line_cost: r.line_cost != null ? Number(r.line_cost) : null,
        line_margin: r.line_margin != null ? Number(r.line_margin) : null,
      });
    }
    return out;
  },

  async issueInvoiceFromQuote(
    quoteId: string,
    opts: { issueNow?: boolean } = {},
  ): Promise<{ invoice_id: string; invoice: Invoice | null }> {
    const { data, error } = await supabase.functions.invoke('finance-issue-invoice', {
      body: {
        quote_id: quoteId,
        issue_now: opts.issueNow === true,
      },
    });
    if (error) throw await edgeError(error);
    return data as { invoice_id: string; invoice: Invoice | null };
  },

  /** Issue a draft invoice, on the date the operator chose (#351 B3). */
  async markInvoiceIssued(invoiceId: string, issuedOn?: string | null): Promise<void> {
    let issuedAt: string | null = null;
    if (issuedOn && /^\d{4}-\d{2}-\d{2}$/.test(issuedOn)) {
      const [y, m, d] = issuedOn.split('-').map(Number);
      issuedAt = new Date(y, m - 1, d, 12, 0, 0).toISOString();
    }
    const { error } = await supabase.rpc('mark_invoice_issued', {
      p_invoice_id: invoiceId,
      p_issued_at: issuedAt,
    });
    if (error?.hint === 'buyer_address_missing') {
      throw Object.assign(new Error(error.message), { body: { buyer: JSON.parse(error.details) } });
    }
    if (error) throw error;
    // Notify the workspace + email the customer via the seeded flow (fire-and-forget).
    void emitDocumentIssuedEvent(invoiceId);
  },

  async updateInvoice(invoiceId: string, patch: Partial<Invoice>): Promise<Invoice> {
    const allowed: Record<string, any> = {
      due_at: patch.due_at,
      payment_terms_days: patch.payment_terms_days ?? undefined,
      notes: patch.notes,
    };
    // Tools → Change category. Only set when explicitly provided (incl. null to clear),
    // so a generic patch never accidentally nulls the category. (Financial fields stay
    // locked by the DB immutability guard regardless.)
    if ('category_id' in patch) allowed.category_id = (patch as any).category_id;
    /**
     * Which job this invoice is revenue for (#378 L2). `get_project_pnl` reads billed revenue off
     * exactly this column, so an invoice that never gets one leaves the job showing cost and no
     * income. It was writable only from inside the project until now, and an invoice raised from a
     * project-linked order arrives with it already set (#378 Phase 1) — this is how it gets
     * CORRECTED, and how an invoice that predates its project joins one.
     */
    if ('project_id' in patch) allowed.project_id = (patch as any).project_id;
    const { data, error } = await supabase
      .from('invoices')
      .update(allowed)
      .eq('id', invoiceId)
      .select()
      .single();
    if (error) throw error;
    return data as Invoice;
  },
};
