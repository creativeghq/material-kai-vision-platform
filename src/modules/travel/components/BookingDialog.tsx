import React, { useEffect, useState } from 'react';
import { Loader2, Plus, Trash2, X } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Checkbox } from '@/components/core/ui/checkbox';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/core/ui/dialog';
import { FormField, FormGrid, FormSection } from '@/components/core/ui/form-layout';
import { Input } from '@/components/core/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Textarea } from '@/components/core/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { formatMoney } from '@/modules/finance/services/financeService';
import { tripExpenseService } from '@/modules/finance/services/tripExpenseService';
import { RECEIPT_ACCEPT } from '@/services/receiptScanService';
import { parseDecimal } from '@/utils/decimal';
import { travelService, type BookingSegment, type BookingTraveller } from '../travelService';
import {
  FLIGHT_CABINS, FLIGHT_CABIN_LABELS, TRIP_BOOKING_KINDS, TRIP_BOOKING_KIND_LABELS,
  type FlightCabin, type TripBookingKind,
} from '../travelVocabulary';
import { getErrorMessage } from '@/utils/errorText';

export interface BookingTarget {
  itemId: string;
  workspaceId: string;
  ownerId: string;
  commitment: 'planned' | 'actual';
  amount: number | null;
  currency: string;
  category: string;
  description: string | null;
  vendor: string | null;
  flightSearchId: string | null;
  hasReceipt: boolean;
  segments?: BookingSegment[];
}

const NO_CABIN = '__none__';

const blankSegment = (kind: TripBookingKind, vendor: string | null): BookingSegment => ({
  kind, provider: vendor, service_number: null, origin: null, destination: null,
  departs_local: null, arrives_local: null, booking_reference: null, ticket_number: null,
  seat: null, cabin: null, notes: null,
});

const kindFor = (category: string): TripBookingKind =>
  category === 'hotel' ? 'hotel' : category === 'flight' ? 'flight' : 'other';

const toInput = (v: string | null) => (v ? v.slice(0, 16) : '');

