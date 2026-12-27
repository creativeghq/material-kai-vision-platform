/** What a scanned movement QR is and what the person holding the phone may do with it (#621). Import-free. */
import type { InboundMovementLine, InboundReceipt, ReceiptCountInput } from './inboundReceiptRules';

export interface OwnMovementEntry {
  kind: 'own';
  id: string;
  qr_url: string;
  label: string | null;
  counterparty: string | null;
  ship_to: string | null;
  vehicle_number: string | null;
  transport_date: string | null;
  /** Absent on an index cached before the field existed: our own vehicle. */
  transported_by?: 'own' | 'carrier';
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
  vehicle_number?: string | null;
  lines?: InboundMovementLine[];
  receipt: InboundReceipt;
  /** Our own vehicle collecting it: the carrier leg we filed, if any. */
  collection?: InboundCollection | null;
}

export interface InboundCollection {
  state: 'recorded' | 'filing' | 'unclear' | 'filed';
  event_id: string;
  mark: string | null;
  vehicle_number: string | null;
  transmission_error: string | null;
}

/** An AADE group QR (GenerateGroupQRCode) we created over several of our own movements. */
export interface ScanGroup { group_qr_url: string; qr_urls: string[]; expires_at: string | null }

export interface ScanIndex {
  own: OwnMovementEntry[];
  inbound: InboundMovementEntry[];
  groups?: ScanGroup[];
  as_of: string;
}

export type GroupMember = { qrUrl: string; entry: OwnMovementEntry | InboundMovementEntry | null };

export type ScanResolution =
  | { kind: 'own'; entry: OwnMovementEntry }
  | { kind: 'inbound'; entry: InboundMovementEntry }
  | { kind: 'group'; raw: string; members: GroupMember[]; expiresAt: string | null }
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
  const group = index?.groups?.find((g) => qrKey(g.group_qr_url) === key);
  if (group) return { kind: 'group', raw: String(raw).trim(), members: groupMembers(group.qr_urls, index), expiresAt: group.expires_at };
  return { kind: 'unknown', raw: String(raw).trim(), isAade: isAadeLink(raw) };
}

export function groupMembers(qrUrls: string[], index: ScanIndex | null): GroupMember[] {
  return qrUrls.map((u) => {
    const k = qrKey(u);
    return { qrUrl: u, entry: index?.own.find((e) => qrKey(e.qr_url) === k) ?? index?.inbound.find((e) => qrKey(e.qr_url) === k) ?? null };
  });
}

/** Supplier movements in a group that can still be confirmed in full without counting. */
export function confirmableMembers(members: GroupMember[]): InboundMovementEntry[] {
  return members.flatMap((m) => (m.entry?.kind === 'inbound' && !m.entry.cancelled && m.entry.receipt.state === 'awaiting'
    && !collectionBlocksReceipt(m.entry.collection) ? [m.entry] : []));
}

export function collectionActions(c: Pick<InboundCollection, 'state'> | null | undefined): ('file' | 'discard' | 'check')[] {
  if (c?.state === 'recorded') return ['file', 'discard'];
  return c?.state === 'unclear' ? ['check'] : [];
}

/** AADE takes the legs in order, so the receipt waits until the collection is filed or withdrawn. */
export function collectionBlocksReceipt(c: Pick<InboundCollection, 'state'> | null | undefined): boolean {
  return !!c && c.state !== 'filed';
}

/** "Everything arrived" is a count too: every line the document states, at the quantity it states. */
export function fullCounts(lines: InboundMovementLine[] | undefined): ReceiptCountInput[] {
  return (lines ?? []).flatMap((l) => (l.line_number != null && l.quantity != null && l.quantity >= 0
    ? [{ line_number: l.line_number, counted_qty: Number(l.quantity), damaged_qty: 0 }] : []));
}

export function groupLegMembers(members: GroupMember[], action: OwnScanAction): OwnMovementEntry[] {
  const at = action === 'load' ? 1 : 3;
  return members.flatMap((m) => (m.entry?.kind === 'own' && m.entry.transported_by !== 'carrier' && m.entry.lifecycle.status_code === at ? [m.entry] : []));
}

export interface VanRun { key: string; date: string | null; vehicle: string | null; movements: OwnMovementEntry[] }

export function vanRuns(own: OwnMovementEntry[]): VanRun[] {
  const runs = new Map<string, VanRun>();
  for (const e of own) {
    if (e.transported_by === 'carrier' || ![1, 3].includes(e.lifecycle.status_code)) continue;
    const vehicle = e.vehicle_number?.replace(/[\s-]/g, '').toUpperCase() || null;
    const key = `${e.transport_date ?? ''}|${vehicle ?? ''}`;
    const run = runs.get(key) ?? { key, date: e.transport_date, vehicle, movements: [] };
    run.movements.push(e);
    runs.set(key, run);
  }
  return [...runs.values()].sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999') || Number(!a.vehicle) - Number(!b.vehicle) || (a.vehicle ?? '').localeCompare(b.vehicle ?? ''));
}

/** Our vehicle collects a supplier's movement: we file the carrier leg once, before the receipt. */
export function canCollect(e: Pick<InboundMovementEntry, 'cancelled' | 'receipt' | 'collection'>): boolean {
  return !e.cancelled && e.receipt.state === 'awaiting' && !e.collection;
}

export type OwnScanAction = 'load' | 'deliver';

/** Our own movement, scanned by our driver: we are the carrier. AADE §3.2.1/§3.2.2. */
export function ownScanActions(life: OwnMovementEntry['lifecycle'] | null, by: OwnMovementEntry['transported_by'] = 'own'): OwnScanAction[] {
  if (!life || by === 'carrier') return [];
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

export function nextStepLabel(life: OwnMovementEntry['lifecycle'], by: OwnMovementEntry['transported_by'] = 'own'): string {
  if (life.events_pending_transmission > 0) return 'File the recorded legs with AADE';
  if (by === 'carrier' && life.status_code === 1) return 'Waiting for the carrier to load';
  if (by === 'carrier' && life.status_code === 3) return 'Waiting for the carrier to deliver';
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
  inbound?:
  | { kind: 'confirm'; counts?: ReceiptCountInput[] }
  | { kind: 'reject'; reason: string }
  | { kind: 'collect'; vehicle: string; transportType: number };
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
