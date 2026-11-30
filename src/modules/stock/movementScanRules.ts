/** What a scanned movement QR is and what the person holding the phone may do with it (#621). Import-free. */
import type { InboundReceipt } from './inboundReceiptRules';

export interface OwnMovementEntry {
  kind: 'own';
  id: string;
  qr_url: string;
  label: string | null;
  counterparty: string | null;
  ship_to: string | null;
  vehicle_number: string | null;
  transport_date: string | null;
  lifecycle: {
    status_code: number;
    carrier_partial: boolean;
    carrier_failed: boolean;
    non_obligated_recipient: boolean;
    events_pending_transmission: number;
  };
}

export interface InboundMovementEntry {
  kind: 'inbound';
  id: string;
  qr_url: string;
  label: string | null;
  counterparty: string | null;
  mark: string | null;
  issue_date: string | null;
  cancelled: boolean;
  line_count: number;
  receipt: InboundReceipt;
}

export interface ScanIndex {
  own: OwnMovementEntry[];
  inbound: InboundMovementEntry[];
  as_of: string;
}

export type ScanResolution =
  | { kind: 'own'; entry: OwnMovementEntry }
  | { kind: 'inbound'; entry: InboundMovementEntry }
  | { kind: 'unknown'; raw: string; isAade: boolean };

/** AADE's QR carries the document in `q`; percent-encoding differs between printers, the value does not. */
export function qrKey(raw: string): string {
  const s = String(raw ?? '').trim();
  try {
    const u = new URL(s);
    const q = u.searchParams.get('q');
    if (u.hostname.toLowerCase().endsWith('aade.gr') && q) return `aade:${q}`;
    return u.toString();
  } catch {
    return s;
  }
}

export function isAadeLink(raw: string): boolean {
  try {
    const h = new URL(String(raw).trim()).hostname.toLowerCase();
    return h === 'mydatapi.aade.gr' || h === 'mydataapidev.aade.gr';
  } catch {
    return false;
  }
}

export function resolveScan(raw: string, index: ScanIndex | null): ScanResolution {
  const key = qrKey(raw);
  const own = index?.own.find((e) => qrKey(e.qr_url) === key);
  if (own) return { kind: 'own', entry: own };
  const inbound = index?.inbound.find((e) => qrKey(e.qr_url) === key);
  if (inbound) return { kind: 'inbound', entry: inbound };
  return { kind: 'unknown', raw: String(raw).trim(), isAade: isAadeLink(raw) };
}

export type OwnScanAction = 'load' | 'deliver';

/** Our own movement, scanned by our driver: we are the carrier. AADE §3.2.1/§3.2.2. */
export function ownScanActions(life: OwnMovementEntry['lifecycle'] | null): OwnScanAction[] {
  if (!life) return [];
  switch (life.status_code) {
    case 1: return ['load'];
    case 3: return ['load', 'deliver'];
    case 4: case 7: return ['load'];
    case 5: return life.carrier_partial ? ['load'] : [];
    case 9: return ['load'];
    default: return [];
  }
}

/** Closed (8) and cancelled (2) are done only once every leg is filed. */
export function movementNeedsAttention(life: OwnMovementEntry['lifecycle']): boolean {
  return ![2, 8].includes(life.status_code) || life.events_pending_transmission > 0;
}

export function nextStepLabel(life: OwnMovementEntry['lifecycle']): string {
  if (life.events_pending_transmission > 0) return 'File the recorded legs with AADE';
  switch (life.status_code) {
    case 1: return 'Load it on the vehicle';
    case 3: return 'Record the delivery';
    case 5: return life.carrier_partial ? 'Bring the rest back (return leg)' : 'Waiting for the customer to confirm';
    case 4: return 'Rejected: bring the goods back';
    case 7: return 'Delivery failed: bring the goods back';
    case 9: return 'Returning: the issuer confirms the return';
    default: return '—';
  }
}

export interface PackagingRow { packagingType: number; quantity: number; otherPackagingTypeTitle?: string | null }

/** What the driver must still supply before a leg can be filed; empty means it can go. */
export function ownLegProblems(
  action: OwnScanAction,
  f: { vehicle?: string; transportType?: number; outcome?: 'FULL' | 'PARTIAL' | 'NONE'; packaging?: PackagingRow[] },
): string[] {
  const out: string[] = [];
  if (action === 'load') {
    if (!f.vehicle?.trim()) out.push('Enter the vehicle plate.');
    if (!f.transportType || f.transportType < 1 || f.transportType > 7) out.push('Choose the vehicle type.');
  } else {
    if (!f.outcome) out.push('Choose what was delivered.');
    if (f.outcome === 'PARTIAL') {
      const rows = f.packaging ?? [];
      if (!rows.length) out.push('List the packages that were delivered.');
      for (const p of rows) {
        if (!(p.quantity > 0)) out.push('Each package count must be greater than 0.');
        if (p.packagingType === 6 && !p.otherPackagingTypeTitle?.trim()) out.push('Name the "Other" package type.');
      }
    }
  }
  return out;
}

/** One leg the phone holds until it reaches us; the token makes a resend replay instead of duplicate. */
export interface OutboxItem {
  clientToken: string;
  workspaceId: string;
  kind: 'own' | 'inbound';
  subjectId: string;
  label: string;
  eventTimestamp: string;
  issuedOffline: boolean;
  own?: {
    eventType: 'RegisterTransfer' | 'ConfirmOutcome';
    outcome?: 'FULL' | 'PARTIAL' | 'NONE';
    details: Record<string, unknown>;
    packaging: PackagingRow[];
  };
  inbound?: { kind: 'confirm' } | { kind: 'reject'; reason: string };
  /** Set once the leg is stored; only the AADE filing is left. */
  eventId?: string;
  lastError?: string;
}

/** A request that never got an answer; a refusal with a message is an answer. */
export function isNetworkFailure(err: unknown, online: boolean): boolean {
  if (!online) return true;
  const msg = String((err as { message?: string })?.message ?? err ?? '');
  return /failed to fetch|network ?error|load failed|networkerror|fetch failed|timeout|aborted/i.test(msg);
}