export const BookingDialog: React.FC<{
  target: BookingTarget | null;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}> = ({ target, onOpenChange, onSaved }) => {
  const { toast } = useToast();
  const [amount, setAmount] = useState('');
  const [segments, setSegments] = useState<BookingSegment[]>([]);
  const [members, setMembers] = useState<BookingTraveller[]>([]);
  const [travellers, setTravellers] = useState<Set<string>>(new Set());
  const [ticket, setTicket] = useState<File | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!target) return;
    let cancelled = false;
    setTicket(null);
    setAmount(target.commitment === 'planned' && target.amount != null ? String(target.amount) : '');
    setLoading(true);
    (async () => {
      const [people, existing, search] = await Promise.all([
        travelService.members(target.workspaceId).catch(() => [] as BookingTraveller[]),
        target.segments ? Promise.resolve(target.segments) : travelService.bookingsForItem(target.itemId).catch(() => [] as BookingSegment[]),
        target.flightSearchId && !target.segments?.length ? travelService.flightSearchSummary(target.flightSearchId).catch(() => null) : Promise.resolve(null),
      ]);
      if (cancelled) return;
      setMembers(people);
      if (existing.length) {
        setSegments(existing.map((s) => ({ ...s, departs_local: toInput(s.departs_local), arrives_local: toInput(s.arrives_local) })));
        const named = new Set(existing.flatMap((s) => (s.travellers ?? []).map((t) => t.user_id)));
        setTravellers(named.size ? named : new Set([target.ownerId]));
      } else if (search) {
        const out: BookingSegment = {
          ...blankSegment('flight', target.vendor), origin: search.origin, destination: search.destination,
          departs_local: `${search.departure_date}T00:00`, cabin: search.cabin,
        };
        setSegments(search.return_date
          ? [out, { ...out, origin: search.destination, destination: search.origin, departs_local: `${search.return_date}T00:00` }]
          : [out]);
        setTravellers(new Set([target.ownerId]));
      } else {
        setSegments([blankSegment(kindFor(target.category), target.vendor)]);
        setTravellers(new Set([target.ownerId]));
      }
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [target]);

  if (!target) return null;
  const planned = target.commitment === 'planned';

  const patch = (i: number, p: Partial<BookingSegment>) =>
    setSegments((list) => list.map((s, idx) => (idx === i ? { ...s, ...p } : s)));

  const save = async () => {
    const paid = planned ? parseDecimal(amount) : null;
    if (planned && !(paid != null && paid > 0)) {
      toast({ title: 'Enter the price you paid', variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      const res = await travelService.recordBooking({
        itemId: target.itemId, amount: paid, segments, travellerIds: [...travellers],
      });
      let ticketNote = '';
      if (ticket && !target.hasReceipt) {
        try { await tripExpenseService.uploadReceipt(target.itemId, ticket); }
        catch (e) { ticketNote = ` The ticket could not be attached (${getErrorMessage(e)}); attach it on the card.`; }
      }
      toast({
        title: planned ? 'Booking recorded' : 'Booking details saved',
        description: planned
          ? `${formatMoney(Number(res.amount), res.currency)} is now a booked cost; finance checks the price you paid before it is reimbursed.${ticketNote}`
          : `Saved.${ticketNote}`,
      });
      onSaved();
      onOpenChange(false);
    } catch (e) {
      toast({ title: 'Could not save the booking', description: (e as { message?: string } | null)?.message ?? String(e), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={!!target} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{planned ? 'Record the booking' : 'Booking details'}</DialogTitle>
          <DialogDescription>
            {target.description || target.vendor || 'Travel'}
            {planned && target.amount != null && <> · approved estimate {formatMoney(target.amount, target.currency)}</>}
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : (
          <div className="space-y-6">
            {planned && (
              <FormSection title="Price Paid" description="What the booking actually cost. A price above the estimate is shown to finance next to it.">
                <FormGrid>
                  <FormField label={`Amount (${target.currency})`}>
                    <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
                  </FormField>
                </FormGrid>
              </FormSection>
            )}

            <FormSection
              title="What Was Booked"
              description="One row per flight, train, stay or rental. Times are local at that place, as printed on the ticket."
              action={(
                <Button size="sm" variant="outline" onClick={() => setSegments((l) => [...l, blankSegment(l[0]?.kind ?? kindFor(target.category), target.vendor)])} disabled={segments.length >= 12}>
                  <Plus className="h-4 w-4" />Add leg
                </Button>
              )}
            >
              <div className="space-y-4">
                {segments.map((s, i) => {
                  const flight = s.kind === 'flight';
                  const stay = s.kind === 'hotel';
                  return (
                    <div key={i} className="space-y-3 rounded-sm border border-hairline p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-muted-foreground">Leg {i + 1}</span>
                        <Button size="sm" variant="ghost" className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive" title="Remove leg"
                          onClick={() => setSegments((l) => l.filter((_, idx) => idx !== i))}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                      <FormGrid cols={3}>
                        <FormField label="Type">
                          <Select value={s.kind} onValueChange={(v) => patch(i, { kind: v as TripBookingKind })}>
                            <SelectTrigger><SelectValue /></SelectTrigger>
                            <SelectContent>
                              {TRIP_BOOKING_KINDS.map((k) => <SelectItem key={k} value={k}>{TRIP_BOOKING_KIND_LABELS[k]}</SelectItem>)}
                            </SelectContent>
                          </Select>
                        </FormField>
                        <FormField label={flight ? 'Airline' : stay ? 'Hotel' : 'Provider'} optional>
                          <Input value={s.provider ?? ''} maxLength={120} onChange={(e) => patch(i, { provider: e.target.value || null })} />
                        </FormField>
                        {!stay && (
                          <FormField label={flight ? 'Flight Number' : 'Service Number'} optional>
                            <Input value={s.service_number ?? ''} maxLength={40} placeholder={flight ? 'A3 650' : undefined} onChange={(e) => patch(i, { service_number: e.target.value || null })} />
                          </FormField>
                        )}
                        {stay ? (
                          <FormField label="Address or City" optional>
                            <Input value={s.destination ?? ''} maxLength={120} onChange={(e) => patch(i, { destination: e.target.value || null })} />
                          </FormField>
                        ) : (
                          <>
                            <FormField label={flight ? 'From (Airport Code)' : 'From'} optional>
                              <Input value={s.origin ?? ''} maxLength={flight ? 3 : 120} placeholder={flight ? 'ATH' : undefined} onChange={(e) => patch(i, { origin: e.target.value || null })} />
                            </FormField>
                            <FormField label={flight ? 'To (Airport Code)' : 'To'} optional>
                              <Input value={s.destination ?? ''} maxLength={flight ? 3 : 120} placeholder={flight ? 'FCO' : undefined} onChange={(e) => patch(i, { destination: e.target.value || null })} />
                            </FormField>
                          </>
                        )}
                        <FormField label={stay ? 'Check In' : 'Departs'} optional>
                          <Input type="datetime-local" value={s.departs_local ?? ''} onChange={(e) => patch(i, { departs_local: e.target.value || null })} />
                        </FormField>
                        <FormField label={stay ? 'Check Out' : 'Arrives'} optional>
                          <Input type="datetime-local" min={s.departs_local ?? undefined} value={s.arrives_local ?? ''} onChange={(e) => patch(i, { arrives_local: e.target.value || null })} />
                        </FormField>
                        <FormField label={stay ? 'Confirmation Number' : 'Booking Reference'} optional>
                          <Input value={s.booking_reference ?? ''} maxLength={60} onChange={(e) => patch(i, { booking_reference: e.target.value || null })} />
                        </FormField>
                        {flight && (
                          <>
                            <FormField label="Ticket Number" optional>
                              <Input value={s.ticket_number ?? ''} maxLength={60} onChange={(e) => patch(i, { ticket_number: e.target.value || null })} />
                            </FormField>
                            <FormField label="Seat" optional>
                              <Input value={s.seat ?? ''} maxLength={20} onChange={(e) => patch(i, { seat: e.target.value || null })} />
                            </FormField>
                            <FormField label="Cabin" optional>
                              <Select value={s.cabin ?? NO_CABIN} onValueChange={(v) => patch(i, { cabin: v === NO_CABIN ? null : v as FlightCabin })}>
                                <SelectTrigger><SelectValue /></SelectTrigger>
                                <SelectContent>
                                  <SelectItem value={NO_CABIN}>—</SelectItem>
                                  {FLIGHT_CABINS.map((c) => <SelectItem key={c} value={c}>{FLIGHT_CABIN_LABELS[c]}</SelectItem>)}
                                </SelectContent>
                              </Select>
                            </FormField>
                          </>
                        )}
                      </FormGrid>
                      <FormField label="Notes" optional>
                        <Textarea rows={2} maxLength={1000} value={s.notes ?? ''} onChange={(e) => patch(i, { notes: e.target.value || null })} />
                      </FormField>
                    </div>
                  );
                })}
                {segments.length === 0 && (
                  <p className="text-xs text-muted-foreground">No legs. Saving clears the booking details; the cost stays on the card.</p>
                )}
              </div>
            </FormSection>

            <FormSection title="Travellers" description="Everyone named sees this booking in their own Travel list.">
              <div className="grid gap-2 sm:grid-cols-2">
                {members.map((m) => (
                  <label key={m.user_id} className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={travellers.has(m.user_id)}
                      onCheckedChange={(on) => setTravellers((prev) => {
                        const next = new Set(prev);
                        if (on) next.add(m.user_id); else next.delete(m.user_id);
                        return next;
                      })}
                    />
                    {m.name}
                  </label>
                ))}
              </div>
            </FormSection>

            {!target.hasReceipt && (
              <FormSection title="Ticket or Confirmation" description="Attached to the line as its receipt.">
                <FormField label="File" optional>
                  <Input type="file" accept={RECEIPT_ACCEPT} onChange={(e) => setTicket(e.target.files?.[0] ?? null)} />
                </FormField>
              </FormSection>
            )}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}><X className="h-4 w-4" />Cancel</Button>
          <Button onClick={() => void save()} disabled={saving || loading || travellers.size === 0}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {planned ? 'Record booking' : 'Save details'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
