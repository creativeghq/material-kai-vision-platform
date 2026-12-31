import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight, Building2, CalendarClock, Clock, FileText, Handshake, Inbox, Percent, Plus, RefreshCw, UserRound,
} from 'lucide-react';

import {
  HubEmptyState, HubListRow, HubLowerBand, HubMosaicNumber, HubOpeningFigures, HubSection, HubSegmented,
} from '@/components/core/hub';
import { Button } from '@/components/core/ui/button';
import { NoneYet } from '@/components/core/hub/NoneYet';
import { formatDate } from '@/utils/datetime';
import { realEstateService, type PropertyListItem, type RealEstateDashboard } from '../../services/realEstateService';
import { askingTotals, count, isRental, whole } from '../askingTotals';
import { StateBadge } from '../StateBadge';
import { ListingsTable } from './ListingsTable';
import { useListingCovers } from './useListingCovers';
import { useReadFailed } from '@/integrations/supabase/readFailures';

type Kind = 'all' | 'sale' | 'rent';

function headline(d: RealEstateDashboard): string {
  if (d.totals.listings === 0) return 'No listings yet.';
  const viewings = d.upcoming_viewings.length;
  const parts = [d.new_leads > 0 && count(d.new_leads, 'new lead', 'new leads'), viewings > 0 && `${count(viewings, 'viewing', 'viewings')} this week`].filter(Boolean);
  return parts.length ? `${parts.join(' and ')}.` : `${count(d.totals.active, 'listing', 'listings')} on the market, and no new lead is waiting.`;
}

const Go: React.FC<{ onClick: () => void; text: string }> = ({ onClick, text }) => (
  <Button variant="outline" size="sm" onClick={onClick}><ArrowRight className="h-4 w-4" />{text}</Button>
);

/** Real Estate's front page: what is on the market, then what needs an answer. */
export const ListingsOverview: React.FC<{
  ws: string | null;
  actions?: React.ReactNode;
  onTab: (tab: string) => void;
}> = ({ ws, actions, onTab }) => {
  const [d, setD] = useState<RealEstateDashboard | null>(null);
  const [rows, setRows] = useState<PropertyListItem[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const readFailed = useReadFailed();
  const [attempt, setAttempt] = useState(0);
  const [kind, setKind] = useState<Kind>('all');
  const covers = useListingCovers(ws);

  useEffect(() => {
    if (!ws) return;
    let live = true;
    setFailed(null);
    setD(null);
    setRows(null);
    Promise.all([realEstateService.dashboard(ws), realEstateService.listProperties(ws)])
      .then(([dash, list]) => { if (live) { setD(dash); setRows(list); } })
      .catch((e) => { if (live) setFailed((e as Error).message); });
    return () => { live = false; };
  }, [ws, attempt]);

  const shown = useMemo(
    () => (rows ?? []).filter((r) => kind === 'all' || (kind === 'rent') === isRental(r)),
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
  const [main, ...others] = askingTotals(rows ?? []);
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
      <div className={`page-head page-gutter space-y-5 pb-5 pt-3 sm:space-y-7 sm:pb-8 sm:pt-7${loading ? ' animate-pulse' : ''}`} aria-busy={loading}>
        <div className="flex flex-wrap items-end gap-x-14 gap-y-4 sm:gap-y-7">
          <div className="min-w-0 flex-[1.7_1_min(32rem,100%)]">
            <p className="mb-2 text-base text-muted-foreground">Real Estate</p>
            <h1 className="mb-3 sm:mb-[1.625rem] max-w-[24em] text-balance text-[length:var(--text-page-title)] font-[number:var(--title-weight)] leading-[1.12] tracking-tight">
              {d ? headline(d) : 'Real Estate'}
            </h1>
            {loading ? <div className="h-24 max-w-[500px] rounded-xs bg-card" /> : main ? (
              <>
                <HubMosaicNumber value={whole(main.total, main.currency)} className="max-w-[500px]" />
                <p className="mt-2 text-sm text-muted-foreground sm:mt-4 sm:text-base">
                  Asked in total for {count(main.n, 'listing', 'listings')} for sale{others.length > 0 ? `, plus ${others.map((o) => whole(o.total, o.currency)).join(' and ')}` : ''}.
                </p>
              </>
            ) : <p className="max-w-prose text-base text-muted-foreground">{d.totals.listings === 0 ? 'Add the first property, or import the book you already have.' : <NoneYet>No listing for sale is active with a price.</NoneYet>}</p>}
          </div>
          <div className="min-w-0 flex-[1_1_min(21rem,100%)] space-y-5">
            {d && (
              <HubOpeningFigures
                aria-label="Listings and leads"
                figures={[
                  { label: 'Listings', value: d.totals.listings, onClick: () => onTab('listings') },
                  { label: 'Active', value: d.totals.active, onClick: () => onTab('listings') },
                  { label: 'Public', value: d.totals.public, onClick: () => onTab('listings') },
                  { label: 'Draft', value: d.totals.draft, onClick: () => onTab('listings') },
                  { label: 'Under Offer', value: d.totals.under_offer, onClick: () => onTab('listings') },
                  { label: 'New Leads', value: d.new_leads, tone: d.new_leads > 0 ? 'attention' : 'default', onClick: () => onTab('leads') },
                ]}
              />
            )}
            {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
          </div>
        </div>

      </div>

      {d && rows && (
        <HubLowerBand showLabel="Show the diary and the full list" hideLabel="Hide the diary and the full list" storageKey="mk-realestate-diary">
          <div className="space-y-10">
            <div className="columns-ruled lg:grid-cols-2 xl:grid-cols-3">
              <div className="space-y-9">
                <HubSection icon={Clock} title={waiting.length > 0 ? 'Waiting for you' : readFailed ? 'This did not load' : 'Nothing is waiting for you'}>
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
                  action={<Button variant="outline" onClick={() => setKind('all')}><RefreshCw className="h-4 w-4" />Show All</Button>} />
              ) : <ListingsTable rows={shown} covers={covers} perPage={8} />}
            </HubSection>
          </div>
        </HubLowerBand>
      )}
    </>
  );
};
