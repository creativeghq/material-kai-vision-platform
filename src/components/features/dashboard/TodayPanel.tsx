import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Check, Clock, FilePlus2, FileText, ShoppingCart, Truck } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import {
  HubEmptyState, HubIconTile, HubMaterialWall, HubMosaicNumber, HubStageBar,
} from '@/components/core/hub';
import { financeService, type OrderProfitPosition } from '@/modules/finance/services/financeService';
import { usePermissions } from '@/hooks/usePermissions';
import { cn } from '@/lib/utils';
import { formatDate } from '@/utils/datetime';
import { formatMoney } from '@/utils/decimal';
import { orderLink, quotesLink, ordersLink, seesOrders } from './officeLinks';
import { StartStrip } from './StartStrip';
import { useOrderDecisions, type useOrderBoard, type OrderBoardRow, type OrderDecision } from './useDashboardDay';

const STAGES = ['Accepted', 'Ordered', 'Received', 'Shipped', 'Delivered', 'Paid'] as const;
const NUMBER_WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];

const whole = (n: number | null | undefined, currency: string | null) =>
  formatMoney(n, currency || 'EUR', { decimals: 0, maxDecimals: 0 });

/** The spoken line at the top. Unknown is not "nothing": a failed read falls back to the greeting. */
export function dayHeadline(decisions: OrderDecision[] | null, person: string): string {
  if (decisions === null) return person ? `Welcome back, ${person}.` : 'Welcome back.';
  const n = decisions.length;
  if (n === 0) return person ? `Nothing is waiting for you, ${person}.` : 'Nothing is waiting for you.';
  return `${NUMBER_WORDS[n] ?? n} ${n === 1 ? 'decision' : 'decisions'}, then the day\u00a0is\u00a0yours.`;
}

const DecisionCard: React.FC<{ d: OrderDecision; onLater?: () => void }> = ({ d, onLater }) => {
  const { can } = usePermissions();
  return (
  <article className="flex flex-col gap-4 rounded-[1.5rem] border border-hairline bg-card p-6">
    <div className="flex items-center justify-between gap-3 text-sm text-muted-foreground">
      <span className="inline-flex min-w-0 items-center gap-2.5">
        <HubIconTile icon={ShoppingCart} tone={d.severity === 'attention' ? 'attention' : 'neutral'} />
        <span className="truncate">{d.order_number ? `Order ${d.order_number}` : 'Order'}</span>
      </span>
      <span className="inline-flex shrink-0 items-center gap-1.5"><Clock className="h-4 w-4" aria-hidden="true" />{d.age_days} {d.age_days === 1 ? 'day' : 'days'} old</span>
    </div>
    <h2 className="text-2xl font-medium leading-tight tracking-tight">
      {d.next_action}{d.customer_name ? ` for ${d.customer_name}` : ''}
    </h2>
    <ul className="space-y-2 text-sm">
      {[d.detail, d.total != null ? `The order is worth ${formatMoney(d.total, d.currency || 'EUR')}` : null].filter(Boolean).map((t) => (
        <li key={t} className="flex gap-2.5">
          <span aria-hidden="true" className="mt-1 grid h-3.5 w-3.5 shrink-0 place-items-center bg-[hsl(var(--accent-soft))] text-[hsl(var(--accent-text))]">
            <Check className="h-2.5 w-2.5" strokeWidth={3} />
          </span>
          {t}
        </li>
      ))}
    </ul>
    <div className="flex flex-wrap gap-2">
      <Button asChild><Link to={orderLink(d.order_id, can)}><ArrowRight className="h-4 w-4" />Open order</Link></Button>
      {onLater && <Button variant="outline" onClick={onLater}><Clock className="h-4 w-4" />Show the next one</Button>}
    </div>
  </article>
  );
};

