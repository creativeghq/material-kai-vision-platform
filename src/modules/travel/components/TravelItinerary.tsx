import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { BedDouble, CalendarDays, Car, ExternalLink, Loader2, MapPin, Plane, Plus, RefreshCw, TrainFront, Ticket, type LucideIcon } from 'lucide-react';

import { HubEmptyState, HubSegmented } from '@/components/core/hub';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { formatMoney } from '@/modules/finance/services/financeService';
import { formatDate } from '@/utils/datetime';
import { useAuth } from '@/contexts/AuthContext';
import { travelService, type TravelItinerary as Itinerary, type TravelLine, type TravelScope, type TravelTrip } from '../travelService';
import {
  TRAVEL_LINE_STAGE_LABELS, TRAVEL_TRIP_PHASE_LABELS, TRIP_BOOKING_KIND_LABELS, bookingTime,
  type TravelLineStage, type TravelTripPhase, type TripBookingKind,
} from '../travelVocabulary';
import { BookingDialog, type BookingTarget } from './BookingDialog';

const STAGE_TONE: Record<TravelLineStage, 'neutral' | 'info' | 'success' | 'warning' | 'error'> = {
  planned: 'warning', approved_to_book: 'info', booked: 'success', travelled: 'neutral', rejected: 'error',
};
const PHASE_TONE: Record<TravelTripPhase, 'neutral' | 'info' | 'success'> = {
  upcoming: 'info', ongoing: 'success', past: 'neutral', undated: 'neutral',
};
const KIND_ICON: Record<TripBookingKind, LucideIcon> = {
  flight: Plane, hotel: BedDouble, rail: TrainFront, car_rental: Car, other: Ticket,
};

type When = 'ahead' | 'past';

const dateRange = (t: TravelTrip) =>
  !t.trip_start ? null : t.trip_end && t.trip_end !== t.trip_start
    ? `${formatDate(t.trip_start)} – ${formatDate(t.trip_end)}` : formatDate(t.trip_start);

