import React from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle, ArrowDownCircle, ArrowRight, ArrowUpCircle, Building2, CalendarDays, ChartLine, FileText, History,
  Info, Landmark, Lightbulb, RefreshCw, ShoppingCart, Sparkles, TrendingUp, Truck, UserRound, Wallet,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { HubEmptyState, HubListRow, HubMosaicNumber, HubSection, HubSplitBar } from '@/components/core/hub';
import { AgentAvatar } from '@/components/features/ai/AgentAvatar';
import { NoneYet } from '@/components/core/hub/NoneYet';
import { INSIGHT_ACTIONS } from '@/config/insightTopics';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { usePermissions } from '@/hooks/usePermissions';
import { getDashboardInsights, type DashboardInsights, type InsightTone } from '@/services/dashboardInsightsService';
import { FINANCE_TAB, financeTabUrl } from '@/modules/finance/routes';
import type { AgingRow } from '@/modules/finance/services/financeService';
import { fromLocalISODate, localISODateOffset, timeAgo } from '@/utils/datetime';
import { formatMoney } from '@/utils/decimal';
import { cn } from '@/lib/utils';
import type { Capability } from '@/auth/capabilities';
import { orderLink, ordersLink, quotesLink, receivablesLink, payablesLink, companiesLink, CRM_KIND, PROJECTS_LINK } from './officeLinks';
import { StatBlock } from './StatBlock';
import { useActiveProjectCount, useCrmCounts, usePipelineCounts, useRecentActivity, type ActivityKind } from './useDashboardBlocks';
import { useMoneyAndWeek, type DayEntry, type MoneyPosition, type OrderBoardRow } from './useDashboardDay';

const whole = (n: number, currency: string) => formatMoney(n, currency, { decimals: 0, maxDecimals: 0 });
const countOrDash = (n: number | null | undefined): string | number => (n == null ? '—' : n);

const KIND_ICON: Record<ActivityKind, LucideIcon> = { order: ShoppingCart, quote: FileText, company: Building2 };

const KIND_NEEDS: Record<ActivityKind, Capability> = { order: 'finance.manage', quote: 'quotes.use', company: 'crm.view' };

const RecentActivity: React.FC = () => {
  const { items: all, loading } = useRecentActivity();
  const { can } = usePermissions();
  const items = all.filter((i) => can(KIND_NEEDS[i.kind]));
  return (
    <HubSection icon={History} title="Recent Activity">
      {loading ? (
        <div className="h-80 animate-pulse rounded-xs bg-card" />
      ) : items.length === 0 ? (
        <p className="border-b border-hairline py-4 text-sm text-muted-foreground"><NoneYet>Nothing has moved yet. New orders, quotes and companies show here.</NoneYet></p>
      ) : items.map((i) => (
        <Link key={i.id} to={i.to} className="block transition-colors hover:text-[hsl(var(--accent-text))]">
          <HubListRow icon={KIND_ICON[i.kind]} title={i.title} detail={<span className="capitalize">{i.detail}</span>} end={timeAgo(i.at)} />
        </Link>
      ))}
    </HubSection>
  );
};

const InTheBank: React.FC<{ money: MoneyPosition | null; loading: boolean }> = ({ money, loading }) => {
  const bank = money?.bank ?? null;
  const ar = money?.ar ?? null;
  const ap = money && !money.apIncomplete ? money.ap : null;
  return (
    <HubSection icon={Landmark} title="In the Bank">
      {loading ? (
        <div className="h-52 animate-pulse rounded-xs bg-card" />
      ) : (
        <div className="space-y-4">
          {!bank ? (
            <p className="text-sm text-muted-foreground">The bank balance could not be loaded.</p>
          ) : bank.accounts === 0 ? (
            <p className="text-sm text-muted-foreground"><NoneYet>No bank account is set up yet, so there is no balance to show.</NoneYet></p>
          ) : (
            <>
              <HubMosaicNumber value={whole(bank.amount, bank.currency)} className="my-1.5" />
              {bank.mixed && <p className="text-sm text-muted-foreground">{bank.currency} accounts only. Other currencies are in Finance.</p>}
            </>
          )}
          <HubSplitBar parts={[
            { label: 'customers owe you', value: ar?.outstanding ?? 0, display: ar ? whole(ar.outstanding, ar.currency) : '—', tone: 'accent' },
            { label: 'you owe suppliers', value: ap?.outstanding ?? 0, display: ap ? whole(ap.outstanding, ap.currency) : '—', tone: 'soft' },
          ]} />
          {(ar?.mixed || ap?.mixed) && <p className="text-sm text-muted-foreground">Some of this is in another currency.</p>}
          {ar && ar.creditHeld > 0 && <p className="text-sm text-muted-foreground">You also hold {whole(ar.creditHeld, ar.currency)} of customers’ money on account.</p>}
          <Button asChild variant="outline"><Link to={financeTabUrl(FINANCE_TAB.planning)}><ChartLine className="h-4 w-4" />See what is coming</Link></Button>
        </div>
      )}
    </HubSection>
  );
};

