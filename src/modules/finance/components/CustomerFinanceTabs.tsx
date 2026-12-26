// Reusable Finance sub-tabs for a CRM customer (contact or company).
// Mounts inside ContactDetailPage / CompanyDetailPage. Each tab is self-contained
// and lazy-loads its data on first render.
import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, FileText, Wallet, ShoppingBag, ShoppingCart, Banknote, CalendarClock, Plus, Coins } from 'lucide-react';
import {
  HubCellEmpty, HubEmptyState, HubFigures, HubFilterSelect, HubResetFilters, HubSortButton, HubToolbar,
  HUB_FILTER_ALL, useHubTable, type HubTableField,
  type HubFigure,
} from '@/components/core/hub';
import { Badge } from '@/components/core/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { InfoHint } from '@/components/core/ui/info-hint';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import {
  financeService,
  formatMoney,
  type CustomerTopProductRow,
  type PartyProfitPosition,
  type PaymentWithAllocation,
} from '@/modules/finance/services/financeService';
import { ordersService, type PartyOrderPosition } from '@/modules/finance/services/ordersService';
import { StatementActions } from '@/modules/finance/components/StatementActions';
import { RecordPaymentDialog } from '@/modules/finance/components/RecordPaymentDialog';
import { NewExpenseDialog } from '@/modules/finance/components/NewExpenseDialog';
import { PaymentRowActions } from '@/modules/finance/components/PaymentRowActions';
import { PaymentReceiptActions } from '@/modules/finance/components/PaymentReceiptActions';
import { ReleaseCreditDialog } from '@/modules/finance/components/ReleaseCreditDialog';
import { AllocatePartyProfitDialog } from '@/modules/finance/components/AllocatePartyProfitDialog';
import { CreditReleasesCard } from '@/modules/finance/components/CreditReleasesCard';
import { netPositionDirection, netPositionTotal, netPositionVisible } from '@/modules/finance/utils/netPosition';
import { TablePagination, paginate, clampPage } from '@/components/core/ui/table-pagination';
import { SectionHeader } from '@/components/shared/SectionHeader';
import { formatDate } from '@/utils/datetime';
import { formatNumber } from '@/utils/decimal';

// `customerName` is optional metadata used only to label the customer inside the
// create dialogs; the ids are what actually scope the created records.
type Target = { contactId?: string; companyId?: string; customerName?: string };

const PAYMENT_FIELDS: HubTableField<PaymentWithAllocation>[] = [
  { id: 'date', sortValue: (p) => p.paid_at },
  { id: 'direction', sortValue: (p) => p.direction, filterValue: (p) => p.direction, filterLabel: 'Direction',
    filterOptionLabel: (v) => (v === 'in' ? 'Received' : 'Paid') },
  { id: 'account', sortValue: (p) => p.bank_account_name, filterValue: (p) => p.bank_account_name,
    filterLabel: 'Account', searchText: (p) => p.bank_account_name },
  { id: 'reference', sortValue: (p) => p.reference, searchText: (p) => p.reference },
  { id: 'amount', sortValue: (p) => (p.direction === 'in' ? 1 : -1) * Number(p.amount) },
];

/**
 * Shared presentational account summary — the single source of layout for a party's money
 * position, used by BOTH the CRM Account tab and the Finance → Parties drill-down so they
 * look identical. Shows a net-position headline + an "As customer" and/or "As supplier"
 * section (each only when that role has data). Pure: callers pass already-resolved numbers.
 */
