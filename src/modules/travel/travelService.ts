import { supabase } from '@/integrations/supabase/client';
import { edgeErrorMessage } from '@/utils/edgeError';
import { todayLocalISO } from '@/utils/datetime';
import type {
  FlightCabin, FlightSearchMode, FlightTripType, TravelLineStage, TravelTripPhase, TripBookingKind,
} from './travelVocabulary';

export interface FlightOffer {
  airline: string | null;
  flight_number: string | null;
  departure_time: string | null;
  arrival_time: string | null;
  duration_minutes: number | null;
  stops: number | null;
  price: number | null;
  currency: string | null;
  price_raw?: string | null;
}

export interface FlightSearch {
  id: string;
  status: 'pending' | 'ok' | 'failed';
  origin: string;
  destination: string;
  departure_date: string;
  return_date: string | null;
  trip_type: FlightTripType;
  adults: number;
  cabin: FlightCabin;
  key_source: 'root' | 'operator' | 'byok';
  offers: FlightOffer[];
  offer_count: number;
  error: string | null;
  created_at: string;
}

export interface FlightQuota {
  mode: FlightSearchMode;
  used: number | null;
  allowance: number | null;
  remaining: number | null;
  reason: string;
  /** False when neither the workspace nor the platform has a provider key, so no search can run. */
  available?: boolean;
}

export interface FlightSearchInput {
  origin: string;
  destination: string;
  departure: string;
  return?: string;
  adults: number;
  cabin: FlightCabin;
}

export interface BookingTraveller { user_id: string; name: string }

export interface BookingSegment {
  id?: string;
  kind: TripBookingKind;
  provider: string | null;
  service_number: string | null;
  origin: string | null;
  destination: string | null;
  departs_local: string | null;
  arrives_local: string | null;
  booking_reference: string | null;
  ticket_number: string | null;
  seat: string | null;
  cabin: FlightCabin | null;
  notes: string | null;
  travellers?: BookingTraveller[];
}

export interface TravelLine {
  item_id: string;
  category: string;
  description: string | null;
  vendor: string | null;
  expense_date: string;
  commitment: 'planned' | 'actual';
  approval_status: 'pending' | 'approved' | 'rejected';
  /** NULL when the viewer may not see this card's money (a sales manager on a teammate's trip). */
  amount: number | null;
  estimated_amount: number | null;
  currency: string;
  has_receipt: boolean;
  stage: TravelLineStage;
  /** Booked and paid, but nobody recorded what was booked. */
  missing_details: boolean;
  segments: BookingSegment[];
}

export interface TravelTrip {
  id: string;
  title: string;
  destination: string | null;
  purpose: string | null;
  trip_start: string | null;
  trip_end: string | null;
  status: string;
  currency: string;
  owner_id: string;
  owner_name: string | null;
  is_mine: boolean;
  phase: TravelTripPhase;
  lines: TravelLine[];
}

export interface TravelItinerary {
  trips: TravelTrip[];
  can_view_team: boolean;
  can_see_team_money: boolean;
}

export type TravelScope = 'mine' | 'team';

export class FlightSearchRefused extends Error {
  constructor(message: string, readonly code: string | null, readonly quota: FlightQuota | null) { super(message); }
}

async function call<T>(body: Record<string, unknown>, fallback: string): Promise<{ status: 'ok' | 'collecting'; data: T }> {
  const today = todayLocalISO();
  const { data, error } = await supabase.functions.invoke('flight-search', { body: { ...body, today, local_month: today.slice(0, 7) } });
  if (error) {
    const ctx = (error as { context?: Response }).context;
    const payload = ctx ? await ctx.clone().json().catch(() => null) : null;
    if (payload?.code === 'quota_exhausted' || payload?.code === 'rate_limited') throw new FlightSearchRefused(payload.error, payload.code, payload.quota ?? null);
    throw new Error(await edgeErrorMessage(error, fallback));
  }
  if (data?.success === false) throw new FlightSearchRefused(String(data.error ?? fallback), data.code ?? null, data.quota ?? null);
  return { status: data?.data?.still_collecting ? 'collecting' : 'ok', data: data.data as T };
}