/** The team's or the caller's trips: what is planned, approved to book, booked and travelled, leg by leg. */
export const TravelItinerary: React.FC<{
  workspaceId: string;
  compactLimit?: number;
  ownCardHref?: (cardId: string) => string;
  onPlanTrip?: () => void;
}> = ({ workspaceId, compactLimit, ownCardHref = (id) => `/trip-expenses?card=${id}`, onPlanTrip }) => {
  const { user } = useAuth();
  const [scope, setScope] = useState<TravelScope>('mine');
  const [when, setWhen] = useState<When>('ahead');
  const [data, setData] = useState<Itinerary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [booking, setBooking] = useState<BookingTarget | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try { setData(await travelService.itinerary(workspaceId, scope)); }
    catch (e) { setData(null); setError((e as { message?: string } | null)?.message ?? String(e)); }
    finally { setLoading(false); }
  }, [workspaceId, scope]);

  useEffect(() => { void load(); }, [load]);

  const trips = useMemo(() => {
    const all = data?.trips ?? [];
    const ahead = all.filter((t) => t.phase !== 'past');
    if (compactLimit) return ahead.filter((t) => t.phase !== 'undated' || t.lines.length > 0).slice(0, compactLimit);
    return when === 'ahead' ? ahead : all.filter((t) => t.phase === 'past');
  }, [data, when, compactLimit]);

  const canEdit = (t: TravelTrip) => t.is_mine || !!data?.can_see_team_money;
  const target = (t: TravelTrip, l: TravelLine): BookingTarget => ({
    itemId: l.item_id, workspaceId, ownerId: t.owner_id, commitment: l.commitment, amount: l.amount,
    currency: l.currency, category: l.category, description: l.description, vendor: l.vendor,
    flightSearchId: null, hasReceipt: l.has_receipt, segments: l.segments.length ? l.segments : undefined,
  });

  const cardHref = (t: TravelTrip) => (t.is_mine ? ownCardHref(t.id) : data?.can_see_team_money ? `/finance?tab=trip_cards&card=${t.id}` : null);

  return (
    <Card className="overflow-hidden">
      <CardHeader className="gap-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2.5"><CalendarDays className="h-5 w-5 text-[hsl(var(--accent-text))]" />{compactLimit ? 'Upcoming Trips' : 'Trips'}</CardTitle>
            <CardDescription>
              {scope === 'team'
                ? 'Everyone\'s trips in this workspace, with what is booked and who travels.'
                : 'Your trips and the ones you travel on: what is awaiting approval, approved to book, booked and travelled.'}
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {data?.can_view_team && (
              <HubSegmented aria-label="Whose trips" value={scope} onChange={setScope}
                options={[{ value: 'mine', label: 'Mine' }, { value: 'team', label: 'Team' }] as const} />
            )}
            {compactLimit ? (
              <Button asChild size="sm" variant="ghost" className="h-7"><Link to="/travel">All trips</Link></Button>
            ) : (
              <HubSegmented aria-label="When" value={when} onChange={setWhen}
                options={[{ value: 'ahead', label: 'Upcoming' }, { value: 'past', label: 'Past' }] as const} />
            )}
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {loading ? (
          <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : error ? (
          <HubEmptyState variant="error" icon={Plane} title="Trips could not be loaded" description={error}
            action={<Button size="sm" variant="outline" onClick={() => void load()}><RefreshCw className="h-4 w-4" />Try again</Button>} />
        ) : trips.length === 0 ? (
          <HubEmptyState
            icon={Plane}
            title={when === 'past' && !compactLimit ? 'No past trips' : 'No upcoming trips'}
            description="Plan a trip by finding a fare and adding it to a trip card. Finance approves it, then you book it and record the booking here."
            action={onPlanTrip ? <Button size="sm" onClick={onPlanTrip}><Plane className="h-4 w-4" />Plan a trip</Button> : undefined}
          />
        ) : trips.map((t) => {
          const href = cardHref(t);
          return (
            <section key={t.id} className="rounded-sm border border-hairline">
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-hairline bg-surface-sunken px-3 py-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{t.title}</span>
                    <Badge variant={PHASE_TONE[t.phase]}>{TRAVEL_TRIP_PHASE_LABELS[t.phase]}</Badge>
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
                    {dateRange(t) && <span>{dateRange(t)}</span>}
                    {t.destination && <span className="inline-flex items-center gap-1"><MapPin className="h-3 w-3" />{t.destination}</span>}
                    {!t.is_mine && t.owner_name && <span>Card of {t.owner_name}</span>}
                  </div>
                </div>
                {href && (
                  <Button asChild size="sm" variant="ghost" className="h-7">
                    <Link to={href}><ExternalLink className="h-4 w-4" />Open card</Link>
                  </Button>
                )}
              </div>
              {t.lines.length === 0 ? (
                <p className="px-3 py-3 text-xs text-muted-foreground">No flights or stays on this trip yet.</p>
              ) : (
                <ul className="divide-y divide-hairline">
                  {t.lines.map((l) => (
                    <li key={l.item_id} className="space-y-2 px-3 py-2.5">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-sm">
                            <span className="truncate">{l.description || l.vendor || 'Travel'}</span>
                            <Badge variant={STAGE_TONE[l.stage]}>{TRAVEL_LINE_STAGE_LABELS[l.stage]}</Badge>
                            {l.missing_details && <Badge variant="warning">No Booking Details</Badge>}
                          </div>
                          {l.amount != null && (
                            <div className="text-xs tabular-nums text-muted-foreground">
                              {l.commitment === 'planned' ? 'Estimate ' : ''}{formatMoney(l.amount, l.currency)}
                              {l.commitment === 'actual' && l.estimated_amount != null && l.estimated_amount !== l.amount && <> · est. {formatMoney(l.estimated_amount, l.currency)}</>}
                            </div>
                          )}
                        </div>
                        {canEdit(t) && l.stage !== 'rejected' && (l.stage !== 'planned') && (
                          l.stage === 'approved_to_book' ? (
                            t.is_mine && <Button size="sm" variant="outline" onClick={() => setBooking(target(t, l))}><Plus className="h-4 w-4" />Record booking</Button>
                          ) : (
                            <Button size="sm" variant="ghost" className="h-7" onClick={() => setBooking(target(t, l))}>
                              {l.missing_details ? 'Add booking details' : 'Edit details'}
                            </Button>
                          )
                        )}
                      </div>
                      {l.segments.length > 0 && (
                        <div className="table-scroll">
                          <table className="w-full text-xs">
                            <thead className="text-muted-foreground">
                              <tr className="text-left">
                                <th className="py-1 pr-3 font-semibold">What</th>
                                <th className="py-1 pr-3 font-semibold">Route</th>
                                <th className="py-1 pr-3 font-semibold">Departs</th>
                                <th className="py-1 pr-3 font-semibold">Arrives</th>
                                <th className="py-1 pr-3 font-semibold">Reference</th>
                                <th className="py-1 pr-3 font-semibold">Travellers</th>
                              </tr>
                            </thead>
                            <tbody>
                              {l.segments.map((s) => {
                                const Icon = KIND_ICON[s.kind] ?? Ticket;
                                return (
                                  <tr key={s.id} className="border-t border-hairline align-top">
                                    <td className="py-1.5 pr-3">
                                      <span className="inline-flex items-center gap-1.5">
                                        <Icon className="h-3.5 w-3.5 text-muted-foreground" />
                                        {[s.provider, s.service_number].filter(Boolean).join(' ') || TRIP_BOOKING_KIND_LABELS[s.kind]}
                                      </span>
                                    </td>
                                    <td className="py-1.5 pr-3">{s.kind === 'hotel' ? (s.destination ?? '—') : [s.origin, s.destination].some(Boolean) ? `${s.origin ?? '?'} → ${s.destination ?? '?'}` : '—'}</td>
                                    <td className="py-1.5 pr-3 tabular-nums">{bookingTime(s.departs_local)}</td>
                                    <td className="py-1.5 pr-3 tabular-nums">{bookingTime(s.arrives_local)}</td>
                                    <td className="py-1.5 pr-3">
                                      {s.booking_reference ?? '—'}
                                      {s.seat && <span className="text-muted-foreground"> · seat {s.seat}</span>}
                                    </td>
                                    <td className="py-1.5 pr-3">{(s.travellers ?? []).map((p) => (p.user_id === user?.id ? 'You' : p.name)).join(', ') || '—'}</td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}
        {!loading && !error && trips.length > 0 && (
          <p className="text-sm text-muted-foreground">Times are local at each place, as printed on the ticket.</p>
        )}
      </CardContent>
      <BookingDialog target={booking} onOpenChange={(o) => { if (!o) setBooking(null); }} onSaved={() => void load()} />
    </Card>
  );
};
