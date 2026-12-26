import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight, Building2, CalendarClock, Clock, ExternalLink, FileText, Handshake, Images, Inbox, MapPin, Percent, Plus, RefreshCw, Tag, UserRound,
} from 'lucide-react';

import {
  HubEmptyState, HubListRow, HubLowerBand, HubMaterialWall, HubMosaicNumber, HubSection, HubSegmented,
} from '@/components/core/hub';
import { Button } from '@/components/core/ui/button';
import { formatDate } from '@/utils/datetime';
import { formatMoney } from '@/utils/decimal';
import { displayValue } from '@/utils/labelCase';
import { propertyName } from '@/utils/propertyLabel';
import { realEstateService, type PropertyListItem, type RealEstateDashboard } from '../../services/realEstateService';
import { StateBadge } from '../StateBadge';
import { ListingsTable, placeOf } from './ListingsTable';
import { useListingCovers } from './useListingCovers';

type Kind = 'all' | 'sale' | 'rent';
const RENT = new Set(['rent', 'short_let']);
const ON_MARKET = new Set(['active', 'under_offer']);
const whole = (n: number, ccy: string) => formatMoney(n, ccy || 'EUR', { decimals: 0, maxDecimals: 0 });
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function headline(d: RealEstateDashboard): string {
  if (d.totals.listings === 0) return 'No listings yet.';
  const viewings = d.upcoming_viewings.length;
  const parts = [d.new_leads > 0 && count(d.new_leads, 'new lead', 'new leads'), viewings > 0 && `${count(viewings, 'viewing', 'viewings')} this week`].filter(Boolean);
  return parts.length ? `${parts.join(' and ')}.` : `${count(d.totals.active, 'listing', 'listings')} on the market, and no new lead is waiting.`;
}

const Figure: React.FC<{ label: string; value: number; onClick: () => void }> = ({ label, value, onClick }) => (
  <button type="button" onClick={onClick} className="rounded-xs border-b border-hairline py-3 text-left hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
    <span className="block text-sm text-muted-foreground">{label}</span>
    <span className="block text-[1.625rem] font-medium leading-tight tracking-tight tabular-nums">{value}</span>
  </button>
);

const Go: React.FC<{ onClick: () => void; text: string }> = ({ onClick, text }) => (
  <Button variant="outline" size="sm" onClick={onClick}><ArrowRight className="h-4 w-4" />{text}</Button>
);

const Picked: React.FC<{ row: PropertyListItem; d: RealEstateDashboard }> = ({ row, d }) => {
  const viewing = d.upcoming_viewings.find((v) => v.property_id === row.id);
  const lead = d.recent_leads.find((q) => q.property_id === row.id);
  const facts = [
    { icon: MapPin, title: placeOf(row) || 'No place set', detail: 'Place' },
    { icon: Tag, title: `${displayValue(row.property_type)}, ${displayValue(row.transaction_type).toLowerCase()}`, detail: row.reference_code ? `Reference ${row.reference_code}` : 'No reference' },
    ...(viewing ? [{ icon: CalendarClock, title: formatDate(viewing.scheduled_at, { withTime: true }), detail: 'Next viewing' }] : []),
    ...(lead ? [{ icon: UserRound, title: lead.name || 'Anonymous', detail: 'Latest enquiry' }] : []),
  ];
  return (
    <section aria-live="polite" className="on-photo flex min-w-0 flex-[1_1_min(17rem,100%)] flex-col gap-3.5 rounded-[1.5rem] bg-[hsl(var(--notice))] p-6 text-white">
      <h2 className="flex items-start gap-2.5 text-xl font-medium leading-tight">
        <Building2 aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-[hsl(var(--on-photo-accent))]" />{propertyName(row)}
      </h2>
      <ul>
        {facts.map((f) => (
          <li key={f.detail} className="flex items-center gap-3 border-b border-[hsl(var(--on-photo-track))] py-3">
            <span aria-hidden="true" className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] bg-[hsl(var(--on-photo-track))]"><f.icon className="h-[18px] w-[18px]" /></span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-base text-white">{f.title}</span>
              <span className="block truncate text-sm text-white/80">{f.detail}</span>
            </span>
          </li>
        ))}
      </ul>
      <div className="mt-auto rounded-xs bg-[hsl(var(--on-photo-track))] px-[1.125rem] py-4">
        <p className="text-sm text-white">Asking price</p>
        <p className="text-[1.875rem] font-medium leading-tight tracking-tight tabular-nums text-white">{row.price == null ? 'Not set' : whole(row.price, row.currency)}</p>
      </div>
      <dl className="space-y-1">
        {[['Status', displayValue(row.listing_status)], ['On your public page', row.is_public ? 'Yes' : 'No'], ['Views', String(row.view_count ?? 0)], ['Added', formatDate(row.created_at)]].map(([k, v]) => (
          <div key={k} className="flex items-baseline justify-between gap-3">
            <dt className="text-sm text-white/80">{k}</dt>
            <dd className="text-base font-medium tabular-nums text-white">{v}</dd>
          </div>
        ))}
      </dl>
      <Link to={`/properties/${row.id}`} className="inline-flex min-h-[2.375rem] items-center gap-2 self-start rounded-sm border border-white/20 px-4 text-sm font-medium text-white hover:bg-[hsl(var(--on-photo-track))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">
        <ExternalLink aria-hidden="true" className="h-4 w-4" />Open listing
      </Link>
    </section>
  );
};

