// GENERATED MIRROR of src/modules/travel/travelVocabulary.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.

export const FLIGHT_CABINS = ['economy', 'premium_economy', 'business', 'first'] as const;
export type FlightCabin = typeof FLIGHT_CABINS[number];

export const FLIGHT_TRIP_TYPES = ['one_way', 'round_trip'] as const;
export type FlightTripType = typeof FLIGHT_TRIP_TYPES[number];

export const FLIGHT_CABIN_LABELS: Record<FlightCabin, string> = {
  economy: 'Economy',
  premium_economy: 'Premium Economy',
  business: 'Business',
  first: 'First',
};

export const FLIGHT_TRIP_TYPE_LABELS: Record<FlightTripType, string> = {
  one_way: 'One Way',
  round_trip: 'Return',
};

/** A provider timestamp cut to the minute; any other wording is shown whole, never truncated. */
export const flightTime = (s: string | null | undefined): string =>
  (!s ? '—' : /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(s) ? s.replace('T', ' ').slice(0, 16) : s);

export const flightPriceBasis = (adults: number, returnDate: string | null | undefined): string =>
  `Prices are what Google Flights shows for ${adults > 1 ? `all ${adults} passengers together` : '1 passenger'}, ${
    returnDate ? 'outbound and return' : 'one way'}, taxes included. Bags and seats can cost extra.${
    returnDate ? ' The times are for the outbound flight only.' : ''}`;

export const flightLineDescription = (
  s: { origin: string; destination: string; return_date: string | null; cabin: FlightCabin; adults: number },
  o: { flight_number: string | null; departure_time: string | null },
): string => [
  `Flight ${s.origin}→${s.destination}${s.return_date ? ` and back ${s.return_date}` : ''}`,
  o.flight_number, o.departure_time ? `departs ${flightTime(o.departure_time)}` : null,
  FLIGHT_CABIN_LABELS[s.cabin] ?? s.cabin, s.adults > 1 ? `${s.adults} passengers` : null,
].filter(Boolean).join(' · ');

export const TRIP_LINE_COMMITMENTS = ['planned', 'actual'] as const;
export type TripLineCommitment = typeof TRIP_LINE_COMMITMENTS[number];

export const FLIGHT_SEARCH_MODES = ['root', 'byok', 'free'] as const;
export type FlightSearchMode = typeof FLIGHT_SEARCH_MODES[number];

/** `trip_bookings.kind` CHECK, written ONCE. */
export const TRIP_BOOKING_KINDS = ['flight', 'hotel', 'rail', 'car_rental', 'other'] as const;
export type TripBookingKind = typeof TRIP_BOOKING_KINDS[number];

export const TRIP_BOOKING_KIND_LABELS: Record<TripBookingKind, string> = {
  flight: 'Flight',
  hotel: 'Hotel',
  rail: 'Train',
  car_rental: 'Car Rental',
  other: 'Other',
};

export const TRAVEL_LINE_STAGES = ['planned', 'approved_to_book', 'booked', 'travelled', 'rejected'] as const;
export type TravelLineStage = typeof TRAVEL_LINE_STAGES[number];

export const TRAVEL_LINE_STAGE_LABELS: Record<TravelLineStage, string> = {
  planned: 'Awaiting Approval',
  approved_to_book: 'Approved to Book',
  booked: 'Booked',
  travelled: 'Travelled',
  rejected: 'Rejected',
};

export const TRAVEL_TRIP_PHASES = ['upcoming', 'ongoing', 'past', 'undated'] as const;
export type TravelTripPhase = typeof TRAVEL_TRIP_PHASES[number];

export const TRAVEL_TRIP_PHASE_LABELS: Record<TravelTripPhase, string> = {
  upcoming: 'Upcoming',
  ongoing: 'Travelling Now',
  past: 'Past',
  undated: 'No Dates',
};

export const bookingTime = (s: string | null | undefined): string =>
  (!s ? '—' : s.replace('T', ' ').slice(0, 16));
