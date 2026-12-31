import { supabase } from '@/integrations/supabase/client';
import type {
  FinanceFinding, SalesPerDayRow, CashflowPerDayRow, PnlPerCategoryRow, SalesPerCustomerRow,
  SalesPerProductRow, CustomerTopProductRow, SalesPerCategoryRow, PurchasesPerProductRow,
  RevenuePipeline, LostRevenueRow, LostRevenueByReasonRow, OpenTaskRow, SalesPerFactoryRow,
  SpendPerSupplierRow, CashOutPerCategoryRow, OwnerPaymentRow, PaymentsPerCounterpartyOutRow,
  PaymentsPerCounterpartyInRow, SalesPerDesignerRow, TopOutstandingRow,
} from './types/report';

export const reportsMethods = {
  async reportSalesPerDay(workspaceId: string, from: string, to: string): Promise<SalesPerDayRow[]> {
    const { data, error } = await supabase.rpc('report_sales_per_day', {
      p_workspace_id: workspaceId, p_from: from, p_to: to,
    });
    if (error) throw error;
    return (data ?? []) as SalesPerDayRow[];
  },

  /** This workspace's OWN open finance findings. The /admin view is cross-workspace. */
  async integrityFindings(workspaceId: string): Promise<FinanceFinding[]> {
    const { data, error } = await supabase.rpc('get_workspace_integrity_findings' as never, {
      p_workspace_id: workspaceId, p_domain: 'finance',
    } as never);
    if (error) throw error;
    return (data ?? []) as unknown as FinanceFinding[];
  },

  /** Daily cash movements (Oxygen report_payexp.php): receipts vs payments vs difference per day. */
  async reportCashflowPerDay(workspaceId: string, from: string, to: string): Promise<CashflowPerDayRow[]> {
    const { data, error } = await supabase.rpc('report_cashflow_per_day', {
      p_workspace_id: workspaceId, p_from: from, p_to: to,
    });
    if (error) throw error;
    return (data ?? []) as CashflowPerDayRow[];
  },

  /** P&L per finance category (Oxygen report_ba.php): income/credits/expenses/VAT grouped by category. */
  async reportPnlPerCategory(workspaceId: string, from: string, to: string): Promise<PnlPerCategoryRow[]> {
    const { data, error } = await supabase.rpc('report_pnl_per_category', {
      p_workspace_id: workspaceId, p_from: from, p_to: to,
    });
    if (error) throw error;
    return (data ?? []) as PnlPerCategoryRow[];
  },

  async reportSalesPerCustomer(workspaceId: string, from: string, to: string): Promise<SalesPerCustomerRow[]> {
    const { data, error } = await supabase.rpc('report_sales_per_customer', {
      p_workspace_id: workspaceId, p_from: from, p_to: to,
    });
    if (error) throw error;
    return (data ?? []) as SalesPerCustomerRow[];
  },

  async reportSalesPerProduct(workspaceId: string, from: string, to: string): Promise<SalesPerProductRow[]> {
    const { data, error } = await supabase.rpc('report_sales_per_product', {
      p_workspace_id: workspaceId, p_from: from, p_to: to,
    });
    if (error) throw error;
    return (data ?? []) as SalesPerProductRow[];
  },

  async reportSalesPerCategory(workspaceId: string, from: string, to: string): Promise<SalesPerCategoryRow[]> {
    const { data, error } = await supabase.rpc('report_sales_per_category', {
      p_workspace_id: workspaceId, p_from: from, p_to: to,
    });
    if (error) throw error;
    return (data ?? []) as SalesPerCategoryRow[];
  },

  async reportPurchasesPerProduct(workspaceId: string, from: string, to: string): Promise<PurchasesPerProductRow[]> {
    const { data, error } = await supabase.rpc('report_purchases_per_product', {
      p_workspace_id: workspaceId, p_from: from, p_to: to,
    });
    if (error) throw error;
    return (data ?? []) as PurchasesPerProductRow[];
  },

  async reportReceiptsPerProduct(workspaceId: string, from: string, to: string): Promise<PurchasesPerProductRow[]> {
    const { data, error } = await supabase.rpc('report_receipts_per_product', {
      p_workspace_id: workspaceId, p_from: from, p_to: to,
    });
    if (error) throw error;
    return (data ?? []) as PurchasesPerProductRow[];
  },

  async getRevenuePipeline(workspaceId: string, from: string, to: string): Promise<RevenuePipeline> {
    const { data, error } = await supabase.rpc('get_revenue_pipeline', { p_workspace_id: workspaceId, p_from: from, p_to: to });
    if (error) throw error;
    return data as unknown as RevenuePipeline;
  },

  async reportLostRevenue(workspaceId: string, from: string, to: string): Promise<LostRevenueRow[]> {
    const { data, error } = await supabase.rpc('get_lost_revenue', { p_workspace_id: workspaceId, p_from: from, p_to: to });
    if (error) throw error;
    return (data ?? []) as LostRevenueRow[];
  },

  async reportLostRevenueByReason(workspaceId: string, from: string, to: string): Promise<LostRevenueByReasonRow[]> {
    const { data, error } = await supabase.rpc('get_lost_revenue_by_reason', { p_workspace_id: workspaceId, p_from: from, p_to: to });
    if (error) throw error;
    return (data ?? []) as LostRevenueByReasonRow[];
  },

  async reportEuSales(workspaceId: string, from: string, to: string): Promise<unknown[]> {
    const { data, error } = await supabase.rpc('get_eu_sales_reporting' as never, { p_workspace_id: workspaceId, p_from: from, p_to: to } as never);
    if (error) throw error;
    return (data ?? []) as unknown[];
  },

  async reportOpenTasks(workspaceId: string): Promise<OpenTaskRow[]> {
    const { data, error } = await supabase.rpc('report_open_tasks', { p_workspace_id: workspaceId });
    if (error) throw error;
    return (data ?? []) as OpenTaskRow[];
  },

  async reportSalesPerFactory(workspaceId: string, from: string, to: string): Promise<SalesPerFactoryRow[]> {
    const { data, error } = await supabase.rpc('report_sales_per_factory', { p_workspace_id: workspaceId, p_from: from, p_to: to });
    if (error) throw error;
    return (data ?? []) as SalesPerFactoryRow[];
  },

  async reportSpendPerSupplier(workspaceId: string, from: string, to: string): Promise<SpendPerSupplierRow[]> {
    const { data, error } = await supabase.rpc('report_spend_per_supplier', { p_workspace_id: workspaceId, p_from: from, p_to: to });
    if (error) throw error;
    return (data ?? []) as SpendPerSupplierRow[];
  },

  async reportPaymentsOutPerCounterparty(workspaceId: string, from: string, to: string): Promise<PaymentsPerCounterpartyOutRow[]> {
    const { data, error } = await supabase.rpc('report_payments_out_per_counterparty', { p_workspace_id: workspaceId, p_from: from, p_to: to });
    if (error) throw error;
    return (data ?? []) as PaymentsPerCounterpartyOutRow[];
  },

  async reportOwnerPayments(workspaceId: string, from: string, to: string): Promise<OwnerPaymentRow[]> {
    const { data, error } = await (supabase as any).rpc('report_owner_payments', { p_workspace_id: workspaceId, p_from: from, p_to: to });
    if (error) throw error;
    return (data ?? []) as OwnerPaymentRow[];
  },

  async reportCashOutPerCategory(workspaceId: string, from: string, to: string): Promise<CashOutPerCategoryRow[]> {
    const { data, error } = await (supabase as any).rpc('report_cash_out_per_category', { p_workspace_id: workspaceId, p_from: from, p_to: to });
    if (error) throw error;
    return (data ?? []) as CashOutPerCategoryRow[];
  },

  async reportPaymentsInPerCounterparty(workspaceId: string, from: string, to: string): Promise<PaymentsPerCounterpartyInRow[]> {
    const { data, error } = await supabase.rpc('report_payments_in_per_counterparty', { p_workspace_id: workspaceId, p_from: from, p_to: to });
    if (error) throw error;
    return (data ?? []) as PaymentsPerCounterpartyInRow[];
  },

  async reportSalesPerDesigner(workspaceId: string, from: string, to: string): Promise<SalesPerDesignerRow[]> {
    const { data, error } = await supabase.rpc('report_sales_per_designer', { p_workspace_id: workspaceId, p_from: from, p_to: to });
    if (error) throw error;
    return (data ?? []) as SalesPerDesignerRow[];
  },

  /** A customer's most-bought catalog products ("items to push"). Membership-gated RPC. */
  async reportCustomerTopProducts(input: {
    workspaceId: string; companyId?: string | null; contactId?: string | null; limit?: number;
  }): Promise<CustomerTopProductRow[]> {
    const { data, error } = await supabase.rpc('report_customer_top_products', {
      p_workspace_id: input.workspaceId,
      p_company_id: input.companyId ?? null,
      p_contact_id: input.contactId ?? null,
      p_limit: input.limit ?? 8,
    });
    if (error) throw error;
    return (data ?? []) as CustomerTopProductRow[];
  },

  async reportTopCustomerOutstanding(workspaceId: string): Promise<TopOutstandingRow[]> {
    const { data, error } = await supabase.rpc('report_top_customer_outstanding', { p_workspace_id: workspaceId });
    if (error) throw error;
    return (data ?? []) as TopOutstandingRow[];
  },

  async reportTopSupplierOutstanding(workspaceId: string): Promise<TopOutstandingRow[]> {
    const { data, error } = await supabase.rpc('report_top_supplier_outstanding', { p_workspace_id: workspaceId });
    if (error) throw error;
    return (data ?? []) as TopOutstandingRow[];
  },
};