/** Real Estate's front page: what is on the market as pictures sized by price, then what needs an answer. */
export const ListingsOverview: React.FC<{
  ws: string | null;
  actions?: React.ReactNode;
  onTab: (tab: string) => void;
}> = ({ ws, actions, onTab }) => {
  const [d, setD] = useState<RealEstateDashboard | null>(null);
  const [rows, setRows] = useState<PropertyListItem[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const [kind, setKind] = useState<Kind>('all');
  const covers = useListingCovers(ws);

  useEffect(() => {
    if (!ws) return;
    let live = true;
    setFailed(null);
    setD(null);
    setRows(null);
    setPicked(null);
    Promise.all([realEstateService.dashboard(ws), realEstateService.listProperties(ws)])
      .then(([dash, list]) => { if (live) { setD(dash); setRows(list); } })
      .catch((e) => { if (live) setFailed((e as Error).message); });
    return () => { live = false; };
  }, [ws, attempt]);

  const wall = useMemo(
    () => (rows ?? []).filter((r) => !['sold', 'rented', 'withdrawn', 'archived'].includes(r.listing_status))
      .sort((a, b) => Number(RENT.has(a.transaction_type)) - Number(RENT.has(b.transaction_type)) || (b.price ?? 0) - (a.price ?? 0)).slice(0, 6),
    [rows],
  );
  const shown = useMemo(
    () => (rows ?? []).filter((r) => kind === 'all' || (kind === 'rent') === RENT.has(r.transaction_type)),
    [rows, kind],
  );

  if (failed) {
    return (
      <div className="page-head page-gutter space-y-6 py-7">
        <h1 className="text-[length:var(--text-page-title)] font-[number:var(--title-weight)] leading-[1.12] tracking-tight">Real Estate</h1>
        <HubEmptyState variant="error" title="The overview could not be loaded" description={failed}
          action={<Button variant="outline" onClick={() => setAttempt((n) => n + 1)}><RefreshCw className="h-4 w-4" />Retry</Button>} />
      </div>
    );
  }

  const loading = !d || !rows;
  const asking = new Map<string, { total: number; n: number }>();
  for (const r of rows ?? []) {
    if (r.price == null || RENT.has(r.transaction_type) || !ON_MARKET.has(r.listing_status)) continue;
    const at = asking.get(r.currency || 'EUR') ?? { total: 0, n: 0 };
    asking.set(r.currency || 'EUR', { total: at.total + Number(r.price), n: at.n + 1 });
  }
  const [main, ...others] = [...asking.entries()].sort((a, b) => b[1].total - a[1].total);
  const row = wall.find((r) => r.id === picked) ?? wall[0];
  const sold = (d?.commission ?? []).filter((c) => c.sold_count > 0);
  const unbilled = sold.reduce((n, c) => n + c.sold_count - c.invoiced_count, 0);
  const waiting = d ? [
    d.new_leads > 0 && { icon: Inbox, title: `Answer ${count(d.new_leads, 'new lead', 'new leads')}`, detail: 'Nobody has marked them contacted yet', tab: 'leads', go: 'Leads', attention: true },
    unbilled > 0 && { icon: Percent, title: `Invoice ${count(unbilled, 'commission', 'commissions')}`, detail: 'Sold this year with no invoice', tab: 'sales', go: 'Sales', attention: true },
    d.totals.under_offer > 0 && { icon: Handshake, title: `${count(d.totals.under_offer, 'listing', 'listings')} under offer`, detail: 'Waiting to complete', tab: 'listings', go: 'Listings', attention: false },
    d.totals.draft > 0 && { icon: FileText, title: `${count(d.totals.draft, 'draft', 'drafts')} not published`, detail: 'Buyers cannot see them', tab: 'listings', go: 'Listings', attention: false },
  ].filter((w) => !!w) : [];

  return (
    <>
      <div className={`page-head page-gutter space-y-7 pb-8 pt-7${loading ? ' animate-pulse' : ''}`} aria-busy={loading}>
        <div className="flex flex-wrap items-end gap-x-14 gap-y-7">
          <div className="min-w-0 flex-[1.7_1_min(32rem,100%)]">
            <p className="mb-2 text-base text-muted-foreground">Real Estate</p>
            <h1 className="mb-[1.625rem] max-w-[24em] text-balance text-[length:var(--text-page-title)] font-[number:var(--title-weight)] leading-[1.12] tracking-tight">
              {d ? headline(d) : 'Real Estate'}
            </h1>
            {loading ? <div className="h-24 max-w-[500px] rounded-xs bg-card" /> : main ? (
              <>
                <HubMosaicNumber value={whole(main[1].total, main[0])} className="max-w-[500px]" />
                <p className="mt-4 text-base text-muted-foreground">
                  Asked in total for {count(main[1].n, 'listing', 'listings')} for sale{others.length > 0 ? `, plus ${others.map(([c, v]) => whole(v.total, c)).join(' and ')}` : ''}.
                </p>
              </>
            ) : <p className="max-w-prose text-base text-muted-foreground">{d.totals.listings === 0 ? 'Add the first property, or import the book you already have.' : 'No listing for sale is active with a price.'}</p>}
          </div>
          <div className="min-w-0 flex-[1_1_min(21rem,100%)] space-y-5">
            {d && (
              <div className="grid grid-cols-3 gap-x-5">
                <Figure label="Listings" value={d.totals.listings} onClick={() => onTab('listings')} />
                <Figure label="Active" value={d.totals.active} onClick={() => onTab('listings')} />
                <Figure label="Public" value={d.totals.public} onClick={() => onTab('listings')} />
                <Figure label="Draft" value={d.totals.draft} onClick={() => onTab('listings')} />
                <Figure label="Under Offer" value={d.totals.under_offer} onClick={() => onTab('listings')} />
                <Figure label="New Leads" value={d.new_leads} onClick={() => onTab('leads')} />
              </div>
            )}
            {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
          </div>
        </div>

        {d && row && (
          <div className="flex flex-wrap items-stretch gap-5">
            <section aria-label="Listings by price" className="min-w-0 flex-[3_1_min(38rem,100%)]">
              <h2 className="mb-3.5 flex items-center gap-2.5 text-[length:var(--text-section-title)] font-medium tracking-tight">
                <Images aria-hidden="true" className="h-5 w-5 text-[hsl(var(--accent-text))]" />Your listings, the most expensive first
              </h2>
              <HubMaterialWall
                tiles={wall.map((r) => ({ id: r.id, imageUrl: covers[r.id], title: propertyName(r), value: r.price == null ? 'No price' : whole(r.price, r.currency) }))}
                selectedId={row.id}
                onSelect={setPicked}
              />
            </section>
            <Picked row={row} d={d} />
          </div>
        )}
      </div>

      {d && rows && (
        <HubLowerBand showLabel="Show the diary and the full list" hideLabel="Hide the diary and the full list" storageKey="mk-realestate-diary">
          <div className="space-y-10">
            <div className="columns-ruled lg:grid-cols-2 xl:grid-cols-3">
              <div className="space-y-9">
                <HubSection icon={Clock} title={waiting.length > 0 ? 'Waiting for you' : 'Nothing is waiting for you'}>
                  {waiting.map((w) => (
                    <HubListRow key={w.title} icon={w.icon} attention={w.attention} title={w.title} detail={w.detail} end={<Go onClick={() => onTab(w.tab)} text={w.go} />} />
                  ))}
                  {waiting.length === 0 && <p className="text-sm text-muted-foreground">No new lead, draft or unbilled commission.</p>}
                </HubSection>
                {sold.length > 0 && (
                  <HubSection icon={Percent} title="Commission this year">
                    {sold.map((c) => (
                      <HubListRow key={c.currency} icon={Handshake} title={<span className="font-medium tabular-nums">{whole(c.commission_net, c.currency)} net</span>}
                        detail={`${c.sold_count} sold for ${whole(c.gross_sales, c.currency)}`} end={`${c.invoiced_count} of ${c.sold_count} invoiced`} />
                    ))}
                  </HubSection>
                )}
              </div>
              <HubSection icon={CalendarClock} title="Viewings, next 7 days" actions={<Go onClick={() => onTab('viewings')} text="All viewings" />}>
                {d.upcoming_viewings.map((v) => (
                  <HubListRow key={v.id} icon={CalendarClock}
                    title={<Link to={`/properties/${v.property_id}`} className="hover:underline">{formatDate(v.scheduled_at, { withTime: true })}</Link>}
                    detail={v.property?.title || 'Listing'} end={<StateBadge value={v.status} />} />
                ))}
                {d.upcoming_viewings.length === 0 && <p className="text-sm text-muted-foreground">None booked for the next seven days.</p>}
              </HubSection>
              <HubSection icon={Inbox} title="Latest enquiries" actions={<Go onClick={() => onTab('leads')} text="All leads" />}>
                {d.recent_leads.map((q) => (
                  <HubListRow key={q.id} icon={UserRound} attention={q.status === 'new'}
                    title={<Link to={`/properties/${q.property_id}`} className="hover:underline">{q.name || 'Anonymous'}</Link>}
                    detail={q.property?.title || 'Listing'} end={<StateBadge value={q.status} />} />
                ))}
                {d.recent_leads.length === 0 && <p className="text-sm text-muted-foreground">Enquiries from your public listings land here on their own.</p>}
              </HubSection>
            </div>
            <HubSection icon={Building2} title="All listings"
              actions={<HubSegmented<Kind> aria-label="Which listings" value={kind} onChange={setKind}
                options={[{ value: 'all', label: 'All' }, { value: 'sale', label: 'For Sale' }, { value: 'rent', label: 'To Rent' }]} />}>
              {rows.length === 0 ? (
                <HubEmptyState icon={Building2} title="No listings yet" description="Create your first property, or import the book you already have."
                  action={<Button variant="outline" onClick={() => onTab('listings')}><Plus className="h-4 w-4" />Go to Listings</Button>} />
              ) : shown.length === 0 ? (
                <HubEmptyState variant="filtered" icon={Building2} title="No listings of this kind"
                  action={<Button variant="outline" onClick={() => setKind('all')}><RefreshCw className="h-4 w-4" />Show all</Button>} />
              ) : <ListingsTable rows={shown} covers={covers} perPage={8} />}
            </HubSection>
          </div>
        </HubLowerBand>
      )}
    </>
  );
};
