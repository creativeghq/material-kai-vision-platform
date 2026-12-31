import { supabase } from '@/integrations/supabase/client';
import { inChunks, pageAll, readPartyNames } from './readAll';
import { edgeError } from '@/utils/edgeError';
import { flowEventService } from '@/services/flows/flowEventService';
import type { PaymentMethod } from '@/modules/finance/paymentVocabulary';
import { resolvePartyContactInfo } from './partyContact';
import type { PaymentDirection, PaymentWithAllocation, PaymentRemainder } from './types/payment';
import { SETTLED_OUTSIDE_LABEL } from './labels';

export const paymentsMethods = {
  /** Payment receipt (απόδειξη είσπραξης) PDF for a recorded payment. */
  async generatePaymentReceiptPdf(paymentId: string, regenerate = false): Promise<{ pdf_url: string | null; pdf_storage_path: string | null; receipt_number: string | null }> {
    const { data, error } = await supabase.functions.invoke('finance-invoice-pdf', { body: { payment_id: paymentId, regenerate } });
    if (error) throw await edgeError(error);
    if (data && data.ok === false) throw new Error(data.error || 'Receipt generation failed');
    return { pdf_url: data?.pdf_url ?? null, pdf_storage_path: data?.pdf_storage_path ?? null, receipt_number: data?.receipt_number ?? null };
  },

  /**
   * (Re)send the payment voucher to the counterparty by email — direction-aware, via Flows (never a
   * hardcoded email-api call). Money IN → the customer's receipt (απόδειξη είσπραξης) through the
   * seeded `payment_received` flow. Money OUT → the supplier's payment voucher (απόδειξη πληρωμής)
   * through the seeded `payment_sent` flow. Returns whether an email was on file for that party (the
   * flow no-ops its email step when there isn't one).
   */
  async emailPaymentReceipt(paymentId: string): Promise<{ emailed: boolean; email: string | null }> {
    const { data: p, error } = await supabase.from('payments')
      .select('id, workspace_id, amount, currency, direction, counterparty_company_id, counterparty_contact_id')
      .eq('id', paymentId).single();
    if (error) throw error;
    const out = (p as any).direction === 'out';
    const party = await resolvePartyContactInfo((p as any).counterparty_company_id, (p as any).counterparty_contact_id);
    const currency = (p as any).currency ?? 'EUR';
    const amount = `${Number((p as any).amount).toFixed(2)} ${currency}`;
    let receiptUrl: string | null = null;
    try { receiptUrl = (await paymentsMethods.generatePaymentReceiptPdf(paymentId)).pdf_url; } catch { /* voucher optional */ }
    if (out) {
      // Supplier payment voucher — the "Paid to" acknowledgment, via the payment_sent flow.
      const receiptLine = receiptUrl ? `<p><a href="${receiptUrl}">Download the payment voucher</a></p>` : '';
      flowEventService.emit('payment_sent', {
        type: 'payment_sent',
        user_id: party.userId ?? undefined,
        supplier_email: party.email ?? undefined,
        supplier_name: party.name ?? undefined,
        payment_id: paymentId,
        amount,
        currency,
        workspace_id: (p as any).workspace_id,
        receipt_url: receiptUrl ?? undefined,
        receipt_line: receiptLine,
        title: `Payment voucher — ${amount}`,
        body: `A payment of ${amount} to ${party.name ?? 'this supplier'} has been recorded. ${receiptUrl ? 'The voucher is attached below.' : ''}`.trim(),
        action_url: '/finance?tab=doc_payments',
      });
      return { emailed: !!party.email, email: party.email ?? null };
    }
    const receiptLine = receiptUrl ? `<p><a href="${receiptUrl}">Download your receipt</a></p>` : '';
    flowEventService.emit('payment_received', {
      type: 'payment_received',
      user_id: party.userId ?? undefined,
      customer_email: party.email ?? undefined,
      customer_name: party.name ?? undefined,
      payment_id: paymentId,
      amount,
      currency,
      workspace_id: (p as any).workspace_id,
      receipt_url: receiptUrl ?? undefined,
      receipt_line: receiptLine,
      title: `Payment receipt — ${amount}`,
      body: `Your payment of ${amount} has been recorded. ${receiptUrl ? 'Your receipt is attached below.' : ''}`.trim(),
      action_url: '/finance?tab=parties',
    });
    return { emailed: !!party.email, email: party.email ?? null };
  },

  async recordPayment(input: {
    workspaceId: string;
    direction: PaymentDirection;
    amount: number;
    currency?: string;
    method?: PaymentMethod;
    paidAt?: string;
    counterpartyContactId?: string | null;
    counterpartyCompanyId?: string | null;
    /** Free-text payee name when the counterparty is NOT a saved CRM company/contact (one-off). */
    counterpartyName?: string | null;
    reference?: string | null;
    notes?: string | null;
    /** Payment currency → workspace base currency, at paid_at. Defaults to 1. */
    fxRateToBase?: number;
    /** Optional finance category. */
    categoryId?: string | null;
    /** Which bank/cash account the money moved through (in → deposited to / out → paid from). */
    bankAccountId?: string | null;
    /** The counterparty's OWN bank (crm_bank_accounts) this money moved to/from — recorded on a
     *  Bank Payment for traceability. Distinct from bankAccountId (your treasury account). */
    counterpartyBankAccountId?: string | null;
    /** Money-in only: generate + email the receipt to the customer (default true). When
     *  false, the payment is recorded silently — no receipt, no customer notification. */
    sendReceipt?: boolean;
    /** Link the payment to an order (drives orders.payment_status). Optional — also back-filled
     *  by the DB when the payment is allocated to that order's invoice/bill. */
    orderId?: string | null;
    /** Settles the documents but never passed through an account tracked here: not counted as cash, no receipt sent. */
    settledOutside?: boolean;
    /**
     * Allocations may sum to LESS than the payment (remainder = customer credit) but not
     * more. `amount` is the value applied to the target in the TARGET's currency; for a
     * cross-currency payment also pass `amount_doc` (payment currency) + `fx_rate`
     * (payment→target). When omitted they default to `amount` / 1 (same-currency).
     */
    allocations: Array<{
      target_id: string; target_type: 'invoice' | 'supplier_bill';
      amount: number; amount_doc?: number; fx_rate?: number;
    }>;
  }): Promise<string> {
    const { data, error } = await supabase.rpc('record_payment_fx', {
      p_workspace_id: input.workspaceId,
      p_direction: input.direction,
      p_amount: input.amount,
      p_currency: input.currency ?? 'EUR',
      p_fx_rate_to_base: input.fxRateToBase ?? 1,
      p_method: input.method ?? null,
      p_paid_at: input.paidAt ?? new Date().toISOString(),
      p_counterparty_contact_id: input.counterpartyContactId ?? null,
      p_counterparty_company_id: input.counterpartyCompanyId ?? null,
      p_reference: input.reference ?? null,
      p_notes: input.notes ?? null,
      p_allocations: input.allocations.map((a) => ({
        target_type: a.target_type,
        target_id: a.target_id,
        amount_doc: a.amount_doc ?? a.amount,
        fx_rate: a.fx_rate ?? 1,
      })),
      p_category_id: input.categoryId ?? null,
      p_bank_account_id: input.bankAccountId ?? null,
      p_order_id: input.orderId ?? null,
      p_settled_outside: input.settledOutside ?? false,
    });
    if (error) throw error;
    // The RPC doesn't carry the counterparty bank / ad-hoc payee name — stamp them on the created row.
    const postInsert: Record<string, unknown> = {};
    if (input.counterpartyBankAccountId) postInsert.counterparty_bank_account_id = input.counterpartyBankAccountId;
    if (input.counterpartyName && !input.counterpartyCompanyId && !input.counterpartyContactId) postInsert.counterparty_name = input.counterpartyName;
    if (Object.keys(postInsert).length > 0 && data) {
      // `error` is checked here like every other write in this file. Discarding it dropped the
      // counterparty bank account and the one-off payee name silently — the payment then showed
      // a blank party while recordPayment reported success. Not fatal (the payment itself is
      // committed by the RPC above, and rolling it back would be worse), so it throws only after
      // the money is safely recorded, which is what makes the omission visible instead of silent.
      const { error: postErr } = await supabase.from('payments').update(postInsert).eq('id', data as string);
      if (postErr) {
        throw new Error(
          `Payment ${data} was recorded, but its counterparty details could not be saved: ${postErr.message}. `
          + 'Edit the payment to add them — do NOT record it again.',
        );
      }
    }
    // Payment received → generate the receipt + notify/email the customer via the seeded
    // flow (fire-and-forget). Only for inbound money, and only when sendReceipt isn't
    // opted out — when false the payment is recorded silently.
    if (input.direction === 'in' && input.sendReceipt !== false && !input.settledOutside) {
      const paymentId = data as string;
      void (async () => {
        try {
          const party = await resolvePartyContactInfo(input.counterpartyCompanyId, input.counterpartyContactId);
          const amount = `${Number(input.amount).toFixed(2)} ${input.currency ?? 'EUR'}`;
          // Generate the payment receipt (απόδειξη είσπραξης) so the customer email can link it.
          let receiptUrl: string | null = null;
          try { receiptUrl = (await paymentsMethods.generatePaymentReceiptPdf(paymentId)).pdf_url; } catch { /* receipt optional */ }
          const receiptLine = receiptUrl ? `<p><a href="${receiptUrl}">Download your receipt</a></p>` : '';
          flowEventService.emit('payment_received', {
            type: 'payment_received',
            user_id: party.userId ?? undefined,
            customer_email: party.email ?? undefined,
            customer_name: party.name ?? undefined,
            payment_id: paymentId,
            amount,
            currency: input.currency ?? 'EUR',
            workspace_id: input.workspaceId,
            receipt_url: receiptUrl ?? undefined,
            receipt_line: receiptLine,
            title: `Payment received — ${amount}`,
            body: `A payment of ${amount}${party.name ? ` from ${party.name}` : ''} has been recorded.`,
            action_url: '/finance?tab=parties',
          });
        } catch { /* best-effort */ }
      })();
    }
    // Place whatever this payment did NOT settle explicitly onto what is still owed. Without this
    // call the sweep existed but nothing invoked it, so cash recorded against no document sat as
    // on-account credit forever next to the very order it had paid for (ORD-2026-0002: €2,854
    // received, €0 allocated, until a migration and a since-removed button placed it by hand).
    await paymentsMethods.sweepUnallocated(input.workspaceId);
    return data as string;
  },

  /** How much of each payment is still unallocated — the ONE derivation, read from SQL. */
  async paymentRemainders(paymentIds?: string[]): Promise<Map<string, PaymentRemainder>> {
    if (paymentIds && paymentIds.length === 0) return new Map();
    const { data, error } = await supabase.rpc('get_payment_remainders', {
      p_payment_ids: paymentIds ?? null,
    });
    if (error) throw error;
    return new Map((data ?? []).map((r) => [r.payment_id, {
      payment_id: r.payment_id,
      amount: Number(r.amount),
      allocated: Number(r.allocated),
      unallocated: Number(r.unallocated),
      currency: r.currency,
    }]));
  },

  /**
   * Settle every unallocated payment remainder in the workspace against what is open — invoices
   * first (a formal debt outranks an un-invoiced order), then same-currency orders, oldest first.
   * Idempotent, and best-effort by design: the money is already committed by the time this runs,
   * so a failure here must not surface as "the payment failed". It leaves the remainder visible as
   * on-account credit, which is the honest fallback.
   */
  async sweepUnallocated(workspaceId: string): Promise<number> {
    try {
      const { data, error } = await supabase.rpc('auto_allocate_workspace', { p_workspace_id: workspaceId });
      if (error) throw error;
      return Number((data as any)?.placed) || 0;
    } catch (err) {
      console.error('auto-allocation sweep failed; remainder stays on account', err);
      return 0;
    }
  },

  async listPayments(opts: {
    workspaceId?: string;
    direction?: PaymentDirection;
    counterpartyContactId?: string;
    counterpartyCompanyId?: string;
    limit?: number;
  } = {}): Promise<PaymentWithAllocation[]> {
    const build = () => {
      let q = supabase
        .from('payments')
        .select('*, allocations:payment_allocations(*, invoice:invoices(internal_number:display_number), supplier_bill:supplier_bills(supplier_bill_number, supplier_name), allocated_order:orders(order_number)), order:orders(order_number), bank_account:finance_bank_accounts(name, kind)')
        .order('paid_at', { ascending: false }).order('id');
      if (opts.workspaceId) q = q.eq('workspace_id', opts.workspaceId);
      if (opts.direction) q = q.eq('direction', opts.direction);
      if (opts.counterpartyContactId) q = q.eq('counterparty_contact_id', opts.counterpartyContactId);
      if (opts.counterpartyCompanyId) q = q.eq('counterparty_company_id', opts.counterpartyCompanyId);
      return q;
    };
    let rows: any[];
    if (opts.limit) {
      const { data, error } = await build().limit(opts.limit);
      if (error) throw error;
      rows = data ?? [];
    } else {
      rows = await pageAll<any>((from, to) => build().range(from, to));
    }
    const nameOf = await readPartyNames(rows.map((r) => ({ companyId: r.counterparty_company_id, contactId: r.counterparty_contact_id })));
    // Carry the DERIVED remainder so the list formats it instead of re-summing the embedded
    // allocations itself — DocumentsPage did, with its own third variant of the arithmetic.
    const remainders = await paymentsMethods.paymentRemainders(rows.map((r) => r.id));

    return rows.map((r) => ({
      ...r,
      unallocated: remainders.get(r.id)?.unallocated ?? 0,
      order_number: r.order?.order_number ?? null,
      bank_account_name: r.settled_outside ? SETTLED_OUTSIDE_LABEL : (r.bank_account?.name ?? null),
      party_name: nameOf({ companyId: r.counterparty_company_id, contactId: r.counterparty_contact_id }) ?? r.counterparty_name ?? null,
      settled: (r.allocations ?? []).map((a: any) => {
        if (a.invoice_id) {
          return { kind: 'invoice' as const, id: a.invoice_id, amount: Number(a.amount ?? 0), label: a.invoice?.internal_number ?? 'Invoice' };
        }
        if (a.supplier_bill_id) {
          return {
            kind: 'expense' as const, id: a.supplier_bill_id, amount: Number(a.amount ?? 0),
            label: a.supplier_bill?.supplier_bill_number || a.supplier_bill?.supplier_name || 'Expense',
          };
        }
        if (a.order_id) {
          return { kind: 'order' as const, id: a.order_id, amount: Number(a.amount ?? 0), label: a.allocated_order?.order_number ?? 'Order' };
        }
        return null;
      }).filter(Boolean) as PaymentWithAllocation['settled'],
    })) as PaymentWithAllocation[];
  },

  async deletePayment(paymentId: string): Promise<void> {
    // Allocations cascade automatically; status-keeper trigger fires on each delete.
    const { error } = await supabase.from('payments').delete().eq('id', paymentId);
    if (error) throw error;
  },

  /** Correct a payment's METADATA only — bank account, method, date, reference, notes.
   *  Amount / direction / allocations are immutable here: they drive invoice settlement
   *  and treasury balances, so a value change goes through delete/return + re-record. */
  async updatePayment(paymentId: string, patch: {
    bankAccountId?: string | null; method?: PaymentMethod | null;
    paidAt?: string; reference?: string | null; notes?: string | null;
  }): Promise<void> {
    const upd: Record<string, any> = {};
    if (patch.bankAccountId !== undefined) upd.bank_account_id = patch.bankAccountId;
    if (patch.method !== undefined) upd.method = patch.method;
    if (patch.paidAt !== undefined) upd.paid_at = patch.paidAt;
    if (patch.reference !== undefined) upd.reference = patch.reference;
    if (patch.notes !== undefined) upd.notes = patch.notes;
    if (Object.keys(upd).length === 0) return;
    const { error } = await supabase.from('payments').update(upd).eq('id', paymentId);
    if (error) throw error;
  },

  /** The invoices a payment is allocated to, with their myDATA transmission state.
   *  A non-null `fiscal_mark` means the invoice is transmitted → it can't be deleted,
   *  only reversed with a credit note (return). Drives the delete-vs-return branch. */
  async getPaymentInvoiceAllocations(paymentId: string): Promise<Array<{
    amount: number; invoice_id: string; internal_number: string | null;
    currency: string | null; total: number | null; fiscal_mark: string | null; status: string | null;
  }>> {
    // payment_allocations has no `target_type` column — the target is whichever *_id FK is set.
    // Invoice allocations are the rows with a non-null invoice_id (the embed resolves via that FK).
    const { data, error } = await supabase
      .from('payment_allocations')
      .select('amount, invoice_id, invoice:invoices(id, internal_number:display_number, currency, total, fiscal_mark, status)')
      .eq('payment_id', paymentId)
      .not('invoice_id', 'is', null);
    if (error) throw error;
    return (data ?? [])
      .filter((r: any) => r.invoice)
      .map((r: any) => ({
        amount: Number(r.amount), invoice_id: r.invoice.id, internal_number: r.invoice.internal_number,
        currency: r.invoice.currency, total: r.invoice.total, fiscal_mark: r.invoice.fiscal_mark, status: r.invoice.status,
      }));
  },

  /** Money in / out across every payment, one row per currency — never summed across them. */
  async getCashTotals(workspaceId: string): Promise<Array<{ currency: string; money_in: number; money_out: number; net: number }>> {
    const { data, error } = await supabase.rpc('get_cash_totals', { p_workspace_id: workspaceId });
    if (error) throw error;
    return (data ?? []).map((r) => ({ currency: r.currency, money_in: Number(r.money_in), money_out: Number(r.money_out), net: Number(r.net) }));
  },

  /**
   * Money received but NOT yet turned into a document — customer deposits / on-account credit.
   * = inbound payments whose allocated-to-invoices amount is less than the payment, i.e. the
   * unallocated remainder. This is cash held as a liability (revenue isn't recognised until a
   * receipt/invoice is issued), so it never shows in P&L/AR — this surfaces it + lets you reconcile.
   */
  async getDepositsOnAccount(workspaceId: string): Promise<{
    /** Largest single-currency bucket — NOT a cross-currency sum. Prefer `totals`. */
    total: number; currency: string;
    /** One entry per currency present, largest first. Never sum across these. */
    totals: Array<{ currency: string; total: number }>;
    rows: Array<{ payment_id: string; paid_at: string; amount: number; unallocated: number; currency: string; reference: string | null; credit_number: string | null; order_id: string | null; order_number: string | null; party_name: string | null }>;
  }> {
    type Pay = { id: string; amount: number; currency: string; paid_at: string; reference: string | null; credit_number: string | null; order_id: string | null; counterparty_company_id: string | null; counterparty_contact_id: string | null; counterparty_name: string | null };
    const payments = await pageAll<Pay>((from, to) => supabase.from('payments')
      .select('id, amount, currency, paid_at, reference, credit_number, order_id, counterparty_company_id, counterparty_contact_id, counterparty_name')
      .eq('workspace_id', workspaceId).eq('direction', 'in')
      .order('paid_at', { ascending: false }).order('id')
      .range(from, to));
    if (payments.length === 0) return { total: 0, currency: 'EUR', totals: [], rows: [] };
    const ids = payments.map((p) => p.id);

    const remainders = new Map<string, PaymentRemainder>();
    for (let i = 0; i < ids.length; i += 500) {
      for (const [k, v] of await paymentsMethods.paymentRemainders(ids.slice(i, i + 500))) remainders.set(k, v);
    }

    const orderIds = [...new Set(payments.map((p) => p.order_id).filter(Boolean))] as string[];
    const [orders, nameOf] = await Promise.all([
      inChunks<{ id: string; order_number: string | null }>(orderIds, (chunk) => supabase.from('orders').select('id, order_number').in('id', chunk)),
      readPartyNames(payments.map((p) => ({ companyId: p.counterparty_company_id, contactId: p.counterparty_contact_id }))),
    ]);
    const omap = new Map(orders.map((o) => [o.id, o.order_number]));

    const rows = payments.map((p) => {
      const unallocated = remainders.get(p.id)?.unallocated ?? 0;
      return {
        payment_id: p.id, paid_at: p.paid_at, amount: Number(p.amount), unallocated, currency: p.currency,
        reference: p.reference, credit_number: p.credit_number, order_id: p.order_id, order_number: p.order_id ? (omap.get(p.order_id) ?? null) : null,
        party_name: nameOf({ companyId: p.counterparty_company_id, contactId: p.counterparty_contact_id }) ?? p.counterparty_name,
      };
    }).filter((r) => r.unallocated > 0.005);

    // Per-currency totals. `total` used to sum EVERY unallocated remainder regardless of currency
    // and label the result with `rows[0].currency` — whichever the NEWEST deposit happened to be —
    // so the "Received, not yet invoiced" card and the AR credit netting presented a mixed sum
    // under one symbol, and the resulting credit rows netted against euro receivables.
    // `total`/`currency` are kept for callers that have not been updated, but they now describe
    // only the LARGEST single-currency bucket rather than a meaningless cross-currency sum.
    const byCurrency = new Map<string, number>();
    for (const r of rows) {
      byCurrency.set(r.currency, Math.round(((byCurrency.get(r.currency) ?? 0) + r.unallocated) * 100) / 100);
    }
    const totals = [...byCurrency.entries()]
      .map(([currency, total]) => ({ currency, total }))
      .sort((a, b) => b.total - a.total);
    return {
      total: totals[0]?.total ?? 0,
      currency: totals[0]?.currency ?? 'EUR',
      totals,
      rows,
    };
  },
};
