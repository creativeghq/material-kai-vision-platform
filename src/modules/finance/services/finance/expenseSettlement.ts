import { supabase } from '@/integrations/supabase/client';
import { inChunks, pageAll, readPartyNames } from './readAll';
import type { PayableExpense, ExpenseSettlement } from './types/expense';
import type { AttachablePayment } from './types/payment';
import { paymentsMethods } from './payments';

export const expenseSettlementMethods = {
  // An expense IS a supplier bill, and `payment_allocations.supplier_bill_id` is the ONE
  // settlement ledger for it: a BEFORE trigger guards over-allocation and an AFTER trigger
  // derives the bill's amount_paid / status / paid_at from the allocation rows. So every
  // method here either writes an allocation or reads one — none of them re-derives "what is
  // still owed" independently.
  /** Expenses annotated with their Inbox origin (and a resolved payee name), newest first. */
  async listPayableExpenses(
    workspaceId: string,
    opts: { inboxOnly?: boolean; unlinkedOnly?: boolean; ids?: string[]; includeSettled?: boolean } = {},
  ): Promise<PayableExpense[]> {
    if (opts.ids && opts.ids.length === 0) return [];
    const build = () => {
      let q = supabase
        .from('supplier_bills')
        .select('id, supplier_bill_number, supplier_company_id, supplier_contact_id, supplier_name, currency, total, amount_paid, amount_due, issued_at, due_at, status, category_id, notes, order_id')
        .eq('workspace_id', workspaceId)
        .order('issued_at', { ascending: false, nullsFirst: false }).order('id');
      if (opts.ids) q = q.in('id', opts.ids);
      // Both links: `order_id` is the purchase it is part of, `covers_order_id` the sale whose cost it
      // is. Checking one let a cost land on two orders (#351 C2).
      if (opts.unlinkedOnly) q = q.is('order_id', null).is('covers_order_id', null);
      if (!opts.includeSettled) q = q.not('status', 'in', '("void","paid")').gt('amount_due', 0);
      return q;
    };
    const rows = await pageAll<any>((from, to) => build().range(from, to));
    if (rows.length === 0) return [];

    // The Inbox link is held on the document side only, so this is the reverse lookup.
    const [inbound, nameOf] = await Promise.all([
      inChunks<any>(rows.map((r) => r.id), (chunk) => supabase
        .from('inbound_documents')
        .select('id, mark, issuer_name, issuer_vat, series, aa, issue_date, created_supplier_bill_id')
        .eq('workspace_id', workspaceId)
        .in('created_supplier_bill_id', chunk)),
      readPartyNames(rows.map((r) => ({ companyId: r.supplier_company_id, contactId: r.supplier_contact_id }))),
    ]);
    const inboxByBill = new Map<string, PayableExpense['inbox']>();
    for (const d of inbound) {
      inboxByBill.set(d.created_supplier_bill_id, {
        document_id: d.id, mark: d.mark, issuer_name: d.issuer_name ?? null, issuer_vat: d.issuer_vat ?? null,
        series: d.series ?? null, aa: d.aa ?? null, issue_date: d.issue_date ?? null,
      });
    }

    const out: PayableExpense[] = rows.map((r) => ({
      ...r,
      party_name: nameOf({ companyId: r.supplier_company_id, contactId: r.supplier_contact_id }) ?? r.supplier_name ?? null,
      inbox: inboxByBill.get(r.id) ?? null,
    }));
    return opts.inboxOnly ? out.filter((e) => e.inbox) : out;
  },

  /** One expense in the same enriched shape, settled or not. */
  async getPayableExpense(expenseId: string): Promise<PayableExpense | null> {
    const { data, error } = await supabase
      .from('supplier_bills').select('workspace_id').eq('id', expenseId).maybeSingle();
    if (error) throw error;
    if (!data) return null;
    const rows = await expenseSettlementMethods.listPayableExpenses((data as any).workspace_id, { ids: [expenseId], includeSettled: true });
    return rows[0] ?? null;
  },

  /**
   * Everything that settled an expense — the reverse view of the allocation ledger. Includes
   * BOTH sources: cash payments and supplier credit notes. They both reduce `amount_due`, so
   * both belong here; returning only the cash is what makes a part-credited bill look like it
   * has money missing.
   */
  async listExpenseSettlements(supplierBillId: string): Promise<ExpenseSettlement[]> {
    const { data, error } = await supabase
      .from('payment_allocations')
      .select(`id, amount,
        payment:payments(id, paid_at, method, currency, reference, notes, bank_account_id, bank_account:finance_bank_accounts(name)),
        supplier_credit_note:supplier_credit_notes(id, supplier_credit_note_number, issued_at, currency, reason)`)
      .eq('supplier_bill_id', supplierBillId);
    if (error) throw error;
    return ((data ?? []) as any[])
      .map((a): ExpenseSettlement | null => {
        if (a.payment) {
          return {
            allocation_id: a.id, source: 'payment', source_id: a.payment.id,
            amount: Number(a.amount), occurred_at: a.payment.paid_at,
            document_number: null, method: a.payment.method ?? null,
            currency: a.payment.currency, reference: a.payment.reference ?? null,
            notes: a.payment.notes ?? null, bank_account_id: a.payment.bank_account_id ?? null,
            bank_account_name: a.payment.bank_account?.name ?? null,
          };
        }
        if (a.supplier_credit_note) {
          return {
            allocation_id: a.id, source: 'supplier_credit_note', source_id: a.supplier_credit_note.id,
            amount: Number(a.amount), occurred_at: a.supplier_credit_note.issued_at,
            document_number: a.supplier_credit_note.supplier_credit_note_number ?? null,
            method: null, currency: a.supplier_credit_note.currency,
            reference: a.supplier_credit_note.reason ?? null, notes: null, bank_account_id: null,
            bank_account_name: null,
          };
        }
        return null;
      })
      .filter((r): r is ExpenseSettlement => r !== null)
      .sort((a, b) => (a.occurred_at < b.occurred_at ? 1 : -1));
  },

  /**
   * Money-out payments already recorded that still have an unallocated remainder — the
   * candidates for "I paid this earlier, attach it to this expense". Filtered to the
   * expense's currency because a cross-currency attach would need a rate we'd be guessing.
   */
  async listAttachablePayments(workspaceId: string, opts: { currency?: string; companyId?: string | null; contactId?: string | null; limit?: number } = {}): Promise<AttachablePayment[]> {
    let q = supabase
      .from('payments')
      .select('id, amount, currency, paid_at, method, reference, counterparty_company_id, counterparty_contact_id, counterparty_name')
      .eq('workspace_id', workspaceId)
      .eq('direction', 'out')
      .order('paid_at', { ascending: false })
      .limit(opts.limit ?? 200);
    if (opts.currency) q = q.eq('currency', opts.currency);
    const { data, error } = await q;
    if (error) throw error;

    const rows = (data ?? []) as any[];
    if (rows.length === 0) return [];
    // The remainder comes from the one SQL derivation, not from re-summing an embedded
    // allocations array — this site and getDepositsOnAccount disagreed on the fallback.
    const remainders = await paymentsMethods.paymentRemainders(rows.map((p) => p.id));
    const withRoom = rows
      .map((p) => {
        const r = remainders.get(p.id);
        return { p, allocated: r?.allocated ?? 0, unallocated: r?.unallocated ?? 0 };
      })
      .filter((r) => r.unallocated > 0.005);
    if (withRoom.length === 0) return [];

    const nameOf = await readPartyNames(withRoom.map((r) => ({ companyId: r.p.counterparty_company_id, contactId: r.p.counterparty_contact_id })));

    const named = withRoom.map(({ p, allocated, unallocated }) => ({
      id: p.id,
      amount: Number(p.amount),
      allocated,
      unallocated,
      currency: p.currency,
      paid_at: p.paid_at,
      method: p.method ?? null,
      reference: p.reference ?? null,
      counterparty_company_id: p.counterparty_company_id ?? null,
      counterparty_contact_id: p.counterparty_contact_id ?? null,
      party_name: nameOf({ companyId: p.counterparty_company_id, contactId: p.counterparty_contact_id }) ?? p.counterparty_name ?? null,
    }));

    // HARD-FILTER to the expense's own supplier, not merely sort them first.
    // Sorting left every unallocated money-out payment in the workspace selectable, so attaching
    // the wrong row settled this supplier's bill with ANOTHER supplier's cash — the exact
    // cross-party reattribution that RecordPaymentDialog hard-scopes against on the customer
    // side. Payments with no counterparty at all are kept: they belong to nobody yet, so
    // attaching one here is how they get attributed.
    if (!opts.companyId && !opts.contactId) return named;
    const isSameParty = (p: AttachablePayment) =>
      (opts.companyId && p.counterparty_company_id === opts.companyId) ||
      (opts.contactId && p.counterparty_contact_id === opts.contactId);
    const isUnattributed = (p: AttachablePayment) =>
      !p.counterparty_company_id && !p.counterparty_contact_id;
    return [...named.filter(isSameParty), ...named.filter(isUnattributed)];
  },

  /**
   * Attach an ALREADY-RECORDED money-out payment to an expense. Server-side RPC because the
   * source side needs guarding — the over-allocation trigger only protects the target, so a
   * raw insert could spread more of a payment than it holds. Omit `amount` to settle as much
   * as both sides allow. Returns the allocation id.
   */
  async attachPaymentToExpense(input: { paymentId: string; supplierBillId: string; amount?: number }): Promise<string> {
    const { data, error } = await supabase.rpc('allocate_payment_to_supplier_bill', {
      p_payment_id: input.paymentId,
      p_supplier_bill_id: input.supplierBillId,
      p_amount: input.amount ?? null,
    });
    if (error) throw error;
    return data as string;
  },

  /** Detach a payment from an expense. The bill's settled state re-derives from the ledger. */
  async detachPaymentFromExpense(allocationId: string): Promise<void> {
    const { error } = await supabase.rpc('deallocate_payment_from_supplier_bill', { p_allocation_id: allocationId });
    if (error) throw error;
  },
};