export const PartyAccountSummary: React.FC<{
  customer?: { invoiced: number; paid: number; outstanding: number } | null;
  supplier?: { billed: number; paid: number; outstanding: number; ordered?: number } | null;
  /** Per-customer AR aging breakdown (exclusive buckets, by days past due). */
  aging?: { not_due: number; due_0_30: number; due_31_90: number; due_90_plus: number } | null;
  /** Orders roll-up, straight from `ordersService.partyOrderPosition`. `owedNet` is cash on
   *  un-invoiced orders, SIGNED by direction (sales positive, purchase negative) — it is a term of
   *  the account balance, not a tile of its own. `settledUninvoiced` IS a tile: it is the money
   *  the invoice figures below structurally cannot account for. */
  orders?: { count: number; ordered: number; owedNet: number; settledUninvoiced: number } | null;
  /** Cash of theirs we're holding that isn't settled against anything yet (unallocated money-in). */
  credit?: number | null;
  /**
   * Turn the "On account" tile's number into an action: stop holding it, keep it as income.
   * Omitted on read-only surfaces — the tile then just reports the balance as before.
   */
  onReleaseCredit?: () => void;
  /**
   * Whether that credit is actually theirs to keep. DERIVED IN SQL
   * (`vw_finance_parties.credit_releasable`) and passed in — never re-decided here. Money on
   * account while an invoice is still open is that invoice's payment arriving early, not a
   * windfall, and the two states have to read differently or the operator books a receivable
   * as profit.
   */
  creditReleasable?: boolean;
  /** Gross margin earned on this customer, from the invoice lines' cost snapshots. */
  profitability?: {
    revenue_net: number; cogs: number; gross_margin: number;
    gross_margin_pct: number | null; cost_coverage_pct: number | null;
  } | null;
  /**
   * What is TAKEABLE across this party's orders, from `get_party_profit_position` — an
   * aggregation of the same per-order derivation the order screen offers, so the party button and
   * the order button can never name different amounts for one margin.
   *
   * Deliberately NOT `profitability.profit_allocated / profit_unallocated`. Those come off the
   * P&L view (invoice lines + uninvoiced orders) and are a different quantity; printing one and
   * enforcing the other would put two answers to "how much may I take" on a single card.
   */
  profitPosition?: PartyProfitPosition | null;
  /** Turn that figure into the action. Omitted on read-only surfaces — it then just reports. */
  onAllocateProfit?: () => void;
  meta?: Array<{ label: string; value: React.ReactNode }>;
}> = ({ customer, supplier, aging, orders, credit, onReleaseCredit, creditReleasable, profitability, profitPosition, onAllocateProfit, meta }) => {
  // Unallocated cash of theirs is a liability — we're holding money that isn't settled against
  // anything yet — so it pushes the net position into THEIR favour, exactly like a supplier
  // balance does. Leaving it out was why a customer who had overpaid still read "settled · €0".
  const heldCredit = Math.max(0, credit ?? 0);
  // Un-invoiced order cash is the FOURTH term, not a tile beside the balance. It used to print as
  // "Owed on orders" — a one-directional number on a page whose whole subject is a two-directional
  // account, so a customer who had paid ahead read €0 instead of "we hold theirs".
  const netTerms = {
    customerOutstanding: customer?.outstanding ?? 0,
    heldCredit,
    supplierOutstanding: supplier?.outstanding ?? 0,
    orderOutstanding: orders?.owedNet ?? 0,
  };
  const net = netPositionTotal(netTerms);
  const netDir = netPositionDirection(net);
  const showCredit = heldCredit > 0.005;
  /** The tile renders for every CUSTOMER, including at zero. */
  const showCreditTile = !!customer || (!supplier && !!orders);
  const bothRoles = !!customer && !!supplier;
  /**
   * Balance is a NET of three terms. Netting one term is not netting — it reprints that term with
   * a direction word beside it, which is how a party holding €1,373 of unallocated credit and
   * nothing else ended up showing "On account €1,373" next to "Balance · we owe them €1,373":
   * the same number twice, the second derived entirely from the first.
   */
  const showBalance = netPositionVisible(netTerms);
  /**
   * Cash that moved on orders nobody has invoiced yet. Rendered only when there IS some, because
   * it exists to answer a question that only arises then: "we received money and every invoice
   * figure on this page says zero — where did it go?". Excluded once the order is invoiced, or the
   * same euro would print here AND as "Paid" (see `partyOrderPosition`).
   */
  const showOrderCash = !!orders && Math.abs(orders.settledUninvoiced) > 0.005;
  /** The orders roll-up already shows what we ordered — don't print it again per role. */
  const showRoleOrdered = !orders;
  // Profitability is earned on orders as well as invoices, so it must render even for a party
  // with no invoices at all (where `customer` is null) — it used to be nested inside that block.
  const showProfit = !!profitability && profitability.revenue_net > 0;

  const orderFigures: HubFigure[] = [
    ...(orders ? [
      { label: 'Orders', value: formatNumber(orders.count), icon: ShoppingCart, help: 'Active (non-cancelled) orders for this party.' },
      { label: 'Ordered', value: formatMoney(orders.ordered), help: 'Total value of those orders, including VAT.' },
    ] : []),
    ...(orders && showOrderCash ? [{
      label: 'Paid on Orders', value: formatMoney(orders.settledUninvoiced),
      help: 'Money that moved on orders which have not been invoiced yet. It settles no invoice, so it appears in none of the invoice figures. Open the orders list to see which order it went against.',
    }] : []),
  ];

  const creditFigure: HubFigure[] = showCreditTile ? [{
    label: 'On Account', value: formatMoney(heldCredit), icon: Wallet, tone: showCredit ? 'attention' : 'muted',
    help: 'Their money we hold, not matched to any order, invoice or bill.',
    note: !showCredit ? 'Every euro of theirs is matched' : creditReleasable === false ? 'Held against their open invoices' : undefined,
    action: showCredit && creditReleasable !== false && onReleaseCredit
      ? <Button size="sm" variant="outline" onClick={onReleaseCredit} title="Keep it as income instead of holding it."><Coins />Release to income</Button>
      : undefined,
  }] : [];

  const metaFigures: HubFigure[] = (meta ?? []).map((m) => ({ label: m.label, value: m.value, icon: CalendarClock }));

  // All three are INVOICE figures: an order that was never invoiced is in none of them.
  const customerFigures: HubFigure[] = customer ? [
    { label: 'Invoiced', value: formatMoney(customer.invoiced), icon: FileText, help: 'Total of the invoices issued to this customer. Orders not yet invoiced are not in here.' },
    { label: 'Paid', value: formatMoney(customer.paid), help: 'Cash allocated to those invoices. Money received against an order that has not been invoiced yet is reported by the order figures instead.' },
    { label: 'Outstanding', value: formatMoney(customer.outstanding), tone: customer.outstanding > 0 ? 'bad' : 'default', help: 'Still due on issued invoices. What is owed on orders without an invoice is in the account balance, not here.' },
  ] : [];

  const supplierFigures: HubFigure[] = supplier ? [
    { label: 'Billed to Us', value: formatMoney(supplier.billed), icon: FileText, help: 'Total of the supplier bills received. Purchase orders not yet billed are not in here.' },
    { label: 'Paid to Them', value: formatMoney(supplier.paid), help: 'Cash allocated to those bills. Money paid against a purchase order that has not been billed yet is reported by the order figures instead.' },
    { label: 'Outstanding', value: formatMoney(supplier.outstanding), tone: supplier.outstanding > 0 ? 'bad' : 'default', help: 'Still due on received bills. What is owed on purchase orders without a bill is in the account balance, not here.' },
    ...(showRoleOrdered ? [{ label: 'Ordered', value: formatMoney(supplier.ordered ?? 0) }] : []),
  ] : [];

  const agingFigures: HubFigure[] = aging && customer && (aging.not_due + aging.due_0_30 + aging.due_31_90 + aging.due_90_plus) > 0 ? [
    { label: 'Not Due', value: formatMoney(aging.not_due) },
    { label: '1–30 Days Late', value: formatMoney(aging.due_0_30) },
    { label: '31–90 Days Late', value: formatMoney(aging.due_31_90) },
    { label: '90+ Days Late', value: formatMoney(aging.due_90_plus), tone: aging.due_90_plus > 0 ? 'bad' : 'default' },
  ] : [];

  const profitFigures: HubFigure[] = showProfit && profitability ? [
    { label: 'Revenue (Net)', value: formatMoney(profitability.revenue_net), icon: Banknote },
    { label: 'Cost of Goods', value: formatMoney(profitability.cogs) },
    {
      label: 'Gross Margin',
      tone: profitability.gross_margin < 0 ? 'bad' : 'default',
      value: <>{formatMoney(profitability.gross_margin)}{profitability.gross_margin_pct != null && <span className="ml-2 text-base font-normal text-muted-foreground">{profitability.gross_margin_pct}%</span>}</>,
      note: profitability.cost_coverage_pct != null && profitability.cost_coverage_pct < 99
        ? <span className="text-[hsl(var(--accent-text))]" title="Lines with no cost snapshot count as pure margin, so the real figure is lower.">Only {profitability.cost_coverage_pct}% of revenue has a cost</span>
        : undefined,
    },
    ...(profitPosition && (profitPosition.allocated > 0.005 || profitPosition.available > 0.005) ? [{
      label: 'Taken as Profit', value: formatMoney(profitPosition.allocated, profitPosition.currency),
      help: 'Margin you have taken as profit on this party\'s orders, and what is still on them. Taking it does not move cash and is not counted as income twice.',
      note: profitPosition.available > 0.005 ? `${formatMoney(profitPosition.available, profitPosition.currency)} left to take` : 'All of it is taken',
      action: onAllocateProfit && profitPosition.available > 0.005
        ? <Button size="sm" variant="outline" onClick={onAllocateProfit}><Coins />Allocate as profit</Button>
        : undefined,
    }] : []),
  ] : [];

  const groups: Array<{ title: string | null; figures: HubFigure[] }> = bothRoles
    ? [
      { title: null, figures: [...orderFigures, ...creditFigure, ...metaFigures] },
      { title: 'As Customer', figures: customerFigures },
      { title: 'Receivables by Age', figures: agingFigures },
      { title: 'Profitability', figures: profitFigures },
      { title: 'As Supplier', figures: supplierFigures },
    ]
    : [
      { title: null, figures: [...orderFigures, ...customerFigures, ...supplierFigures] },
      { title: null, figures: [...creditFigure, ...metaFigures] },
      { title: 'Receivables by Age', figures: agingFigures },
      { title: 'Profitability', figures: profitFigures },
    ];

  return (
    <section aria-label="Account summary" className="space-y-7 rounded-[var(--radius-panel)] border border-hairline bg-card p-5 sm:p-6">
      {showBalance && (
        <div>
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
            Account Balance
            <InfoHint label="Account Balance" text="What is outstanding on issued invoices, plus cash still owed on orders nobody has invoiced yet, less money of theirs we hold on account, less anything outstanding to them as a supplier." />
          </p>
          <p className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className={`text-4xl font-medium leading-none tracking-tight tabular-nums ${net < 0 ? 'text-[hsl(var(--accent-text))]' : 'text-foreground'}`}>{formatMoney(Math.abs(net))}</span>
            <span className="text-base text-muted-foreground">{netDir}</span>
          </p>
        </div>
      )}
      {groups.filter((g) => g.figures.length > 0).map((g, i) => (
        <div key={g.title ?? i}>
          {g.title && <h3 className="mb-3 text-base font-medium">{g.title}</h3>}
          <HubFigures figures={g.figures} aria-label={g.title ?? 'Account figures'} />
        </div>
      ))}
    </section>
  );
};

