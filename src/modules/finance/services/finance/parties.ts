import { supabase } from '@/integrations/supabase/client';
import { pageAll } from './readAll';
import type { Invoice } from './types/invoice';
import type { PaymentWithAllocation } from './types/payment';
import type { SupplierBill } from './types/expense';
import type { PartyRow } from './types/planning';
import type { PartyLedgerRow } from './types/report';
import { paymentsMethods } from './payments';

export const partiesMethods = {
  /**
   * Business rollup: a person (CRM contact) can be attached to a company via
   * crm_company_contacts (is_primary marks the main one). When a contact is
   * chosen as the billing party on ANY document (invoice / receipt / receivable
   * / payable …), the document must be issued to that BUSINESS, not the person.
   * Returns the contact's primary company_id, or null when the contact is a
   * standalone individual. Prefers is_primary, then the oldest link.
   */
  async resolvePrimaryCompanyId(contactId: string): Promise<string | null> {
    if (!contactId) return null;
    const { data, error } = await supabase
      .from('crm_company_contacts')
      .select('company_id, is_primary, created_at')
      .eq('contact_id', contactId)
      .order('is_primary', { ascending: false })
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return (data?.company_id as string | undefined) ?? null;
  },

  /**
   * THE billing party of a document, with the business rollup applied — call this, never
   * `resolvePrimaryCompanyId` directly, wherever a document's party is written.
   */
  async resolveBillingParty(party: {
    companyId?: string | null;
    contactId?: string | null;
  }): Promise<{ companyId: string | null; contactId: string | null }> {
    if (party.companyId) return { companyId: party.companyId, contactId: null };
    if (!party.contactId) return { companyId: null, contactId: null };
    const rolled = await partiesMethods.resolvePrimaryCompanyId(party.contactId);
    // A standalone individual has no company and stays a contact party. Not a gap.
    return rolled ? { companyId: rolled, contactId: null } : { companyId: null, contactId: party.contactId };
  },

  async listParties(opts: {
    workspaceId: string;
    role?: 'customer' | 'supplier' | 'both' | 'all';
    search?: string;
  }): Promise<PartyRow[]> {
    return pageAll<PartyRow>((from, to) => {
      let q = supabase.from('vw_finance_parties').select('*').eq('workspace_id', opts.workspaceId);
      if (opts.role === 'customer') q = q.eq('is_customer', true);
      if (opts.role === 'supplier') q = q.eq('is_supplier', true);
      if (opts.role === 'both') q = q.eq('is_customer', true).eq('is_supplier', true);
      if (opts.search) q = q.ilike('display_name', `%${opts.search}%`);
      return q.order('receivable_outstanding', { ascending: false }).order('party_id', { ascending: true }).range(from, to);
    });
  },

  /**
   * One party's documents for the Finance drill-down.
   *
   * Payments come through `listPayments` rather than a bare `select('*')` so each row carries what
   * it was APPLIED to (`settled`) and what is still on account (`unallocated`). Without that, a
   * deposit taken against an order showed up as an unexplained amount: it counts towards no
   * invoice, so every tile on the page reads €0 next to it.
   */
  async getPartyDetail(opts: { workspaceId: string; partyType: 'company'|'contact'; partyId: string }): Promise<{
    party: PartyRow | null;
    invoices: Invoice[];
    bills: SupplierBill[];
    payments: PaymentWithAllocation[];
  }> {
    const partyP = supabase.from('vw_finance_parties').select('*')
      .eq('workspace_id', opts.workspaceId)
      .eq('party_type', opts.partyType)
      .eq('party_id', opts.partyId)
      .maybeSingle();

    const invoicesP = opts.partyType === 'company'
      ? supabase.from('invoices').select('*').eq('customer_company_id', opts.partyId).order('issued_at', { ascending: false, nullsFirst: false })
      : supabase.from('invoices').select('*').eq('customer_contact_id', opts.partyId).order('issued_at', { ascending: false, nullsFirst: false });

    const billsP = opts.partyType === 'company'
      ? supabase.from('supplier_bills').select('*').eq('supplier_company_id', opts.partyId).order('issued_at', { ascending: false, nullsFirst: false })
      : supabase.from('supplier_bills').select('*').eq('supplier_contact_id', opts.partyId).order('issued_at', { ascending: false, nullsFirst: false });

    const paymentsP = paymentsMethods.listPayments({
      workspaceId: opts.workspaceId,
      counterpartyCompanyId: opts.partyType === 'company' ? opts.partyId : undefined,
      counterpartyContactId: opts.partyType === 'contact' ? opts.partyId : undefined,
    });

    const [party, invs, bills, payments] = await Promise.all([partyP, invoicesP, billsP, paymentsP]);
    if (party.error) throw party.error;
    if (invs.error) throw invs.error;
    if (bills.error) throw bills.error;
    return {
      party: (party.data ?? null) as PartyRow | null,
      invoices: (invs.data ?? []) as Invoice[],
      bills: (bills.data ?? []) as SupplierBill[],
      payments,
    };
  },

  /** customer/supplier running ledger (καρτέλα): chronological debit/credit entries. */
  async getPartyLedger(input: {
    workspaceId: string; side: 'customer' | 'supplier';
    companyId?: string | null; contactId?: string | null; from: string; to: string;
    includeOrders?: boolean;
  }): Promise<PartyLedgerRow[]> {
    const { data, error } = await supabase.rpc('finance_party_ledger', {
      p_workspace_id: input.workspaceId, p_side: input.side,
      p_company_id: input.companyId ?? null, p_contact_id: input.contactId ?? null,
      p_from: input.from, p_to: input.to, p_include_orders: input.includeOrders ?? false,
    });
    if (error) throw error;
    return (data ?? []) as PartyLedgerRow[];
  },

  /** carry-forward balance (Προηγούμενα Σύνολα): net debit-credit of all entries before `before`.
   *  `includeOrders` has to match the `getPartyLedger` call it is summed with — see there. */
  async getPartyOpeningBalance(input: {
    workspaceId: string; side: 'customer' | 'supplier';
    companyId?: string | null; contactId?: string | null; before: string;
    includeOrders?: boolean;
  }): Promise<number> {
    const { data, error } = await supabase.rpc('finance_party_opening_balance', {
      p_workspace_id: input.workspaceId, p_side: input.side,
      p_company_id: input.companyId ?? null, p_contact_id: input.contactId ?? null,
      p_before: input.before, p_include_orders: input.includeOrders ?? false,
    });
    if (error) throw error;
    return Number(data ?? 0);
  },
};