const Decisions: React.FC<{ list: OrderDecision[]; loading: boolean }> = ({ list, loading }) => {
  const [first, setFirst] = React.useState<string | null>(null);
  if (loading) return <div className="h-64 animate-pulse rounded-[1.5rem] bg-card" />;
  if (list.length === 0) return null;
  const at = Math.max(list.findIndex((d) => d.order_id === first), 0);
  const current = list[at];
  const next = [...list.slice(at + 1), ...list.slice(0, at)].slice(0, 2);
  return (
    <div className="space-y-2">
      <DecisionCard d={current} onLater={next[0] ? () => setFirst(next[0].order_id) : undefined} />
      {next.map((d) => (
        <button
          key={d.order_id}
          type="button"
          onClick={() => setFirst(d.order_id)}
          className="flex min-h-[3.25rem] w-full items-center gap-3.5 rounded-2xl bg-card py-2 pl-2.5 pr-4 text-left text-sm transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <HubIconTile icon={ShoppingCart} />
          <span className="min-w-0 flex-1 truncate">{d.next_action}{d.customer_name ? `, ${d.customer_name}` : ''}</span>
          <span className="shrink-0 text-muted-foreground">{d.age_days}d</span>
        </button>
      ))}
      {list.length > 3 && (
        <Link to={ordersLink()} className="inline-flex items-center gap-1.5 px-2.5 pt-1 text-sm text-[hsl(var(--accent-text))] hover:underline">
          See all {list.length}<ArrowRight className="h-4 w-4" />
        </Link>
      )}
    </div>
  );
};

/** The customer when the order has one, otherwise its number. Never the name of a material. */
const orderTitle = (o: OrderBoardRow) => o.party_name || (o.order_number ? `Order ${o.order_number}` : 'Order');

const Fact: React.FC<{ label: string; value: React.ReactNode; strong?: boolean }> = ({ label, value, strong }) => (
  <div className="min-w-0">
    <dt className="text-sm text-muted-foreground">{label}</dt>
    <dd className={cn('mt-0.5 text-base font-medium tabular-nums', strong && 'text-primary')}>{value}</dd>
  </div>
);

const SelectedOrder: React.FC<{ o: OrderBoardRow; profit: OrderProfitPosition | null }> = ({ o, profit }) => {
  const { can } = usePermissions();
  const money = can('finance.operate');
  const known = profit !== null && profit.cogs > 0;
  const paid = o.total != null && o.outstanding != null ? Math.max(o.total - o.outstanding, 0) : null;
  return (
    <div aria-live="polite" className="rounded-[1.25rem] border border-hairline bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 flex-[1_1_18rem] items-start gap-3.5">
          <HubIconTile icon={o.stage >= 4 ? Truck : ShoppingCart} />
          <div className="min-w-0">
            <h3 className="text-lg font-medium leading-snug">
              {o.order_number ? `Order ${o.order_number}` : 'Order'}{o.party_name ? ` for ${o.party_name}` : ''}
            </h3>
            <p className="line-clamp-2 text-sm text-muted-foreground">
              {[o.what, o.party_name ? null : 'No customer set on this order'].filter(Boolean).join(' · ')}
            </p>
          </div>
        </div>
        <Button asChild variant="outline"><Link to={orderLink(o.order_id, can)}><ArrowRight className="h-4 w-4" />Open order</Link></Button>
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-hairline pt-3.5 sm:grid-cols-3 lg:grid-cols-6">
        <Fact label="Order Total" value={whole(o.total, o.currency)} />
        {money && <>
        <Fact label="Paid" value={paid == null ? '—' : whole(paid, o.currency)} />
        <Fact label="Still to Pay" value={o.outstanding == null ? '—' : whole(o.outstanding, o.currency)} strong={(o.outstanding ?? 0) > 0} />
        <Fact label="Cost" value={known ? whole(profit.cogs, profit.currency) : '—'} />
        <Fact label="Earnings" value={known ? whole(profit.margin, profit.currency) : '—'} />
        </>}
        <Fact label="Next Delivery" value={o.next_on ? formatDate(o.next_on) : '—'} />
      </dl>
      {money && profit !== null && !known && <p className="mt-3 text-sm text-muted-foreground">Earnings show once the cost of this order is recorded.</p>}
      <HubStageBar stages={STAGES} done={o.stage} className="mt-4 w-full" />
    </div>
  );
};

