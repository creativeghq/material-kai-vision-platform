/**
 * ΨΔΑ Phase Β1 lifecycle rules (#407) — what a movement's state means and what may happen next.
 *
 * IMPORT-FREE by contract, like `workflows/wizardState.ts`: these rules are read by the service,
 * by the UI and by the guard test, and a module that drags in the Supabase client cannot be
 * tested without one. The SQL `delivery_note_lifecycle` derives the state; this decides what to
 * offer on top of it, and the two must agree — AADE refuses the rest.
 */

/** AADE §7.1 `InvoiceDeliveryStatus`. There is no code 6. */
export const DELIVERY_STATUS_REGISTERED = 1;
export const DELIVERY_STATUS_CANCELLED = 2;
export const DELIVERY_STATUS_IN_TRANSIT = 3;
export const DELIVERY_STATUS_REJECTED = 4;
export const DELIVERY_STATUS_DELIVERED_BY_CARRIER = 5;
export const DELIVERY_STATUS_FAILED = 7;
export const DELIVERY_STATUS_COMPLETED = 8;
export const DELIVERY_STATUS_IN_TRANSIT_RETURN = 9;

export type DeliveryEventTypeName =
  'RegisterTransfer' | 'ConfirmOutcome' | 'Rejection' | 'ConfirmReturn' | 'RegisterTransferReturn';

export interface DeliveryLifecycleState {
  status_code: number;
  carrier_partial: boolean;
  carrier_failed: boolean;
  non_obligated_recipient: boolean;
  transported_by?: 'own' | 'carrier';
  events_pending_transmission: number;
}

/**
 * Which legs are legitimately offerable next.
 *
 * Offering one AADE will refuse is a control whose only outcome is an error, and on a driver's
 * phone at a gate that is worse than offering nothing.
 */
export function nextEventsFor(life: DeliveryLifecycleState | null): DeliveryEventTypeName[] {
  if (!life) return [];
  // An outside carrier files its own legs; the issuer only confirms what came back (§3.2.7).
  if (life.transported_by === 'carrier') {
    const cameBack = [DELIVERY_STATUS_REJECTED, DELIVERY_STATUS_FAILED, DELIVERY_STATUS_IN_TRANSIT_RETURN].includes(life.status_code)
      || (life.status_code === DELIVERY_STATUS_DELIVERED_BY_CARRIER && life.carrier_partial);
    return cameBack ? ['ConfirmReturn'] : [];
  }
  switch (life.status_code) {
    case DELIVERY_STATUS_REGISTERED:
      return ['RegisterTransfer'];
    case DELIVERY_STATUS_IN_TRANSIT:
      return ['RegisterTransfer', 'ConfirmOutcome', 'Rejection'];
    case DELIVERY_STATUS_DELIVERED_BY_CARRIER:
      // §3.2.2 remark 4: once the carrier has declared a partial delivery the recipient cannot
      // confirm over it — the only way on is the carrier's return leg.
      return life.carrier_partial ? ['RegisterTransfer'] : ['ConfirmOutcome', 'Rejection'];
    case DELIVERY_STATUS_REJECTED:
    case DELIVERY_STATUS_FAILED:
      return ['RegisterTransfer'];
    case DELIVERY_STATUS_IN_TRANSIT_RETURN:
      return ['RegisterTransfer', 'ConfirmReturn'];
    default:
      // Completed and Cancelled are ends. So is any status AADE adds that we do not know yet —
      // offering a leg against a state we cannot interpret is a guess with a penalty attached.
      return [];
  }
}

/**
 * Is this movement finished, as far as the ministry is concerned?
 *
 * Deliberately NOT the same question as "the goods arrived": legs recorded under the offline rule
 * and never transmitted leave an obligation open on a movement that looks done locally.
 */
export function movementIsFiled(life: DeliveryLifecycleState | null): boolean {
  if (!life) return false;
  const closed = life.status_code === DELIVERY_STATUS_COMPLETED
    || life.status_code === DELIVERY_STATUS_CANCELLED;
  return closed && life.events_pending_transmission === 0;
}

export type DeliveryFilingState = 'filed' | 'unknown' | 'sending' | 'refused' | 'not_sent';

/** A claim with no MARK is never "not sent": AADE may hold it until reconciliation says otherwise. */
export function deliveryFilingState(e: {
  mark: string | null;
  transmitted_at: string | null;
  transmission_claim_token: string | null;
  transmission_claimed_at: string | null;
  transmission_indeterminate_at: string | null;
  transmission_error: string | null;
}, now = Date.now()): DeliveryFilingState {
  if (e.transmitted_at && e.mark) return 'filed';
  if (e.transmission_claim_token) {
    const stale = !!e.transmission_claimed_at && now - new Date(e.transmission_claimed_at).getTime() > 120_000;
    return e.transmission_indeterminate_at || stale ? 'unknown' : 'sending';
  }
  return e.transmission_error ? 'refused' : 'not_sent';
}

/** Invoicing a movement that has not arrived is allowed; the operator is told what they are billing. */
export function invoiceBeforeDeliveryWarning(life: Pick<DeliveryLifecycleState, 'status_code'> | null): string | null {
  switch (life?.status_code) {
    case DELIVERY_STATUS_IN_TRANSIT:
    case DELIVERY_STATUS_IN_TRANSIT_RETURN:
      return 'The goods on this note are still in transit.';
    case DELIVERY_STATUS_DELIVERED_BY_CARRIER:
      return 'The carrier delivered, but the customer has not confirmed receipt yet.';
    case DELIVERY_STATUS_FAILED:
      return 'The delivery failed: the carrier declared nothing was delivered.';
    case DELIVERY_STATUS_REJECTED:
      return 'The customer rejected this delivery.';
    default:
      return null;
  }
}