export const travelService = {
  async quota(workspaceId: string): Promise<FlightQuota> {
    return (await call<FlightQuota>({ action: 'quota', workspace_id: workspaceId }, 'Could not read the search allowance')).data;
  },
  async search(workspaceId: string, input: FlightSearchInput) {
    const r = await call<{ cached: boolean; search: FlightSearch }>({
      action: 'search', workspace_id: workspaceId, ...input, return: input.return ?? '',
    }, 'Flight search failed');
    return { collecting: r.status === 'collecting', cached: r.data.cached, search: r.data.search };
  },
  async saveKey(workspaceId: string, apiKey: string): Promise<void> {
    await call({ action: 'credentials', workspace_id: workspaceId, api_key: apiKey }, 'Could not save the key');
  },
  async disconnect(workspaceId: string): Promise<void> {
    await call({ action: 'credentials', workspace_id: workspaceId, disconnect: true }, 'Could not disconnect');
  },
  async itinerary(workspaceId: string, scope: TravelScope = 'mine'): Promise<TravelItinerary> {
    const { data, error } = await supabase.rpc('get_travel_itinerary' as never, {
      p_workspace_id: workspaceId, p_scope: scope, p_today: todayLocalISO(),
    } as never);
    if (error) throw error;
    const d = (data ?? {}) as Partial<TravelItinerary>;
    return { trips: d.trips ?? [], can_view_team: !!d.can_view_team, can_see_team_money: !!d.can_see_team_money };
  },
  async recordBooking(input: {
    itemId: string; amount: number | null; segments: BookingSegment[]; travellerIds: string[];
  }): Promise<{ report_status: string; amount: number; currency: string }> {
    const segments = input.segments.map((s) => ({
      kind: s.kind, provider: s.provider, service_number: s.service_number, origin: s.origin, destination: s.destination,
      departs_local: s.departs_local, arrives_local: s.arrives_local, booking_reference: s.booking_reference,
      ticket_number: s.ticket_number, seat: s.seat, cabin: s.cabin, notes: s.notes,
    }));
    const { data, error } = await supabase.rpc('trip_record_booking' as never, {
      p_item_id: input.itemId, p_amount: input.amount, p_segments: segments,
      p_traveller_ids: input.travellerIds.length ? input.travellerIds : null,
    } as never);
    if (error) throw error;
    return data as { report_status: string; amount: number; currency: string };
  },
  async bookingsForItem(itemId: string): Promise<BookingSegment[]> {
    const { data, error } = await supabase.from('trip_bookings' as never)
      .select('id, kind, provider, service_number, origin, destination, departs_local, arrives_local, booking_reference, ticket_number, seat, cabin, notes, trip_booking_travellers(user_id)')
      .eq('item_id', itemId).order('sort_order', { ascending: true });
    if (error) throw error;
    return ((data ?? []) as Array<BookingSegment & { trip_booking_travellers: Array<{ user_id: string }> }>).map(({ trip_booking_travellers, ...s }) => ({
      ...s, travellers: (trip_booking_travellers ?? []).map((t) => ({ user_id: t.user_id, name: '' })),
    }));
  },
  async flightSearchSummary(searchId: string): Promise<{ origin: string; destination: string; departure_date: string; return_date: string | null; cabin: FlightCabin } | null> {
    const { data, error } = await supabase.from('flight_searches' as never)
      .select('origin, destination, departure_date, return_date, cabin').eq('id', searchId).maybeSingle();
    if (error) throw error;
    return (data as { origin: string; destination: string; departure_date: string; return_date: string | null; cabin: FlightCabin } | null) ?? null;
  },
  async members(workspaceId: string): Promise<BookingTraveller[]> {
    const { data, error } = await supabase.rpc('travel_member_directory' as never, { p_workspace_id: workspaceId } as never);
    if (error) throw error;
    return ((data ?? []) as Array<{ user_id: string; name: string }>).map((m) => ({ user_id: m.user_id, name: m.name }));
  },
  async credential(workspaceId: string): Promise<{ key_hint: string | null; enabled: boolean; verified_at: string | null } | null> {
    const { data, error } = await supabase.from('workspace_travel_credentials' as never)
      .select('key_hint, enabled, verified_at').eq('workspace_id', workspaceId).maybeSingle();
    if (error) throw error;
    return (data as { key_hint: string | null; enabled: boolean; verified_at: string | null } | null) ?? null;
  },
};
