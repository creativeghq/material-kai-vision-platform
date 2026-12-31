import { supabase } from '@/integrations/supabase/client';
import type { FinanceSettings } from './types/planning';

export const settingsMethods = {
  async getSettings(workspaceId: string): Promise<FinanceSettings> {
    const { data, error } = await supabase
      .from('finance_settings')
      .select('*')
      .eq('workspace_id', workspaceId)
      .maybeSingle();
    if (error) throw error;
    if (data) return data as FinanceSettings;
    // Auto-create defaults on first access
    const { data: inserted, error: insErr } = await supabase
      .from('finance_settings')
      .insert({ workspace_id: workspaceId })
      .select()
      .single();
    if (insErr) throw insErr;
    return inserted as FinanceSettings;
  },

  async updateSettings(workspaceId: string, patch: Partial<FinanceSettings>): Promise<FinanceSettings> {
    const allowed: Record<string, unknown> = {};
    for (const k of [
      'statements_enabled','statement_email_subject','statement_email_body',
      'statement_template_cover_path','statement_template_footer_path',
      'default_payment_terms_days','default_vat_rate','quote_prices_include_vat','default_markup_pct',
      'digest_enabled','digest_frequency','digest_day_of_week','digest_hour_utc','digest_recipients',
      'auto_statement_enabled','auto_statement_frequency','auto_statement_interval_days',
      'auto_statement_day_of_week','auto_statement_day_of_month','auto_statement_hour_utc',
      'auto_statement_only_outstanding','auto_statement_min_balance','auto_statement_side',
      'risk_block_inactive_vat','risk_block_unvalidated_vat',
      'risk_warn_over_credit_limit','risk_block_over_credit_limit',
      'min_order_value','default_credit_limit','risk_block_min_order','risk_block_unpaid_invoice',
      'negative_margin_policy','sales_can_see_cost',
      'invoice_template_id','invoice_template_colors','default_invoice_notes',
      'default_quote_terms','quote_validity_days','quote_pay_providers','quote_pay_bank_transfer',
      'invoice_show_pay_link','invoice_show_previous_balance',
      'trip_expense_reimbursement_mode', 'vat_filing_frequency',
    ] as const) {
      if (patch[k] !== undefined) allowed[k] = patch[k];
    }
    const { data, error } = await supabase
      .from('finance_settings')
      .update(allowed)
      .eq('workspace_id', workspaceId)
      .select()
      .single();
    if (error) throw error;
    return data as FinanceSettings;
  },
};
