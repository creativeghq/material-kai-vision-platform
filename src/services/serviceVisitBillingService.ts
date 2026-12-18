import { supabase } from '@/integrations/supabase/client';

export interface VisitChargeLine {
  kind: 'labour' | 'parts';
  description: string;
  quantity: number;
  unit_price: number;
}

export type VisitBillingStatus = 'not_applicable' | 'unpriced' | 'no_charge' | 'unbilled' | 'billed';

export interface VisitBilling {
  event_id: string;
  plan_title: string;
  asset_name: string;
  happened_on: string;
  charge_lines: VisitChargeLine[] | null;
  charge_net: number | null;
  plan_price_net: number | null;
  covered_by: string | null;
  covered_until: string | null;
  /** An insurer may pay for the visit; it is a hint and never decides the charge. */
  insured_until: string | null;
  insured_by: string | null;
  billing_status: VisitBillingStatus;
  no_charge_reason: string | null;
  billed_invoice_id: string | null;
  billed_invoice_number: string | null;
}

export interface UnbilledVisit extends VisitBilling {
  customer_company_id: string | null;
  customer_contact_id: string | null;
  customer_name: string | null;
}

const VISIT_COLUMNS = 'event_id, plan_title, asset_name, happened_on, charge_lines, charge_net, plan_price_net, '
  + 'covered_by, covered_until, insured_until, insured_by, billing_status, no_charge_reason, billed_invoice_id, billed_invoice_number, '
  + 'customer_company_id, customer_contact_id, customer_name';

const REFUSALS: Array<[string, string]> = [
  ['attributed_to_another_customer', 'The selected visits belong to different customers. Invoice each customer separately.'],
  ['visits_not_billable', 'Some of the selected visits are already on an invoice or have no customer charge. Reload and choose again.'],
  ['concurrent_billing', 'Someone else invoiced part of this selection just now. Nothing was invoiced. Reload and try again.'],
  ['visit_already_billed', 'This visit is on an invoice. Delete or void that invoice before changing the charge.'],
  ['vat_exemption_required', 'A 0% invoice needs the VAT exemption reason on the customer record first.'],
  ['vat_rate_required', 'Set a valid default VAT rate in Finance settings first.'],
  ['not authorized', 'Your role cannot do this.'],
];

const refusal = (message: string) => REFUSALS.find(([key]) => message.includes(key))?.[1] ?? message;

export const serviceVisitBillingService = {
  async listUnbilled(workspaceId: string, offset: number, limit: number): Promise<{ visits: UnbilledVisit[]; total: number }> {
    const { data, error, count } = await supabase.from('customer_asset_service_history')
      .select(VISIT_COLUMNS, { count: 'exact' })
      .eq('workspace_id', workspaceId).in('billing_status', ['unbilled', 'unpriced'])
      .order('happened_on', { ascending: false }).order('event_id').range(offset, offset + limit - 1);
    if (error) throw new Error(error.message);
    return { visits: (data ?? []) as UnbilledVisit[], total: count ?? 0 };
  },

  /** Charge lines, or a reason for no charge. Neither one clears the answer and the warranty default applies again. */
  async setCharge(eventId: string, answer: { lines?: VisitChargeLine[]; noChargeReason?: string }): Promise<void> {
    const { error } = await supabase.rpc('set_service_visit_charge', {
      p_event_id: eventId, p_lines: answer.lines ?? null, p_no_charge_reason: answer.noChargeReason ?? null,
    });
    if (error) throw new Error(refusal(error.message));
  },

  /** One DRAFT invoice for the visits of one customer. Nothing is issued or sent. */
  async invoiceVisits(workspaceId: string, eventIds: string[]): Promise<string> {
    const { data, error } = await supabase.rpc('bill_service_visits_to_invoice', { p_workspace_id: workspaceId, p_event_ids: eventIds });
    if (error) throw new Error(refusal(error.message));
    if (!data) throw new Error('The invoice was not created');
    return data as string;
  },
};
