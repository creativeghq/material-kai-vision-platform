import { invoiceDisplayNumber } from '@/modules/finance/documentNumber';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Wallet,
  TrendingUp,
  ArrowDownCircle,
  ArrowUpCircle,
  AlertCircle,
  Plus,
  Loader2,
  Receipt,
  Activity,
  LineChart,
  Bell,
  BarChart3,
  Package,
  Banknote as BanknoteIcon,
  Award,
  Boxes,
  Send as SendIcon,
} from 'lucide-react';
import { HubMoreMenu } from '@/components/core/hub/HubMoreMenu';
import { DropdownMenuItem } from '@/components/core/ui/dropdown-menu';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Skeleton } from '@/components/core/ui/skeleton';
import { Tabs, TabsContent } from '@/components/core/ui/tabs';
import { BankFeedTab } from '@/modules/finance/tabs/BankFeedTab';
import { FINANCE_BASE, FINANCE_TAB, AR_FILTER_KEY, AP_FILTER_KEY, financeTabUrl } from '@/modules/finance/routes';
import { financeSectionGroups, FINANCE_DOC_SECTIONS, FINANCE_SECTIONS } from '@/modules/finance/sections';
import { loadAgingLedger, summarizeAging, aggregateCurrency } from '@/modules/finance/services/agingLedger';
import { PayViaRevolutDialog } from '@/modules/banking-revolut/components/PayViaRevolutDialog';
import { callRevolutApi } from '@/modules/banking-revolut/services/revolutConfigService';
import { CardsExpensesCard } from '@/modules/banking-revolut/components/CardsExpensesCard';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { TablePagination, paginate, clampPage } from '@/components/core/ui/table-pagination';
import { FilterBar, useFilters, optionsFromRows, scopedFilterValue, type FilterGroupDef, type FilterValues } from '@/components/core/filters';
import { buildAgingFilters, AGE_BUCKET_KEY } from '@/modules/finance/components/agingFilters';
import { categoryScopeFor, financeCategoriesService, type FinanceCategory } from '@/modules/finance/services/financeCategoriesService';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { GlobalAdminHeader } from '@/components/Admin/GlobalAdminHeader';
import {
  financeService,
  formatMoney,
  formatPct,
  ageBucketLabel,
  type AgingRow,
  type FollowUpRow,
  type PnlRow,
  type CashFlowRow,
  type Invoice,
  type AgeBucket,
  type SalesPerCustomerRow,
  type SalesPerProductRow,
  type TopOutstandingRow,
  type BankAccountBalance,
} from '@/modules/finance/services/financeService';
import { statusTone } from '@/modules/finance/utils/statusTone';
import {
  ordersService,
  ORDER_STATUS_LABEL,
  ORDER_PAYMENT_LABEL,
  type OrderListRow,
  type OrderBalance,
} from '@/modules/finance/services/ordersService';
import { invoiceGenerationErrorMessage } from '@/modules/finance/utils/invoiceGateMessage';
import { CategoryCell } from '@/modules/finance/components/CategoryCell';
import { OrderAgingInlineEditor } from '@/modules/finance/components/OrderAgingInlineEditor';
import { NewInvoiceDialog } from '@/modules/finance/components/NewInvoiceDialog';
import { NewSupplierCreditNoteDialog } from '@/modules/finance/components/NewSupplierCreditNoteDialog';
import { RecordPaymentDialog } from '@/modules/finance/components/RecordPaymentDialog';
import { ExpensePaymentsDialog } from '@/modules/finance/components/ExpensePaymentsDialog';
import { NewExpenseDialog } from '@/modules/finance/components/NewExpenseDialog';
import { PlanningTab } from '@/modules/finance/tabs/PlanningTab';
import { ReportsTab } from '@/modules/finance/tabs/ReportsTab';
import { TransmissionsTab } from '@/modules/finance/tabs/TransmissionsTab';
import { VatReturnPanel } from '@/modules/finance/components/VatReturnPanel';
import { MydataBookTab } from '@/modules/finance/tabs/MydataBookTab';
import { ExpenseSuppliersTab } from '@/modules/finance/tabs/ExpenseSuppliersTab';
import { TimeBillingTab } from '@/modules/finance/tabs/TimeBillingTab';
import { PartiesTab } from '@/modules/finance/tabs/PartiesTab';
import { SettingsTab } from '@/modules/finance/tabs/SettingsTab';
import TripExpensesPanel from '@/modules/finance/components/TripExpensesPanel';
import { SourcingBoardPanel } from '@/modules/finance/components/SourcingBoardPanel';
import { CompanyAssetsPanel } from '@/components/business/assets/CompanyAssetsPanel';
import type { FinanceSettings, PnlOverview, PnlMonthRow, PnlDayRow, RevenuePipeline } from '@/modules/finance/services/financeService';
import { InvoiceActionsMenu } from '@/modules/finance/components/InvoiceActionsMenu';
import DocumentsView from '@/modules/finance/pages/DocumentsPage';
import { OrdersPanel } from '@/modules/finance/components/OrdersPanel';
import SupplierPortalPage from '@/pages/SupplierPortalPage';
import { FileMinus, Banknote, PackageCheck, ShoppingCart, Pencil, Layers, CheckCircle2, Building2, Inbox, Sparkles, CreditCard } from 'lucide-react';
import type { PlannedPayment } from '@/modules/finance/services/finance/types/planning';
import { taxObligationsService, type TaxObligations } from '@/modules/finance/services/taxObligationsService';
import { useUrlTab } from '@/hooks/useUrlTab';
import { HubEmptyState, HubFigures, HubLead, HubLowerBand, HubSectionTabs, type HubFigure } from '@/components/core/hub';
import { FinanceSheet, countOf, wholeMoney } from '@/modules/finance/components/FinanceSheet';
import { FinanceBooks } from '@/modules/finance/components/today/FinanceBooks';
import { FinanceCash } from '@/modules/finance/components/today/FinanceCash';
import { EditSupplierBillDialog } from '@/modules/finance/components/EditSupplierBillDialog';
import { inboundService } from '@/modules/finance/services/inboundService';
import type { ExpenseSegmentRow } from '@/modules/finance/expenseSegments';

type DashView = 'position' | 'flow' | 'spend' | 'activity';
import { HubTabNav } from '@/components/core/hub';
import { ExpenseAnalysisTab } from '@/modules/finance/components/ExpenseAnalysisTab';
import { ExpenseKindsTab } from '@/modules/finance/tabs/ExpenseKindsTab';
import { CategoriseExpensesPanel } from '@/modules/finance/components/CategoriseExpensesPanel';
import { FinanceHealthStrip } from '@/modules/finance/components/FinanceHealthStrip';
import { PnlOverviewCard } from '@/modules/finance/components/PnlOverviewCard';
import { RevenuePipelineCard } from '@/modules/finance/components/RevenuePipelineCard';
import { PnlTrendCard, pnlBucketDays } from '@/modules/finance/components/PnlTrendCard';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { ModuleTabGate } from '@/components/core/ModuleTabGate';
import { AssessmentPanel } from '@/components/features/assessment/AssessmentPanel';
import { usePermissions } from '@/hooks/usePermissions';
import { entityTemplatesService } from '@/services/entityTemplatesService';
import { buildExpensePrefill, buildInvoicePrefill, type ExpensePrefill, type InvoicePrefill } from '@/services/templates/registry';
import { TemplatePickerDialog } from '@/components/features/templates/TemplatePickerDialog';
import { SaveAsTemplateDialog } from '@/components/features/templates/SaveAsTemplateDialog';
import { NoneYet } from '@/components/core/hub/NoneYet';
import { humanizeLabel } from '@/utils/humanize';
import { formatDate, localISODateOffset, toLocalISODate, todayLocalISO } from '@/utils/datetime';
import { REPORT_PERIOD_LABEL, rangeForPeriod, type ReportPeriod } from '@/modules/finance/reportPeriod';
import { TravelWorkspace } from '@/modules/travel/components/TravelWorkspace';
import { getErrorMessage } from '@/utils/errorText';
/**
 * The rail below and the App Launcher's Finance chips are ONE list — `FINANCE_SECTIONS`, in
 * src/modules/finance/sections.ts. The document panes are the subset carrying a `docType`.
 * A `DOC_TABS` array used to live here and the launcher kept its own hand-written 10 of these 25.
 */

/** Tabs with a pane; the last two point old links at Warehouse. Anything else opens the dashboard. */
const KNOWN_TABS = new Set<string>([...Object.values(FINANCE_TAB), 'doc_dispatch', 'warehouse']);

/** Sent notices and emails still say `?tab=orders` for the pane keyed `doc_orders`. */
const financeTabOf = (requested: string | null): string =>
  [requested, `doc_${requested}`].find((t): t is string => t !== null && KNOWN_TABS.has(t)) ?? FINANCE_TAB.dashboard;

const AGE_BUCKETS: AgeBucket[] = ['current', '0-30', '31-60', '61-90', '90+'];

type DashPeriod = Exclude<ReportPeriod, 'last_year' | 'custom'>;

type NewDocScope = { categoryId?: string; party?: { type: 'company' | 'contact'; id: string; label: string } };

function agingScope(side: 'ar' | 'ap', rows: AgingRow[], values: FilterValues, categories: FinanceCategory[]): NewDocScope {
  const name = scopedFilterValue(values, 'party');
  const row = name ? rows.find((r) => r.party_name === name) : undefined;
  const companyId = side === 'ar' ? row?.customer_company_id : row?.supplier_company_id;
  const contactId = side === 'ar' ? row?.customer_contact_id : row?.supplier_contact_id;
  const party = companyId ? { type: 'company' as const, id: companyId, label: name! }
    : contactId ? { type: 'contact' as const, id: contactId, label: name! } : undefined;
  return {
    categoryId: categoryScopeFor(categories, scopedFilterValue(values, 'category'), side === 'ar' ? 'income' : 'expense'),
    party,
  };
}

const SUPPLIER_VIEWS = ['suppliers', 'backlog', 'categorise'] as const;
const CARD_VIEWS = ['reports', 'cards'] as const;

function expenseScopePrefill(scope: NewDocScope) {
  if (!scope.categoryId && !scope.party) return undefined;
  return {
    categoryId: scope.categoryId,
    supplier: scope.party && {
      companyId: scope.party.type === 'company' ? scope.party.id : null,
      contactId: scope.party.type === 'contact' ? scope.party.id : null,
      name: scope.party.label,
    },
  };
}

/**
 * The «Days» cell of the receivables / payables tables. A bare «—» on every row not yet late
 * said nothing, so a row due later counts down («in 12d»), one due today says so, and a late
 * one counts up («5d overdue»). Days are whole UTC days, as the aging buckets use.
 */
const DaysCell: React.FC<{ row: AgingRow }> = ({ row }) => {
  if (row.entry_kind === 'credit') return <>—</>;
  if (row.days_overdue > 0) return <span className="font-medium text-primary">{row.days_overdue}d overdue</span>;
  const due = row.due_at ?? row.effective_due_at ?? null;
  const m = due ? /^(\d{4})-(\d{2})-(\d{2})/.exec(due) : null;
  if (!m) return <span className="text-muted-foreground">No due date</span>;
  const now = new Date();
  const days = Math.round(
    (Date.UTC(+m[1], +m[2] - 1, +m[3]) - Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())) / 86_400_000,
  );
  if (days <= 0) return <span className="text-primary">Due today</span>;
  return <span className="text-muted-foreground" title={`Due ${due}`}>in {days}d</span>;
};