/** The upper sheet: what needs a decision on the left, the material on the move on the right. */
export const TodayPanel: React.FC<{ person: string; board: ReturnType<typeof useOrderBoard> }> = ({ person, board }) => {
  const navigate = useNavigate();
  const { can } = usePermissions();
  const onOrders = seesOrders(can);
  const withProfit = can('finance.operate');
  const decisions = useOrderDecisions(onOrders);
  const [selected, setSelected] = React.useState<string | null>(null);
  const orders = board.data ?? [];
  const ids = orders.map((o) => o.order_id).join(',');
  const [profits, setProfits] = React.useState<Map<string, OrderProfitPosition>>(new Map());
  React.useEffect(() => {
    if (!ids || !withProfit) return;
    let alive = true;
    financeService.orderProfitPositions(ids.split(','))
      .then((m) => { if (alive) setProfits(m); })
      .catch((err) => console.error('[dashboard] order earnings failed:', err));
    return () => { alive = false; };
  }, [ids, withProfit]);
  const current = orders.find((o) => o.order_id === selected) ?? orders[0];
  const head = orders[0];

  return (
    <div className="flex flex-wrap items-stretch gap-x-10 gap-y-8">
      <div className="flex min-w-0 flex-[1_1_20rem] flex-col gap-6">
        <div>
          <p className="text-base text-muted-foreground">
            {new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}
          </p>
          <h1 className="page-head mt-2.5 text-balance text-[length:var(--text-page-title)] font-medium leading-[1.12] tracking-[-0.035em]">
            {decisions.loading ? '' : dayHeadline(decisions.data, person)}
          </h1>
        </div>
        <Decisions list={decisions.data ?? []} loading={decisions.loading} />
        <StartStrip />
      </div>

      {onOrders && <section aria-label="Material on the move" className="stage min-w-0 flex-[2.1_1_36rem] p-5 sm:p-[1.625rem]">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2.5 text-[length:var(--text-section-title)] font-medium leading-tight tracking-tight">
              <Truck className="h-5 w-5 text-primary" aria-hidden="true" />Material on the Move
            </h2>
            {head && (
              <p className="mt-1.5 text-sm text-muted-foreground">
                {head.open_count} open {head.open_count === 1 ? 'order' : 'orders'}{orders.length > 1 ? ' · the more it is worth, the bigger the slab' : ''}
              </p>
            )}
          </div>
          {head && !head.mixed_currency && <HubMosaicNumber value={whole(head.open_total, head.currency)} className="max-h-11 w-auto" />}
        </div>
        {board.loading ? (
          <div className="h-[330px] animate-pulse rounded-xs bg-card" />
        ) : board.data === null ? (
          <HubEmptyState variant="error" title="Orders could not be loaded" description="Open the order list to try again." action={<Button variant="outline" onClick={() => navigate(ordersLink())}><ShoppingCart className="h-4 w-4" />Open orders</Button>} />
        ) : orders.length === 0 ? (
          <div className="rounded-[1.25rem] border border-hairline bg-card">
            <HubEmptyState
              icon={Truck}
              title="Nothing is on the move yet"
              description="When a customer accepts a quote, the order appears here with its materials and how far it has come."
              action={<>
                <Button onClick={() => navigate(quotesLink())}><FileText className="h-4 w-4" />Open quotes</Button>
                <Button variant="outline" onClick={() => navigate('/agent-hub?q=Help%20me%20prepare%20a%20quote%20for%20a%20customer')}><FilePlus2 className="h-4 w-4" />Prepare a quote</Button>
              </>}
            />
          </div>
        ) : (
          <div className="space-y-4">
            <HubMaterialWall
              selectedId={current?.order_id}
              onSelect={setSelected}
              tiles={orders.map((o) => ({
                id: o.order_id,
                imageUrl: o.image_url,
                title: orderTitle(o),
                value: whole(o.total, o.currency),
                extra: <HubStageBar compact stages={STAGES} done={o.stage} />,
              }))}
            />
            {current && <SelectedOrder o={current} profit={profits.get(current.order_id) ?? null} />}
            {head.open_count > orders.length && (
              <Link to={ordersLink()} className="inline-flex items-center gap-1.5 text-sm text-[hsl(var(--accent-text))] hover:underline">
                See all {head.open_count} open orders<ArrowRight className="h-4 w-4" />
              </Link>
            )}
          </div>
        )}
      </section>}
    </div>
  );
};
