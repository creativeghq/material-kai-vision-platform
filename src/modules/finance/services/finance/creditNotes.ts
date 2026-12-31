import { supabase } from '@/integrations/supabase/client';
import { edgeError } from '@/utils/edgeError';
import { round2, extractNet, vatCategory } from '@/modules/finance/lib/vatMath';
import type { CreditNote, SupplierCreditNote } from './types/invoice';

export const creditNotesMethods = {
  /**
   * Issue a standalone correlated credit note (myDATA 5.1). Splits the gross amount into
   * net+VAT using the invoice's VAT rate, then calls issue_credit_note, which creates the
   * note + line + a netting allocation that reduces the invoice's amount_due (and flips it
   * to credit_noted when fully covered). The original invoice stays immutable.
   * Pass submitFiscal to immediately transmit it to the workspace's legal connector.
   */
  async createCreditNote(input: {
    workspaceId?: string;
    invoiceId: string;
    amount: number;          // gross (net + VAT) — used only when `lines` is omitted
    currency?: string;
    reason: string;
    correlated?: boolean;    // 5.1 (correlated, default) vs 5.2
    submitFiscal?: boolean;
    /** Explicit per-line credit (preferred — credits specific invoice lines/quantities).
     *  When omitted, a single synthetic line is derived from `amount` at the invoice VAT rate. */
    lines?: Array<{
      source_invoice_item_id?: string | null; product_id?: string | null; description: string;
      sku?: string | null; unit?: string | null; quantity: number; unit_price: number;
      net_value: number; vat_amount: number; vat_category?: number | null; vat_percent?: number | null;
      income_classification_type?: string | null; income_classification_category?: string | null;
    }>;
  }): Promise<{ credit_note_id: string; credit_note_number: string | null; fiscal_submitted: boolean; fiscal_error?: string }> {
    const lines = input.lines?.length ? input.lines : await creditNotesMethods.creditLinesForAmount(input.invoiceId, input.amount, input.reason);
    const { data: cnId, error } = await supabase.rpc('issue_credit_note', {
      p_invoice_id: input.invoiceId,
      p_lines: lines,
      p_reason: input.reason,
      p_correlated: input.correlated ?? true,
    });
    if (error) throw error;

    const { data: issued } = await supabase.from('credit_notes').select('credit_note_number').eq('id', cnId as string).maybeSingle();

    let fiscalSubmitted = false;
    let fiscalError: string | undefined;
    if (input.submitFiscal) {
      // The note already exists + nets the invoice regardless, but DON'T silently
      // swallow a myDATA transmission failure — surface it so the caller can warn
      // the operator instead of reporting a clean success on an untransmitted note.
      try { await creditNotesMethods.submitCreditNoteFiscal(cnId as string); fiscalSubmitted = true; }
      catch (e: any) { fiscalError = e?.message ?? 'myDATA transmission failed'; }
    }
    return { credit_note_id: cnId as string, credit_note_number: issued?.credit_note_number ?? null, fiscal_submitted: fiscalSubmitted, fiscal_error: fiscalError };
  },

  /** The single whole-amount line for an invoice with no stored lines, at the invoice's VAT rate. */
  async creditLinesForAmount(invoiceId: string, amount: number, reason: string) {
    const { data: inv, error } = await supabase
      .from('invoices')
      .select('vat_rate')
      .eq('id', invoiceId)
      .single();
    if (error) throw error;
    const rate = Number((inv as any)?.vat_rate ?? 24);
    const net = round2(extractNet(amount, rate));
    const vat = round2(amount - net);
    // myDATA VAT category — EXACT rate→category map via the shared vatMath helper
    // (matches supabase/functions/_shared/fiscal/invoice-builder.ts). A `>=` ladder
    // here mislabelled the reduced-island rates 17/9/4.
    const vatCat = vatCategory(rate);
    return [{
      description: reason || 'Credit',
      quantity: 1,
      unit_price: net,
      net_value: net,
      vat_percent: rate,
      vat_category: vatCat,
      vat_amount: vat,
    }];
  },

  /** Transmit an existing credit note to the workspace's legal connector (myDATA 5.1). */
  async submitCreditNoteFiscal(creditNoteId: string): Promise<any> {
    const { data, error } = await supabase.functions.invoke('finance-issue-invoice', {
      body: { credit_note_id: creditNoteId, submit_fiscal: true },
    });
    if (error) throw await edgeError(error);
    return data;
  },

  async listCreditNotes(opts: { workspaceId?: string; invoiceId?: string } = {}): Promise<CreditNote[]> {
    let q = supabase.from('credit_notes').select('*').order('issued_at', { ascending: false });
    if (opts.workspaceId) q = q.eq('workspace_id', opts.workspaceId);
    if (opts.invoiceId) q = q.eq('invoice_id', opts.invoiceId);
    const { data, error } = await q;
    if (error) throw error;
    return (data ?? []) as CreditNote[];
  },

  /**
   * Record a SUPPLIER credit note (πιστωτικό προμηθευτή) against a supplier bill.
   * The supplier issues + transmits these to myDATA; we only record them to relieve our
   * payable. `issue_supplier_credit_note` writes the note + a netting allocation, so the
   * bill's amount_due drops via the shared recompute trigger. `externalMark` captures the
   * supplier's own myDATA MARK for reconciliation.
   */
  async issueSupplierCreditNote(input: {
    workspaceId: string;
    /** Link to a recorded supplier bill (nets its payable) OR omit for a standalone note. */
    supplierBillId?: string | null;
    /** Required when no bill is linked — the supplier the note is from. */
    supplier?: { type: 'company' | 'contact'; id: string } | null;
    currency?: string | null;
    issuedAt?: string | null;
    categoryId?: string | null;
    markPaid?: boolean;
    reason?: string;
    externalMark?: string;
    lines: Array<{
      product_id?: string | null; description: string; quantity: number; unit_price: number;
      net_value: number; vat_amount: number; vat_category?: number | null; vat_percent?: number | null;
      unit?: string | null; sku?: string | null;
    }>;
  }): Promise<string> {
    const { data, error } = await supabase.rpc('issue_supplier_credit_note', {
      p_supplier_bill_id: input.supplierBillId ?? null,
      p_lines: input.lines,
      p_reason: input.reason ?? null,
      p_external_mark: input.externalMark ?? null,
      p_workspace_id: input.workspaceId,
      p_supplier_company_id: input.supplier?.type === 'company' ? input.supplier.id : null,
      p_supplier_contact_id: input.supplier?.type === 'contact' ? input.supplier.id : null,
      p_currency: input.currency ?? 'EUR',
      p_issued_at: input.issuedAt ?? null,
      p_category_id: input.categoryId ?? null,
      p_mark_paid: input.markPaid ?? false,
    });
    if (error) throw error;
    return data as string;
  },

  async listSupplierCreditNotes(opts: { workspaceId?: string; supplierBillId?: string } = {}): Promise<SupplierCreditNote[]> {
    let q = supabase.from('supplier_credit_notes')
      .select('*, crm_companies!supplier_credit_notes_supplier_company_id_fkey(name), crm_contacts!supplier_credit_notes_supplier_contact_id_fkey(name), supplier_bills!supplier_credit_notes_supplier_bill_id_fkey(supplier_bill_number)')
      .order('issued_at', { ascending: false });
    if (opts.workspaceId) q = q.eq('workspace_id', opts.workspaceId);
    if (opts.supplierBillId) q = q.eq('supplier_bill_id', opts.supplierBillId);
    const { data, error } = await q;
    if (error) throw error;
    return ((data ?? []) as any[]).map(({ crm_companies, crm_contacts, supplier_bills, ...cn }) => ({
      ...cn,
      supplier_name: crm_companies?.name ?? crm_contacts?.name ?? null,
      supplier_bill_number: supplier_bills?.supplier_bill_number ?? null,
    })) as SupplierCreditNote[];
  },
};