/**
 * Consolidated account overview for the CRM party page: the shared PartyAccountSummary
 * (customer + supplier net position) + open orders / last payment meta + the customer's top
 * products to push + email-statement + an optional "View ledger in Finance" cross-link.
 */
export const CustomerAccountOverview: React.FC<Target & { isSupplier?: boolean; ledgerHref?: string }> = ({ contactId, companyId, customerName, isSupplier, ledgerHref }) => {
  const { activeWorkspaceId } = useWorkspace();
  const [loading, setLoading] = useState(true);
  const [account, setAccount] = useState<{ invoicedTotal: number; paidTotal: number; outstandingTotal: number; quoteCount: number } | null>(null);
  const [supplierAcct, setSupplierAcct] = useState<{ billedTotal: number; paidTotal: number; outstandingTotal: number; orderedTotal: number } | null>(null);
  const [lastPayment, setLastPayment] = useState<{ paid_at: string; amount: number; currency: string } | null>(null);
  const [openOrders, setOpenOrders] = useState(0);
  const [aging, setAging] = useState<{ not_due: number; due_0_30: number; due_31_90: number; due_90_plus: number } | null>(null);
  // Orders roll-up for the KPI strip. Receivables/payables now live PER ORDER (open an order),
  // not as a separate party-level section.
  const [orderStats, setOrderStats] = useState<PartyOrderPosition['stats'] | null>(null);
  // Their cash we hold that is not settled against anything yet.
  const [credit, setCredit] = useState(0);
  const [creditReleasable, setCreditReleasable] = useState(false);
  const [releaseOpen, setReleaseOpen] = useState(false);
  const [profitability, setProfitability] = useState<Awaited<ReturnType<typeof financeService.getCustomerProfitability>> | null>(null);
  // What is TAKEABLE across their orders — the allocate button's cap, and the figure printed
  // beside it. Separate from `profitability`, which is the P&L view; see the prop's own note.
  const [profitPosition, setProfitPosition] = useState<PartyProfitPosition | null>(null);
  const [allocateOpen, setAllocateOpen] = useState(false);

  useEffect(() => { void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [contactId, companyId, activeWorkspaceId, isSupplier]);

  const load = async () => {
    if (!contactId && !companyId) return;
    setLoading(true);
    try {
      const [acct, supAcct, payments] = await Promise.all([
        financeService.getCustomerAccount({ contactId, companyId }),
        isSupplier ? financeService.getSupplierAccount({ contactId, companyId }) : Promise.resolve(null),
        financeService.listPayments({ counterpartyContactId: contactId, counterpartyCompanyId: companyId, direction: 'in', limit: 1 }),
      ]);
      setAccount(acct ? { invoicedTotal: acct.invoicedTotal, paidTotal: acct.paidTotal, outstandingTotal: acct.outstandingTotal, quoteCount: acct.quoteCount } : null);
      setSupplierAcct(supAcct ? { billedTotal: supAcct.billedTotal, paidTotal: supAcct.paidTotal, outstandingTotal: supAcct.outstandingTotal, orderedTotal: supAcct.orderedTotal } : null);
      const p = payments[0];
      setLastPayment(p ? { paid_at: p.paid_at, amount: p.amount, currency: p.currency } : null);

      // Orders roll-up — count, total ordered value, the still-owed amount on orders that haven't
      // been invoiced yet, and the cash already taken on them. Assembled by
      // `partyOrderPosition` so this KPI strip and the Finance → Parties drill-down report the
      // same position; it used to be rolled up here by hand and existed on this page only.
      if (activeWorkspaceId) {
        try {
          const pos = await ordersService.partyOrderPosition({ workspaceId: activeWorkspaceId, companyId, contactId });
          setOrderStats(pos.stats);
          setOpenOrders(pos.rows.filter((o) => o.status !== 'fulfilled').length);
        } catch { setOrderStats(null); }

        // Per-customer AR aging breakdown (skip for supplier-only views).
        // The view returns one row per (customer, CURRENCY) — it no longer sums a EUR and a USD
        // invoice into one currency-less total (audit #287 T2-8). The service orders by
        // total_outstanding DESC, so [0] is the customer's LARGEST exposure rather than an
        // arbitrary row.
        const buckets = await financeService.getCustomerAgingBuckets({ workspaceId: activeWorkspaceId, companyId, contactId });
        const b = buckets[0];
        if (buckets.length > 1) {
          console.warn(
            `[finance] ${companyId ?? contactId} has open balances in ${buckets.length} currencies `
            + `(${buckets.map((x) => x.currency).join(', ')}); the aging panel shows ${b.currency} only.`,
          );
        }
        setAging(b ? { not_due: Number(b.not_due), due_0_30: Number(b.due_0_30), due_31_90: Number(b.due_31_90), due_90_plus: Number(b.due_90_plus) } : null);

        // What we actually earned on this customer (revenue net − cost of goods on the lines).
        setProfitability(await financeService
          .getCustomerProfitability(activeWorkspaceId, { companyId, contactId })
          .catch(() => null));

        // Margin still on their orders. A failed read leaves this null, which renders as no
        // figure and no button — never as "nothing left to take", which would be a wrong answer
        // rather than an absent one.
        setProfitPosition(await financeService
          .getPartyProfitPosition(activeWorkspaceId, { companyId, contactId })
          .catch(() => null));

        // Unallocated money-in — cash of theirs sitting on account. Invisible before, so a
        // customer who had paid ahead of the paperwork showed a €0 "settled" balance.
        //
        // Read from `vw_finance_parties`, the same row the Parties list column, the order-close
        // prompt and the nightly sweep read — so the four surfaces cannot show four different
        // answers to "how much of theirs are we holding, and may we keep it?".
        const pos = await financeService
          .getPartyCreditPosition(activeWorkspaceId, { companyId, contactId })
          .catch(() => null);
        setCredit(Number(pos?.on_account_credit ?? 0));
        setCreditReleasable(!!pos?.credit_releasable);
      }
    } catch (e) {
      console.error('account overview load failed', e);
    } finally {
      setLoading(false);
    }
  };

  if (loading) return <div className="p-6 text-center"><Loader2 className="h-4 w-4 animate-spin inline" /></div>;

  const partyId = companyId ?? contactId;

  return (
    <div className="space-y-4">
      <SectionHeader
        title="Account Overview"
        actions={<>
          {ledgerHref && (
            <Button asChild size="sm" variant="ghost"><Link to={ledgerHref}><FileText className="h-3.5 w-3.5 mr-2" /> View ledger in finance</Link></Button>
          )}
          {partyId && (
            <StatementActions
              partyType={companyId ? 'company' : 'contact'}
              partyId={partyId}
              workspaceId={activeWorkspaceId}
              side={isSupplier && !account ? 'supplier' : 'customer'}
            />
          )}
        </>}
      />

      <PartyAccountSummary
        customer={account ? { invoiced: account.invoicedTotal, paid: account.paidTotal, outstanding: account.outstandingTotal } : null}
        supplier={supplierAcct ? { billed: supplierAcct.billedTotal, paid: supplierAcct.paidTotal, outstanding: supplierAcct.outstandingTotal, ordered: supplierAcct.orderedTotal } : null}
        aging={aging}
        orders={orderStats}
        credit={credit}
        creditReleasable={creditReleasable}
        onReleaseCredit={activeWorkspaceId ? () => setReleaseOpen(true) : undefined}
        profitability={profitability}
        profitPosition={profitPosition}
        onAllocateProfit={activeWorkspaceId ? () => setAllocateOpen(true) : undefined}
        meta={[
          { label: 'Open Orders', value: openOrders },
          { label: 'Last Payment', value: lastPayment ? formatDate(lastPayment.paid_at) : '—' },
        ]}
      />

      {/* What has already been kept off this party's account, with an Undo. Hides itself when
          there is nothing — the common case — so it costs a record with no releases one query.
          Deliberately on the CRM page too, not only in Finance: a release moves money out of a
          customer's account with no document issued to them, and the person looking at the
          customer is the one who needs to see that it happened. */}
      {activeWorkspaceId && (
        <CreditReleasesCard
          workspaceId={activeWorkspaceId}
          party={{ companyId: companyId ?? null, contactId: companyId ? null : (contactId ?? null) }}
          onChanged={() => void load()}
        />
      )}

      {activeWorkspaceId && (
        <ReleaseCreditDialog
          workspaceId={activeWorkspaceId}
          open={releaseOpen}
          onOpenChange={setReleaseOpen}
          party={{ companyId: companyId ?? null, contactId: companyId ? null : (contactId ?? null), name: customerName ?? null }}
          available={credit}
          onDone={() => void load()}
        />
      )}

      {activeWorkspaceId && (
        <AllocatePartyProfitDialog
          workspaceId={activeWorkspaceId}
          open={allocateOpen}
          onOpenChange={setAllocateOpen}
          party={{ companyId: companyId ?? null, contactId: companyId ? null : (contactId ?? null), name: customerName ?? null }}
          onDone={() => void load()}
        />
      )}

      {/* Receivables & payables are managed PER ORDER now — open an order to add/see them.
          "Top items to push" renders separately (CustomerTopItemsCard) BELOW the orders list. */}
    </div>
  );
};

/**
 * Party-level payments list — every cash movement against this customer/supplier across ALL
 * their orders, money received (in) and paid out, newest first. The Account overview only shows
 * paid totals + the last-payment date; this card is the itemised history. Read-only — payments
 * are recorded per order (open an order to add one).
 */
export const PartyPaymentsCard: React.FC<Target & { roles?: { customer?: boolean; supplier?: boolean } }> = ({ contactId, companyId, customerName, roles }) => {
  const { activeWorkspaceId } = useWorkspace();
  const [loading, setLoading] = useState(true);
  const [rows, setRows] = useState<PaymentWithAllocation[]>([]);
  const [payOpen, setPayOpen] = useState(false);
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [page, setPage] = useState(1);
  // Money IN from a customer only makes sense for a customer; money OUT (expense / bill) for a
  // supplier. With no role info (unknown) show both, preserving prior behavior.
  const showCustomerActions = !roles || roles.customer !== false;
  const showSupplierActions = !roles || roles.supplier === true;

  const reload = useCallback(async () => {
    if (!activeWorkspaceId || (!contactId && !companyId)) { setRows([]); setLoading(false); return; }
    setLoading(true);
    try {
      const list = await financeService.listPayments({
        // Paged client-side below — the cap is a safety ceiling, not a page size. At 50 a
        // long-standing customer's older payments were simply unreachable.
        workspaceId: activeWorkspaceId, counterpartyCompanyId: companyId, counterpartyContactId: contactId, limit: 500,
      });
      setRows(list);
    } catch { setRows([]); }
    finally { setLoading(false); }
  }, [contactId, companyId, activeWorkspaceId]);

  useEffect(() => { void reload(); }, [reload]);
  // A different party is a different list; deleting a payment shrinks the current one.
  useEffect(() => { setPage(1); }, [contactId, companyId]);
  const t = useHubTable(rows, PAYMENT_FIELDS);
  useEffect(() => { setPage((p) => clampPage(p, t.rows.length)); }, [t.rows.length]);
  useEffect(() => { setPage(1); }, [t.search, t.filters, t.sort]);
  const sortHead = (id: string, label: string, align?: 'right', className?: string) => (
    <th
      className={`px-4 py-2 ${align === 'right' ? 'text-right' : 'text-left'}${className ? ` ${className}` : ''}`}
      aria-sort={t.sort?.columnId === id ? (t.sort.direction === 'asc' ? 'ascending' : 'descending') : undefined}
    >
      <HubSortButton
        active={t.sort?.columnId === id ? t.sort.direction : undefined}
        align={align}
        onClick={() => t.toggleSort(id)}
      >
        {label}
      </HubSortButton>
    </th>
  );

  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 space-y-0">
        <CardTitle className="flex items-center gap-2">
          <Banknote className="h-4 w-4" /> Payments
        </CardTitle>
        {activeWorkspaceId && (
          <div className="flex items-center gap-2">
            {/* Money OUT to this party (pay a supplier) is a cost → the expense flow (bill + payment). */}
            {showSupplierActions && (
              <Button size="sm" variant="outline" onClick={() => setExpenseOpen(true)}>
                <ShoppingBag className="h-3.5 w-3.5 mr-1" /> Add expense
              </Button>
            )}
            {/* Money IN from a customer — hidden on a pure supplier where it doesn't apply. */}
            {showCustomerActions && (
              <Button size="sm" variant="outline" onClick={() => setPayOpen(true)}>
                <Plus className="h-3.5 w-3.5 mr-1" /> Record payment
              </Button>
            )}
          </div>
        )}
      </CardHeader>
      <CardContent className="p-0">
        {loading ? (
          <div className="p-6 text-center"><Loader2 className="h-4 w-4 animate-spin inline" /></div>
        ) : rows.length === 0 ? (
          <HubEmptyState
            icon={Wallet}
            title="No payments recorded yet"
            description="Money that has actually moved with this party. You can record it here against the party as a whole, or against a specific order from the order itself."
            action={showCustomerActions ? (
              <Button size="sm" onClick={() => setPayOpen(true)}><Plus className="h-3.5 w-3.5 mr-1" /> Record payment</Button>
            ) : undefined}
          />
        ) : (
          <>
          {rows.length > 8 && (
            <HubToolbar
              search={t.search}
              onSearchChange={t.setSearch}
              searchPlaceholder="Search account or reference"
              filters={(
                <>
                  <HubFilterSelect
                    label="Direction"
                    value={t.filters.direction ?? HUB_FILTER_ALL}
                    options={t.filterOptions.direction}
                    onChange={(v) => t.setFilter('direction', v)}
                  />
                  <HubFilterSelect
                    label="Account"
                    value={t.filters.account ?? HUB_FILTER_ALL}
                    options={t.filterOptions.account}
                    onChange={(v) => t.setFilter('account', v)}
                  />
                  <HubResetFilters count={t.activeFilterCount} onReset={t.reset} />
                </>
              )}
            />
          )}
          {t.rows.length === 0 ? (
            <HubEmptyState
              variant="filtered"
              title="No payments match"
              action={<Button size="sm" variant="outline" onClick={t.reset}>Clear filters</Button>}
            />
          ) : (
          <div className="table-scroll">
          <table className="w-full text-sm">
            <thead className="sticky top-0 z-10 bg-surface-sunken text-xs font-semibold text-muted-foreground">
              <tr className="border-b border-hairline">
                {sortHead('date', 'Date')}
                {sortHead('direction', 'Direction')}
                {sortHead('account', 'Account', undefined, 'hidden md:table-cell')}
                {sortHead('reference', 'Reference', undefined, 'hidden sm:table-cell')}
                {sortHead('amount', 'Amount', 'right')}
                <th className="px-4 py-3 text-right w-28"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {paginate(t.rows, page).map((p) => {
                const isIn = p.direction === 'in';
                return (
                  <tr key={p.id} className="border-b border-hairline hover:bg-surface-hover">
                    <td className="px-4 py-3 whitespace-nowrap">{formatDate(p.paid_at)}</td>
                    <td className="px-4 py-3">
                      <Badge variant={isIn ? 'success' : 'neutral'}>{isIn ? 'Received' : 'Paid'}</Badge>
                    </td>
                    {/* Account, not method — the account is the fact; the method is derived from it. */}
                    <td className="hidden px-4 py-2 md:table-cell">{p.bank_account_name ?? <HubCellEmpty />}</td>
                    <td className="hidden px-4 py-2 text-muted-foreground sm:table-cell">
                      {p.reference
                        ? <span className="block max-w-[16rem] truncate" title={p.reference}>{p.reference}</span>
                        : <HubCellEmpty />}
                    </td>
                    <td className={`px-4 py-2 text-right tabular-nums font-medium whitespace-nowrap ${isIn ? 'text-foreground' : ''}`}>
                      {isIn ? '+' : '−'}{formatMoney(Number(p.amount), p.currency)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <span className="inline-flex items-center gap-1.5">
                        <PaymentReceiptActions paymentId={p.id} direction={p.direction} />
                        {activeWorkspaceId && <PaymentRowActions payment={p} workspaceId={activeWorkspaceId} onChanged={reload} />}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
          )}
          <TablePagination page={page} total={t.rows.length} onPageChange={setPage} label="payments" />
          </>
        )}
      </CardContent>
      {activeWorkspaceId && (
        <RecordPaymentDialog
          workspaceId={activeWorkspaceId}
          open={payOpen}
          onOpenChange={setPayOpen}
          onSaved={reload}
          initialCounterparty={{ contactId: contactId ?? null, companyId: companyId ?? null }}
        />
      )}
      {activeWorkspaceId && (
        <NewExpenseDialog
          workspaceId={activeWorkspaceId}
          open={expenseOpen}
          onOpenChange={setExpenseOpen}
          prefill={{ supplier: { companyId: companyId ?? null, contactId: companyId ? null : (contactId ?? null), name: customerName ?? null } }}
          onCreated={() => { setExpenseOpen(false); void reload(); }}
        />
      )}
    </Card>
  );
};

/**
 * Standalone "Top items to push" card — the customer's repeat-buy history (invoice + un-invoiced
 * order lines) filtered to what's currently in warehouse stock, with on-hand qty. Rendered on the
 * CRM party page AFTER the orders list so it reads as a follow-up suggestion, not a header.
 */
export const CustomerTopItemsCard: React.FC<Target> = ({ contactId, companyId }) => {
  const { activeWorkspaceId } = useWorkspace();
  const [loading, setLoading] = useState(true);
  const [topProducts, setTopProducts] = useState<CustomerTopProductRow[]>([]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!activeWorkspaceId || (!contactId && !companyId)) { setTopProducts([]); setLoading(false); return; }
      setLoading(true);
      try {
        const rows = await financeService.reportCustomerTopProducts({ workspaceId: activeWorkspaceId, companyId, contactId, limit: 6 });
        if (!cancelled) setTopProducts(rows);
      } catch { if (!cancelled) setTopProducts([]); }
      finally { if (!cancelled) setLoading(false); }
    })();
    return () => { cancelled = true; };
  }, [contactId, companyId, activeWorkspaceId]);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><ShoppingBag className="h-4 w-4" /> Top items to push <span className="text-xs font-normal text-muted-foreground">· in stock</span></CardTitle>
      </CardHeader>
      <CardContent className="p-0">
        <div className="table-scroll">
        <table className="w-full text-sm">
          <thead className="sticky top-0 z-10 bg-surface-sunken text-xs font-semibold text-muted-foreground">
            <tr className="border-b border-hairline">
              <th className="px-4 py-3 text-left">Product</th>
              <th className="hidden px-4 py-2 text-right sm:table-cell">Qty Bought</th>
              <th className="px-4 py-3 text-right">Revenue</th>
              <th className="hidden px-4 py-2 text-right md:table-cell">Orders</th>
              <th className="px-4 py-3 text-right">On Hand</th>
              <th className="hidden px-4 py-2 text-right md:table-cell">Last Ordered</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={6} className="px-4 py-6 text-center"><Loader2 className="h-4 w-4 animate-spin inline" /></td></tr>
            ) : topProducts.length === 0 ? (
              <tr><td colSpan={6} className="px-4 py-6 text-center text-sm text-muted-foreground">No previously-bought items are in stock to push right now.</td></tr>
            ) : (
              topProducts.map((p) => (
                <tr key={p.product_id} className="border-b border-hairline hover:bg-surface-hover">
                  <td className="px-4 py-3">
                    <div className="max-w-[20rem] truncate font-medium" title={p.description || undefined}>{p.description || 'Product'}</div>
                    {p.sku && <div className="text-xs text-muted-foreground font-mono">{p.sku}</div>}
                  </td>
                  <td className="hidden px-4 py-2 text-right tabular-nums sm:table-cell">{formatNumber(Number(p.total_quantity))}</td>
                  <td className="px-4 py-3 text-right tabular-nums whitespace-nowrap">{formatMoney(p.revenue_net)}</td>
                  <td className="hidden px-4 py-2 text-right tabular-nums md:table-cell">{p.order_count}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-foreground">{formatNumber(Number(p.on_hand))}</td>
                  <td className="hidden px-4 py-2 text-right text-muted-foreground whitespace-nowrap md:table-cell">{p.last_ordered ? formatDate(p.last_ordered) : <HubCellEmpty />}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
        </div>
      </CardContent>
    </Card>
  );
};

