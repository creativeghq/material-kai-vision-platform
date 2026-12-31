import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Home, ArrowLeft, Banknote, CalendarClock, ClipboardCheck, Gavel, MessageSquareText, TrendingUp, Wrench } from 'lucide-react';
import { PageHeader } from '@/components/shared/PageHeader';
import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import { HubCellEmpty, HubEmptyState, HubFigures, HubLead, HubListRow, HubSection } from '@/components/core/hub';
import { optionsFromRows, type FilterGroupDef } from '@/components/core/filters';
import { LoadState, PropertyList } from '@/modules/real-estate/components/PropertyList';
import { getErrorMessage } from '@/core/errors/utils';
import { formatDate } from '@/utils/datetime';
import { formatMoney } from '@/utils/decimal';
import { displayValue } from '@/utils/labelCase';
import { rentStatusLabel } from '@/modules/real-estate/services/realEstateService';
import {
  ownerPropertiesService, type OwnerProperty, type OwnerPropertyDetail,
} from '@/services/ownerPropertiesService';

const STATUS_TONE: Record<string, 'success' | 'info' | 'warning' | 'neutral'> = {
  active: 'info', under_offer: 'warning', rented: 'success', sold: 'success',
};

const ON_MARKET = new Set(['active', 'under_offer']);
const VIEWINGS_SHOWN = 20;
const nameOf = (p: OwnerProperty) => p.title || p.address || 'Your property';
const placeOf = (p: OwnerProperty) => [p.address, p.town].filter(Boolean).join(', ');
const StatusBadge: React.FC<{ status: string }> = ({ status }) => <Badge variant={STATUS_TONE[status] ?? 'neutral'}>{displayValue(status)}</Badge>;

