import { supabase } from '@/integrations/supabase/client';
import { pageAll } from './readAll';
import type { PaymentMethod } from '@/modules/finance/paymentVocabulary';
import { getErrorMessage } from '@/utils/errorText';
import type { SupplierBillStatus, SupplierBill, PnlExclusionKind } from './types/expense';
import { paymentsMethods } from './payments';

export const supplierBillsMethods = {
  async createSupplierBill(input: {
    workspaceId: string;
    supplierBillNumber?: string;
    supplierCompanyId?: string;
    supplierContactId?: string;
    /** One-off supplier name when the supplier is NOT a saved CRM company/contact. */
    supplierName?: string | null;
    currency?: string;
    subtotalNet: number;
    vatAmount: number;
    total: number;
    issuedAt?: string;
    dueAt?: string;
    notes?: string;
    /** Optional finance category (expense side) — required for the bill to appear in P&L per category. */
    categoryId?: string | null;
    /** Optional purchase order this bill is matched against (drives 3-way match). */
    orderId?: string;
    /** Optional project this cost belongs to. */
    projectId?: string | null;
    /**
     * Optional SALES order this cost was incurred FOR. Deliberately not `orderId`: that one is the
     * PURCHASE order this bill invoices and `compute_three_way_match` joins on it, so pointing it at
     * a customer's order would corrupt the match.
     */
    coversOrderId?: string | null;
    /** The expense card this cost is filed against. Reporting only — moves no money. */
    tripReportId?: string | null;
    /** The building this cost is for. Independent of `projectId`. */
    propertyId?: string | null;
    excludeFromPnl?: boolean;
  }): Promise<SupplierBill> {
    const { data, error } = await supabase
      .from('supplier_bills')
      .insert({
        workspace_id: input.workspaceId,
        supplier_bill_number: input.supplierBillNumber ?? null,
        supplier_company_id: input.supplierCompanyId ?? null,
        supplier_contact_id: input.supplierContactId ?? null,
        supplier_name: (input.supplierCompanyId || input.supplierContactId) ? null : (input.supplierName?.trim() || null),
        currency: input.currency ?? 'EUR',
        subtotal_net: input.subtotalNet,
        vat_amount: input.vatAmount,
        total: input.total,
        issued_at: input.issuedAt ?? null,
        due_at: input.dueAt ?? null,
        notes: input.notes ?? null,
        category_id: input.categoryId ?? null,
        order_id: input.orderId ?? null,
        project_id: input.projectId ?? null,
        covers_order_id: input.coversOrderId ?? null,
        trip_report_id: input.tripReportId ?? null,
        property_id: input.propertyId ?? null,
        exclude_from_pnl: input.excludeFromPnl === true,
      })
      .select()
      .single();
    if (error) throw error;
    return data as SupplierBill;
  },

  async setDocumentPnlExclusion(kind: PnlExclusionKind, id: string, exclude: boolean): Promise<void> {
    const { error } = await supabase.rpc('set_document_pnl_exclusion', { p_kind: kind, p_id: id, p_exclude: exclude });
    if (error) throw error;
  },

  /**
   * Edit a bill's DOCUMENT metadata after creation — the fields the supplier's paper/PDF
   * invoice supplies (bill #, issue/due dates) plus category and notes. Bills recorded
   * manually from an order usually lack the supplier's own invoice number (myDATA-created
   * ones get `IN-<MARK>` stamped automatically); this is the backfill path.
   */
  async updateSupplierBillMeta(supplierBillId: string, patch: {
    supplierBillNumber?: string | null;
    issuedAt?: string | null;
    dueAt?: string | null;
    /**
     * The day the document arrived on our desk (#444). From 1 July 2030 that date starts a
     * five-day statutory clock under ViDA's new art. 263, and it is NOT the issue date -- a
     * supplier's invoice dated the 1st that reaches us on the 20th has two different facts on it.
     */
    receivedOn?: string | null;
    categoryId?: string | null;
    /**
     * Cost code — how this cost is classified in the job's own breakdown. Separate from
     * `categoryId`, which is the accounting category: a plumber's invoice is category
     * "Subcontractors" for the books and code "05.2 Plumbing & drainage" for the job, and a
     * cost report built on either one alone answers a different question.
     */
    costCodeId?: string | null;
    notes?: string | null;
    excludeFromPnl?: boolean;
    /**
     * "What is this cost for?" — re-answered after the fact (#378 L1). Until this existed the
     * link could only be written at the moment the expense was born, so a transport invoice that
     * landed a week after the goods, customs, or a second supplier on the same job had no route
     * onto the order or the project it belonged to except from the order's own side.
     */
    link?: {
      projectId: string | null;
      /** The PURCHASE order this bill invoices, or rides along with as a cost of. */
      orderId: string | null;
      /** The SALES order this cost was incurred FOR — never `orderId`, which three-way match joins on. */
      coversOrderId: string | null;
      tripReportId: string | null;
      propertyId: string | null;
    };
  }): Promise<void> {
    const row: Record<string, string | boolean | null> = {};
    if ('supplierBillNumber' in patch) row.supplier_bill_number = patch.supplierBillNumber?.trim() || null;
    if ('issuedAt' in patch) row.issued_at = patch.issuedAt || null;
    if ('dueAt' in patch) row.due_at = patch.dueAt || null;
    if ('receivedOn' in patch) row.received_on = patch.receivedOn || null;
    if ('categoryId' in patch) row.category_id = patch.categoryId || null;
    if ('costCodeId' in patch) row.cost_code_id = patch.costCodeId || null;
    if ('notes' in patch) row.notes = patch.notes?.trim() || null;
    if (patch.excludeFromPnl !== undefined) row.exclude_from_pnl = patch.excludeFromPnl;
    if (patch.link) {
      row.project_id = patch.link.projectId;
      row.order_id = patch.link.orderId;
      row.covers_order_id = patch.link.coversOrderId;
      row.trip_report_id = patch.link.tripReportId;
      row.property_id = patch.link.propertyId;
    }
    if (Object.keys(row).length === 0) return;
    const { error } = await supabase.from('supplier_bills').update(row).eq('id', supplierBillId);
    if (error) throw error;
  },

  /**
   * Record a business operating expense (rent, utilities, fees, …). An expense IS a supplier
   * bill — the canonical spend record that feeds Payables (AP aging) and the P&L per category.
   * Party is optional (many operating costs have no CRM supplier). When `paidNow` is set, the
   * matching money-out payment is booked and allocated to the bill in the same step, so it
   * settles immediately (drops out of AP) and hits cash-out; otherwise it stays an open payable.
   */
  async createExpense(input: {
    workspaceId: string;
    categoryId: string;
    description?: string;
    reference?: string;
    supplierCompanyId?: string;
    supplierContactId?: string;
    /** One-off payee name when the supplier is NOT a saved CRM company/contact. */
    supplierName?: string | null;
    currency?: string;
    subtotalNet: number;
    vatAmount: number;
    issuedAt?: string;
    dueAt?: string;
    notes?: string;
    /** When true, also record the outgoing payment now (bill is created as paid). */
    paidNow?: boolean;
    paidFromBankAccountId?: string | null;
    paymentMethod?: PaymentMethod;
    paidAt?: string;
    /** The supplier's own bank (crm_bank_accounts) the money was paid to, on a Bank Payment. */
    counterpartyBankAccountId?: string | null;
    /** Paid by this bank-feed line: the payment carries its provider_ref, so it is booked once. */
    paidFromBankLineId?: string | null;
    /** Link this expense (the cost of goods) to the order it belongs to, so it shows on the order. */
    orderId?: string | null;
    /** What the cost is FOR — a project, and/or the customer's sales order it was incurred against. */
    projectId?: string | null;
    coversOrderId?: string | null;
    /** …or an expense card, or a building. Filing links: neither changes a single figure. */
    tripReportId?: string | null;
    propertyId?: string | null;
    excludeFromPnl?: boolean;
  }): Promise<{ billId: string; paymentId: string | null; paymentError: string | null }> {
    // A supplier bill needs a payee — a saved CRM supplier OR a one-off free-text name.
    if (!input.supplierCompanyId && !input.supplierContactId && !input.supplierName?.trim()) {
      throw new Error('An expense needs a supplier / payee.');
    }
    const currency = input.currency ?? 'EUR';
    const subtotalNet = Number((input.subtotalNet || 0).toFixed(2));
    const vatAmount = Number((input.vatAmount || 0).toFixed(2));
    const total = Number((subtotalNet + vatAmount).toFixed(2));

    const bill = await supplierBillsMethods.createSupplierBill({
      workspaceId: input.workspaceId,
      supplierBillNumber: input.reference || undefined,
      supplierCompanyId: input.supplierCompanyId,
      supplierContactId: input.supplierContactId,
      supplierName: input.supplierName,
      currency,
      subtotalNet,
      vatAmount,
      total,
      issuedAt: input.issuedAt,
      dueAt: input.dueAt,
      // `supplier_bills` has no description column, so Description has to ride in notes. The old
      // `notes ?? description` DISCARDED Description whenever Notes was also filled — the expense
      // then showed nothing about what it was actually for. Both are kept, Description first
      // because it is the shorter "what was this" line.
      notes: [input.description?.trim(), input.notes?.trim()].filter(Boolean).join('\n\n') || undefined,
      categoryId: input.categoryId,
      orderId: input.orderId ?? undefined,
      projectId: input.projectId ?? null,
      coversOrderId: input.coversOrderId ?? null,
      tripReportId: input.tripReportId ?? null,
      propertyId: input.propertyId ?? null,
      excludeFromPnl: input.excludeFromPnl,
    });

    /** The bill above is COMMITTED (#351 C3). */
    let paymentId: string | null = null;
    let paymentError: string | null = null;
    if (input.paidNow && total > 0 && input.paidFromBankLineId) {
      const { data, error } = await supabase.rpc('attach_payment_to_supplier_bill', {
        p_bill_id: bill.id, p_feed_row_id: input.paidFromBankLineId,
      });
      if (error) paymentError = error.message;
      else paymentId = (data as { payment_id?: string } | null)?.payment_id ?? null;
    } else if (input.paidNow && total > 0) {
      try {
      paymentId = await paymentsMethods.recordPayment({
        workspaceId: input.workspaceId,
        direction: 'out',
        amount: total,
        currency,
        method: input.paymentMethod ?? 'bank_transfer',
        paidAt: input.paidAt ?? new Date().toISOString(),
        counterpartyCompanyId: input.supplierCompanyId ?? null,
        counterpartyContactId: input.supplierContactId ?? null,
        counterpartyName: (input.supplierCompanyId || input.supplierContactId) ? null : (input.supplierName ?? null),
        reference: input.reference || null,
        notes: input.description ?? null,
        categoryId: input.categoryId,
        orderId: input.orderId ?? null,
        bankAccountId: input.paidFromBankAccountId ?? null,
        counterpartyBankAccountId: input.paymentMethod === 'bank_transfer' ? (input.counterpartyBankAccountId ?? null) : null,
        allocations: [{ target_id: bill.id, target_type: 'supplier_bill', amount: total }],
      });
      } catch (payErr) {
        paymentError = getErrorMessage(payErr);
        console.error('[finance] expense bill created but the payment was not recorded', payErr);
      }
    }
    return { billId: bill.id, paymentId, paymentError };
  },

  /**
   * Match an expense to the order it belongs to (or clear it). `supplier_bills.order_id` is what
   * 3-way match already reads, so this is the ONLY place the link is written — a document that
   * became an order gets linked through its bill, not through a second column. An order holds
   * MANY expenses (no uniqueness on the FK): the supplier's own bill plus every extra cost —
   * transport, customs, an installer — that belongs to the same purchase.
   */
  async setSupplierBillOrder(supplierBillId: string, orderId: string | null): Promise<void> {
    if (orderId) {
      const [bill, order] = await Promise.all([
        supabase.from('supplier_bills').select('workspace_id').eq('id', supplierBillId).maybeSingle(),
        supabase.from('orders').select('workspace_id').eq('id', orderId).maybeSingle(),
      ]);
      const billWs = (bill.data as { workspace_id: string } | null)?.workspace_id;
      const orderWs = (order.data as { workspace_id: string } | null)?.workspace_id;
      if (!billWs || !orderWs || billWs !== orderWs) throw new Error('Expense and order are not in the same workspace.');
    }
    const { error } = await supabase.from('supplier_bills').update(orderId ? { order_id: orderId } : { order_id: null, covers_order_id: null }).eq('id', supplierBillId);
    if (error) throw error;
  },

  /**
   * Settle an EXISTING open supplier bill — books a money-out payment allocated to the bill so it
   * drops out of Payables. This is the money-out mirror of settling an invoice with the "For" picker
   * in RecordPaymentDialog. DISTINCT from `createExpense` (which creates a NEW bill and pays it): use
   * this to pay a bill that already exists (an unpaid expense, the
   * recurring-expense cron, or the agent), so paying it never duplicates the payable.
   */
  async paySupplierBill(input: {
    workspaceId: string;
    supplierBillId: string;
    amount: number;
    method?: PaymentMethod;
    paidAt?: string;
    bankAccountId?: string | null;
    counterpartyBankAccountId?: string | null;
    reference?: string | null;
    notes?: string | null;
    categoryId?: string | null;
  }): Promise<string> {
    const { data: bill, error } = await supabase
      .from('supplier_bills')
      .select('supplier_company_id, supplier_contact_id, supplier_name, currency, category_id')
      .eq('id', input.supplierBillId)
      .single();
    if (error) throw error;
    const b = bill as { supplier_company_id: string | null; supplier_contact_id: string | null; supplier_name: string | null; currency: string | null; category_id: string | null };
    return paymentsMethods.recordPayment({
      workspaceId: input.workspaceId,
      direction: 'out',
      amount: input.amount,
      currency: b.currency ?? 'EUR',
      method: input.method ?? 'bank_transfer',
      paidAt: input.paidAt ?? new Date().toISOString(),
      counterpartyCompanyId: b.supplier_company_id,
      counterpartyContactId: b.supplier_contact_id,
      counterpartyName: b.supplier_name,
      reference: input.reference ?? null,
      notes: input.notes ?? null,
      // Inherit the bill's P&L category so the cash-out lands in the same bucket as the cost.
      categoryId: input.categoryId ?? b.category_id ?? null,
      bankAccountId: input.bankAccountId ?? null,
      counterpartyBankAccountId: input.method === 'bank_transfer' ? (input.counterpartyBankAccountId ?? null) : null,
      allocations: [{ target_id: input.supplierBillId, target_type: 'supplier_bill', amount: input.amount }],
      sendReceipt: false,
    });
  },

  async listSupplierBills(opts: { workspaceId?: string; supplierCompanyId?: string; status?: SupplierBillStatus[] } = {}): Promise<SupplierBill[]> {
    return pageAll<SupplierBill>((from, to) => {
      let q = supabase.from('supplier_bills').select('*').order('issued_at', { ascending: false, nullsFirst: false }).order('id');
      if (opts.workspaceId) q = q.eq('workspace_id', opts.workspaceId);
      if (opts.supplierCompanyId) q = q.eq('supplier_company_id', opts.supplierCompanyId);
      if (opts.status?.length) q = q.in('status', opts.status);
      return q.range(from, to);
    });
  },
};
