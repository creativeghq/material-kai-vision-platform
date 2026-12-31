import type { TaxObligationKind } from '@/modules/finance/taxObligations';
import { supabase } from '@/integrations/supabase/client';
import type { PaymentMethod } from '@/modules/finance/paymentVocabulary';
import type {
  PlannedPaymentDirection, PlannedPaymentStatus, PlannedPaymentCategory, PlannedPayment,
} from './types/planning';

export const plannedPaymentsMethods = {
  async listPlannedPayments(opts: {
    workspaceId: string;
    direction?: PlannedPaymentDirection;
    status?: PlannedPaymentStatus[];
    from?: string;
    to?: string;
  }): Promise<PlannedPayment[]> {
    let q = supabase.from('planned_payments').select('*')
      .eq('workspace_id', opts.workspaceId)
      .order('scheduled_for', { ascending: true });
    if (opts.direction) q = q.eq('direction', opts.direction);
    if (opts.status?.length) q = q.in('status', opts.status);
    if (opts.from) q = q.gte('scheduled_for', opts.from);
    if (opts.to) q = q.lte('scheduled_for', opts.to);
    const { data, error } = await q;
    if (error) throw error;
    return (data ?? []) as PlannedPayment[];
  },

  async createPlannedPayment(input: {
    workspaceId: string;
    direction: PlannedPaymentDirection;
    title: string;
    amount: number;
    currency?: string;
    scheduledFor: string;
    category: PlannedPaymentCategory;
    counterpartyCompanyId?: string | null;
    counterpartyContactId?: string | null;
    supplierBillId?: string | null;
    invoiceId?: string | null;
    notes?: string;
    reminderAt?: string | null;
    obligationKind?: TaxObligationKind | null;
    obligationPeriodStart?: string | null;
    obligationPeriodEnd?: string | null;
    paymentCode?: string | null;
  }): Promise<PlannedPayment> {
    const { data, error } = await supabase.from('planned_payments').insert({
      workspace_id: input.workspaceId,
      direction: input.direction,
      title: input.title,
      amount: input.amount,
      currency: input.currency ?? 'EUR',
      scheduled_for: input.scheduledFor,
      category: input.category,
      counterparty_company_id: input.counterpartyCompanyId ?? null,
      counterparty_contact_id: input.counterpartyContactId ?? null,
      supplier_bill_id: input.supplierBillId ?? null,
      invoice_id: input.invoiceId ?? null,
      notes: input.notes ?? null,
      reminder_at: input.reminderAt ?? null,
      obligation_kind: input.obligationKind ?? null,
      obligation_period_start: input.obligationPeriodStart ?? null,
      obligation_period_end: input.obligationPeriodEnd ?? null,
      payment_code: input.paymentCode?.trim() || null,
    }).select().single();
    if (error) throw error;
    return data as PlannedPayment;
  },

  async updatePlannedPayment(id: string, patch: Partial<PlannedPayment>): Promise<void> {
    const allowed: Record<string, unknown> = {};
    for (const k of ['title','amount','scheduled_for','category','notes','status','reminder_at','counterparty_company_id','counterparty_contact_id','obligation_kind','obligation_period_start','obligation_period_end','payment_code'] as const) {
      if (patch[k] !== undefined) allowed[k] = patch[k];
    }
    // Moving the date asks a NEW question, so the old answer stops counting. Without this a plan
    // reminded about once is silent for every date it is ever moved to.
    if (patch.scheduled_for !== undefined || patch.reminder_at !== undefined) {
      allowed.reminder_sent_at = null;
    }
    const { error } = await supabase.from('planned_payments').update(allowed).eq('id', id);
    if (error) throw error;
  },

  /** A posted payroll run's payments to AADE and e-EFKA, for its paid status on the HR screen. */
  async listPayrollObligationPlans(runId: string): Promise<PlannedPayment[]> {
    const { data, error } = await supabase.from('planned_payments')
      .select('*').eq('payroll_run_id', runId).not('obligation_kind', 'is', null)
      .neq('status', 'cancelled').order('scheduled_for');
    if (error) throw error;
    return (data ?? []) as PlannedPayment[];
  },

  /**
   * Record the money AND close the plan, in one server transaction. This was two client calls:
   * the payment committed, the stamp failed, the screen said Failed, and the operator pressed
   * the only button offered - paying the same supplier twice.
   *
   * Pass `existingPaymentId` when the money was already recorded through RecordPaymentDialog —
   * the call is then only the stamp. Omitting it records a SECOND payment.
   */
  async settlePlannedPayment(
    planId: string,
    opts: { method?: PaymentMethod; bankAccountId?: string | null; paidOn?: string | null; existingPaymentId?: string | null } = {},
  ): Promise<{ payment_id: string | null; outcome: string }> {
    const { data, error } = await (supabase as any).rpc('settle_planned_payment', {
      p_plan_id: planId,
      p_method: opts.method ?? 'bank_transfer',
      p_bank_account_id: opts.bankAccountId ?? null,
      p_paid_on: opts.paidOn ?? null,
      p_existing_payment_id: opts.existingPaymentId ?? null,
    });
    if (error) throw error;
    return ((data ?? [])[0] ?? { payment_id: null, outcome: 'unknown' });
  },
};