const DAY_ICON: Record<DayEntry['kind'], LucideIcon> = { meeting: UserRound, in: ArrowDownCircle, out: ArrowUpCircle, delivery: Truck };

/** Unpaid documents that fall due in the window; the due date comes from the ledger, never from here. */
function dueEntries(rows: AgingRow[], direction: 'in' | 'out', last: string, first: string): DayEntry[] {
  return rows.flatMap((r): DayEntry[] => {
    const due = (r.effective_due_at ?? r.due_at)?.slice(0, 10);
    if (!due || due < first || due > last || r.entry_kind === 'credit') return [];
    const who = r.party_name || r.description || (direction === 'in' ? 'Customer' : 'Supplier');
    return [{
      id: `${direction}-${r.id}`, day: due, kind: direction,
      text: `${who} ${direction === 'in' ? 'pays' : 'is due'} ${whole(Number(r.amount_due), r.currency || 'EUR')}`,
      to: direction === 'in' ? receivablesLink() : payablesLink(),
    }];
  });
}

const PER_DAY = 3;

const ThisWeek: React.FC<{ week: ReturnType<typeof useMoneyAndWeek>; orders: OrderBoardRow[] | null; withMoney: boolean }> = ({ week, orders, withMoney }) => {
  const { can } = usePermissions();
  const days = Array.from({ length: 7 }, (_, i) => localISODateOffset(i));
  const entries: DayEntry[] = [
    ...(week.data?.meetings ?? []),
    ...(orders ?? []).filter((o) => o.next_on).map((o): DayEntry => ({
      id: `delivery-${o.order_id}`, day: o.next_on as string, kind: 'delivery',
      text: `${o.party_name || o.order_number || 'Order'} delivery`, to: orderLink(o.order_id, can),
    })),
    ...dueEntries(week.data?.ledger?.ar ?? [], 'in', days[6], days[0]),
    ...dueEntries(week.data?.ledger?.ap ?? [], 'out', days[6], days[0]),
  ];
  const incomplete = !week.loading && (week.data === null || week.data.meetings === null || (withMoney && (week.data.ledger === null || week.data.money.apIncomplete)));
  return (
    <HubSection icon={CalendarDays} title="Next Seven Days">
      {week.loading ? (
        <div className="h-80 animate-pulse rounded-xs bg-card" />
      ) : (
        <div>
          {days.map((d, i) => {
            const list = entries.filter((e) => e.day === d);
            return (
              <div key={d} className={cn('grid grid-cols-[4.5rem_minmax(0,1fr)] gap-3.5 rounded-xl px-3.5 py-2.5 text-sm', i === 0 && 'bg-[hsl(var(--accent-soft))]')}>
                <span className={i === 0 ? 'font-semibold' : 'text-foreground'}>
                  {fromLocalISODate(d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' })}
                </span>
                <span className="min-w-0 space-y-1">
                  {list.length === 0 && <span className="text-muted-foreground">{i === 0 ? 'Nothing booked today' : '—'}</span>}
                  {list.slice(0, PER_DAY).map((e) => {
                    const Icon = DAY_ICON[e.kind];
                    return (
                      <Link key={e.id} to={e.to} className="flex items-center gap-2.5 hover:text-[hsl(var(--accent-text))]">
                        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" /><span className="truncate">{e.text}</span>
                      </Link>
                    );
                  })}
                  {list.length > PER_DAY && <span className="block text-muted-foreground">and {list.length - PER_DAY} more</span>}
                </span>
              </div>
            );
          })}
          {incomplete && <p className="px-3.5 pt-2 text-sm text-muted-foreground">Part of this week could not be loaded.</p>}
        </div>
      )}
    </HubSection>
  );
};

const JarvisIcon: React.FC<{ className?: string }> = () => <AgentAvatar agentId="kai" className="h-8 w-8" />;

const TONE_ICON: Record<InsightTone, LucideIcon> = { warning: AlertTriangle, positive: TrendingUp, tip: Lightbulb, info: Info };

const Insights: React.FC = () => {
  const { activeWorkspaceId, loading: resolving } = useWorkspace();
  const { can } = usePermissions();
  const [data, setData] = React.useState<DashboardInsights | null>(null);
  const [busy, setBusy] = React.useState(true);
  const load = React.useCallback(async (force: boolean) => {
    if (!activeWorkspaceId) { if (!resolving) setBusy(false); return; }
    setBusy(true);
    try { setData((await getDashboardInsights(activeWorkspaceId, { force })).insights); }
    catch { if (!force) setData(null); }
    finally { setBusy(false); }
  }, [activeWorkspaceId, resolving]);
  React.useEffect(() => { void load(false); }, [load]);

  return (
    <HubSection
      icon={JarvisIcon}
      title="JARVIS Noticed"
      actions={data && (
        <Button variant="ghost" size="sm" onClick={() => void load(true)} disabled={busy}>
          <RefreshCw className={cn('h-4 w-4', busy && 'animate-spin')} />Refresh
        </Button>
      )}
    >
      {busy && !data ? (
        <div className="h-52 animate-pulse rounded-[1.25rem] bg-card" />
      ) : !data || data.insights.length === 0 ? (
        <div className="rounded-[1.25rem] border border-hairline bg-card">
          <HubEmptyState
            icon={Lightbulb}
            title="Nothing to point out right now"
            description="Ask JARVIS to compare specs across brands, or prepare a quote from your catalogue."
            action={<Button variant="outline" onClick={() => void load(true)}><RefreshCw className="h-4 w-4" />Look again</Button>}
          />
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {data.insights.map((ins) => {
            const Icon = TONE_ICON[ins.tone] ?? Info;
            const action = ins.topic ? INSIGHT_ACTIONS[ins.topic] : undefined;
            return (
              <article key={ins.title} className={cn('flex flex-col rounded-[1.25rem] border border-hairline p-5', ins.tone === 'warning' ? 'bg-[hsl(var(--accent-soft))]' : 'bg-card')}>
                <h3 className="flex items-start gap-2.5 text-base font-medium leading-snug">
                  <Icon className="mt-0.5 h-[18px] w-[18px] shrink-0 text-[hsl(var(--accent-text))]" aria-hidden="true" />{ins.title}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{ins.body}</p>
                {action && (
                  <div className="mt-auto flex flex-wrap gap-2 pt-4">
                    {can('agent.use') && (
                      <Button asChild variant="outline">
                        <Link to={`/agent-hub?q=${encodeURIComponent(action.prompt)}`}><Sparkles className="h-4 w-4" />{action.ask}</Link>
                      </Button>
                    )}
                    <Button asChild variant="ghost">
                      <Link to={action.to}><ArrowRight className="h-4 w-4" />{action.open}</Link>
                    </Button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </HubSection>
  );
};

const Counts: React.FC<{ money: MoneyPosition | null; loading: boolean }> = ({ money, loading }) => {
  const { can } = usePermissions();
  const { counts: pipeline, loading: pipelineLoading } = usePipelineCounts();
  const { counts: crm, loading: crmLoading } = useCrmCounts();
  const projects = useActiveProjectCount();
  const ar = money?.ar ?? null;
  const ap = money && !money.apIncomplete ? money.ap : null;
  return (
    <div className="columns-ruled border-t border-hairline pt-10 sm:grid-cols-2 xl:grid-cols-4">
      {can('finance.manage') && <StatBlock
        icon={ShoppingCart} title="Orders" loading={pipelineLoading}
        help="Sales and purchase orders that are confirmed or partly fulfilled. Drafts, fulfilled and cancelled orders are not in the headline."
        value={countOrDash(pipeline.ordersOpen)} caption={pipeline.ordersOpen === 1 ? 'Open Order' : 'Open Orders'}
        rows={[
          { label: 'Confirmed', value: countOrDash(pipeline.orders.confirmed), to: ordersLink('confirmed') },
          { label: 'Partly Fulfilled', value: countOrDash(pipeline.orders.partially_fulfilled), to: ordersLink('partially_fulfilled') },
          { label: 'Draft', value: countOrDash(pipeline.orders.draft), to: ordersLink('draft') },
        ]}
        linkTo={ordersLink()} linkLabel="All orders"
      />}
      {can('quotes.use') && <StatBlock
        icon={FileText} title="Quotes" loading={pipelineLoading}
        help="Quotes still in play: draft, submitted or quoted. Accepted, rejected and expired quotes are not counted."
        value={countOrDash(pipeline.quotesActive)} caption="In Play"
        rows={[
          { label: 'Draft', value: countOrDash(pipeline.quotes.draft), to: quotesLink('draft') },
          { label: 'Submitted', value: countOrDash(pipeline.quotes.submitted), to: quotesLink('submitted') },
          { label: 'Quoted', value: countOrDash(pipeline.quotes.quoted), to: quotesLink('quoted') },
        ]}
        linkTo={quotesLink()} linkLabel="All quotes"
      />}
      {can('finance.operate') && <StatBlock
        icon={Wallet} title="Finance" loading={loading}
        help="Money customers still owe on issued invoices, un-invoiced orders and opening balances, after payments. Credit we hold is not subtracted. Payables is what we still owe suppliers, including un-billed purchase orders. A dash means that figure could not be loaded, never zero."
        value={ar ? whole(ar.outstanding, ar.currency) : '—'}
        caption={!ar ? 'Could Not Load' : ar.openCount === 0 ? 'All Settled' : ar.mixed ? `Outstanding, ${ar.currency} and Other` : 'Outstanding'}
        rows={[
          { label: 'Open Receivables', value: ar ? ar.openCount : '—', to: receivablesLink() },
          { label: 'Overdue', value: ar ? ar.overdueCount : '—', alert: !!ar && ar.overdueCount > 0, to: receivablesLink({ pastDue: true }) },
          { label: 'Payables', value: ap ? whole(ap.outstanding, ap.currency) : '—', to: payablesLink() },
        ]}
        linkTo={receivablesLink()} linkLabel="Receivables"
      />}
      {can('crm.view') && <StatBlock
        icon={Building2} title="Customers" loading={crmLoading}
        help="All companies in your CRM. A company can be both a customer and a supplier, so the rows can add up to more. Active projects are those planning, in progress or on hold."
        value={countOrDash(crm.total)} caption={crm.total == null ? 'Could Not Load' : crm.total === 1 ? 'Company' : 'Companies'}
        rows={[
          { label: 'Customers', value: countOrDash(crm.customers), to: companiesLink(CRM_KIND.customer) },
          { label: 'Suppliers', value: countOrDash(crm.suppliers), to: companiesLink(CRM_KIND.supplier) },
          { label: 'Active Projects', value: countOrDash(projects), to: PROJECTS_LINK },
        ]}
        linkTo={companiesLink()} linkLabel="All companies"
      />}
    </div>
  );
};

/** The lower band: what happened, the money, the week, then the counts and what JARVIS noticed. */
export const BackOffice: React.FC<{ orders: OrderBoardRow[] | null }> = ({ orders }) => {
  const { can } = usePermissions();
  const withMoney = can('finance.operate');
  const withRecords = (Object.values(KIND_NEEDS)).some(can);
  const week = useMoneyAndWeek(withMoney);
  const money = week.data?.money ?? null;
  return (
    <div className="space-y-10">
      <div className={cn('columns-ruled', withMoney ? 'lg:grid-cols-3' : withRecords && 'lg:grid-cols-2')}>
        {withRecords && <RecentActivity />}
        {withMoney && <InTheBank money={money} loading={week.loading} />}
        <ThisWeek week={week} orders={orders} withMoney={withMoney} />
      </div>
      {withRecords && <Counts money={money} loading={week.loading} />}
      {(withMoney || can('projects.use')) && <Insights />}
    </div>
  );
};
