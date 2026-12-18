// GENERATED MIRROR of src/modules/messaging/mailCards.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.

/** The card an email's own text becomes: a parcel, a trip, or a receipt. */

export const MAIL_CARD_TYPES = ['delivery', 'trip', 'receipt', 'none'] as const;
export type MailCardType = (typeof MAIL_CARD_TYPES)[number];

export const DELIVERY_STAGES = ['ordered', 'shipped', 'out_for_delivery', 'delivered', 'problem', 'unknown'] as const;
export type DeliveryStage = (typeof DELIVERY_STAGES)[number];

/** The four steps the delivery card draws; a problem or an unknown stage is named instead. */
export const DELIVERY_STEPS: ReadonlyArray<{ stage: DeliveryStage; label: string }> = [
  { stage: 'ordered', label: 'Ordered' },
  { stage: 'shipped', label: 'Shipped' },
  { stage: 'out_for_delivery', label: 'Out for Delivery' },
  { stage: 'delivered', label: 'Delivered' },
];

export const TRIP_MODES = ['flight', 'train', 'ferry', 'bus'] as const;
export type TripMode = (typeof TRIP_MODES)[number];

export interface MailCardLine { description: string; quantity?: number; amount?: number }

export interface MailCardFacts {
  carrier?: string; merchant?: string; stage?: DeliveryStage; arrives_on?: string; arrives_text?: string;
  destination?: string; tracking_number?: string; order_number?: string;
  mode?: TripMode; trip_number?: string; from_code?: string; from_name?: string; to_code?: string; to_name?: string;
  departs_on?: string; departs_at?: string; arrives_at?: string; boarding_at?: string;
  terminal?: string; gate?: string; seat?: string; travel_class?: string; passenger?: string; booking_reference?: string;
  purchased_on?: string; currency?: string; subtotal?: number; tax?: number; total?: number; is_paid?: boolean; payment_method?: string;
  lines?: MailCardLine[];
}

export interface MailCard extends MailCardFacts {
  status: 'ok' | 'failed' | 'skipped';
  type?: MailCardType;
  read_at: string;
  error?: string;
}

const CUES = new RegExp([
  'track(ing)?\\b', 'shipment', 'shipped', 'deliver(y|ed)', 'parcel', 'courier', 'dispatched', 'your order',
  'αποστολή', 'παράδοσ', 'δέμα', 'παραγγελία σας', 'voucher',
  'boarding', 'flight', 'itinerary', 'e-?ticket', 'check-?in', 'booking reference', 'πτήση', 'εισιτήρι', 'κράτησ', 'επιβίβασ',
  'receipt', 'payment (received|confirmation)', 'thank you for your (order|purchase|payment)', 'απόδειξη', 'πληρωμή σας', 'ευχαριστούμε για την (αγορά|πληρωμή|παραγγελία)',
].join('|'), 'i');

/** Whether the text is worth a paid read at all. */
export function mayHoldMailCard(subject: string | null | undefined, text: string | null | undefined): boolean {
  return CUES.test(`${subject ?? ''}\n${(text ?? '').slice(0, 4000)}`);
}

export const hasMailCard = (c: MailCard | null | undefined): c is MailCard => c?.status === 'ok' && !!c.type && c.type !== 'none';
