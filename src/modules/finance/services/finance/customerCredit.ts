import { supabase } from '@/integrations/supabase/client';
import type { CreditRelease } from './types/payment';

export const customerCreditMethods = {
  /** Customer open balance: sum of open-invoice amount_due − sum of unallocated inbound payments. */
  async getCustomerBalance(workspaceId: string, party: { companyId?: string | null; contactId?: string | null; excludeInvoiceId?: string | null }): Promise<{
    open_invoices_due: number; customer_credit: number; net_balance: number; currency: string;
  }> {
    const { data, error } = await supabase.rpc('get_customer_open_balance', {
      p_workspace_id: workspaceId,
      p_company_id: party.companyId ?? null,
      p_contact_id: party.contactId ?? null,
      p_exclude_invoice_id: party.excludeInvoiceId ?? null,
    });
    if (error) throw error;
    return data as any;
  },

  /**
   * One party's credit position — read straight off `vw_finance_parties`, so the order panel,
   * the Parties list and the nightly sweep all answer "is there money to release here?" the same
   * way. Returns null when the party has no row (nothing invoiced, nothing paid).
   */
  async getPartyCreditPosition(workspaceId: string, party: { companyId?: string | null; contactId?: string | null }): Promise<{
    party_type: 'company' | 'contact'; party_id: string; display_name: string;
    on_account_credit: number; credit_releasable: boolean; receivable_outstanding: number;
  } | null> {
    const partyType = party.companyId ? 'company' : 'contact';
    const partyId = party.companyId ?? party.contactId;
    if (!partyId) return null;
    const { data, error } = await supabase.from('vw_finance_parties')
      .select('party_type, party_id, display_name, on_account_credit, credit_releasable, receivable_outstanding')
      .eq('workspace_id', workspaceId)
      .eq('party_type', partyType)
      .eq('party_id', partyId)
      .maybeSingle();
    if (error) throw error;
    if (!data) return null;
    const r = data as any;
    return {
      party_type: r.party_type, party_id: r.party_id, display_name: r.display_name,
      on_account_credit: Number(r.on_account_credit ?? 0),
      credit_releasable: !!r.credit_releasable,
      receivable_outstanding: Number(r.receivable_outstanding ?? 0),
    };
  },

  /**
   * Claim the right to nudge somebody about this party's leftover credit.
   *
   * TRUE at most once per party per cooldown window, shared with the nightly sweep — closing four
   * orders for the same customer in one afternoon must not produce four notifications about one
   * €400. The RPC stamps the claim itself, so a caller that forgets to check cannot double-fire.
   */
  async claimCreditPrompt(workspaceId: string, party: { partyType: 'company' | 'contact'; partyId: string }, amount: number, cooldownDays = 30): Promise<boolean> {
    const { data, error } = await supabase.rpc('finance_claim_credit_prompt', {
      p_workspace_id: workspaceId,
      p_party_type: party.partyType,
      p_party_id: party.partyId,
      p_amount: amount,
      p_cooldown_days: cooldownDays,
    });
    if (error) throw error;
    return data === true;
  },

  /** Stop holding a party's leftover on-account money: release it to income. */
  async releaseCustomerCredit(input: {
    workspaceId: string;
    companyId?: string | null;
    contactId?: string | null;
    amount?: number | null;
    categoryId?: string | null;
    currency?: string;
    notes?: string | null;
  }): Promise<{ released: number; release_id: string | null }> {
    const { data, error } = await supabase.rpc('release_customer_credit', {
      p_workspace_id: input.workspaceId,
      p_company_id: input.companyId ?? undefined,
      p_contact_id: input.contactId ?? undefined,
      p_amount: input.amount ?? undefined,
      p_category_id: input.categoryId ?? undefined,
      p_currency: input.currency ?? 'EUR',
      p_notes: input.notes ?? undefined,
    });
    if (error) throw error;
    const r = (data ?? {}) as { released?: number; release_id?: string | null };
    return { released: Number(r.released ?? 0), release_id: r.release_id ?? null };
  },

  /** Undo a release — the allocations cascade away and the credit reappears on the party's account. */
  async reverseCreditRelease(releaseId: string): Promise<number> {
    const { data, error } = await supabase.rpc('reverse_credit_release', { p_release_id: releaseId });
    if (error) throw error;
    return Number((data as { reversed?: number } | null)?.reversed ?? 0);
  },

  /** Credit already released to income for a party (newest first) — the audit trail + undo list. */
  async listCreditReleases(workspaceId: string, party: { companyId?: string | null; contactId?: string | null } = {}): Promise<CreditRelease[]> {
    let q = supabase.from('finance_credit_releases').select('*')
      .eq('workspace_id', workspaceId)
      .order('released_at', { ascending: false });
    if (party.companyId) q = q.eq('counterparty_company_id', party.companyId);
    else if (party.contactId) q = q.eq('counterparty_contact_id', party.contactId);
    const { data, error } = await q;
    if (error) throw error;
    return (data ?? []) as CreditRelease[];
  },

  /** Effective order/credit limits for a buyer (per-customer override → workspace default). */
  async getBuyerFinanceLimits(opts: { workspaceId: string; companyId?: string; contactId?: string }): Promise<{
    credit_limit: number | null;
    min_order_value: number | null;
    payment_terms_days: number | null;
    warn_over_credit_limit: boolean;
    block_over_credit_limit: boolean;
    block_min_order: boolean;
    block_unpaid_invoice: boolean;
  }> {
    const { data, error } = await supabase.rpc('get_buyer_finance_limits', {
      p_workspace_id: opts.workspaceId,
      p_company_id: opts.companyId ?? null,
      p_contact_id: opts.contactId ?? null,
    });
    if (error) throw error;
    return data as any;
  },
};
