import { supabase } from '@/integrations/supabase/client';
import { toLocalISODate } from '@/utils/datetime';
import type { PnlRow, PnlOverview, PnlMonthRow, PnlDayRow, CashFlowRow } from './types/report';

export const pnlMethods = {
  /**
   * `vw_monthly_pnl` reads `invoice_items.line_cost` and `order_items.unit_cost`, neither of which
   * the browser can select since #358, so the view is no longer granted to `authenticated` — it is
   * unchanged and still served to `service_role` (finance-digest-aggregate). The RPC is the
   * browser's path and gates on `is_workspace_sell_side`.
   */
  async getMonthlyPnl(workspaceId: string, monthsBack = 12): Promise<PnlRow[]> {
    const now = new Date();
    const cutoff = new Date(now.getFullYear(), now.getMonth() - (monthsBack - 1), 1);
    const { data, error } = await (supabase as any).rpc('get_monthly_pnl', {
      p_workspace_id: workspaceId,
      p_from: toLocalISODate(cutoff),
    });
    if (error) throw error;
    return (data ?? []) as PnlRow[];
  },

  /**
   * The P&L proper. `get_monthly_pnl` above is a different question — revenue minus COGS, i.e.
   * gross margin on what was sold — and has no operating expense in it at all.
   */
  async getPnlOverview(workspaceId: string, from: string, to: string): Promise<PnlOverview | null> {
    const { data, error } = await (supabase as any).rpc('get_finance_pnl_overview', {
      p_workspace_id: workspaceId, p_from: from, p_to: to,
    });
    if (error) throw error;
    return ((data ?? [])[0] ?? null) as PnlOverview | null;
  },

  async getPnlMonthly(workspaceId: string, from: string, to: string): Promise<PnlMonthRow[]> {
    const { data, error } = await (supabase as any).rpc('get_finance_pnl_monthly', {
      p_workspace_id: workspaceId, p_from: from, p_to: to,
    });
    if (error) throw error;
    return (data ?? []) as PnlMonthRow[];
  },

  async getPnlDaily(workspaceId: string, from: string, to: string, bucketDays: number): Promise<PnlDayRow[]> {
    const { data, error } = await (supabase as any).rpc('get_finance_pnl_daily', {
      p_workspace_id: workspaceId, p_from: from, p_to: to, p_bucket_days: bucketDays,
    });
    if (error) throw error;
    return (data ?? []) as PnlDayRow[];
  },

  async getCashFlowForecast(workspaceId: string, daysAhead = 90): Promise<CashFlowRow[]> {
    const limit = new Date();
    limit.setDate(limit.getDate() + daysAhead);
    const { data, error } = await supabase
      .from('vw_cash_flow_forecast')
      .select('*')
      .eq('workspace_id', workspaceId)
      .lte('expected_date', toLocalISODate(limit))
      .order('expected_date', { ascending: true });
    if (error) throw error;
    return (data ?? []) as CashFlowRow[];
  },
};
