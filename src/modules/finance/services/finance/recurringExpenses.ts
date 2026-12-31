import { supabase } from '@/integrations/supabase/client';
import type { RecurringCadence, RecurringCreates, RecurringExpense } from './types/expense';
import type { PlannedPaymentCategory } from './types/planning';

export const recurringExpensesMethods = {
  /** Compute the first future run date one cadence-step after an anchor date. */
  nextRecurrenceDate(anchorISO: string, cadence: RecurringCadence, interval = 1): string {
    const d = new Date(anchorISO + 'T00:00:00Z');
    if (cadence === 'weekly') {
      d.setUTCDate(d.getUTCDate() + 7 * interval);
      return d.toISOString().slice(0, 10);
    }
    const months = interval * (cadence === 'monthly' ? 1 : cadence === 'quarterly' ? 3 : 12);
    // 31 January + 1 month is the end of February, as Postgres steps it, not 3 March.
    const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months + 1, 0)).getUTCDate();
    d.setUTCMonth(d.getUTCMonth() + months, Math.min(d.getUTCDate(), lastDay));
    return d.toISOString().slice(0, 10);
  },

  async createRecurringExpense(input: {
    workspaceId: string;
    categoryId: string;
    supplierCompanyId?: string | null;
    supplierContactId?: string | null;
    description?: string | null;
    referencePrefix?: string | null;
    currency?: string;
    subtotalNet: number;
    vatAmount: number;
    cadence: RecurringCadence;
    intervalCount?: number;
    dueDays?: number;
    nextRunAt: string;
    autoPay?: boolean;
    bankAccountId?: string | null;
    paymentMethod?: string | null;
    notes?: string | null;
    /** Stamped onto every generated bill — see RecurringExpense.project_id. */
    projectId?: string | null;
    orderId?: string | null;
    tripReportId?: string | null;
    propertyId?: string | null;
    creates?: RecurringCreates;
    planCategory?: PlannedPaymentCategory;
    excludeFromPnl?: boolean;
  }): Promise<RecurringExpense> {
    const creates = input.creates ?? 'plan';
    // A BILL is a document owed to somebody, so it needs a payee. A plan is a note to yourself
    // about money leaving on a date, and "the electricity bill" needs no CRM record to be useful.
    if (creates === 'bill' && !input.supplierCompanyId && !input.supplierContactId) {
      throw new Error('A recurring expense needs a supplier / payee.');
    }
    if (creates === 'plan' && input.autoPay) {
      throw new Error('A recurring plan cannot pay itself — it is a reminder, not a payment.');
    }
    const { data, error } = await supabase.from('finance_recurring_expenses').insert({
      workspace_id: input.workspaceId,
      category_id: input.categoryId,
      supplier_company_id: input.supplierCompanyId ?? null,
      supplier_contact_id: input.supplierContactId ?? null,
      description: input.description ?? null,
      reference_prefix: input.referencePrefix ?? null,
      currency: input.currency ?? 'EUR',
      subtotal_net: Number((input.subtotalNet || 0).toFixed(2)),
      vat_amount: Number((input.vatAmount || 0).toFixed(2)),
      cadence: input.cadence,
      interval_count: input.intervalCount ?? 1,
      due_days: input.dueDays ?? 0,
      next_run_at: input.nextRunAt,
      creates,
      plan_category: input.planCategory ?? 'expense',
      auto_pay: input.autoPay ?? false,
      bank_account_id: input.bankAccountId ?? null,
      payment_method: input.paymentMethod ?? null,
      notes: input.notes ?? null,
      project_id: input.projectId ?? null,
      order_id: input.orderId ?? null,
      trip_report_id: input.tripReportId ?? null,
      property_id: input.propertyId ?? null,
      exclude_from_pnl: input.excludeFromPnl === true,
    } as any).select().single();
    if (error) throw error;
    return data as RecurringExpense;
  },

  async listRecurringExpenses(workspaceId: string): Promise<RecurringExpense[]> {
    const { data, error } = await supabase.from('finance_recurring_expenses')
      .select('*').eq('workspace_id', workspaceId).order('next_run_at', { ascending: true });
    if (error) throw error;
    return (data ?? []) as RecurringExpense[];
  },

  async setRecurringExpenseActive(id: string, isActive: boolean): Promise<void> {
    const { error } = await supabase.from('finance_recurring_expenses')
      .update({ is_active: isActive } as any).eq('id', id);
    if (error) throw error;
  },

  async deleteRecurringExpense(id: string): Promise<void> {
    const { error } = await supabase.from('finance_recurring_expenses').delete().eq('id', id);
    if (error) throw error;
  },
};
