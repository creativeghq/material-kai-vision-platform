/** Travel tools — find a flight, and cost it onto the user's trip card as a planned line (#398). Booking is never a tool. */

const { tool } = await import('npm:@langchain/core@1.2.9/tools') as {
  tool: <S extends { _output: unknown }>(
    fn: (input: S['_output']) => unknown,
    cfg: { name: string; description: string; schema: S; [k: string]: unknown },
  ) => any;
};
const { z } = await import('npm:zod@3.25.76');
import { moduleGate } from './module-gate.ts';
import { serviceClient } from '../supabase-client.ts';
import { FLIGHT_CABINS, flightLineDescription, flightPriceBasis } from '../travel/travelVocabulary.generated.ts';

const TRAVEL_MODULE = 'travel';

async function callFlightSearch(body: Record<string, unknown>): Promise<{ status: number; json: any }> {
  const res = await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/flight-search`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(140_000),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

export const createSearchFlightsTool = (userId: string, workspaceId: string, today: string, onChunk?: (c: any) => void) =>
  tool(async ({ origin, destination, departure, return_date, adults, cabin }) => {
    const denied = await moduleGate(workspaceId, TRAVEL_MODULE);
    if (denied) {
      onChunk?.({ type: 'flight_offers_card', status: 'failed', error: JSON.parse(denied).error });
      return denied;
    }
    const { status, json } = await callFlightSearch({
      action: 'search', user_id: userId, workspace_id: workspaceId, local_month: today.slice(0, 7), today,
      origin, destination, departure, return: return_date ?? '', adults: adults ?? 1, cabin: cabin ?? 'economy',
    });
    if (!json?.success || json.data?.search?.status === 'failed') {
      const error = json?.error || json?.data?.search?.error || `Flight search failed (HTTP ${status}).`;
      onChunk?.({ type: 'flight_offers_card', status: json?.code === 'quota_exhausted' ? 'quota_exhausted' : 'failed', error, quota: json?.quota ?? null });
      return JSON.stringify({ success: false, code: json?.code, error, note: 'The search did not run to an answer. Do not say there are no flights: the fares are unknown.' });
    }
    const s = json.data.search;
    onChunk?.({
      type: 'flight_offers_card', status: json.data.still_collecting ? 'collecting' : s.status,
      search_id: s.id, origin: s.origin, destination: s.destination, departure_date: s.departure_date,
      return_date: s.return_date, adults: s.adults, cabin: s.cabin, cached: json.data.cached, checked_at: s.created_at, offers: s.offers ?? [],
    });
    if (json.data.still_collecting) {
      return JSON.stringify({ success: true, still_collecting: true, search_id: s.id, message: 'The provider is still collecting fares. Ask again in a minute; the same search will not count twice.' });
    }
    return JSON.stringify({
      success: true, search_id: s.id, cached: json.data.cached, checked_at: s.created_at, offer_count: s.offer_count,
      price_basis: flightPriceBasis(s.adults, s.return_date),
      cheapest: (s.offers ?? []).slice(0, 5).map((o: any, i: number) => ({ index: i, airline: o.airline, flight_number: o.flight_number, departure_time: o.departure_time, arrival_time: o.arrival_time, duration_minutes: o.duration_minutes, stops: o.stops, price: o.price, currency: o.currency })),
      note: 'Fares are what Google Flights showed at checked_at (say when, if cached); nothing is booked. Say what price_basis covers. To cost one onto a trip card, call add_flight_to_trip_card with search_id and the offer index.',
    });
  }, {
    name: 'search_flights',
    description: 'Search Google Flights fares for a route and dates (3-letter IATA airport codes). Use the real code of the airport, never the first letters of the city: Kos is KGS (KOS is in Cambodia), Santorini is JTR. If a city has several airports, ask which one or say which you searched. Read-only: it finds prices, it never books. Two successful searches a month are free unless the workspace has its own Bright Data key; the same search within 24 hours is free.',
    schema: z.object({
      origin: z.string().describe('Origin airport, 3-letter IATA code, e.g. ATH'),
      destination: z.string().describe('Destination airport, 3-letter IATA code, e.g. FCO'),
      departure: z.string().describe('Outbound date, YYYY-MM-DD'),
      return_date: z.string().optional().describe('Return date, YYYY-MM-DD. Leave out for one way.'),
      adults: z.number().int().optional().describe('Passengers, 1 to 9 (default 1)'),
      cabin: z.enum(FLIGHT_CABINS).optional().describe('Cabin class (default economy)'),
    }),
  });

export const createAddFlightToTripCardTool = (userId: string, workspaceId: string, onChunk?: (c: any) => void) =>
  tool(async ({ search_id, offer_index, card_id }) => {
    const denied = await moduleGate(workspaceId, TRAVEL_MODULE);
    if (denied) return denied;
    const sb = serviceClient();
    const { data: search, error: searchErr } = await sb.from('flight_searches')
      .select('id, origin, destination, departure_date, return_date, cabin, adults, offers, status')
      .eq('id', search_id).eq('workspace_id', workspaceId).maybeSingle();
    if (searchErr) return JSON.stringify({ success: false, error: `Could not read that flight search: ${searchErr.message}` });
    if (!search || search.status !== 'ok') return JSON.stringify({ success: false, error: 'That flight search was not found or has no results.' });
    const offer = (search.offers as any[])?.[offer_index];
    if (!offer) return JSON.stringify({ success: false, error: `There is no offer ${offer_index} in that search.` });
    if (!(offer.price > 0) || !offer.currency) return JSON.stringify({ success: false, error: 'That offer has no price in a known currency, so it cannot be costed.' });

    let q = sb.from('trip_expense_reports').select('id, title, status, currency, card_type').eq('workspace_id', workspaceId).eq('user_id', userId).eq('status', 'draft');
    q = card_id ? q.eq('id', card_id) : q.eq('card_type', 'trip').order('created_at', { ascending: false }).limit(1);
    const { data: cards, error: cardErr } = await q;
    if (cardErr) return JSON.stringify({ success: false, error: `Could not read your trip cards: ${cardErr.message}` });
    const card = cards?.[0];
    if (!card) return JSON.stringify({ success: false, error: 'No draft trip card of yours to add it to. Create one first.' });
    if (card.currency && String(card.currency).toUpperCase() !== String(offer.currency).toUpperCase()) {
      return JSON.stringify({ success: false, error: `That fare is in ${offer.currency} and the trip card "${card.title}" is in ${card.currency}. Use a card in ${offer.currency}, or record the fare on this card in ${card.currency} by hand.` });
    }

    const { error } = await sb.from('trip_expense_items').insert({
      report_id: card.id, expense_date: search.departure_date, category: 'flight',
      vendor: offer.airline, amount: offer.price, estimated_amount: offer.price, currency: offer.currency,
      description: flightLineDescription(search, offer),
      commitment: 'planned', flight_search_id: search.id, payment_method: 'personal',
    });
    if (error?.code === '23505') return JSON.stringify({ success: true, already_added: true, card_id: card.id, card_title: card.title, message: 'That fare is already on the card, so it was not added twice.' });
    if (error) return JSON.stringify({ success: false, error: `Could not add the flight: ${error.message}` });
    onChunk?.({ type: 'trip_expense_added', data: { card_id: card.id } });
    return JSON.stringify({
      success: true, card_id: card.id, card_title: card.title,
      message: 'Added as a PLANNED line (an estimate, nothing booked). Submit the card to ask finance for approval; once approved, book it and enter the real price on the card (Finance → Trip Cards, or My Expenses).',
    });
  }, {
    name: 'add_flight_to_trip_card',
    description: 'Put one fare from a search_flights result onto the user\'s draft trip card as a PLANNED line, so finance can approve it before anyone books. Never books a ticket.',
    schema: z.object({
      search_id: z.string().describe('search_id returned by search_flights'),
      offer_index: z.number().int().describe('Index of the offer in that search (0 = cheapest)'),
      card_id: z.string().optional().describe('Draft trip card id; defaults to the user\'s latest draft card'),
    }),
  });

const BOOKING_KINDS = ['flight', 'hotel', 'rail', 'car_rental', 'other'] as const;

export const createListMyTripsTool = (userId: string, workspaceId: string, today: string, onChunk?: (c: any) => void) =>
  tool(async ({ scope, include_past }) => {
    const denied = await moduleGate(workspaceId, TRAVEL_MODULE);
    if (denied) return denied;
    const { data, error } = await serviceClient().rpc('_travel_itinerary', {
      p_actor: userId, p_workspace_id: workspaceId, p_scope: scope ?? 'mine', p_today: today,
    });
    if (error) return JSON.stringify({ success: false, error: error.message });
    const trips = ((data?.trips ?? []) as any[]).filter((t) => include_past || t.phase !== 'past');
    const summary = trips.map((t) => ({
      card_id: t.id, title: t.title, destination: t.destination, from: t.trip_start, to: t.trip_end, phase: t.phase,
      traveller_card_of: t.is_mine ? null : t.owner_name,
      lines: (t.lines ?? []).map((l: any) => ({
        item_id: l.item_id, what: l.description || l.vendor, stage: l.stage, amount: l.amount, currency: l.currency,
        missing_booking_details: l.missing_details,
        legs: (l.segments ?? []).map((s: any) => ({
          kind: s.kind, provider: s.provider, number: s.service_number, from: s.origin, to: s.destination,
          departs_local: s.departs_local, arrives_local: s.arrives_local, reference: s.booking_reference, seat: s.seat,
          travellers: (s.travellers ?? []).map((p: any) => p.name),
        })),
      })),
    }));
    onChunk?.({ type: 'travel_itinerary', data: { scope: scope ?? 'mine', count: summary.length, trips: summary } });
    return JSON.stringify({
      success: true, today, trips: summary,
      note: 'Times are local at each place, as printed on the ticket. stage: planned = awaiting approval, approved_to_book = finance approved, book it then record it; booked; travelled. amount is null where the user may not see that card\'s money.',
    });
  }, {
    name: 'list_my_trips',
    description: 'The user\'s trips (or, for finance and sales managers, the team\'s): each trip card with its flights and stays, the stage of each (awaiting approval, approved to book, booked, travelled), and the booked legs with times, references and travellers.',
    schema: z.object({
      scope: z.enum(['mine', 'team']).optional().describe('mine (default): the user\'s own trips and those they travel on. team: everyone\'s, only for finance or a sales manager.'),
      include_past: z.boolean().optional().describe('Include trips that have ended (default false).'),
    }),
  });

const legSchema = z.object({
  kind: z.enum(BOOKING_KINDS).describe('flight | hotel | rail | car_rental | other'),
  provider: z.string().max(120).optional().describe('Airline, hotel, rail operator or rental company'),
  service_number: z.string().max(40).optional().describe('Flight or train number, e.g. A3 650'),
  origin: z.string().max(120).optional().describe('Flights: 3-letter IATA code'),
  destination: z.string().max(120).optional().describe('Flights: 3-letter IATA code; hotels: address or city'),
  departs_local: z.string().optional().describe('Local time at the place, as on the ticket: YYYY-MM-DDTHH:mm (check-in for a hotel)'),
  arrives_local: z.string().optional().describe('Local time at the place: YYYY-MM-DDTHH:mm (check-out for a hotel)'),
  booking_reference: z.string().max(60).optional(),
  ticket_number: z.string().max(60).optional(),
  seat: z.string().max(20).optional(),
  cabin: z.enum(FLIGHT_CABINS).optional(),
  notes: z.string().max(1000).optional(),
});

export const createRecordTripBookingTool = (userId: string, workspaceId: string, onChunk?: (c: any) => void) =>
  tool(async ({ item_id, amount_paid, legs, confirm }) => {
    const denied = await moduleGate(workspaceId, TRAVEL_MODULE);
    if (denied) return denied;
    const sb = serviceClient();
    const { data: line, error: lineErr } = await sb.from('trip_expense_items')
      .select('id, description, vendor, amount, currency, commitment, approval_status, workspace_id').eq('id', item_id).eq('workspace_id', workspaceId).maybeSingle();
    if (lineErr) return JSON.stringify({ success: false, error: `Could not read that line: ${lineErr.message}` });
    if (!line) return JSON.stringify({ success: false, error: 'That trip line was not found. Call list_my_trips for its item_id.' });
    const planned = line.commitment === 'planned';
    if (planned && !(amount_paid && amount_paid > 0)) {
      return JSON.stringify({ success: false, error: 'This line is still a planned estimate. Ask the user what they actually paid, then pass amount_paid.' });
    }
    if (confirm !== true) {
      const what = line.description || line.vendor || 'this trip line';
      onChunk?.({
        type: 'action_confirmation',
        tool: 'record_trip_booking',
        input: { item_id, amount_paid, legs, confirm: true },
        title: planned ? `Record the booking of ${what}?` : `Save the booking details of ${what}?`,
        summary: `${planned ? `The planned line becomes a booked cost of ${amount_paid} ${line.currency}, which finance reviews before reimbursing. ` : ''}${legs.length} leg${legs.length === 1 ? '' : 's'} recorded; any earlier details on this line are replaced.`,
        danger: false,
        toolkit_id: 'travel',
        timestamp: Date.now(),
      });
      return JSON.stringify({ success: true, awaiting_confirmation: true, message: 'Waiting for the user to approve on the card. Do not retry.' });
    }
    const { data, error } = await sb.rpc('_trip_record_booking_core', {
      p_actor: userId, p_item_id: item_id, p_amount: planned ? amount_paid : null, p_segments: legs, p_traveller_ids: null,
    });
    if (error) return JSON.stringify({ success: false, error: error.message });
    onChunk?.({ type: 'trip_booking_recorded', data: { item_id, legs: legs.length, amount: data?.amount, currency: data?.currency } });
    return JSON.stringify({
      success: true, ...data,
      message: planned
        ? 'Booked cost recorded. Finance reviews the price paid before reimbursing. Ask the user to attach the ticket on the card (Travel or My Expenses).'
        : 'Booking details saved.',
    });
  }, {
    name: 'record_trip_booking',
    description: 'Record what the user booked for one travel line of their trip card: the legs or stays (times, flight numbers, references, seats). On an approved planned line it also records the price actually paid, turning the estimate into the booked cost. The user approves on a card first. Never books with an airline.',
    schema: z.object({
      item_id: z.string().uuid().describe('The trip line, from list_my_trips'),
      amount_paid: z.number().optional().describe('Required when the line is still planned: what the booking actually cost, in the card currency'),
      legs: z.array(legSchema).max(12).describe('Every leg or stay of this booking; replaces any recorded before'),
      confirm: z.boolean().optional().describe('Leave unset; the Approve button re-invokes with confirm:true.'),
    }),
  });