const Management: React.FC<{ m: NonNullable<OwnerPropertyDetail['management']> }> = ({ m }) => {
  const money = (n: number) => formatMoney(n, m.rent.currency, { decimals: 0 });
  return (
    <>
      <HubSection icon={Banknote} title="Let & Rent">
        <HubFigures figures={[
          { label: 'Rent Received', value: money(m.rent.received), help: "Rent paid against the current tenancy's last 24 rent charges." },
          { label: 'Outstanding', value: money(m.rent.outstanding), tone: m.rent.outstanding > 0 ? 'attention' : 'default', help: "Rent that has fallen due and is not paid, on the current tenancy's last 24 rent charges." },
          { label: 'Rent', value: money(m.tenancy.rent_amount), note: m.tenancy.rent_frequency ? displayValue(m.tenancy.rent_frequency) : undefined, help: 'The rent agreed in the current tenancy and how often it is due.' },
          { label: 'Tenancy Ends', value: m.tenancy.end_date ? formatDate(m.tenancy.end_date) : '—', help: 'The end date written in the current tenancy agreement. A dash means no end date is set.' },
        ]} />
        {m.charges.length > 0 && (
          <div className="table-scroll mt-6">
            <table className="w-full min-w-[520px] text-base">
              <thead><tr>
                <th className="px-4 py-3 text-left">Due</th><th className="px-4 py-3 text-left">Status</th>
                <th className="px-4 py-3 text-right">Amount</th><th className="px-4 py-3 text-right">Outstanding</th>
              </tr></thead>
              <tbody>
                {m.charges.map((c) => (
                  <tr key={c.id} className="border-t border-hairline">
                    <td className="whitespace-nowrap px-4 py-3">{formatDate(c.due_date)}</td>
                    <td className="px-4 py-3">{displayValue(rentStatusLabel(c))}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{formatMoney(c.amount, c.currency, { decimals: 0 })}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{formatMoney(c.outstanding, c.currency, { decimals: 0 })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </HubSection>

      <div className="columns-ruled lg:grid-cols-2">
        <HubSection icon={Wrench} title="Work Done">
          {m.maintenance.length === 0 ? (
            <HubEmptyState title="No work reported" description="Nothing has needed attention on this property." />
          ) : (
            <>
              {m.maintenance.map((j) => (
                <HubListRow key={j.id} icon={Wrench} title={j.title}
                  detail={[j.reported_at && `Reported ${formatDate(j.reported_at)}`, j.resolved_at && `Done ${formatDate(j.resolved_at)}`].filter(Boolean).join(' · ')}
                  end={<Badge variant={j.resolved_at ? 'success' : 'warning'}>{displayValue(j.status)}</Badge>} />
              ))}
              <p className="pt-3 text-sm text-muted-foreground">Anything chargeable reaches you as a quote or on your statement.</p>
            </>
          )}
        </HubSection>
        {m.inspections.length > 0 && (
          <HubSection icon={ClipboardCheck} title="Inspections">
            {m.inspections.map((i) => (
              <HubListRow key={i.id} icon={ClipboardCheck} title={i.scheduled_for ? formatDate(i.scheduled_for) : 'No date set'}
                end={i.completed_at ? `Completed${i.condition_rating ? `, ${displayValue(i.condition_rating).toLowerCase()}` : ''}` : 'Scheduled'} />
            ))}
          </HubSection>
        )}
      </div>
    </>
  );
};

const Detail: React.FC<{ propertyId: string; onBack?: () => void }> = ({ propertyId, onBack }) => {
  const [d, setD] = useState<OwnerPropertyDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setD(null);
    setError(null);
    ownerPropertiesService.get(propertyId)
      .then((r) => { if (!cancelled) setD(r); })
      .catch((e) => { if (!cancelled) setError(getErrorMessage(e)); });
    return () => { cancelled = true; };
  }, [propertyId, attempt]);

  const back = onBack && (
    <Button variant="ghost" size="sm" onClick={onBack}><ArrowLeft className="h-4 w-4" />All my properties</Button>
  );
  if (error || !d) return <>{back}<LoadState error={error} title="This property could not be opened" unknown="How it is doing is unknown." onRetry={() => setAttempt((n) => n + 1)} /></>;

  const p = d.property;
  const days = d.performance?.days_on_market;
  const feedback = d.viewings.filter((v) => v.feedback);

  return (
    <div className="space-y-9">
      <div className="space-y-5">
        {back}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <h2 className="text-[length:var(--text-section-title)] font-medium tracking-tight">{nameOf(p)}</h2>
          {p.listing_status && <StatusBadge status={p.listing_status} />}
          {placeOf(p) && <p className="w-full text-base text-muted-foreground">{placeOf(p)}</p>}
        </div>
        <HubLead
          lead={{ label: 'Asking Price', value: p.price == null ? '—' : formatMoney(p.price, p.currency ?? 'EUR', { decimals: 0, maxDecimals: 0 }), help: 'The price the property is currently listed at.' }}
          figures={[
            { label: 'Viewings', value: d.viewings.length >= VIEWINGS_SHOWN ? `${VIEWINGS_SHOWN}+` : d.viewings.length, help: 'Viewings your agent has booked and shared with you, up to the latest 20, whatever their outcome.' },
            { label: 'Enquiries', value: d.enquiries, help: 'Every enquiry received about this property since it was listed.' },
            { label: 'Days on Market', value: days ?? '—', help: 'Days since the listing went public, or since it was created if it has not been published yet.' },
            { label: 'Offers', value: d.offers.total, note: d.offers.total > 0 ? `${d.offers.live} still live` : undefined },
          ]}
        />
      </div>

      {d.offers.total > 0 && (
        <HubSection icon={Gavel} title="Offers">
          <HubFigures figures={[
            { label: 'Offers Received', value: d.offers.total },
            { label: 'Still Live', value: d.offers.live },
            { label: 'Highest', value: formatMoney(d.offers.highest, d.offers.currency, { decimals: 0 }) },
            ...(d.offers.leading_status ? [{ label: 'Status', value: displayValue(d.offers.leading_status) }] : []),
          ]} />
          <p className="pt-4 text-sm text-muted-foreground">Your agent will talk you through who is behind each offer.</p>
        </HubSection>
      )}

      {(feedback.length > 0 || d.price_history.length > 0) && (
        <div className="columns-ruled lg:grid-cols-2">
          {feedback.length > 0 && (
            <HubSection icon={MessageSquareText} title="What viewers said">
              {feedback.map((v) => (
                <div key={v.scheduled_at} className="border-b border-hairline py-3">
                  <p className="text-base">{v.feedback}</p>
                  <p className="mt-1 text-sm text-muted-foreground">{formatDate(v.scheduled_at)}</p>
                </div>
              ))}
            </HubSection>
          )}
          {d.price_history.length > 0 && (
            <HubSection icon={TrendingUp} title="Price History">
              {d.price_history.map((h) => (
                <HubListRow key={h.changed_at} icon={CalendarClock} title={<span className="tabular-nums">{formatMoney(h.price, h.currency, { decimals: 0 })}</span>} end={formatDate(h.changed_at)} />
              ))}
            </HubSection>
          )}
        </div>
      )}

      {d.management && <Management m={d.management} />}
    </div>
  );
};

const filtersFor = (rows: OwnerProperty[]): FilterGroupDef[] => [{
  key: 'general', label: 'General',
  fields: [
    { key: 'q', type: 'text', label: 'Search', placeholder: 'Search properties…', accessor: (r: OwnerProperty) => [r.title, r.address, r.town] },
    { key: 'status', type: 'multi', label: 'Status', accessor: (r: OwnerProperty) => r.listing_status, options: optionsFromRows(rows, (r) => r.listing_status, displayValue) },
    { key: 'transaction', type: 'multi', label: 'Transaction', accessor: (r: OwnerProperty) => r.transaction_type, options: optionsFromRows(rows, (r) => r.transaction_type, displayValue) },
  ],
}];

const MyPropertiesPage: React.FC = () => {
  const [rows, setRows] = useState<OwnerProperty[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const groups = useMemo(() => filtersFor(rows ?? []), [rows]);

  const load = useCallback(async () => {
    setError(null);
    try {
      const r = await ownerPropertiesService.list();
      setRows(r.properties);
      if (r.properties.length === 1) setSelected(r.properties[0].id);
    } catch (err) { setError(getErrorMessage(err)); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const at = (status: string) => (rows ?? []).filter((r) => r.listing_status === status).length;

  return (
    <div>
      <PageHeader icon={Home} title="My Properties" subtitle="How your property is doing, and what has been happening on it" />
      <div className="px-4 py-6 sm:px-6">
        {error || rows === null ? (
          <LoadState error={error} title="Your properties could not be loaded" unknown="How they are doing is unknown." onRetry={() => void load()} />
        ) : rows.length === 0 ? (
          <HubEmptyState
            title="No properties yet"
            description="When an agent gives you access to a property of yours, it appears here."
          />
        ) : selected ? (
          <Detail propertyId={selected} onBack={rows.length > 1 ? () => setSelected(null) : undefined} />
        ) : (
          <div className="space-y-6">
            <HubLead
              lead={{ label: 'Your Properties', value: String(rows.length) }}
              figures={[
                { label: 'On the Market', value: rows.filter((r) => ON_MARKET.has(r.listing_status ?? '')).length },
                { label: 'Under Offer', value: at('under_offer') },
                { label: 'Rented', value: at('rented') },
                { label: 'Sold', value: at('sold') },
              ]}
            />
            <PropertyList<OwnerProperty>
              rows={rows} groups={groups} noun="properties" rowId={(r) => r.id} onRowClick={(r) => setSelected(r.id)}
              columns={[
                { id: 'name', header: 'Property', cell: (r) => (
                  <button type="button" className="text-left font-semibold text-[hsl(var(--cell-link))] hover:underline" onClick={(e) => { e.stopPropagation(); setSelected(r.id); }}>{nameOf(r)}</button>
                ) },
                { id: 'place', header: 'Address', cell: (r) => placeOf(r) || <HubCellEmpty /> },
                { id: 'transaction', header: 'For', cell: (r) => (r.transaction_type ? displayValue(r.transaction_type) : <HubCellEmpty />) },
                { id: 'status', header: 'Status', cell: (r) => (r.listing_status ? <StatusBadge status={r.listing_status} /> : <HubCellEmpty />) },
                { id: 'price', header: 'Price', align: 'right', cell: (r) => (r.price == null ? <HubCellEmpty /> : formatMoney(r.price, r.currency ?? 'EUR', { decimals: 0 })) },
              ]}
            />
          </div>
        )}
      </div>
    </div>
  );
};

export default MyPropertiesPage;
