import { supabase } from '@/integrations/supabase/client';

import type { VatPeriodDetail, VatReturnPayment, VatTimeline } from '@/modules/finance/vatTimeline';

export interface RecordVatFilingInput {
  workspaceId: string;
  from: string;
  to: string;
  declaredResult: number;
  creditCarriedIn: number | null;
  paymentCode: string | null;
  paymentDueOn: string | null;
  instalments: 1 | 2;
  filedOn: string | null;
}

export const vatReturnsService = {
  async timeline(workspaceId: string, year: number, today: string): Promise<VatTimeline> {
    const { data, error } = await supabase.rpc('get_vat_return_timeline' as never, {
      p_workspace_id: workspaceId, p_year: year, p_today: today,
    } as never);
    if (error) throw error;
    return data as unknown as VatTimeline;
  },

  async detail(workspaceId: string, from: string, to: string): Promise<VatPeriodDetail> {
    const { data, error } = await supabase.rpc('get_vat_period_detail' as never, {
      p_workspace_id: workspaceId, p_from: from, p_to: to,
    } as never);
    if (error) throw error;
    return data as unknown as VatPeriodDetail;
  },

  async payments(periodId: string): Promise<VatReturnPayment[]> {
    const { data, error } = await supabase
      .from('vat_return_payments' as never)
      .select('id, period_id, paid_on, amount, reference')
      .eq('period_id', periodId)
      .order('paid_on');
    if (error) throw error;
    return (data ?? []) as unknown as VatReturnPayment[];
  },

  async recordFiling(input: RecordVatFilingInput): Promise<string> {
    const { data, error } = await supabase.rpc('record_vat_return_filing' as never, {
      p_workspace_id: input.workspaceId,
      p_from: input.from,
      p_to: input.to,
      p_declared_result: input.declaredResult,
      p_credit_carried_in: input.creditCarriedIn,
      p_payment_code: input.paymentCode,
      p_payment_due_on: input.paymentDueOn,
      p_instalments: input.instalments,
      p_filed_on: input.filedOn,
    } as never);
    if (error) throw error;
    return data as unknown as string;
  },

  async recordPayment(input: {
    periodId: string; paidOn: string; amount: number; reference: string | null; clientToken: string;
  }): Promise<string> {
    const { data, error } = await supabase.rpc('record_vat_return_payment' as never, {
      p_period_id: input.periodId,
      p_paid_on: input.paidOn,
      p_amount: input.amount,
      p_reference: input.reference,
      p_client_token: input.clientToken,
    } as never);
    if (error) throw error;
    return data as unknown as string;
  },

  async deletePayment(paymentId: string): Promise<void> {
    const { error } = await supabase.rpc('delete_vat_return_payment' as never, { p_payment_id: paymentId } as never);
    if (error) throw error;
  },
};