const FinancePage: React.FC = () => {
  const { toast } = useToast();
  const navigate = useNavigate();
  const financeBase = FINANCE_BASE;
  // Operate on the ACTIVE workspace (WorkspaceContext) — replaces the old
  // oldest-membership query so Finance follows the workspace switcher.
  const { activeWorkspaceId, loading: wsLoading } = useWorkspace();
  const { isAccountant, isOperator, canOperateFinance } = usePermissions(); // read-only role hides write actions
  const workspaceId = activeWorkspaceId;
  const [payRevolutBillId, setPayRevolutBillId] = useState<string | null>(null);
  const [draftAllBusy, setDraftAllBusy] = useState(false);
  // The tab is in the URL so other pages can link to it: /finance?tab=parties&party=company:<id>.
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get('tab');
  const activeTab = financeTabOf(requestedTab);
  const autoOpenParty = searchParams.get('party');
  const onTabChange = (v: string) => {
    const p = new URLSearchParams(searchParams);
    p.set('tab', v);
    if (v !== 'parties') p.delete('party');
    p.delete('view');
    setSearchParams(p, { replace: true });
  };
  /** Open ONE order on its own page. This used to switch to the Orders tab and pop a modal over
   *  the list, which is not "the details of that order" — no URL, nothing to bookmark or send. */
  const [supplierView, setSupplierView] = useUrlTab(SUPPLIER_VIEWS, 'suppliers', 'view');
  const [cardView, setCardView] = useUrlTab(CARD_VIEWS, 'reports', 'view');
  const openOrder = (orderId: string) => navigate(`${financeBase}/orders/${orderId}`);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Seed the standard income/expense category set once per workspace when finance is first
  // used with an empty list (so "Add expense" etc. have Rent/Utilities/… out of the box).
  const seededWorkspaces = useRef<Set<string>>(new Set());

  const [ar, setAr] = useState<AgingRow[]>([]);
  const [ap, setAp] = useState<AgingRow[]>([]);
  const [followUps, setFollowUps] = useState<FollowUpRow[]>([]);
  const [pnl, setPnl] = useState<PnlRow[]>([]);
  const [cashFlow, setCashFlow] = useState<CashFlowRow[]>([]);
  const [recentInvoices, setRecentInvoices] = useState<Invoice[]>([]);
  // Σ payments in − out, one row per currency (largest first) — never summed across currencies.
  const [cashTotals, setCashTotals] = useState<Array<{ currency: string; money_in: number; money_out: number; net: number }>>([]);
  const [bankBalances, setBankBalances] = useState<BankAccountBalance[]>([]);
  const [bankBalancesError, setBankBalancesError] = useState<string | null>(null);
  const [balancesLoading, setBalancesLoading] = useState(true);
  const [partError, setPartError] = useState<string | null>(null);
  const [booksReady, setBooksReady] = useState(false);
  const [viewReady, setViewReady] = useState({ flow: false, invoices: false, insights: false });
  const [booksOpen, setBooksOpen] = useState(false);
  // Money received but not yet invoiced (deposits / on-account) — cash held, not yet revenue.
  const [deposits, setDeposits] = useState<Awaited<ReturnType<typeof financeService.getDepositsOnAccount>>>({ total: 0, currency: 'EUR', totals: [], rows: [] });
  // True when the uninvoiced-orders overlay failed to load, which makes every AR/AP figure on
  // this page an UNDER-report rather than a smaller true number. Surfaced, not swallowed.
  const [overlayFailed, setOverlayFailed] = useState(false);

  // Dashboard sales insights (period-scoped — reuse the Reports RPCs at a glance).
  const [dashPeriod, setDashPeriod] = useState<DashPeriod>('this_month');
  const [topCustomers, setTopCustomers] = useState<SalesPerCustomerRow[]>([]);
  const [topProducts, setTopProducts] = useState<SalesPerProductRow[]>([]);
  const [topOutstanding, setTopOutstanding] = useState<TopOutstandingRow[]>([]);
  const [recentOrders, setRecentOrders] = useState<OrderListRow[]>([]);
  /** Derived settlement for the rows this card shows — the payment word never comes off the cache. */
  const [recentOrderBalances, setRecentOrderBalances] = useState<Map<string, OrderBalance>>(new Map());
  /** True when the settlement read FAILED — distinct from an order simply having no cash. */
  const [recentBalancesUnknown, setRecentBalancesUnknown] = useState(false);
  const [insightsLoading, setInsightsLoading] = useState(false);
  // The P&L proper. `pnl` above is `get_monthly_pnl` - gross margin, no operating expense in it.
  const [pnlOverview, setPnlOverview] = useState<PnlOverview | null>(null);
  const [pnlMonths, setPnlMonths] = useState<PnlMonthRow[]>([]);
  const [pnlSegments, setPnlSegments] = useState<ExpenseSegmentRow[] | null>(null);
  const [pnlDays, setPnlDays] = useState<PnlDayRow[] | null>(null);
  const [dashView, setDashView] = useState<DashView>('position');
  // Its OWN flag: loadInsights catches to [] and settles first, so sharing its flag showed the
  // cards as loaded - every tile "Unknown" - while these two reads were still in flight.
  const [pnlLoading, setPnlLoading] = useState(true);
  const [pnlError, setPnlError] = useState<string | null>(null);
  const [pipeline, setPipeline] = useState<RevenuePipeline | null>(null);
  const [pipelineLoading, setPipelineLoading] = useState(true);
  const [pipelineError, setPipelineError] = useState<string | null>(null);

  const [newInvoiceOpen, setNewInvoiceOpen] = useState(false);
  const [newExpenseOpen, setNewExpenseOpen] = useState(false);

  /**
   * Template prefill (#322). An invoice template never creates the document itself — it opens
   * this dialog pre-filled so the operator still picks the customer and passes the buyer-risk
   * gate. The Template Library links here as `?new=invoice&template=<id>`.
   */
  const [invoicePrefill, setInvoicePrefill] = useState<InvoicePrefill | null>(null);
  const [invoiceTemplatePickerOpen, setInvoiceTemplatePickerOpen] = useState(false);
  const [expensePrefill, setExpensePrefill] = useState<ExpensePrefill | null>(null);
  const [newDocScope, setNewDocScope] = useState<NewDocScope>({});
  const [expenseTemplatePickerOpen, setExpenseTemplatePickerOpen] = useState(false);
  const [saveExpenseTemplateFor, setSaveExpenseTemplateFor] = useState<{ id: string; name: string | null } | null>(null);

  // App Launcher deep-link: /finance?new=invoice opens the New Invoice modal.
  useEffect(() => {
    if (isAccountant) return; // read-only role cannot create
    const what = searchParams.get('new');
    if (what !== 'invoice' && what !== 'expense') return;
    const templateId = searchParams.get('template');
    const p = new URLSearchParams(searchParams);
    p.delete('new');
    p.delete('template');
    setSearchParams(p, { replace: true });

    const openBlank = () => {
      if (what === 'invoice') { setInvoicePrefill(null); setNewInvoiceOpen(true); }
      else { setExpensePrefill(null); setNewExpenseOpen(true); }
    };
    if (!templateId) { openBlank(); return; }
    (async () => {
      try {
        const tpl = await entityTemplatesService.get(templateId);
        if (what === 'invoice') setInvoicePrefill(tpl ? await buildInvoicePrefill(tpl.payload as never) : null);
        else setExpensePrefill(tpl ? await buildExpensePrefill(tpl.payload as never) : null);
      } catch {
        // A template that will not load must not block creating the document by hand.
        if (what === 'invoice') setInvoicePrefill(null); else setExpensePrefill(null);
      } finally {
        if (what === 'invoice') setNewInvoiceOpen(true); else setNewExpenseOpen(true);
      }
    })();
  }, [searchParams, setSearchParams, isAccountant]);
  const [scnOpen, setScnOpen] = useState(false);
  const [scnBillId, setScnBillId] = useState<string | undefined>(undefined);
  // A closed dialog reads nothing: each mounts the first time it is opened, then stays.
  const invoiceDialogUsed = useOpenedOnce(newInvoiceOpen);
  const expenseDialogUsed = useOpenedOnce(newExpenseOpen);
  const creditDialogUsed = useOpenedOnce(scnOpen);
  /** Expense being paid from Payables — settled through the shared Record Payment dialog. */
  const [payExpenseId, setPayExpenseId] = useState<string | null>(null);
  /** Expense whose payment history is open (from the Bill # link in Payables). */
  const [paymentsExpenseId, setPaymentsExpenseId] = useState<string | null>(null);
  /** Expense whose document metadata is being edited (backfill Bill #, dates, category). */
  const [editBillId, setEditBillId] = useState<string | null>(null);
  const [settings, setSettings] = useState<FinanceSettings | null>(null);
  const [settingsSettled, setSettingsSettled] = useState(false);
  const [tax, setTax] = useState<TaxObligations | null>(null);
  const [taxFailed, setTaxFailed] = useState(false);
  const [planned, setPlanned] = useState<PlannedPayment[] | null>([]);

  const [categories, setCategories] = useState<FinanceCategory[]>([]);

  useEffect(() => {
    if (!workspaceId) return;
    void financeService.getSettings(workspaceId).then(setSettings).catch(() => { /* ignore */ })
      .finally(() => setSettingsSettled(true));
  }, [workspaceId]);

  useEffect(() => { if (workspaceId) void loadAll(workspaceId); }, [workspaceId]);
  // No workspace once context settled → stop the spinner so the empty-state renders.
  useEffect(() => { if (!wsLoading && !workspaceId) setLoading(false); }, [wsLoading, workspaceId]);

  // Dashboard-only reads: fetched when the Dashboard is open, once per workspace + period.
  const onDashboard = activeTab === FINANCE_TAB.dashboard;
  const currentSection = FINANCE_SECTIONS.find((s) => s.value === activeTab);
  /** Bumped by `loadAll`, so a write re-reads the dashboard parts already on screen. */
  const [revision, setRevision] = useState(0);
  const partKeys = useRef(new Map<string, string>());
  useEffect(() => {
    if (!workspaceId || !onDashboard) return;
    const once = (part: string, key: string, load: () => Promise<void>) => {
      if (partKeys.current.get(part) === key) return;
      partKeys.current.set(part, key);
      void load();
    };
    const byRevision = `${workspaceId}|${revision}`;
    const byPeriod = `${workspaceId}|${dashPeriod}`;
    once('balances', byRevision, () => loadBalances(workspaceId));
    // The top of the page answers first; the books below follow, and only the view that is open.
    if (loading || balancesLoading || !booksOpen) return;
    once('books', byRevision, () => loadBooks(workspaceId));
    if (dashView === 'position') {
      once('pnl', byPeriod, () => loadPnl(workspaceId, dashPeriod));
      once('pipeline', byPeriod, () => loadPipeline(workspaceId, dashPeriod));
    } else if (dashView === 'flow') {
      once('cashFlow', byRevision, () => loadCashFlow(workspaceId));
    } else if (dashView === 'activity') {
      once('invoices', byRevision, () => loadRecentInvoices(workspaceId));
      once('insights', byPeriod, () => loadInsights(workspaceId, dashPeriod));
    }
  }, [workspaceId, dashPeriod, dashView, onDashboard, booksOpen, loading, balancesLoading, revision]);

  useEffect(() => {
    if (!workspaceId || !onDashboard) return;
    let live = true;
    taxObligationsService.list(workspaceId, localISODateOffset(-365), localISODateOffset(365), todayLocalISO())
      .then((d) => { if (live) { setTax(d); setTaxFailed(false); } })
      .catch(() => { if (live) { setTax(null); setTaxFailed(true); } });
    financeService.listPlannedPayments({ workspaceId, status: ['planned', 'overdue'] })
      .then((d) => { if (live) setPlanned(d); })
      .catch(() => { if (live) setPlanned(null); });
    return () => { live = false; };
  }, [workspaceId, onDashboard]);

  // Reconcile a deposit → turn the order it was taken on into a receipt/invoice draft.
  const issueFromOrder = async (orderId: string) => {
    try {
      const { data, error } = await supabase.rpc('generate_invoice_from_order', { p_order: orderId });
      if (error) throw error;
      toast({ title: 'Draft document created', description: 'Review it, then issue & transmit to myDATA.' });
      if (workspaceId) void loadAll(workspaceId);
      if (data) navigate(`${financeBase}/invoices/${data}`);
    } catch (err: any) {
      toast({ title: 'Failed', description: invoiceGenerationErrorMessage(err), variant: 'destructive' });
    }
  };

  /**
   * NOT part of loadInsights, whose catch treats everything in it as best-effort: a swallowed
   * P&L renders as income and expenses of zero, which is a claim rather than a missing read.
   */
  const loadPnl = async (wsId: string, period: DashPeriod) => {
    const { from, to } = rangeForPeriod(period);
    setPnlLoading(true);
    // Cleared before the read, not after it: the card keys its heading off the SELECTED period,
    // so leaving the last one's figures up puts one period's money under another's label.
    setPnlOverview(null);
    setPnlMonths([]);
    setPnlDays(null);
    try {
      const [overview, months, segments, days] = await Promise.all([
        financeService.getPnlOverview(wsId, from, to),
        financeService.getPnlMonthly(wsId, from, to),
        inboundService.expenseSegments(wsId, from, to).catch(() => null),
        financeService.getPnlDaily(wsId, from, to, pnlBucketDays(from, to)).catch(() => null),
      ]);
      setPnlOverview(overview);
      setPnlMonths(months);
      setPnlSegments(segments);
      setPnlDays(days);
      setPnlError(null);
    } catch (err) {
      console.error('[finance] P&L unavailable', err);
      setPnlOverview(null);
      setPnlMonths([]);
      setPnlSegments(null);
      setPnlError((err as { message?: string } | null)?.message ?? 'The query failed.');
    } finally {
      setPnlLoading(false);
    }
  };

  const loadPipeline = async (wsId: string, period: DashPeriod) => {
    const { from, to } = rangeForPeriod(period);
    setPipelineLoading(true);
    setPipeline(null);
    try {
      setPipeline(await financeService.getRevenuePipeline(wsId, from, to));
      setPipelineError(null);
    } catch (err) {
      console.error('[finance] pipeline unavailable', err);
      setPipelineError((err as { message?: string } | null)?.message ?? 'The query failed.');
    } finally {
      setPipelineLoading(false);
    }
  };

  const loadInsights = async (wsId: string, period: DashPeriod) => {
    try {
      setInsightsLoading(true);
      const { from, to } = rangeForPeriod(period);
      const [custs, prods, outstanding, orders] = await Promise.all([
        financeService.reportSalesPerCustomer(wsId, from, to).catch(() => [] as SalesPerCustomerRow[]),
        financeService.reportSalesPerProduct(wsId, from, to).catch(() => [] as SalesPerProductRow[]),
        financeService.reportTopCustomerOutstanding(wsId).catch(() => [] as TopOutstandingRow[]),
        ordersService.list({ workspaceId: wsId, orderType: 'sales' }).catch(() => [] as OrderListRow[]),
      ]);
      setTopCustomers(custs);
      setTopProducts(prods);
      setTopOutstanding(outstanding);
      setRecentOrders(orders);
      // The payment word on those rows is DERIVED (`get_order_settlements`), the same rule the
      // orders list follows — reading `OrderListRow.payment_status` is reading the cached column.
      // Only the handful the card actually renders are fetched.
      const shown = orders.slice(0, RECENT_ORDERS_SHOWN);
      /**
       * A failed settlement read is UNKNOWN, not unpaid (#351 S1).
       *
       * `orderBalances` throws now, so this catch is live rather than the dead code it used to be
       * — and what it must not do is fall through to a value that looks like an answer. The flag
       * lets the card show "—" instead of the cached `payment_status`, which is the exact drift
       * pair `finance.order_payment_status_drift` exists to catch.
       */
      if (shown.length) {
        try {
          setRecentOrderBalances(await ordersService.orderBalances(shown.map((o) => o.id)));
          setRecentBalancesUnknown(false);
        } catch (err) {
          console.error('[finance] recent-order settlements unavailable', err);
          setRecentOrderBalances(new Map<string, OrderBalance>());
          setRecentBalancesUnknown(true);
        }
      } else {
        setRecentOrderBalances(new Map<string, OrderBalance>());
        setRecentBalancesUnknown(false);
      }
    } catch { /* insights are best-effort — the core dashboard still renders */ }
    finally { setInsightsLoading(false); setViewReady((v) => ({ ...v, insights: true })); }
  };

  /** A failed part is a stated failure, never a zero under a label. */
  const partFailed = (err: unknown) => {
    const message = (err as { message?: string } | null)?.message ?? 'Failed to load finance data';
    setPartError(message);
    toast({ title: 'Load failed', description: message, variant: 'destructive' });
  };

  const loadBalances = async (wsId: string) => {
    setBalancesLoading(true);
    try {
      setBankBalances(await financeService.getBankAccountBalances(wsId));
      setBankBalancesError(null);
    } catch (err) {
      setBankBalances([]);
      setBankBalancesError(getErrorMessage(err));
    } finally {
      setBalancesLoading(false);
    }
  };

  const loadBooks = async (wsId: string) => {
    try {
      const [depositRows, pnlRows, totals] = await Promise.all([
        financeService.getDepositsOnAccount(wsId),
        financeService.getMonthlyPnl(wsId, 12),
        financeService.getCashTotals(wsId),
      ]);
      setDeposits(depositRows);
      setPnl(pnlRows);
      setCashTotals(totals);
      setBooksReady(true);
    } catch (err) { partFailed(err); }
  };

  const loadCashFlow = async (wsId: string) => {
    try { setCashFlow(await financeService.getCashFlowForecast(wsId, 90)); setViewReady((v) => ({ ...v, flow: true })); } catch (err) { partFailed(err); }
  };

  const loadRecentInvoices = async (wsId: string) => {
    try { setRecentInvoices(await financeService.listInvoices({ workspaceId: wsId, limit: 25 })); setViewReady((v) => ({ ...v, invoices: true })); } catch (err) { partFailed(err); }
  };

  const loadAll = async (wsId: string) => {
    try {
      setLoading(true);
      setError(null);
      setPartError(null);
      if (partKeys.current.size > 0) setRevision((n) => n + 1);
      // Receivables and payables come out of `loadAgingLedger` — the ONE assembly of
      // "what is still owed": the aging views, plus confirmed-but-uninvoiced orders, plus the
      // customer credit we hold. The dashboard's Finance block reads the same function, which is
      // what stops the tile and this tab reporting different money.
      const [ledger, queue, cats] = await Promise.all([
        loadAgingLedger(wsId),
        financeService.getFollowUpQueue(wsId),
        financeCategoriesService.list(wsId).catch(() => [] as FinanceCategory[]),
      ]);
      // NOT swallowed: when the uninvoiced-orders overlay fails, every AR/AP figure on this page
      // is an UNDER-report rather than a smaller true number.
      setOverlayFailed(ledger.overlayFailed);
      setAr(ledger.ar);
      setAp(ledger.ap);
      // First finance use with no categories → seed the standard set (idempotent, once per ws).
      let categoryList = cats;
      if (categoryList.length === 0 && !isAccountant && !seededWorkspaces.current.has(wsId)) {
        seededWorkspaces.current.add(wsId);
        try {
          const added = await financeCategoriesService.importDefaults(wsId);
          if (added > 0) categoryList = await financeCategoriesService.list(wsId).catch(() => categoryList);
        } catch { /* best-effort — non-blocking */ }
      }
      setCategories(categoryList);
      setFollowUps(queue);
    } catch (err: any) {
      setError(err?.message ?? 'Failed to load finance data');
      toast({ title: 'Load failed', description: err?.message, variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  };

  // ---- Derived metrics
  const cash = useMemo(() => {
    const currency = cashTotals[0]?.currency ?? bankBalances[0]?.currency ?? 'EUR';
    const opening = bankBalances
      .filter((b) => b.is_active && b.currency === currency)
      .reduce((sum, b) => sum + Number(b.opening_balance ?? 0), 0);
    return { currency, opening, net: (cashTotals[0]?.net ?? 0) + opening };
  }, [cashTotals, bankBalances]);
  const kpis = useMemo(() => {
    // Owed and held are reported as two separate POSITIVE numbers, never netted into one figure
    // that can go negative on screen. `summarizeAging` is shared with the dashboard's Finance
    // block, so the tile and this page cannot report different money for the same rows.
    const arSummary = summarizeAging(ar);
    const apSummary = summarizeAging(ap);
    const { outstanding: arOutstanding, creditHeld, overdueTotal } = arSummary;
    const apOutstanding = apSummary.outstanding;
    const now = new Date();
    const today = todayLocalISO();
    const currentMonth = today.slice(0, 7);
    const windowStartDate = new Date(now.getFullYear(), now.getMonth() - 11, 1);
    const windowStart = toLocalISODate(windowStartDate);
    const thisMonth = pnl.find((p) => p.period_month.slice(0, 7) === currentMonth) ?? null;
    const monthRevenue = Number(thisMonth?.revenue_net ?? 0);
    const monthMargin = Number(thisMonth?.gross_margin ?? 0);
    const monthMarginPct = thisMonth?.gross_margin_pct ?? null;
    // Invoiced AR only ages (uninvoiced orders have no due date) → DSO is over invoiced receivables.
    const invoicedAr = ar.filter((r) => r.entry_kind === 'invoice').reduce((acc, r) => acc + (r.amount_due || 0), 0);
    const windowRevenue = pnl
      .filter((p) => p.period_month.slice(0, 10) >= windowStart && p.period_month.slice(0, 7) <= currentMonth)
      .reduce((acc, p) => acc + Number(p.revenue_net ?? 0), 0);
    // A business younger than the window is measured from its first month of revenue.
    const firstMonth = pnl
      .filter((p) => p.period_month.slice(0, 10) >= windowStart && Number(p.revenue_net ?? 0) > 0)
      .map((p) => p.period_month.slice(0, 7)).sort()[0];
    const [startYear, startMonth] = (firstMonth ?? windowStart).split('-').map(Number);
    const measuredFrom = new Date(startYear, startMonth - 1, 1);
    const windowDays = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - measuredFrom.getTime()) / 86_400_000) + 1;
    const dso = windowRevenue > 0 ? Math.round((invoicedAr / windowRevenue) * windowDays) : null;
    return { arOutstanding, creditHeld, apOutstanding, overdueTotal, monthRevenue, monthMargin, monthMarginPct, dso };
  }, [ar, ap, pnl]);

  // Uninvoiced-order money that still can't age, shown as a separate "expected" line under the
  // buckets. Orders WITH a due date (operator-set or terms-derived) age into the buckets above —
  // counting them here too would double them in the summary's net line.
  const unagedOrders = (rows: AgingRow[]) =>
    rows.filter((r) => r.entry_kind === 'order' && r.age_bucket === 'no_due_date').reduce((a, r) => a + (r.amount_due || 0), 0);
  const arExpected = useMemo(() => unagedOrders(ar), [ar]);
  const apExpected = useMemo(() => unagedOrders(ap), [ap]);

  const arBuckets = useMemo(() => bucketize(ar), [ar]);
  const apBuckets = useMemo(() => bucketize(ap), [ap]);
  // What the bucket/KPI aggregates above are actually denominated in. Every total here sums
  // amount_due across rows, which only means something when the rows share a currency.
  const arMoney = useMemo(() => aggregateCurrency(ar), [ar]);
  const agingUnknown = (rows: AgingRow[]) => ((loading || error) && rows.length === 0 ? '—' : null);
  const apMoney = useMemo(() => aggregateCurrency(ap), [ap]);

  const incomeCats = useMemo(() => categories.filter((c) => c.kind === 'income' || c.kind === 'both'), [categories]);
  const expenseCats = useMemo(() => categories.filter((c) => c.kind === 'expense' || c.kind === 'both'), [categories]);

  const setAgingCategory = async (kind: 'invoice' | 'bill', id: string, categoryId: string | null) => {
    try {
      if (kind === 'invoice') await financeService.updateInvoice(id, { category_id: categoryId });
      else await financeService.updateSupplierBillMeta(id, { categoryId });
      if (workspaceId) await loadAll(workspaceId);
    } catch (err: any) {
      toast({ title: 'Failed to set category', description: err?.message, variant: 'destructive' });
    }
  };

  // AR/AP list filters — one declaration per side, both on the shared filter model. The age
  // bucket lives in the same values bag the age figures write, so figure and modal agree.
  const arGroups = useMemo(() => buildAgingFilters('ar', { rows: ar, categories: incomeCats }), [ar, incomeCats]);
  const apGroups = useMemo(() => buildAgingFilters('ap', { rows: ap, categories: expenseCats }), [ap, expenseCats]);
  const {
    values: arValues, setValues: setArValues, filtered: arFiltered, previewCount: arPreview, reset: resetArFilters,
  } = useFilters<AgingRow>(ar, arGroups, { urlKey: AR_FILTER_KEY });
  const {
    values: apValues, setValues: setApValues, filtered: apFiltered, previewCount: apPreview, reset: resetApFilters,
  } = useFilters<AgingRow>(ap, apGroups, { urlKey: AP_FILTER_KEY });

  // Follow-ups (quotes needing a nudge) — unbounded list, so give it search / status / value / idle.
  const followUpGroups = useMemo<FilterGroupDef[]>(() => {
    const maxVal = followUps.reduce((m, r) => Math.max(m, Number(r.grand_total) || 0), 0);
    const maxIdle = followUps.reduce((m, r) => Math.max(m, Number(r.days_since_activity) || 0), 0);
    return [{
      key: 'general', label: 'General', icon: Bell,
      fields: [
        { key: 'q', type: 'text', label: 'Search', placeholder: 'Quote number / name…', accessor: (r: FollowUpRow) => [r.quote_number, r.name] },
        { key: 'status', type: 'multi', label: 'Status', options: optionsFromRows(followUps, (r) => r.status), accessor: (r: FollowUpRow) => r.status },
        { key: 'value', type: 'range', label: 'Value', min: 0, max: Math.max(Math.ceil(maxVal / 10) * 10, 10), accessor: (r: FollowUpRow) => r.grand_total },
        { key: 'idle', type: 'range', label: 'Days Idle', min: 0, max: Math.max(maxIdle, 10), accessor: (r: FollowUpRow) => r.days_since_activity },
      ],
    }];
  }, [followUps]);
  const { values: fuValues, setValues: setFuValues, filtered: followUpsView, previewCount: fuPreview, reset: resetFuFilters } =
    useFilters<FollowUpRow>(followUps, followUpGroups);

  // Clicking a bucket card toggles the SAME field the modal edits — never a parallel piece of state.
  const arBucket = (arValues[AGE_BUCKET_KEY] as string) ?? 'all';
  const apBucket = (apValues[AGE_BUCKET_KEY] as string) ?? 'all';
  const pickArBucket = (b: string) => setArValues({ ...arValues, [AGE_BUCKET_KEY]: b === 'all' ? undefined : b });
  const arFigures = bucketFigures({ buckets: arBuckets, active: arBucket, onPick: pickArBucket, noun: 'receivable', money: arMoney, unknown: agingUnknown(ar) });
  const pickApBucket = (b: string) => setApValues({ ...apValues, [AGE_BUCKET_KEY]: b === 'all' ? undefined : b });

  // Client-side pagination — one page state per list (AR / AP / follow-ups / deposits).
  const [arPage, setArPage] = useState(1);
  const [apPage, setApPage] = useState(1);
  const [followUpsPage, setFollowUpsPage] = useState(1);
  const [depositsPage, setDepositsPage] = useState(1);
  useEffect(() => { setArPage(1); }, [arValues]);
  useEffect(() => { setApPage(1); }, [apValues]);
  // Recording a payment / issuing a document drops rows out from under the current page.
  useEffect(() => { setArPage((p) => clampPage(p, arFiltered.length)); }, [arFiltered.length]);
  useEffect(() => { setApPage((p) => clampPage(p, apFiltered.length)); }, [apFiltered.length]);
  useEffect(() => { setFollowUpsPage((p) => clampPage(p, followUpsView.length)); }, [followUpsView.length]);
  useEffect(() => { setFollowUpsPage(1); }, [fuValues]);
  useEffect(() => { setDepositsPage((p) => clampPage(p, deposits.rows.length)); }, [deposits.rows.length]);

  if (loading && !workspaceId) {
    return (
      <div className="min-h-screen">
        <GlobalAdminHeader icon={Wallet} title="Finance" description="Revenue, receivables, payables, and follow-up queue." />
        <div className="flex h-[calc(100vh-200px)] items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      </div>
    );
  }

  if (!workspaceId) {
    return (
      <div className="min-h-screen">
        <GlobalAdminHeader icon={Wallet} title="Finance" description="Revenue, receivables, payables, and follow-up queue." />
        <div className="p-6">
          <Card><CardContent className="p-6 text-center text-sm text-muted-foreground">No active workspace found for your account.</CardContent></Card>
        </div>
      </div>
    );
  }

  // The one thing the rail knows and the launcher does not. Keyed by `FinanceSection.count`,
  // so a section asking for a count it cannot be given is a type error rather than `undefined`.
  const jumpOffs = (
    <>
      <Button asChild variant="outline" size="sm"><Link to="/pos"><Receipt className="h-4 w-4" />Point of Sale</Link></Button>
      <Button asChild variant="outline" size="sm"><Link to="/warehouse" title="Stock, dispatch board and loading"><PackageCheck className="h-4 w-4" />Warehouse</Link></Button>
    </>
  );
  const flowReady = booksReady && viewReady.flow;
  const activityReady = viewReady.invoices && viewReady.insights;
  // After a failure the banner says so; an empty card would read as "you have none".
  const partSkeleton = partError ? null : <Skeleton className="h-64 w-full" />;
  const RAIL_COUNTS = { ar: ar.length, ap: ap.length, followups: followUps.length };

  return (
    <Tabs value={activeTab} onValueChange={onTabChange} className={onDashboard ? 'page-flush' : 'min-h-screen'}>
      <div className={onDashboard ? 'page-gutter pt-3' : 'px-4 pt-3 sm:px-6'}>
        <HubSectionTabs
          aria-label="Finance"
          activeId={activeTab}
          onSelect={onTabChange}
          groups={financeSectionGroups({ isAccountant }).map((g) => ({
            ...g,
            items: g.items.map((s) => ({ id: s.value, label: s.label, icon: s.icon, count: s.count ? RAIL_COUNTS[s.count] : undefined })),
          }))}
          trailing={(!isAccountant || isOperator) && (
            <div className="hidden items-center gap-2 lg:flex">
              {!isAccountant && jumpOffs}
            </div>
          )}
        />
        {!isAccountant && onDashboard && <div className="mt-3 flex flex-wrap gap-2 lg:hidden">{jumpOffs}</div>}
      </div>

      {!onDashboard && (
        <GlobalAdminHeader icon={currentSection?.icon ?? Wallet} title={currentSection?.label ?? 'Finance'} description="Finance"
          actions={!isAccountant && <div className="flex flex-wrap gap-2 lg:hidden">{jumpOffs}</div>} />
      )}

      {(error || partError) && (
        <div className={onDashboard ? 'page-gutter pt-6' : 'px-4 pt-4 sm:px-6'}>
          <Card className="border-destructive/50 bg-destructive/5">
            <CardContent className="flex items-start gap-2 text-sm text-destructive">
              <AlertCircle className="h-4 w-4 mt-0.5" />
              <span>{error ?? partError}</span>
            </CardContent>
          </Card>
        </div>
      )}

      {onDashboard && (<>
        <div className="page-gutter pb-8 pt-7">
          <FinanceCash
            ar={ar}
            ap={ap}
            apIncomplete={overlayFailed}
            balances={bankBalances}
            balancesFailed={!!bankBalancesError || !!error}
            tax={tax}
            taxFailed={taxFailed}
            planned={planned}
            loading={loading || balancesLoading}
            onTab={onTabChange}
          />
        </div>
        <HubLowerBand showLabel="Show the books" hideLabel="Hide the books" storageKey="mk-finance-books" onOpenChange={setBooksOpen}>
          <div className="space-y-6">
            <FinanceBooks
              workspaceId={workspaceId}
              ar={ar}
              ap={ap}
              apIncomplete={overlayFailed}
              tax={tax}
              taxFailed={taxFailed}
              planned={planned ?? []}
              quotesToChase={followUps.length}
              canWrite={canOperateFinance}
              onPayBill={setPayExpenseId}
              onTab={onTabChange}
            />
            <HubFigures
              className="pt-5"
              aria-label="The books in numbers"
              figures={[
                {
                  label: 'Cash in Bank',
                  help: 'The opening balance of your accounts, plus every payment recorded as received, minus every payment recorded as made, all time, per currency. It counts only payments entered here, so it is not your bank statement balance.',
                  value: booksReady ? formatMoney(cash.net, cash.currency) : '—',
                  tone: cash.net < 0 ? 'attention' : undefined,
                  note: cashTotals.length > 1
                    ? `+ ${cashTotals.slice(1).map((c) => formatMoney(c.net, c.currency)).join(' + ')} in other currencies`
                    : deposits.total > 0 ? `incl. ${formatMoney(deposits.total, deposits.currency)} not yet invoiced` : cash.opening ? 'Opening balance + payments in − out' : 'Payments in − out',
                },
                {
                  label: 'AR Outstanding',
                  help: "Money customers still owe on issued invoices, sales orders not yet invoiced and opening balances. Each customer's payments and credit notes are applied to their oldest open items first; documents dated on or before a customer's opening balance are covered by that balance. Customer credit we hold is shown separately, never subtracted.",
                  // GROSS owed: the credit we hold is stated beside it, never netted into it.
                  value: formatMoney(kpis.arOutstanding, arMoney.currency),
                  tone: kpis.overdueTotal > 0 ? 'attention' : undefined,
                  note: kpis.overdueTotal > 0
                    ? `${formatMoney(kpis.overdueTotal, arMoney.currency)} overdue`
                    : (kpis.creditHeld > 0 ? `holding ${formatMoney(kpis.creditHeld, arMoney.currency)} customer credit` : 'All on schedule'),
                },
                {
                  label: 'AP Outstanding',
                  help: AP_HELP,
                  value: formatMoney(kpis.apOutstanding, apMoney.currency),
                  note: `${countOf(ap.length, 'open bill or order', 'open bills and orders')}`,
                },
                {
                  label: 'This Month Revenue (Net)',
                  help: 'Net revenue (before VAT) of the current calendar month so far: invoices issued this month plus sales orders created this month and not yet invoiced. €0.00 means nothing has been sold yet this month. Void and fully credited invoices are excluded, and a partial credit note does not reduce it. Margin is revenue minus recorded line cost.',
                  value: booksReady ? formatMoney(kpis.monthRevenue) : '—',
                  note: kpis.monthMarginPct != null ? `${formatMoney(kpis.monthMargin)} margin · ${formatPct(kpis.monthMarginPct)}` : '—',
                },
                {
                  label: 'DSO',
                  help: 'Days sales outstanding: what is still owed on issued invoices, divided by net revenue from the first day of the month eleven months ago (or your first month of revenue, if later) up to today, times the number of days in that window. Roughly how many days customers take to pay.',
                  value: kpis.dso != null ? `${kpis.dso}d` : '—',
                  note: kpis.dso != null ? `${countOf(followUps.length, 'quote needs', 'quotes need')} follow-up` : booksReady ? 'No revenue yet' : '—',
                },
                nextTaxFigure(tax, taxFailed, () => navigate(`${financeTabUrl(FINANCE_TAB.planning)}&pane=taxes`)),
              ]}
            />

            {/* One period control for the whole dashboard. It used to sit inside Sales insights
                and govern only that, so two blocks could describe different windows. */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <h2 className="flex items-center gap-2.5 text-[length:var(--text-section-title)] font-medium tracking-tight">
                <BarChart3 className="h-5 w-5 text-primary" /> {REPORT_PERIOD_LABEL[dashPeriod]}
              </h2>
              <div className="flex items-center gap-2">
                {(insightsLoading || pnlLoading) && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
                <Select value={dashPeriod} onValueChange={(v) => setDashPeriod(v as typeof dashPeriod)}>
                  <SelectTrigger className="h-9 w-44"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {(['this_month', 'last_month', 'last_quarter', 'ytd'] as const).map((p) => (
                      <SelectItem key={p} value={p}>{REPORT_PERIOD_LABEL[p]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <HubTabNav
              aria-label="Dashboard view"
              activeId={dashView}
              onSelect={(id) => setDashView(id as DashView)}
              items={[
                { id: 'position', label: 'Position' },
                { id: 'flow', label: 'Flow' },
                { id: 'spend', label: 'Spend' },
                { id: 'activity', label: 'Activity' },
              ]}
            />

            {dashView === 'position' && (<>
            {workspaceId && <FinanceHealthStrip workspaceId={workspaceId} />}

            <PnlOverviewCard
              overview={pnlOverview}
              segments={pnlSegments}
              periodLabel={REPORT_PERIOD_LABEL[dashPeriod]}
              loading={pnlLoading}
              error={pnlError}
              onRetry={() => workspaceId && void loadPnl(workspaceId, dashPeriod)}
            />

            <RevenuePipelineCard
              pipeline={pipeline}
              periodLabel={REPORT_PERIOD_LABEL[dashPeriod]}
              loading={pipelineLoading}
              error={pipelineError}
              onRetry={() => workspaceId && void loadPipeline(workspaceId, dashPeriod)}
            />

            <PnlTrendCard
              rows={pnlMonths}
              days={pnlDays}
              currency={pnlOverview?.currency && pnlOverview.currency !== 'MIXED' ? pnlOverview.currency : 'EUR'}
              loading={pnlLoading}
            />
            </>)}

            {dashView === 'flow' && !flowReady && partSkeleton}
            {dashView === 'flow' && flowReady && (<>
            {/* Where the money sits — live balance per bank/cash account. */}
            <BankBalancesCard rows={bankBalances} error={bankBalancesError} onManage={() => onTabChange('settings')} />
            </>)}

            {dashView === 'position' && (<>
            {/* Revenue trend + period-over-period growth signal (reuses the 12-mo P&L). */}
            {booksReady ? <RevenueTrendCard rows={pnl} /> : partSkeleton}
            </>)}

            {dashView === 'flow' && flowReady && (<>
            {/* AR / AP buckets side-by-side */}
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <BucketSummary title="Receivables by age" buckets={arBuckets} viewLink="ar" onOpen={onTabChange} expected={arExpected} credit={kpis.creditHeld} money={arMoney} />
              <BucketSummary title="Payables by age" buckets={apBuckets} viewLink="ap" onOpen={onTabChange} expected={apExpected} money={apMoney} />
            </div>

            {/* Money received but not yet a document — deposits / on-account. Cash we hold that
                isn't revenue yet (not in P&L / AR). Reconcile each → issue its receipt/invoice. */}
            {deposits.total > 0 && (
              <Card>
                <CardHeader className="flex flex-row items-center justify-between">
                  <CardTitle className="flex items-center gap-2"><BanknoteIcon className="h-4 w-4" /> Received, not yet invoiced — deposits / on-account</CardTitle>
                  <span className="text-sm font-semibold text-primary">{formatMoney(deposits.total, deposits.currency)}</span>
                </CardHeader>
                <CardContent className="p-0">
                  <p className="px-5 pt-3 text-xs text-muted-foreground">Cash you've received that isn't a receipt/invoice yet — it's held as a customer deposit (not revenue, not in AR). Issue a document to recognise it.</p>
                  <ul className="divide-y divide-hairline mt-2">
                    {paginate(deposits.rows, depositsPage).map((d) => (
                      <li key={d.payment_id} className="flex items-center justify-between gap-3 px-5 py-2.5">
                        <div className="min-w-0">
                          <div className="text-sm">
                            {d.party_name ?? 'Unattributed'}
                            {d.order_number && <span className="text-xs text-muted-foreground"> · Order {d.order_number}</span>}
                          </div>
                          <div className="text-xs text-muted-foreground">{formatDate(d.paid_at)}{d.reference ? ` · ${d.reference}` : ''}</div>
                        </div>
                        <div className="flex items-center gap-3">
                          <span className="text-sm font-medium tabular-nums">{formatMoney(d.unallocated, d.currency)}</span>
                          {!isAccountant && d.order_id && (
                            <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => issueFromOrder(d.order_id!)}>
                              <Receipt className="h-3.5 w-3.5 mr-1" /> Issue document
                            </Button>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                  <TablePagination page={depositsPage} total={deposits.rows.length} onPageChange={setDepositsPage} label="deposits" />
                </CardContent>
              </Card>
            )}

            {/* Cash flow + P&L stacked */}
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <CashFlowCard rows={cashFlow} />
              <PnlCard rows={pnl} />
            </div>
            </>)}

            {dashView === 'spend' && workspaceId && (
              <ExpenseAnalysisTab
                workspaceId={workspaceId}
                from={rangeForPeriod(dashPeriod).from}
                to={rangeForPeriod(dashPeriod).to}
                periodLabel={REPORT_PERIOD_LABEL[dashPeriod]}
              />
            )}

            {dashView === 'activity' && !activityReady && partSkeleton}
            {dashView === 'activity' && activityReady && (<>
            {/* Next follow-ups + Recent invoices */}
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <Card>
                <CardHeader className="flex flex-row items-center justify-between">
                  <CardTitle className="flex items-center gap-2"><Bell className="h-4 w-4" /> Next follow-ups</CardTitle>
                  {followUps.length > 5 && <Button size="sm" variant="ghost" onClick={() => onTabChange(FINANCE_TAB.followUps)}>View all</Button>}
                </CardHeader>
                <CardContent className="p-0">
                  {followUps.length === 0 ? (
                    <div className="p-6 text-center text-sm text-muted-foreground">No follow-ups outstanding — nothing to chase right now.</div>
                  ) : (
                    <ul className="divide-y divide-hairline">
                      {followUps.slice(0, 5).map((r) => (
                        <li key={r.id} className="flex items-center justify-between gap-3 px-4 py-3">
                          <div className="min-w-0">
                            <Link to={`/quotes/${r.id}`} className="text-sm font-medium text-primary hover:underline">
                              {r.quote_number ?? r.name ?? r.id.slice(0, 8)}
                            </Link>
                            <div className="text-xs text-muted-foreground">
                              {r.days_since_activity ?? '—'}d idle · <span className={`ml-1 text-xs capitalize ${statusTone(r.status)}`}>{r.status}</span>
                            </div>
                          </div>
                          <div className="text-right">
                            <div className="text-sm font-medium">{formatMoney(r.grand_total ?? 0, r.currency ?? 'EUR')}</div>
                            {r.next_scheduled_follow_up && (
                              <div className="text-xs text-muted-foreground">Scheduled {formatDate(r.next_scheduled_follow_up)}</div>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="flex flex-row items-center justify-between">
                  <CardTitle className="flex items-center gap-2"><Receipt className="h-4 w-4" /> Recent invoices</CardTitle>
                  {!isAccountant && <Button size="sm" onClick={() => setNewInvoiceOpen(true)}><Plus className="h-3 w-3 mr-1" /> New</Button>}
                </CardHeader>
                <CardContent className="p-0">
                  {recentInvoices.length === 0 ? (
                    <HubEmptyState variant="empty" icon={Receipt} title="No invoices yet" description="Create one here, or from an order."
                      action={isAccountant ? undefined : <Button size="sm" variant="outline" onClick={() => setNewInvoiceOpen(true)}><Plus className="h-4 w-4" /> New invoice</Button>} />
                  ) : (
                    <ul className="divide-y divide-hairline">
                      {recentInvoices.slice(0, 6).map((i) => {
                        const mD = (i as any).fiscal_status === 'accepted' || (i as any).fiscal_status === 'offline';
                        return (
                        <li key={i.id} className="flex items-center justify-between gap-3 px-4 py-3">
                          <div className="min-w-0">
                            <Link to={`${financeBase}/invoices/${i.id}`} className="text-sm font-mono text-primary hover:underline">
                              {invoiceDisplayNumber(i)}
                            </Link>
                            <div className="text-xs text-muted-foreground">
                              {i.issued_at ? `Issued ${formatDate(i.issued_at)}` : 'Draft'}
                              {i.due_at && ` · Due ${formatDate(i.due_at)}`}
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <div className="text-right">
                              <div className="flex items-center justify-end gap-1.5">
                                {mD && <span title="Transmitted to myDATA" className="text-foreground text-xs">mD ✓</span>}
                                <span className={`text-xs capitalize ${statusTone(i.status)}`}>{i.status}</span>
                              </div>
                              <div className="mt-1 text-sm font-medium">{formatMoney(i.amount_due, i.currency)}</div>
                            </div>
                            <InvoiceActionsMenu
                              invoiceId={i.id}
                              financeBase={financeBase}
                              status={i.status}
                              fiscalStatus={(i as any).fiscal_status ?? null}
                              fiscalMark={(i as any).fiscal_mark ?? null}
                              onChanged={() => loadAll(workspaceId)}
                            />
                          </div>
                        </li>
                        );
                      })}
                    </ul>
                  )}
                </CardContent>
              </Card>
            </div>

            {/* ─── Sales insights (period-scoped) — top customers, best sellers, orders ─── */}
            <div className="flex items-center justify-between gap-2 pt-2">
              <h2 className="flex items-center gap-2.5 text-[length:var(--text-section-title)] font-medium tracking-tight"><BarChart3 className="h-5 w-5 text-primary" /> Sales insights</h2>
              <span className="text-xs text-muted-foreground">{REPORT_PERIOD_LABEL[dashPeriod]}</span>
            </div>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <TopCustomersCard rows={topCustomers} onViewAll={() => onTabChange('reports')} />
              <TopProductsCard rows={topProducts} onViewAll={() => onTabChange('reports')} />
            </div>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <RecentOrdersCard rows={recentOrders} balances={recentOrderBalances} balancesUnknown={recentBalancesUnknown} onViewAll={() => onTabChange('doc_orders')} />
              <TopOutstandingCard rows={topOutstanding} onViewAll={() => onTabChange('ar')} />
            </div>
            </>)}
          </div>
        </HubLowerBand>
      </>)}
      {!onDashboard && (
      <div className="space-y-4 px-4 pb-6 sm:px-6">
          {/* ─────────── AI ASSESSMENT ─────────── */}
          <TabsContent value="travel" className="space-y-4">
            <ModuleTabGate moduleSlug="travel" moduleName="Travel" blurb="Plan trips, approve them before anyone books, and see every booking and traveller.">
              {activeWorkspaceId && <TravelWorkspace workspaceId={activeWorkspaceId} />}
            </ModuleTabGate>
          </TabsContent>

          <TabsContent value="assessment" className="space-y-4">
            <ModuleTabGate
              moduleSlug="finance-assessment"
              moduleName="AI Assessment — Finance"
              blurb="Ask whether the books are healthy and what to fix first."
            >
              {activeWorkspaceId && (
                <AssessmentPanel
                  subject="finance"
                  subjectId={activeWorkspaceId}
                  canRun={!isAccountant}
                  subjectName="your books"
                />
              )}
            </ModuleTabGate>
          </TabsContent>


          {/* ─────────── RECEIVABLES ─────────── */}
          <TabsContent value="ar" className="space-y-4">
            <HubLead
              className={arFigures.length > 5 ? 'items-start' : undefined}
              lead={{
                label: 'Still Owed to Us — Right Now',
                icon: ArrowDownCircle,
                help: 'Money customers still owe on issued invoices, un-invoiced orders and opening balances, after payments and credit notes. Credit we hold for a customer is shown separately, never subtracted.',
                value: agingUnknown(ar) ?? wholeMoney(kpis.arOutstanding, arMoney.currency),
                note: error && ar.length === 0 ? 'Receivables could not be loaded.' : kpis.creditHeld > 0
                  ? `We hold ${formatMoney(kpis.creditHeld, arMoney.currency)} of customer credit for their next orders`
                  : 'Open invoices, un-invoiced orders and opening balances, net of credit notes and payments on account',
              }}
            >
              <HubFigures aria-label="Receivables by age" className={arFigures.length > 5 ? 'sm:!grid-cols-3' : undefined} figures={arFigures} />
            </HubLead>

            {arMoney.mixed && <MixedCurrencyNote currency={arMoney.currency} />}

            <FinanceSheet
              filters={(
                <FilterBar
                  groups={arGroups} values={arValues} onChange={setArValues}
                  previewCount={arPreview}
                  searchPlaceholder="Search customer / number…"
                  title="Filter receivables"
                />
              )}
              actions={!isAccountant && (
                <>
                  <Button variant="outline" size="sm" onClick={() => setInvoiceTemplatePickerOpen(true)}>
                    <Layers className="h-4 w-4" />From template
                  </Button>
                  <Button size="sm" onClick={() => { setNewDocScope(agingScope('ar', ar, arValues, categories)); setNewInvoiceOpen(true); }}><Plus className="h-4 w-4" />New invoice</Button>
                </>
              )}
            >
                <div className="table-scroll">
                <table className="w-full text-sm">
                  <thead className="text-xs text-muted-foreground">
                    <tr className="border-b border-hairline">
                      <th className="px-4 py-3 text-left">Number</th>
                      <th className="px-4 py-3 text-left">Customer</th>
                      <th className="px-4 py-3 text-left">Category</th>
                      <th className="px-4 py-3 text-left">Bucket</th>
                      <th className="px-4 py-3 text-right">Total</th>
                      <th className="px-4 py-3 text-right">Paid</th>
                      <th className="px-4 py-3 text-right">Due</th>
                      <th className="px-4 py-3 text-right">Due Date</th>
                      <th className="px-4 py-3 text-right">Days</th>
                      <th className="px-4 py-3 w-10"><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {arFiltered.length === 0 && (
                      <tr><td colSpan={10} className="p-0">
                        {ar.length === 0 ? (
                          // Nothing is owed to you — a good state with nothing to press. An aging
                          // row is DERIVED from an invoice; there is no "add a receivable".
                          <HubEmptyState
                            icon={CheckCircle2}
                            title="No open receivables"
                            description="Nothing is outstanding from a customer. Rows appear here on their own as invoices are issued and go unpaid."
                          />
                        ) : (
                          <HubEmptyState
                            variant="filtered"
                            title="No receivables match the filters"
                            description={`${ar.length} open ${ar.length === 1 ? 'receivable is' : 'receivables are'} outstanding — the current filters exclude ${ar.length === 1 ? 'it' : 'them all'}.`}
                            action={<Button size="sm" variant="outline" onClick={resetArFilters}>Clear filters</Button>}
                          />
                        )}
                      </td></tr>
                    )}
                    {paginate(arFiltered, arPage).map((r) => {
                      const isOrder = r.entry_kind === 'order';
                      const isCredit = r.entry_kind === 'credit';
                      const isOpening = r.entry_kind === 'opening_balance';
                      const partyHref = r.party_id ? `${financeBase}?tab=parties&party=${r.party_type}:${r.party_id}` : null;
                      // A credit or opening balance belongs to the party, so it opens the party's ledger.
                      const onRowClick = isOrder
                        ? () => openOrder(r.id)
                        : isCredit || isOpening
                          ? (partyHref ? () => navigate(partyHref) : undefined)
                          : () => navigate(`${financeBase}/invoices/${r.id}`);
                      return (
                      <tr
                        key={`${r.entry_kind}:${r.id}:${r.currency}`}
                        className={`border-b border-hairline hover:bg-muted/30 ${onRowClick ? 'cursor-pointer' : ''}`}
                        // Row onClick is a MOUSE CONVENIENCE only — the keyboard/AT path is the button on the
                        // primary cell. A <tr> cannot be made focusable correctly: tabIndex + role="button" on a
                        // row is invalid ARIA and yields a focus stop with no name.
                        onClick={onRowClick}
                      >
                        <td className="px-4 py-3">
                          {isOrder ? (
                            <span className="flex items-center gap-2">
                              <span className="text-xs">{r.description}</span>
                              <span className="whitespace-nowrap text-xs text-muted-foreground">· Order, not invoiced</span>
                            </span>
                          ) : isCredit ? (
                            <span className="text-xs" title="Money of theirs we hold, beyond everything they owe — it covers their next order, or is refunded">Customer credit</span>
                          ) : isOpening ? (
                            <span className="text-xs" title="The balance carried over when this customer's ledger was started">Opening balance</span>
                          ) : (
                            <span className="font-mono text-xs">{r.internal_number}</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs">{r.party_name ?? '—'}</td>
                        <td className="px-4 py-3 text-xs text-muted-foreground" onClick={(e) => e.stopPropagation()}>
                          {isOrder ? (
                            <OrderAgingInlineEditor orderId={r.id} categoryId={r.category_id ?? null} categoryName={r.category_name ?? null} expectedDate={r.due_at} categories={incomeCats} onSaved={() => loadAll(workspaceId)}>
                              {r.category_name ?? <span className="text-primary">Set category</span>}
                            </OrderAgingInlineEditor>
                          ) : !isAccountant && !isCredit && !isOpening ? (
                            <CategoryCell value={r.category_id ?? null} currentName={r.category_name} options={incomeCats} onChange={(v) => void setAgingCategory('invoice', r.id, v)} />
                          ) : (r.category_name ?? '—')}
                        </td>
                        <td className="px-4 py-3">
                          {isCredit
                            ? <span className="text-xs text-muted-foreground">—</span>
                            : <span className={`text-xs ${r.age_bucket === '90+' || r.age_bucket === '61-90' ? 'text-[hsl(var(--text-failed))]' : 'text-muted-foreground'}`}>{ageBucketLabel(r.age_bucket)}</span>}
                        </td>
                        <td className="px-4 py-3 text-right">{isCredit ? '—' : formatMoney(r.total, r.currency)}</td>
                        <td className="px-4 py-3 text-right">{isCredit ? '—' : formatMoney(r.amount_paid, r.currency)}</td>
                        <td className="px-4 py-3 text-right font-medium">
                          {isCredit
                            ? <span className="text-foreground" title="Not owed to us — money we hold for this customer">{formatMoney(r.amount_due, r.currency)} credit</span>
                            : formatMoney(r.amount_due, r.currency)}
                        </td>
                        <td className="px-4 py-3 text-right" onClick={(e) => isOrder && e.stopPropagation()}>
                          {isOrder ? (
                            <OrderAgingInlineEditor orderId={r.id} categoryId={r.category_id ?? null} categoryName={r.category_name ?? null} expectedDate={r.due_at} categories={incomeCats} onSaved={() => loadAll(workspaceId)}>
                              {r.due_at ? formatDate(r.due_at) : (r.effective_due_at
                                ? <span className="text-muted-foreground" title="No date set — aging against the workspace's default payment terms. Click to set an explicit date.">{formatDate(r.effective_due_at)} · terms</span>
                                : <span className="text-primary">Set date</span>)}
                            </OrderAgingInlineEditor>
                          ) : formatDate(r.due_at)}
                        </td>
                        <td className="px-4 py-3 text-right"><DaysCell row={r} /></td>
                        <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                          {isOrder ? (
                            <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => openOrder(r.id)}>
                              <ShoppingCart className="h-3.5 w-3.5 mr-1" /> Open order
                            </Button>
                          ) : isCredit || isOpening ? (
                            partyHref ? (
                              <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => navigate(partyHref)}>
                                Open ledger
                              </Button>
                            ) : <span className="text-xs text-muted-foreground">—</span>
                          ) : (
                            <InvoiceActionsMenu invoiceId={r.id} financeBase={financeBase} onChanged={() => loadAll(workspaceId)} />
                          )}
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
                </div>
                <TablePagination page={arPage} total={arFiltered.length} onPageChange={setArPage} label="receivables" />
            </FinanceSheet>
          </TabsContent>

          {/* ─────────── PAYABLES ─────────── */}
          <TabsContent value="bank_feed" className="space-y-4">
            {workspaceId && <BankFeedTab workspaceId={workspaceId} />}
          </TabsContent>

          {workspaceId && (
            <PayViaRevolutDialog workspaceId={workspaceId} billId={payRevolutBillId} onClose={() => setPayRevolutBillId(null)} />
          )}

          <TabsContent value="ap" className="space-y-4">
            <HubLead
              lead={{
                label: 'Still to Pay',
                icon: ArrowUpCircle,
                help: AP_HELP,
                value: overlayFailed ? '—' : agingUnknown(ap) ?? wholeMoney(kpis.apOutstanding, apMoney.currency),
                note: overlayFailed
                  ? 'Some supplier orders could not be loaded'
                  : error && ap.length === 0 ? 'Payables could not be loaded.' : `${countOf(ap.length, 'open bill or order', 'open bills and orders')}`,
              }}
              figures={bucketFigures({ buckets: apBuckets, active: apBucket, onPick: pickApBucket, noun: 'bill', money: apMoney, unknown: agingUnknown(ap) })}
            />

            {overlayFailed && (
              <div className="rounded-md border border-primary/40 bg-[hsl(var(--accent-soft))] px-4 py-2 text-sm text-primary">
                Confirmed orders that are not yet invoiced could not be loaded, so the totals
                here are <strong>lower than the real position</strong>. Reload to try again.
              </div>
            )}
            {apMoney.mixed && <MixedCurrencyNote currency={apMoney.currency} />}

            <FinanceSheet
              filters={(
                <FilterBar
                  groups={apGroups} values={apValues} onChange={setApValues}
                  previewCount={apPreview}
                  searchPlaceholder="Search supplier / bill #…"
                  title="Filter payables"
                />
              )}
              actions={!isAccountant && (
                <>
                    <Button size="sm" variant="outline" disabled={draftAllBusy}
                      title="One Revolut draft covering every due bill whose supplier has a verified counterparty — a single in-app approval pays the run"
                      onClick={async () => {
                        if (draftAllBusy) return;
                        // Preview before acting: this is a bulk money instruction.
                        const dueBills = apFiltered.filter((b) => b.entry_kind !== 'order' && Number(b.amount_due) > 0 && b.due_at && b.due_at <= todayLocalISO());
                        const dueTotal = dueBills.reduce((n, b) => n + Number(b.amount_due), 0);
                        if (dueBills.length === 0) { toast({ title: 'No due bills to draft' }); return; }
                        if (!window.confirm(`Draft ONE Revolut payment run for ${countOf(dueBills.length, 'due bill')}, ~${dueTotal.toFixed(2)} total? Suppliers without a verified Revolut counterparty are skipped. You approve the run in the Revolut app before any money moves.`)) return;
                        setDraftAllBusy(true);
                        try {
                          const acc = await callRevolutApi<{ accounts: Array<{ id: string; currency: string }> }>('accounts', workspaceId!)
                            .catch(() => { throw new Error('Revolut is not connected — set it up under Profile → Keys first.'); });
                          const eur = acc.accounts.find((a) => a.currency === 'EUR') ?? acc.accounts[0];
                          if (!eur) { toast({ title: 'Connect Revolut first (Profile → Keys)', variant: 'destructive' }); return; }
                          const out = await callRevolutApi<{ drafted: number; skipped: Array<{ bill: string }>; note?: string }>('pay-due-bills', workspaceId!, { source_revolut_account_id: eur.id });
                          toast({ title: out.drafted > 0 ? `${countOf(out.drafted, 'bill')} drafted — approve in the Revolut app` : 'Nothing to draft', description: out.skipped.length ? `Skipped: ${out.skipped.map((x) => x.bill).join(', ')} (no verified counterparty).` : out.note });
                        } catch (e) { toast({ title: 'Bill run failed', description: (e as Error).message, variant: 'destructive' }); }
                        finally { setDraftAllBusy(false); }
                      }}>
                      {draftAllBusy ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <SendIcon className="h-4 w-4 mr-1" />} Draft all due
                    </Button>
                    <HubMoreMenu label="Add expense" icon={Plus} solid>
                      <DropdownMenuItem onSelect={() => { setNewDocScope(agingScope('ap', ap, apValues, categories)); setNewExpenseOpen(true); }}><ArrowUpCircle />Add expense</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => setExpenseTemplatePickerOpen(true)}><Layers />Expense from template</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => { setScnBillId(undefined); setNewDocScope(agingScope('ap', ap, apValues, categories)); setScnOpen(true); }}><FileMinus />Supplier credit note</DropdownMenuItem>
                    </HubMoreMenu>
                </>
              )}
            >
                <div className="table-scroll">
                <table className="w-full text-sm">
                  <thead className="text-xs text-muted-foreground">
                    <tr className="border-b border-hairline">
                      <th className="px-4 py-3 text-left">Bill #</th>
                      <th className="px-4 py-3 text-left">Supplier</th>
                      <th className="px-4 py-3 text-left">Category</th>
                      <th className="px-4 py-3 text-left">Bucket</th>
                      <th className="px-4 py-3 text-right">Total</th>
                      <th className="px-4 py-3 text-right">Paid</th>
                      <th className="px-4 py-3 text-right">Due</th>
                      <th className="px-4 py-3 text-right">Due Date</th>
                      <th className="px-4 py-3 text-right">Days</th>
                      <th className="px-4 py-3 w-24"><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {apFiltered.length === 0 && (
                      <tr><td colSpan={10} className="p-0">
                        {ap.length === 0 ? (
                          <HubEmptyState
                            icon={CheckCircle2}
                            title="No open payables"
                            description="You owe nothing right now. Rows appear here as supplier invoices and expenses are booked."
                          />
                        ) : (
                          <HubEmptyState
                            variant="filtered"
                            title="No payables match the filters"
                            description={`${ap.length} open ${ap.length === 1 ? 'payable is' : 'payables are'} outstanding — the current filters exclude ${ap.length === 1 ? 'it' : 'them all'}.`}
                            action={<Button size="sm" variant="outline" onClick={resetApFilters}>Clear filters</Button>}
                          />
                        )}
                      </td></tr>
                    )}
                    {paginate(apFiltered, apPage).map((r) => {
                      const isOrder = r.entry_kind === 'order';
                      return (
                      <tr
                        key={r.id}
                        className={`border-b border-hairline hover:bg-muted/30 ${isOrder ? 'cursor-pointer' : ''}`}
                        // Row onClick is a MOUSE CONVENIENCE only — the keyboard/AT path is the button on the
                        // primary cell. A <tr> cannot be made focusable correctly: tabIndex + role="button" on a
                        // row is invalid ARIA and yields a focus stop with no name.
                        onClick={isOrder ? () => openOrder(r.id) : undefined}
                      >
                        <td className="px-4 py-3">
                          {isOrder ? (
                            <span className="flex items-center gap-2">
                              <span className="text-xs">{r.description}</span>
                              <span className="whitespace-nowrap text-xs text-muted-foreground">· Order, not invoiced</span>
                            </span>
                          ) : isAccountant ? (
                            <span className="font-mono text-xs">{r.supplier_bill_number ?? '—'}</span>
                          ) : (
                            <button
                              type="button"
                              className="font-mono text-xs text-primary hover:underline"
                              title="Payments on this expense"
                              onClick={(e) => { e.stopPropagation(); setPaymentsExpenseId(r.id); }}
                            >
                              {r.supplier_bill_number ?? '—'}
                            </button>
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs">{r.party_name ?? '—'}</td>
                        <td className="px-4 py-3 text-xs text-muted-foreground" onClick={(e) => e.stopPropagation()}>
                          {isOrder ? (
                            <OrderAgingInlineEditor orderId={r.id} categoryId={r.category_id ?? null} categoryName={r.category_name ?? null} expectedDate={r.due_at} categories={expenseCats} onSaved={() => loadAll(workspaceId)}>
                              {r.category_name ?? <span className="text-primary">Set category</span>}
                            </OrderAgingInlineEditor>
                          ) : !isAccountant ? (
                            <CategoryCell value={r.category_id ?? null} currentName={r.category_name} options={expenseCats} onChange={(v) => void setAgingCategory('bill', r.id, v)} />
                          ) : (r.category_name ?? '—')}
                        </td>
                        <td className="px-4 py-3">
                          <span className={`text-xs ${r.age_bucket === '90+' || r.age_bucket === '61-90' ? 'text-[hsl(var(--text-failed))]' : 'text-muted-foreground'}`}>{ageBucketLabel(r.age_bucket)}</span>
                        </td>
                        <td className="px-4 py-3 text-right">{formatMoney(r.total, r.currency)}</td>
                        <td className="px-4 py-3 text-right">{formatMoney(r.amount_paid, r.currency)}</td>
                        <td className="px-4 py-3 text-right font-medium">{formatMoney(r.amount_due, r.currency)}</td>
                        <td className="px-4 py-3 text-right" onClick={(e) => isOrder && e.stopPropagation()}>
                          {isOrder ? (
                            <OrderAgingInlineEditor orderId={r.id} categoryId={r.category_id ?? null} categoryName={r.category_name ?? null} expectedDate={r.due_at} categories={expenseCats} onSaved={() => loadAll(workspaceId)}>
                              {r.due_at ? formatDate(r.due_at) : (r.effective_due_at
                                ? <span className="text-muted-foreground" title="No date set — aging against the workspace's default payment terms. Click to set an explicit date.">{formatDate(r.effective_due_at)} · terms</span>
                                : <span className="text-primary">Set date</span>)}
                            </OrderAgingInlineEditor>
                          ) : formatDate(r.due_at)}
                        </td>
                        <td className="px-4 py-3 text-right"><DaysCell row={r} /></td>
                          <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                            {isOrder ? !isAccountant && (
                              <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => openOrder(r.id)}>
                                <ShoppingCart className="h-3.5 w-3.5 mr-1" /> Open order
                              </Button>
                            ) : (
                              <span className="inline-flex items-center gap-1">
                                <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setPayExpenseId(r.id)} title="Record a payment that already happened (bank transfer, cash) — settles the bill, moves no money">
                                  <Banknote className="h-3.5 w-3.5 mr-1" /> Record
                                </Button>
                                {!isAccountant && (<>
                                <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setPayRevolutBillId(r.id)} title="Pay this bill FROM your Revolut account — drafted for approval in the Revolut app by default; the bank feed settles the bill when it executes">
                                  <SendIcon className="h-3.5 w-3.5 mr-1" /> Pay via Revolut
                                </Button>
                                <HubMoreMenu compact label="More Actions">
                                  <DropdownMenuItem onSelect={() => { setScnBillId(r.id); setScnOpen(true); }}><FileMinus />Record a supplier credit note</DropdownMenuItem>
                                  <DropdownMenuItem onSelect={() => setEditBillId(r.id)}><Pencil />Edit details, or link to an order, project or trip</DropdownMenuItem>
                                  <DropdownMenuItem onSelect={() => setSaveExpenseTemplateFor({ id: r.id, name: r.party_name ?? null })}><Layers />Save as template</DropdownMenuItem>
                                </HubMoreMenu>
                                </>)}
                              </span>
                            )}
                          </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
                </div>
                <TablePagination page={apPage} total={apFiltered.length} onPageChange={setApPage} label="payables" />
            </FinanceSheet>
          </TabsContent>

          {/* ─────────── SUPPLIER PORTAL (inbound POs to your claimed identity) ─────────── */}
          <TabsContent value="supplier_portal" className="space-y-4">
            <SupplierPortalPage embedded />
          </TabsContent>

          {/* ─────────── DOCUMENTS (folded in) ─────────── */}
          {FINANCE_DOC_SECTIONS.map((d) => (
            <TabsContent key={d.value} value={d.value} className="space-y-4">
              {d.docType === 'orders' ? <OrdersPanel workspaceId={workspaceId} /> : <DocumentsView embeddedType={d.docType} />}
            </TabsContent>
          ))}

          {/* ─────────── EXPENSES BY SUPPLIER (the same inbox, grouped by issuer) ─────────── */}
          <TabsContent value={FINANCE_TAB.expenseSuppliers} className="space-y-4">
            <HubTabNav
              aria-label="Supplier expense views"
              activeId={supplierView}
              onSelect={setSupplierView}
              items={[
                { id: 'suppliers', label: 'By Supplier', icon: Building2 },
                { id: 'backlog', label: 'Waiting to Book', icon: Inbox },
                { id: 'categorise', label: 'Auto-Categorise', icon: Sparkles },
              ]}
            />
            {supplierView === 'categorise' ? (
              workspaceId && (
                <CategoriseExpensesPanel
                  workspaceId={workspaceId}
                  onApplied={() => loadAll(workspaceId)}
                />
              )
            ) : (
              <ExpenseSuppliersTab
                workspaceId={workspaceId}
                categories={categories}
                onFiled={() => loadAll(workspaceId)}
                pane={supplierView}
              />
            )}
          </TabsContent>

          <TabsContent value={FINANCE_TAB.expenseKinds} className="space-y-4">
            {workspaceId && <ExpenseKindsTab workspaceId={workspaceId} />}
          </TabsContent>

          {/* ─────────── PLANNING ─────────── */}
          <TabsContent value="planning" className="space-y-4">
            <PlanningTab workspaceId={workspaceId} />
          </TabsContent>

          {/* ─────────── EXPENSE CARDS (finance review) ─────────── */}
          <TabsContent value="trip_cards" className="space-y-4">
            {!isAccountant && (
              <HubTabNav
                aria-label="Expense card views"
                activeId={cardView}
                onSelect={setCardView}
                items={[
                  { id: 'reports', label: 'Expense Reports', icon: Receipt },
                  { id: 'cards', label: 'Team Cards', icon: CreditCard },
                ]}
              />
            )}
            {cardView === 'cards' && !isAccountant
              ? workspaceId && <CardsExpensesCard workspaceId={workspaceId} standalone />
              : <TripExpensesPanel workspaceId={workspaceId} canReview={!isAccountant} />}
          </TabsContent>

          {/* ─────────── TIME & BILLING ─────────── */}
          <TabsContent value="time" className="space-y-4">
            <TimeBillingTab workspaceId={workspaceId} />
          </TabsContent>

          {/* ─────────── REPORTS ─────────── */}
          <TabsContent value="reports" className="space-y-4">
            <ReportsTab workspaceId={workspaceId} />
          </TabsContent>

          <TabsContent value="vat_return" className="space-y-4">
            {workspaceId && settingsSettled && (
              <VatReturnPanel
                key={settings?.vat_filing_frequency ?? 'unknown'}
                workspaceId={workspaceId}
                filingFrequency={settings?.vat_filing_frequency ?? null}
              />
            )}
          </TabsContent>

          {/* ─────────── myDATA BOOK (read-only AADE mirror) ─────────── */}
          <TabsContent value="mydata_book" className="space-y-4">
            {workspaceId && <MydataBookTab workspaceId={workspaceId} />}
          </TabsContent>

          {/* ─────────── myDATA TRANSMISSIONS (our own attempt log) ─────────── */}
          <TabsContent value="mydata_transmissions" className="space-y-4">
            <TransmissionsTab workspaceId={workspaceId} />
          </TabsContent>

          {/* ─────────── PARTIES ─────────── */}
          <TabsContent value="parties" className="space-y-4">
            <PartiesTab workspaceId={workspaceId} statementsEnabled={settings?.statements_enabled ?? false} autoOpenParty={autoOpenParty} financeBase={financeBase} />
          </TabsContent>

          {/* Dispatch board moved to the Warehouse module. Pointer for old ?tab=doc_dispatch links. */}
          <TabsContent value="doc_dispatch" className="space-y-4">
            <div className="dashboard-card p-8 text-center">
              <PackageCheck className="h-8 w-8 mx-auto mb-3 text-muted-foreground" />
              <div className="text-sm font-medium mb-1">Dispatch board now lives in Warehouse</div>
              <p className="text-sm text-muted-foreground mb-4">Loading, dispatch and fulfilment moved to the dedicated Warehouse module.</p>
              <a href="/warehouse" className="text-sm text-primary hover:underline">Open Warehouse →</a>
            </div>
          </TabsContent>

          {/* Warehouse/inventory moved out of Finance into its own paid Stock module. Keep a pointer
              for anyone following an old ?tab=warehouse deep link. */}
          <TabsContent value="warehouse" className="space-y-4">
            <div className="dashboard-card p-8 text-center">
              <Package className="h-8 w-8 mx-auto mb-3 text-muted-foreground" />
              <div className="text-sm font-medium mb-1">Inventory now lives in Warehouse</div>
              <p className="text-sm text-muted-foreground mb-4">Warehouse stock, movements, transfers and stocktake moved to the dedicated Warehouse module.</p>
              <a href="/warehouse" className="text-sm text-primary hover:underline">Open Warehouse →</a>
            </div>
          </TabsContent>

          <TabsContent value="sourcing" className="space-y-4">
            <SourcingBoardPanel workspaceId={workspaceId} />
          </TabsContent>

          <TabsContent value="assets" className="space-y-4">
            <CompanyAssetsPanel workspaceId={workspaceId} canManage={!isAccountant} context="finance" />
          </TabsContent>

          <TabsContent value="settings" className="space-y-4">
            <SettingsTab workspaceId={workspaceId} onSettingsChanged={setSettings} />
          </TabsContent>

          {/* ─────────── FOLLOW-UPS ─────────── */}
          <TabsContent value="followups" className="space-y-4">
            <HubLead
              lead={{
                label: 'Quotes Needing a Nudge',
                icon: Bell,
                value: (loading || error) && followUps.length === 0 ? '—' : String(followUps.length),
                note: error && followUps.length === 0 ? 'Follow-ups could not be loaded.' : undefined,
              }}
            />
            <FinanceSheet
              filters={followUps.length > 0 && (
                <FilterBar groups={followUpGroups} values={fuValues} onChange={setFuValues} previewCount={fuPreview} title="Filter follow-ups" />
              )}
            >
                {followUps.length === 0 ? (
                  !loading && !error && <HubEmptyState icon={CheckCircle2} title="No follow-ups outstanding" description="No quote is waiting for a nudge right now." />
                ) : followUpsView.length === 0 ? (
                  <HubEmptyState
                    variant="filtered"
                    title="No follow-ups match the filter"
                    description={`${followUps.length} ${followUps.length === 1 ? 'quote needs' : 'quotes need'} a nudge — the current filter excludes ${followUps.length === 1 ? 'it' : 'them all'}.`}
                    action={<Button size="sm" variant="outline" onClick={resetFuFilters}>Clear filters</Button>}
                  />
                ) : (
                  <>
                  <div className="table-scroll">
                  <table className="w-full text-sm">
                    <thead className="text-xs text-muted-foreground">
                      <tr className="border-b border-hairline">
                        <th className="px-4 py-3 text-left">Quote</th>
                        <th className="px-4 py-3 text-left">Status</th>
                        <th className="px-4 py-3 text-right">Value</th>
                        <th className="px-4 py-3 text-right">Days Idle</th>
                        <th className="px-4 py-3 text-right">Next Scheduled</th>
                        <th className="px-4 py-3 text-right"><span className="sr-only">Actions</span></th>
                      </tr>
                    </thead>
                    <tbody>
                      {paginate(followUpsView, followUpsPage).map((r) => (
                        <tr key={r.id} className="border-b border-hairline hover:bg-muted/30">
                          <td className="px-4 py-3">
                            <Link to={`/quotes/${r.id}`} className="text-primary hover:underline">{r.quote_number ?? r.name ?? r.id.slice(0, 8)}</Link>
                          </td>
                          <td className="px-4 py-3"><span className={`text-xs ${statusTone(r.status)}`}>{humanizeLabel(r.status)}</span></td>
                          <td className="px-4 py-3 text-right">{formatMoney(r.grand_total ?? 0, r.currency ?? 'EUR')}</td>
                          <td className="px-4 py-3 text-right">{r.days_since_activity ?? '—'}d</td>
                          <td className="px-4 py-3 text-right">{r.next_scheduled_follow_up ? formatDate(r.next_scheduled_follow_up) : '—'}</td>
                          <td className="px-4 py-3 text-right"><Button asChild size="sm" variant="outline"><Link to={`/quotes/${r.id}`}>Open</Link></Button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  </div>
                  <TablePagination page={followUpsPage} total={followUpsView.length} onPageChange={setFollowUpsPage} label="quotes" />
                  </>
                )}
            </FinanceSheet>
          </TabsContent>
      </div>
      )}

      {/* Start from an invoice template (#322). The template pre-fills this form; it never
          creates the document, so the customer pick and buyer-risk gate still happen here. */}
      <TemplatePickerDialog
        entityType="invoice"
        open={invoiceTemplatePickerOpen}
        onOpenChange={setInvoiceTemplatePickerOpen}
        onSelect={async (tpl) => {
          try {
            setInvoicePrefill(await buildInvoicePrefill(tpl.payload as never));
          } catch {
            setInvoicePrefill(null);
          } finally {
            setNewInvoiceOpen(true);
          }
        }}
      />
      {invoiceDialogUsed && (
        <NewInvoiceDialog
          workspaceId={workspaceId}
          open={newInvoiceOpen}
          onOpenChange={(v) => { setNewInvoiceOpen(v); if (!v) { setInvoicePrefill(null); setNewDocScope({}); } }}
          initialItems={invoicePrefill?.items ?? null}
          initialCategoryId={newDocScope.categoryId}
          initialCustomer={newDocScope.party ?? null}
          initialDocType={invoicePrefill?.documentType}
          initialNotes={invoicePrefill?.notes}
          initialCustomFields={invoicePrefill?.customFields}
          onCreated={(invoiceId) => { setNewInvoiceOpen(false); setInvoicePrefill(null); setNewDocScope({}); navigate(`${financeBase}/invoices/${invoiceId}`); }}
        />
      )}
      {saveExpenseTemplateFor && (
        <SaveAsTemplateDialog
          entityType="expense"
          sourceId={saveExpenseTemplateFor.id}
          open
          onOpenChange={(v) => { if (!v) setSaveExpenseTemplateFor(null); }}
          defaultTitle={saveExpenseTemplateFor.name ?? undefined}
        />
      )}
      <TemplatePickerDialog
        entityType="expense"
        open={expenseTemplatePickerOpen}
        onOpenChange={setExpenseTemplatePickerOpen}
        onSelect={async (tpl) => {
          try {
            setExpensePrefill(await buildExpensePrefill(tpl.payload as never));
          } catch {
            setExpensePrefill(null);
          } finally {
            setNewExpenseOpen(true);
          }
        }}
      />
      {expenseDialogUsed && (
        <NewExpenseDialog
          workspaceId={workspaceId}
          open={newExpenseOpen}
          onOpenChange={(v) => { setNewExpenseOpen(v); if (!v) { setExpensePrefill(null); setNewDocScope({}); } }}
          prefill={expensePrefill ?? expenseScopePrefill(newDocScope)}
          onCreated={async () => { setNewExpenseOpen(false); setExpensePrefill(null); setNewDocScope({}); if (workspaceId) await loadAll(workspaceId); }}
        />
      )}
      {creditDialogUsed && (
        <NewSupplierCreditNoteDialog
          workspaceId={workspaceId}
          open={scnOpen}
          onOpenChange={(v) => { setScnOpen(v); if (!v) setNewDocScope({}); }}
          supplierBillId={scnBillId}
          initialSupplier={scnBillId ? undefined : newDocScope.party}
          initialCategoryId={scnBillId ? undefined : newDocScope.categoryId}
          onCreated={async () => { setScnOpen(false); setNewDocScope({}); if (workspaceId) await loadAll(workspaceId); }}
        />
      )}
      {payExpenseId && (
        <RecordPaymentDialog
          workspaceId={workspaceId}
          presetExpenseId={payExpenseId}
          open
          onOpenChange={(v) => { if (!v) setPayExpenseId(null); }}
          onSaved={async () => { setPayExpenseId(null); if (workspaceId) await loadAll(workspaceId); }}
        />
      )}
      <ExpensePaymentsDialog
        workspaceId={workspaceId}
        expenseId={paymentsExpenseId}
        open={!!paymentsExpenseId}
        onOpenChange={(v) => { if (!v) setPaymentsExpenseId(null); }}
        onChanged={async () => { if (workspaceId) await loadAll(workspaceId); }}
      />
      {workspaceId && (
        <EditSupplierBillDialog
          workspaceId={workspaceId}
          billId={editBillId}
          onOpenChange={(v) => { if (!v) setEditBillId(null); }}
          onSaved={async () => { if (workspaceId) await loadAll(workspaceId); }}
          categories={expenseCats}
        />
      )}
    </Tabs>
  );
};

// ============================================================================
// Sub-components
// ============================================================================

function useOpenedOnce(open: boolean): boolean {
  const used = useRef(false);
  if (open) used.current = true;
  return used.current;
}

const AP_HELP = 'Money we still owe suppliers on received bills, after payments and supplier credit notes allocated to them, plus purchase orders not yet billed, after payments. Supplier opening balances are not included, and an expense document received through myDATA counts only once it is entered as a supplier bill.';

const MixedCurrencyNote: React.FC<{ currency: string }> = ({ currency }) => (
  <div className="rounded-md border border-primary/40 bg-[hsl(var(--accent-soft))] px-4 py-2 text-sm text-primary">
    These rows span more than one currency. Totals are shown in {currency} and
    are <strong>not converted</strong> — read the per-row amounts, not the sums.
  </div>
);

function nextTaxFigure(data: TaxObligations | null, failed: boolean, onOpen: () => void): HubFigure {
  const next = data?.summary.next ?? null;
  const missing = data?.summary.not_recorded_count ?? 0;
  return {
    label: 'Next Tax Payment',
    help: 'The most urgent unpaid tax or contribution — VAT instalments, payroll tax and EFKA, income tax — overdue first, then the earliest due date. Opens Taxes & Contributions.',
    value: failed ? 'Unknown' : !data ? '…' : next ? formatMoney(next.amount, next.currency) : 'Nothing due',
    tone: data && data.summary.overdue_count > 0 ? 'attention' : undefined,
    note: failed ? 'Could not read tax payments' : next
      ? `${next.title} · ${next.status === 'overdue' ? 'overdue since' : 'by'} ${formatDate(next.due_on)}`
      : missing > 0 ? `${countOf(missing, 'VAT return')} not recorded` : 'All recorded payments settled',
    onClick: onOpen,
  };
}

function bucketize(rows: AgingRow[]): Record<AgeBucket, { count: number; total: number }> {
  const out = {
    current: { count: 0, total: 0 },
    '0-30': { count: 0, total: 0 },
    '31-60': { count: 0, total: 0 },
    '61-90': { count: 0, total: 0 },
    '90+': { count: 0, total: 0 },
    paid: { count: 0, total: 0 },
    no_due_date: { count: 0, total: 0 },
  } as Record<AgeBucket, { count: number; total: number }>;
  for (const r of rows) {
    // Credit held for a customer is not a receivable that ages — it has no due date and it is
    // not money owed to us. Summing it here is how the "No due date" card once showed −€920.
    if (r.entry_kind === 'credit') continue;
    const bucket = out[r.age_bucket] ?? out.no_due_date;
    bucket.count += 1;
    bucket.total += r.amount_due || 0;
  }
  return out;
}

/** The age buckets as figures. Pressing one filters the table to it; pressing it again clears that. */
function bucketFigures({ buckets, active, onPick, noun, money, unknown }: {
  buckets: Record<AgeBucket, { count: number; total: number }>;
  active: string; onPick: (b: string) => void; noun: string;
  money: { currency: string; mixed: boolean };
  /** Printed instead of an amount while the rows are loading or could not be read. */
  unknown: string | null;
}): HubFigure[] {
  // Rows with no due date never age, so the bucket shows whenever it holds any.
  const shown: AgeBucket[] = buckets.no_due_date.count > 0 ? [...AGE_BUCKETS, 'no_due_date'] : AGE_BUCKETS;
  return shown.map((b) => ({
    label: b === 'no_due_date' ? 'No Due Date / Expected' : ageBucketLabel(b).replace(' days', ' Days'),
    value: unknown ?? wholeMoney(buckets[b].total, money.currency),
    tone: active === b ? 'attention' : buckets[b].count === 0 ? 'muted' : undefined,
    note: unknown ? undefined : `${countOf(buckets[b].count, noun)}${money.mixed ? ' · mixed currencies' : ''}${active === b ? ' · shown below' : ''}`,
    pressed: active === b,
    onClick: () => onPick(active === b ? 'all' : b),
  }));
}

const BucketSummary: React.FC<{
  title: string;
  buckets: Record<AgeBucket, { count: number; total: number }>;
  viewLink: 'ar' | 'ap';
  onOpen: (tab: string) => void;
  /** Money from confirmed-but-uninvoiced orders (no due date, so it can't age) — shown as a
   *  separate "expected" line so committed revenue/spend isn't invisible here. */
  expected?: number;
  /** On-account customer credit (positive = money held). Subtracted below so the summary shows
   *  the true NET position. AR only — payables have no credit. */
  credit?: number;
  /** Currency these totals are denominated in, and whether the underlying rows are mixed. */
  money: { currency: string; mixed: boolean };
}> = ({ title, buckets, viewLink, onOpen, expected = 0, credit = 0, money }) => {
  // Aged rows (invoices/bills) + uninvoiced orders − credit held = the net position, matching the
  // AR/AP-outstanding KPI. Shown as a footer so the dashboard summary is a complete picture.
  const aged = AGE_BUCKETS.reduce((s, b) => s + buckets[b].total, 0);
  const net = Math.round((aged + expected - credit) * 100) / 100;
  return (
  <Card>
    <CardHeader className="flex flex-row items-center justify-between">
      <CardTitle>{title}</CardTitle>
      <Button size="sm" variant="ghost" onClick={() => onOpen(viewLink)}>View all</Button>
    </CardHeader>
    <CardContent className="p-0">
      <div className="table-scroll">
      <table className="w-full text-sm">
        <tbody>
          {AGE_BUCKETS.map((b) => (
            <tr key={b} className="border-b border-hairline">
              <td className="px-4 py-3 text-xs text-muted-foreground">{ageBucketLabel(b)}</td>
              <td className="px-4 py-3 text-right text-xs text-muted-foreground">{buckets[b].count}</td>
              <td className={`px-4 py-2 text-right font-medium ${b === '90+' || b === '61-90' ? 'text-destructive' : ''}`}>{formatMoney(buckets[b].total, money.currency)}</td>
            </tr>
          ))}
          {expected > 0 && (
            <tr className="border-b border-hairline bg-muted/20">
              <td className="px-4 py-3 text-xs text-muted-foreground" title="Confirmed orders not yet invoiced — no due date, so not aged above">Expected (uninvoiced orders)</td>
              <td className="px-4 py-3" />
              <td className="px-4 py-3 text-right font-medium text-primary">{formatMoney(expected, money.currency)}</td>
            </tr>
          )}
          {credit > 0 && (
            <tr className="border-b border-hairline bg-muted/20">
              <td className="px-4 py-3 text-xs text-muted-foreground" title="Customer money we hold — covers what they owe before any new money is due">Customer credit we hold</td>
              <td className="px-4 py-3" />
              <td className="px-4 py-3 text-right font-medium text-foreground">{formatMoney(credit, money.currency)}</td>
            </tr>
          )}
          {/* Never a negative headline: when credit held exceeds what is owed, say that in words
              and show the surplus as a positive number. */}
          {net >= 0 ? (
            <tr className="bg-muted/40">
              <td className="px-4 py-3 text-xs font-semibold">{viewLink === 'ar' ? 'Owed to us after credit' : 'Net payable'}</td>
              <td className="px-4 py-3" />
              <td className="px-4 py-3 text-right font-semibold">{formatMoney(net, money.currency)}</td>
            </tr>
          ) : (
            <tr className="bg-muted/40">
              <td className="px-4 py-3 text-xs font-semibold" title="All receivables are covered; this much customer money is left over for their next orders or refunds">Credit left after covering all owed</td>
              <td className="px-4 py-3" />
              <td className="px-4 py-3 text-right font-semibold text-foreground">{formatMoney(-net, money.currency)}</td>
            </tr>
          )}
        </tbody>
      </table>
      </div>
    </CardContent>
  </Card>
  );
};

const CashFlowCard: React.FC<{ rows: CashFlowRow[] }> = ({ rows }) => {
  const grouped = useMemo(() => {
    const acc = new Map<string, { in: number; out: number }>();
    for (const r of rows) {
      const key = r.expected_date.slice(0, 7);
      const cell = acc.get(key) ?? { in: 0, out: 0 };
      if (r.direction === 'in') cell.in += Number(r.amount ?? 0);
      else cell.out += Number(r.amount ?? 0);
      acc.set(key, cell);
    }
    return Array.from(acc.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [rows]);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><LineChart className="h-4 w-4" /> Cash flow (next 90 days)</CardTitle>
      </CardHeader>
      <CardContent className="p-0">
        <div className="table-scroll">
        <table className="w-full text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr className="border-b border-hairline">
              <th className="px-4 py-3 text-left">Month</th>
              <th className="px-4 py-3 text-right text-foreground">In</th>
              <th className="px-4 py-3 text-right text-[hsl(var(--text-failed))]">Out</th>
              <th className="px-4 py-3 text-right">Net</th>
            </tr>
          </thead>
          <tbody>
            {grouped.length === 0 && (
              <tr><td colSpan={4} className="px-4 py-6 text-center text-muted-foreground">No dated invoices or bills in the next 90 days.</td></tr>
            )}
            {grouped.map(([month, cell]) => (
              <tr key={month} className="border-b border-hairline">
                <td className="px-4 py-3">{month}</td>
                <td className="px-4 py-3 text-right text-foreground">{formatMoney(cell.in)}</td>
                <td className="px-4 py-3 text-right text-[hsl(var(--text-failed))]">{formatMoney(cell.out)}</td>
                <td className={`px-4 py-2 text-right font-medium ${cell.in - cell.out < 0 ? 'text-primary' : ''}`}>{formatMoney(cell.in - cell.out)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </CardContent>
    </Card>
  );
};

const PnlCard: React.FC<{ rows: PnlRow[] }> = ({ rows }) => (
  <Card>
    <CardHeader>
      {/* NOT a P&L - gross margin. Under the old name the dashboard appeared to have a P&L, so
          nobody looked for the operating expenses that were never in it. */}
      <CardTitle className="flex items-center gap-2"><Activity className="h-4 w-4" /> Gross margin (last 12 months)</CardTitle>
    </CardHeader>
    <CardContent className="p-0">
      {/*
        * The ONLY element measured as clipping on the platform at 375px: 418px of table inside
        * a 365px content box, with Layout's `overflow-x-hidden` on <main> suppressing both the
        * scrollbar and the swipe — so 53px was simply unreachable. `%` vanished entirely and
        * `Margin` was cut, meaning a phone user opened Monthly P&L and could not see the margin
        * they came for. Note the issue's claim that "every other wide table on this page already
        * has this wrapper" does NOT hold for this file — this is its only overflow-x-auto.
        */}
      <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-xs text-muted-foreground">
          <tr className="border-b border-hairline">
            <th className="px-4 py-3 text-left">Month</th>
            <th className="px-4 py-3 text-right">Revenue</th>
            <th className="px-4 py-3 text-right">COGS</th>
            <th className="px-4 py-3 text-right">Margin</th>
            <th className="px-4 py-3 text-right">%</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr><td colSpan={5} className="px-4 py-6 text-center text-muted-foreground"><NoneYet>No invoices issued yet — nothing to roll up.</NoneYet></td></tr>
          )}
          {rows.map((r) => (
            <tr key={r.period_month} className="border-b border-hairline">
              <td className="px-4 py-3">{new Date(r.period_month).toLocaleDateString('en-US', { year: 'numeric', month: 'short' })}</td>
              <td className="px-4 py-3 text-right">{formatMoney(r.revenue_net)}</td>
              <td className="px-4 py-3 text-right">{formatMoney(r.cogs)}</td>
              <td className="px-4 py-3 text-right font-medium">{formatMoney(r.gross_margin)}</td>
              <td className="px-4 py-3 text-right">{formatPct(r.gross_margin_pct)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </CardContent>
  </Card>
);

/** Live balance per bank/cash account — "where do we have what money". */
const BankBalancesCard: React.FC<{ rows: BankAccountBalance[]; error?: string | null; onManage?: () => void }> = ({ rows, error, onManage }) => {
  const active = useMemo(() => rows.filter((r) => r.is_active), [rows]);
  const totalsByCurrency = useMemo(() => active.reduce((acc, r) => {
    acc[r.currency] = (acc[r.currency] ?? 0) + Number(r.current_balance || 0);
    return acc;
  }, {} as Record<string, number>), [active]);

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle className="flex items-center gap-2"><BanknoteIcon className="h-4 w-4" /> Cash by account</CardTitle>
        <Button size="sm" variant="ghost" onClick={onManage}>{active.length === 0 && !error ? 'Add accounts' : 'Manage'}</Button>
      </CardHeader>
      <CardContent className="p-0">
        {error ? (
          <div className="p-6 text-center text-sm text-destructive">
            — Account balances could not be read ({error}). This is not a statement that you have no accounts or no money in them.
          </div>
        ) : active.length === 0 ? (
          <HubEmptyState
            icon={BanknoteIcon}
            title="No accounts yet"
            description="Add your bank and cash accounts to track where your money sits, then pick one whenever you record a payment."
            action={<Button onClick={onManage}>Add accounts</Button>}
          />
        ) : (
          <>
            <div className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3">
              {active.map((r) => (
                <div key={r.bank_account_id} className="rounded-md border border-hairline p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium truncate">{r.name}</span>
                    {r.is_default && <Badge variant="outline" className="text-xs">Default</Badge>}
                  </div>
                  <div className={`mt-1 text-lg font-semibold tabular-nums ${Number(r.current_balance) < 0 ? 'text-primary' : ''}`}>{formatMoney(Number(r.current_balance), r.currency)}</div>
                  <div className="text-xs text-muted-foreground tabular-nums">+{formatMoney(Number(r.total_in), r.currency)} in · −{formatMoney(Number(r.total_out), r.currency)} out</div>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap gap-4 border-t border-hairline px-4 py-2 text-xs">
              {Object.entries(totalsByCurrency).map(([cur, total]) => (
                <span key={cur} className="text-muted-foreground">Total {cur}: <span className="font-semibold text-foreground">{formatMoney(total, cur)}</span></span>
              ))}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
};

/**
 * Revenue trend (last 12 months) + period-over-period growth. Reuses the monthly
 * P&L rows already loaded for the dashboard, so it adds no extra query. Pure CSS
 * bars — no chart dependency, matching the codebase's build-it-ourselves pattern.
 */
const RevenueTrendCard: React.FC<{ rows: PnlRow[] }> = ({ rows }) => {
  const months = useMemo(() => rows.slice(-12), [rows]);
  const stats = useMemo(() => {
    if (months.length === 0) return null;
    const last = months[months.length - 1];
    const prev = months.length > 1 ? months[months.length - 2] : null;
    const lastRev = Number(last.revenue_net ?? 0);
    const prevRev = prev ? Number(prev.revenue_net ?? 0) : null;
    const momPct = prevRev != null && prevRev > 0 ? ((lastRev - prevRev) / prevRev) * 100 : null;
    // Same calendar month a year ago (13th-from-last needs 13 rows) — only when present.
    const yearAgo = months.length >= 13 ? Number(months[months.length - 13].revenue_net ?? 0) : null;
    const yoyPct = yearAgo != null && yearAgo > 0 ? ((lastRev - yearAgo) / yearAgo) * 100 : null;
    const max = Math.max(1, ...months.map((m) => Number(m.revenue_net ?? 0)));
    return { last, lastRev, momPct, yoyPct, max };
  }, [months]);

  const Delta: React.FC<{ pct: number | null; label: string }> = ({ pct, label }) => {
    if (pct == null) return null;
    const up = pct >= 0;
    return (
      <span className={`inline-flex items-center gap-1 px-1 text-xs ${up ? 'text-foreground' : 'text-[hsl(var(--text-failed))]'}`}>
        {up ? '▲' : '▼'} {Math.abs(pct).toFixed(1)}% <span className="text-muted-foreground">{label}</span>
      </span>
    );
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle className="flex items-center gap-2"><TrendingUp className="h-4 w-4" /> Revenue trend</CardTitle>
        {stats && (
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold">{formatMoney(stats.lastRev)}</span>
            <Delta pct={stats.momPct} label="vs last mo" />
            <Delta pct={stats.yoyPct} label="vs last yr" />
          </div>
        )}
      </CardHeader>
      <CardContent>
        {!stats ? (
          <div className="py-6 text-center text-sm text-muted-foreground"><NoneYet>No invoices issued yet — nothing to trend.</NoneYet></div>
        ) : (
          <div className="flex items-end gap-1.5 h-28">
            {months.map((m, i) => {
              const rev = Number(m.revenue_net ?? 0);
              const isLast = i === months.length - 1;
              const label = new Date(m.period_month).toLocaleDateString('en-US', { month: 'short', year: '2-digit' });
              return (
                <div key={m.period_month} className="group relative flex flex-1 flex-col items-center justify-end gap-1">
                  <div
                    className={`w-full rounded-t ${isLast ? 'bg-[hsl(var(--accent-text))]' : 'bg-[hsl(var(--accent-text)/0.35)] group-hover:bg-[hsl(var(--accent-text)/0.6)]'} transition-colors`}
                    style={{ height: `${Math.max(2, (rev / stats.max) * 100)}%` }}
                    title={`${label}: ${formatMoney(rev)}`}
                  />
                  <span className="text-xs text-muted-foreground truncate w-full text-center">{label.split(' ')[0]}</span>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
};

// ── Dashboard sales-insight cards ───────────────────────────────────────────

const InsightCard: React.FC<{
  title: string; icon: React.ComponentType<{ className?: string }>;
  onViewAll?: () => void; empty: string; isEmpty: boolean; children: React.ReactNode;
}> = ({ title, icon: Icon, onViewAll, empty, isEmpty, children }) => (
  <Card>
    <CardHeader className="flex flex-row items-center justify-between">
      <CardTitle className="flex items-center gap-2"><Icon className="h-4 w-4" /> {title}</CardTitle>
      {onViewAll && <Button size="sm" variant="ghost" onClick={onViewAll}>View all</Button>}
    </CardHeader>
    <CardContent className="p-0">
      {isEmpty ? <div className="p-6 text-center text-sm text-muted-foreground"><NoneYet>{empty}</NoneYet></div> : children}
    </CardContent>
  </Card>
);

/** Highest-revenue customers in the selected period. */
const TopCustomersCard: React.FC<{ rows: SalesPerCustomerRow[]; onViewAll?: () => void }> = ({ rows, onViewAll }) => {
  const top = useMemo(() => [...rows].sort((a, b) => Number(b.revenue_net || 0) - Number(a.revenue_net || 0)).slice(0, 6), [rows]);
  const max = top.length ? Number(top[0].revenue_net || 0) : 0;
  return (
    <InsightCard title="Top customers" icon={Award} onViewAll={onViewAll} isEmpty={top.length === 0} empty="No sales in this period yet.">
      <ul className="divide-y divide-hairline">
        {top.map((r, i) => (
          <li key={`${r.party_type}-${r.party_id}`} className="px-4 py-2.5">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0 flex items-center gap-2">
                <span className="text-xs text-muted-foreground w-4 text-right">{i + 1}</span>
                <span className="truncate text-sm font-medium">{r.display_name || '—'}</span>
              </div>
              <div className="text-right shrink-0">
                <div className="text-sm font-medium">{formatMoney(Number(r.revenue_net || 0))}</div>
                <div className="text-xs text-muted-foreground">{r.invoice_count ?? 0} inv · {formatMoney(Number(r.gross_margin || 0))} margin</div>
              </div>
            </div>
            <div className="mt-1.5 h-1 rounded-full bg-muted">
              <div className="h-1 rounded-full bg-[hsl(var(--accent-text))]" style={{ width: `${max > 0 ? Math.max(4, (Number(r.revenue_net || 0) / max) * 100) : 0}%` }} />
            </div>
          </li>
        ))}
      </ul>
    </InsightCard>
  );
};

/** Best-selling products in the selected period (the "shopping" detail). */
const TopProductsCard: React.FC<{ rows: SalesPerProductRow[]; onViewAll?: () => void }> = ({ rows, onViewAll }) => {
  const top = useMemo(() => [...rows].sort((a, b) => Number(b.revenue_net || 0) - Number(a.revenue_net || 0)).slice(0, 6), [rows]);
  return (
    <InsightCard title="Best sellers" icon={Boxes} onViewAll={onViewAll} isEmpty={top.length === 0} empty="No products sold in this period yet.">
      <div className="table-scroll">
      <table className="w-full text-sm">
        <thead className="text-xs text-muted-foreground">
          <tr className="border-b border-hairline">
            <th className="px-4 py-3 text-left">Product</th>
            <th className="px-4 py-3 text-right">Qty</th>
            <th className="px-4 py-3 text-right">Revenue</th>
          </tr>
        </thead>
        <tbody>
          {top.map((r, i) => (
            <tr key={r.product_id ?? `${r.product_name}-${i}`} className="border-b border-hairline">
              <td className="px-4 py-3">
                <div className="truncate text-sm">{r.product_name || '—'}</div>
                {r.sku && <div className="text-xs text-muted-foreground font-mono">{r.sku}</div>}
              </td>
              <td className="px-4 py-3 text-right tabular-nums">{Number(r.total_quantity ?? 0)}</td>
              <td className="px-4 py-3 text-right font-medium tabular-nums">{formatMoney(Number(r.revenue_net || 0))}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </InsightCard>
  );
};

/** How many rows the card shows — also what `loadInsights` fetches derived balances for. */
const RECENT_ORDERS_SHOWN = 6;

/** Most recent sales orders with fulfilment + payment status. */
const RecentOrdersCard: React.FC<{
  rows: OrderListRow[];
  balances: Map<string, OrderBalance>;
  /** The settlement read failed — say so rather than showing the cached word (#351 S1/A5). */
  balancesUnknown?: boolean;
  onViewAll?: () => void;
}> = ({ rows, balances, balancesUnknown, onViewAll }) => {
  const recent = useMemo(() => rows.slice(0, RECENT_ORDERS_SHOWN), [rows]);
  return (
    <InsightCard title="Recent Orders" icon={ShoppingCart} onViewAll={onViewAll} isEmpty={recent.length === 0} empty="No sales orders yet.">
      <ul className="divide-y divide-hairline">
        {recent.map((o) => (
          <li key={o.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
            <div className="min-w-0">
              <div className="text-sm font-medium truncate">{o.party_name ?? 'Walk-in'}</div>
              <div className="text-xs text-muted-foreground">
                <span className="font-mono">{o.order_number ?? o.id.slice(0, 8)}</span> · {formatDate(o.created_at)}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <div className="flex flex-col items-end gap-1">
                <div className="flex items-center gap-1">
                  <span className={`text-xs ${statusTone(o.status)}`}>{ORDER_STATUS_LABEL[o.status]}</span>
                  {/* DERIVED, never `OrderListRow.payment_status` (the cached column) — see the
                      same rule in the orders list and the order detail header. */}
                  {(() => {
                    const derived = balances.get(o.id)?.payment_status;
                    if (!derived) {
                      // Unknown, not "whatever the cache says". Falling back to
                      // `o.payment_status` here is what put a derived Outstanding next to a
                      // cached "Paid" on the same row.
                      return (
                        <span
                          className="text-xs text-muted-foreground"
                          title={balancesUnknown
                            ? 'The settlement could not be read just now — this is unknown, not unpaid.'
                            : 'No settlement position for this order yet.'}
                        >
                          —
                        </span>
                      );
                    }
                    return <span className={`text-xs ${statusTone(derived)}`}>{ORDER_PAYMENT_LABEL[derived]}</span>;
                  })()}
                </div>
                <div className="text-sm font-medium">{formatMoney(Number(o.total || 0), o.currency)}</div>
              </div>
            </div>
          </li>
        ))}
      </ul>
    </InsightCard>
  );
};

/** Customers who owe the most right now (snapshot, not period-scoped). */
const TopOutstandingCard: React.FC<{ rows: TopOutstandingRow[]; onViewAll?: () => void }> = ({ rows, onViewAll }) => {
  const top = useMemo(() => [...rows].sort((a, b) => Number(b.outstanding || 0) - Number(a.outstanding || 0)).slice(0, 6), [rows]);
  return (
    <InsightCard title="Who owes the most" icon={ArrowDownCircle} onViewAll={onViewAll} isEmpty={top.length === 0} empty="No outstanding balances — all clear.">
      <ul className="divide-y divide-hairline">
        {top.map((r) => (
          <li key={`${r.party_type}-${r.party_id}`} className="flex items-center justify-between gap-3 px-4 py-2.5">
            <div className="min-w-0">
              <div className="text-sm font-medium truncate">{r.display_name || '—'}</div>
              <div className="text-xs text-muted-foreground">
                {r.open_invoice_count ?? 0} open · {r.max_days_overdue > 0 ? `${r.max_days_overdue}d overdue` : 'on schedule'}
              </div>
            </div>
            <div className={`text-sm font-medium shrink-0 ${r.max_days_overdue > 0 ? 'text-primary' : ''}`}>{formatMoney(Number(r.outstanding || 0))}</div>
          </li>
        ))}
      </ul>
    </InsightCard>
  );
};

export default FinancePage;
