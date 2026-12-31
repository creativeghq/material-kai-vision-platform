import { supabase } from '@/integrations/supabase/client';
import type { AgeBucket, AgingRow, CustomerAgingBuckets } from './types/report';

export const agingMethods = {
  /** Open customer items + credit held, derived in SQL from the party ledger (Parties reads the same). */
  async getReceivablesAging(workspaceId: string): Promise<AgingRow[]> {
    const { data, error } = await supabase.rpc('get_receivables_aging', { p_workspace_id: workspaceId });
    if (error) throw error;
    return (data ?? []).map((r): AgingRow => ({
      id: r.id,
      workspace_id: workspaceId,
      entry_kind: r.entry_kind as AgingRow['entry_kind'],
      party_type: r.party_type as AgingRow['party_type'],
      party_id: r.party_id,
      party_name: r.party_name,
      internal_number: r.doc_number ?? undefined,
      description: r.doc_number,
      currency: r.currency,
      total: Number(r.total),
      amount_paid: Number(r.amount_paid),
      amount_due: Number(r.amount_due),
      due_at: r.due_at,
      effective_due_at: r.effective_due_at,
      due_from_terms: r.due_from_terms,
      issued_at: r.issued_at,
      status: r.status,
      age_bucket: r.age_bucket as AgeBucket,
      days_overdue: r.days_overdue,
      category_id: r.category_id,
      category_name: r.category_name,
    }));
  },

  async getApAging(workspaceId?: string): Promise<AgingRow[]> {
    let q = supabase.from('vw_ap_aging').select('*').order('days_overdue', { ascending: false });
    if (workspaceId) q = q.eq('workspace_id', workspaceId);
    const { data, error } = await q;
    if (error) throw error;
    return (data ?? []) as AgingRow[];
  },

  /**
   * Per-customer AR aging buckets (0-30 / 31-90 / 90+ days past due, plus not-due).
   * One row per customer with an open balance; lets staff see how aged each
   * customer's debt is at a glance. Optionally scope to a single party.
   */
  async getCustomerAgingBuckets(opts?: {
    workspaceId?: string;
    companyId?: string;
    contactId?: string;
  }): Promise<CustomerAgingBuckets[]> {
    let q = supabase
      .from('vw_customer_aging_buckets')
      .select('*')
      .order('total_outstanding', { ascending: false });
    if (opts?.workspaceId) q = q.eq('workspace_id', opts.workspaceId);
    if (opts?.companyId) q = q.eq('customer_company_id', opts.companyId);
    if (opts?.contactId) q = q.eq('customer_contact_id', opts.contactId);
    const { data, error } = await q;
    if (error) throw error;
    return (data ?? []) as CustomerAgingBuckets[];
  },

  async getCustomerAccount(opts: { contactId?: string; companyId?: string }): Promise<{
    quoteCount: number;
    quotedTotal: number;
    acceptedTotal: number;
    invoicedTotal: number;
    paidTotal: number;
    outstandingTotal: number;
  } | null> {
    let q = supabase.from('vw_customer_account_summary').select('*');
    if (opts.contactId) q = q.eq('customer_contact_id', opts.contactId);
    if (opts.companyId) q = q.eq('customer_company_id', opts.companyId);
    const { data, error } = await q.limit(1).maybeSingle();
    if (error) throw error;
    if (!data) return null;
    const row = data as any;
    return {
      quoteCount: row.quote_count ?? 0,
      quotedTotal: row.quoted_total ?? 0,
      acceptedTotal: row.accepted_total ?? 0,
      invoicedTotal: row.invoiced_total ?? 0,
      paidTotal: row.paid_total ?? 0,
      outstandingTotal: row.outstanding_total ?? 0,
    };
  },

  async getSupplierAccount(opts: { contactId?: string; companyId?: string }): Promise<{
    poCount: number;
    orderedTotal: number;
    billedTotal: number;
    paidTotal: number;
    outstandingTotal: number;
  } | null> {
    let q = supabase.from('vw_supplier_account_summary').select('*');
    if (opts.contactId) q = q.eq('supplier_contact_id', opts.contactId);
    if (opts.companyId) q = q.eq('supplier_company_id', opts.companyId);
    const { data, error } = await q.limit(1).maybeSingle();
    if (error) throw error;
    if (!data) return null;
    const row = data as any;
    return {
      poCount: row.po_count ?? 0,
      orderedTotal: row.ordered_total ?? 0,
      billedTotal: row.billed_total ?? 0,
      paidTotal: row.paid_total ?? 0,
      outstandingTotal: row.outstanding_total ?? 0,
    };
  },
};
