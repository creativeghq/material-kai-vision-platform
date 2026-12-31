import { describe, expect, it } from 'vitest';
import { strippedSource } from '../helpers/sourceIndex';
import {
  acceptedMonth, acceptedToday, billableRecords, flightQueryKey, normalizeOffers, providerError, validateFlightParams,
} from '../../supabase/functions/_shared/travel/flight-offers';
import { flightLineDescription, flightPriceBasis, flightTime } from '../../src/modules/travel/travelVocabulary';
import { agentChatSource, toolBuild } from '../helpers/agentChatSource';

const EDGE = 'supabase/functions/flight-search/index.ts';
const TOOLS = 'supabase/functions/_shared/tools/travel-tools.ts';
const UI = ['src/modules/travel/travelService.ts', 'src/modules/travel/components/FlightSearchPanel.tsx', 'src/modules/travel/components/BrightDataKeyCard.tsx'];

describe('flight search allowance (#398)', () => {
  it('the allowance has ONE derivation: SQL, read through the quota action', () => {
    const edge = strippedSource(EDGE);
    expect(edge).toContain("supabase.rpc('claim_flight_search'");
    expect(edge).toContain("supabase.rpc('workspace_flight_search_quota'");
    for (const f of [EDGE, TOOLS, ...UI]) {
      expect(strippedSource(f), `${f} restates the allowance`).not.toMatch(/(remaining|used|allowance)\s*[<>=!]=*\s*2\b|\b2\s*[<>]=?\s*(used|remaining)/);
    }
  });

  it('a made-up month is refused, the calendar month either side of UTC is accepted', () => {
    const now = Date.parse('2026-10-31T23:30:00Z');
    expect(acceptedMonth('2026-10', now)).toBe('2026-10');
    expect(acceptedMonth('2026-11', now)).toBe('2026-11');
    expect(acceptedMonth('2026-12', now)).toBeNull();
    expect(acceptedMonth('2025-10', now)).toBeNull();
    expect(acceptedMonth('nope', now)).toBeNull();
  });

  it('params are validated, and one route/date/party/cabin is one dedupe key', () => {
    expect(validateFlightParams({ origin: 'ath', destination: 'fco', departure: '2026-11-10' }, '2026-10-18'))
      .toMatchObject({ origin: 'ATH', destination: 'FCO', trip_type: 'one_way', adults: 1, cabin: 'economy' });
    expect(typeof validateFlightParams({ origin: 'ATH', destination: 'ATH', departure: '2026-11-10' }, '2026-10-18')).toBe('string');
    expect(typeof validateFlightParams({ origin: 'ATH', destination: 'FCO', departure: '2026-10-01' }, '2026-10-18')).toBe('string');
    expect(typeof validateFlightParams({ origin: 'ATH', destination: 'FCO', departure: '2026-11-10', return: '2026-11-01' }, '2026-10-18')).toBe('string');
    const a = validateFlightParams({ origin: 'ATH', destination: 'FCO', departure: '2026-11-10', adults: 2 }, '2026-10-18');
    const b = validateFlightParams({ origin: 'ath', destination: 'fco', departure: '2026-11-10', adults: 2 }, '2026-10-18');
    expect(typeof a).toBe('object');
    expect(flightQueryKey(a as never)).toBe(flightQueryKey(b as never));
  });

  it('a price comes from the provider amount and currency code, never parsed out of a symbol', () => {
    const offers = normalizeOffers([{
      flights: [
        { airline: 'Aegean', price: '189.00', currency: 'eur', stops: 0 },
        { airline: 'ITA', price: '€120', currency: 'EUR' },
        { airline: 'Sky', price: '99.5', currency: 'EURO' },
      ],
    }]);
    expect(offers.find((o) => o.airline === 'Aegean')).toMatchObject({ price: 189, currency: 'EUR' });
    expect(offers[0].airline).toBe('Sky');
    const ita = offers.find((o) => o.airline === 'ITA');
    expect(ita?.price).toBeNull();
    expect(offers.find((o) => o.airline === 'Sky')?.currency).toBeNull();
  });

  it('a response made only of error records is a failure, never "no fares"', () => {
    expect(providerError([{ error: 'blocked', input: {} }])).toMatch(/blocked/);
    expect(providerError([{ error: 'x' }, { flights: [] }])).toBeNull();
    expect(providerError([{ error: 'x' }, { origin: 'ATH', flights: [] }])).toBeNull();
    expect(providerError([{ flights: [{ airline: 'Aegean', price: '10', currency: 'EUR' }] }])).toBeNull();
  });

  it('an empty or unreadable answer is unknown fares, never "no fares" and never counted', () => {
    expect(providerError([])).toMatch(/unknown/);
    expect(providerError([{ origin: 'ATH', results: [] }])).toMatch(/could not read/);
    expect(providerError([{ flights: [{ carrier: 'Aegean', fare: 10 }] }])).toMatch(/could not read/);
    expect(billableRecords([{ error: 'x' }, { flights: [] }])).toBe(1);
  });

  it('dates must exist, lie ahead of a believable today, and be bookable', () => {
    const now = Date.parse('2026-12-18T12:00:00Z');
    expect(acceptedToday('2026-12-18', now)).toBe('2026-12-18');
    expect(acceptedToday('0001-01-01', now)).toBe('2026-12-17');
    expect(acceptedToday(undefined, now)).toBe('2026-12-17');
    const run = (departure: string, ret = '') => validateFlightParams({ origin: 'ATH', destination: 'FCO', departure, return: ret }, '2026-12-18');
    expect(run('2027-02-31')).toMatch(/real date/);
    expect(run('2027-02-10', '2027-02-30')).toMatch(/return must be/);
    expect(run('2028-06-01')).toMatch(/year ahead/);
    expect(run('2027-02-10', '2027-02-12')).toMatchObject({ trip_type: 'round_trip' });
  });

  it('a price says who and what it covers, a time is never cut mid-word, a line is worded once', () => {
    expect(flightPriceBasis(2, '2027-02-12')).toMatch(/all 2 passengers together, outbound and return.*outbound flight only/);
    expect(flightPriceBasis(1, null)).toMatch(/1 passenger, one way/);
    expect(flightTime('2027-02-10T22:40:00')).toBe('2027-02-10 22:40');
    expect(flightTime('12:40 AM on Thu, Feb 11')).toBe('12:40 AM on Thu, Feb 11');
    const line = flightLineDescription(
      { origin: 'ATH', destination: 'FCO', return_date: '2027-02-12', cabin: 'economy', adults: 2 },
      { flight_number: 'A3 650', departure_time: '2027-02-10T22:40:00' },
    );
    expect(line).toBe('Flight ATH→FCO and back 2027-02-12 · A3 650 · departs 2027-02-10 22:40 · Economy · 2 passengers');
    for (const f of [TOOLS, UI[1]]) expect(strippedSource(f), f).toContain('flightLineDescription(');
    for (const f of [UI[1], 'src/components/features/ai/FlightOffersCard.tsx', TOOLS]) expect(strippedSource(f), f).toContain('flightPriceBasis(');
  });

  it('a failed or cached search is never reported as fresh or as "no flights"', () => {
    const tools = strippedSource(TOOLS);
    expect(tools).toContain("json.data?.search?.status === 'failed'");
    expect(tools).toContain('checked_at: s.created_at');
    expect(strippedSource(EDGE)).toMatch(/search\.status === 'failed'\) return jsonResponse\(\{ success: false/);
  });

  it('a three-letter place name is not read as an airport code', () => {
    const panel = strippedSource('src/modules/finance/components/TripExpensesPanel.tsx');
    expect(panel).toContain("/^[A-Z]{3}$/.test(report.destination ?? '')");
    expect(panel).toContain('targetCardCurrency={report.currency}');
  });

  it('a key is saved only after the provider accepts it, and disconnecting deletes it', () => {
    const edge = strippedSource(EDGE);
    expect(edge.indexOf('if (!probe.ok)')).toBeGreaterThan(0);
    expect(edge.indexOf('if (!probe.ok)')).toBeLessThan(edge.indexOf("rpc('travel_store_credentials'"));
    expect(edge).toContain("rpc('travel_forget_credentials'");
    expect(edge).not.toContain('enabled: false');
  });

  it('the trip-card tools use the caller\'s day, the newest draft and the planned total', () => {
    const trip = strippedSource('supabase/functions/_shared/tools/trip-expense-tools.ts');
    expect(trip).toContain('expense_date: expense_date || today');
    expect(trip).not.toMatch(/toISOString\(\)\.slice\(0, 10\)/);
    expect(trip).toContain("q.eq('status', 'draft').order('created_at'");
    expect(trip).toContain('planned_amount');
    expect(toolBuild('createAddTripExpenseTool')).toContain('c.userId, c.workspaceId, c.today');
    expect(agentChatSource(strippedSource)).toMatch(/bindTools\([^)]*, clock\.today\)/);
    expect(strippedSource('supabase/functions/trip-expense-ops/index.ts')).toContain('Planned (not in total)');
  });

  it('a failed provider call settles the claim as failed, so it never counts', () => {
    const edge = strippedSource(EDGE);
    expect(edge).toMatch(/status: 'failed'/);
    expect(edge.indexOf("supabase.rpc('claim_flight_search'")).toBeLessThan(edge.indexOf('await runSearch('));
  });

  it('booking is never an agent tool, and every travel tool asks the travel module gate', () => {
    const tools = strippedSource(TOOLS);
    expect(tools).not.toMatch(/name: 'book_/);
    const toolCount = (tools.match(/\btool\(async/g) ?? []).length;
    expect(toolCount).toBe(4);
    expect((tools.match(/moduleGate\(workspaceId, TRAVEL_MODULE\)/g) ?? []).length).toBe(toolCount);
  });
});
