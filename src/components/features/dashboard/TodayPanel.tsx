import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Check, Clock, FilePlus2, FileText, ShoppingCart, Truck } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import {
  HubEmptyState, HubIconTile, HubMaterialWall, HubSection, HubStageBar,
} from '@/components/core/hub';
import { FINANCE_BASE } from '@/modules/finance/routes';
import { formatDate } from '@/utils/datetime';
import { formatMoney } from '@/utils/decimal';
import { quotesLink, ordersLink } from './officeLinks';
import { useOrderDecisions, type useOrderBoard, type OrderBoardRow, type OrderDecision } from './useDashboardDay';

const STAGES = ['Accepted', 'Ordered', 'Received', 'Shipped', 'Delivered', 'Paid'] as const;
const NUMBER_WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];

const whole = (n: number | null | undefined, currency: string | null) =>
  formatMoney(n, currency || 'EUR', { decimals: 0, maxDecimals: 0 });
const orderUrl = (id: string) => `${FINANCE_BASE}/orders/${id}`;

/** The spoken line at the top. Unknown is not "nothing": a failed read falls back to the greeting. */
export function dayHeadline(decisions: OrderDecision[] | null, person: string): string {
  if (decisions === null) return person ? `Welcome back, ${person}.` : 'Welcome back.';
  const n = decisions.length;
  if (n === 0) return person ? `Nothing is waiting for you, ${person}.` : 'Nothing is waiting for you.';
  return `${NUMBER_WORDS[n] ?? n} ${n === 1 ? 'decision' : 'decisions'}, then the day\u00a0is\u00a0yours.`;
}

const DecisionCard: React.FC<{ d: OrderDecision; onLater?: () => void }> = ({ d, onLater }) => (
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
      <Button asChild><Link to={orderUrl(d.order_id)}><ArrowRight className="h-4 w-4" />Open order</Link></Button>
      {onLater && <Button variant="outline" onClick={onLater}><Clock className="h-4 w-4" />Show the next one</Button>}
    </div>
  </article>
);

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

const orderTitle = (o: OrderBoardRow) => o.party_name || o.what || (o.order_number ? `Order ${o.order_number}` : 'Order');

const SelectedOrder: React.FC<{ o: OrderBoardRow }> = ({ o }) => {
  const next = STAGES[o.stage];
  const line = [
    o.what && o.what !== orderTitle(o) ? o.what : null,
    o.payment_status === 'paid' ? 'Paid in full' : o.outstanding != null ? `${whole(o.outstanding, o.currency)} still to be paid` : null,
    o.next_on ? `Delivery ${formatDate(o.next_on)}` : null,
  ].filter(Boolean).join(' · ');
  return (
    <div aria-live="polite" className="flex flex-wrap items-center gap-x-7 gap-y-4 rounded-[1.25rem] border border-hairline bg-card px-5 py-4">
      <div className="flex min-w-0 flex-[1_1_15rem] items-center gap-3.5">
        <HubIconTile icon={o.stage >= 4 ? Truck : ShoppingCart} />
        <div className="min-w-0">
          <Link to={orderUrl(o.order_id)} className="block truncate text-[1.0625rem] font-medium hover:text-[hsl(var(--accent-text))] hover:underline">{orderTitle(o)}</Link>
          <p className="line-clamp-2 text-sm text-muted-foreground">{line || (next ? `Next: ${next.toLowerCase()}` : '')}</p>
        </div>
      </div>
      <HubStageBar stages={STAGES} done={o.stage} className="w-full flex-[2_1_24rem]" />
    </div>
  );
};

/** The upper sheet: what needs a decision on the left, the material on the move on the right. */
export const TodayPanel: React.FC<{ person: string; board: ReturnType<typeof useOrderBoard> }> = ({ person, board }) => {
  const navigate = useNavigate();
  const decisions = useOrderDecisions();
  const [selected, setSelected] = React.useState<string | null>(null);
  const orders = board.data ?? [];
  const current = orders.find((o) => o.order_id === selected) ?? orders[0];
  const head = orders[0];

  return (
    <div className="flex flex-wrap items-stretch gap-x-10 gap-y-8">
      <div className="flex min-w-0 flex-[1_1_20rem] flex-col justify-between gap-6">
        <div>
          <p className="text-base text-muted-foreground">
            {new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}
          </p>
          <h1 className="page-head mt-2.5 min-h-[2.1em] text-balance text-[clamp(2.125rem,3.5vw,3.125rem)] font-medium leading-[1.04] tracking-[-0.035em]">
            {decisions.loading ? '' : dayHeadline(decisions.data, person)}
          </h1>
        </div>
        <Decisions list={decisions.data ?? []} loading={decisions.loading} />
      </div>

      <HubSection
        icon={Truck}
        className="flex-[2.1_1_36rem]"
        title={head
          ? head.mixed_currency ? `${head.open_count} orders on the move` : `${whole(head.open_total, head.currency)} of material on the move`
          : 'Material on the move'}
        note={orders.length > 1 ? 'Slab size follows order value' : undefined}
      >
        {board.loading ? (
          <div className="h-[477px] animate-pulse rounded-xs bg-card" />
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
            {current && <SelectedOrder o={current} />}
            {head.open_count > orders.length && (
              <Link to={ordersLink()} className="inline-flex items-center gap-1.5 text-sm text-[hsl(var(--accent-text))] hover:underline">
                See all {head.open_count} open orders<ArrowRight className="h-4 w-4" />
              </Link>
            )}
          </div>
        )}
      </HubSection>
    </div>
  );
};
