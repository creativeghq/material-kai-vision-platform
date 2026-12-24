import { supabase } from '@/integrations/supabase/client';

import type { TaxAuthority, TaxObligationKind } from '@/modules/finance/taxObligations';

export type TaxObligationStatus = 'planned' | 'overdue' | 'paid' | 'to_file' | 'not_recorded';

export interface TaxObligationRow {
  id: string | null;
  kind: TaxObligationKind;
  authority: TaxAuthority | null;
  title: string;
  period_start: string | null;
  period_end: string | null;
  amount: number;
  currency: string;
  due_on: string;
  status: TaxObligationStatus | string;
  payment_code: string | null;
  instalment_no: 1 | 2 | null;
  paid_on: string | null;
  method: string | null;
  settled_outside: boolean | null;
  paid_payment_id: string | null;
  source: 'vat_return' | 'payroll' | 'manual' | 'vat_prefill';
  vat_period_id: string | null;
  payroll_run_id: string | null;
  counterparty_company_id: string | null;
  counterparty_contact_id: string | null;
  notes: string | null;
}

export interface TaxObligations {
  from: string;
  to: string;
  today: string;
  rows: TaxObligationRow[];
  summary: {
    next: TaxObligationRow | null;
    overdue_total: number;
    overdue_count: number;
    due_30_total: number;
    paid_total: number;
    not_recorded_count: number;
  };
}

export const taxObligationsService = {
  async list(workspaceId: string, from: string, to: string, today: string): Promise<TaxObligations> {
    const { data, error } = await supabase.rpc('get_tax_obligations' as never, {
      p_workspace_id: workspaceId, p_from: from, p_to: to, p_today: today,
    } as never);
    if (error) throw error;
    return data as unknown as TaxObligations;
  },
};
