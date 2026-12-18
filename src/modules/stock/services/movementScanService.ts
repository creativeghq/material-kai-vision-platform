import { supabase } from '@/integrations/supabase/client';
import { edgeError } from '@/utils/edgeError';
import { deliveryLifecycleService, type DeliveryTransmitResult } from '@/modules/finance/services/deliveryLifecycleService';
import { isNetworkFailure, type OutboxItem, type ScanIndex } from '../movementScanRules';

const INDEX_KEY = (ws: string) => `movementScan.index.${ws}`;
const OUTBOX_KEY = (ws: string) => `movementScan.outbox.${ws}`;

const readJson = <T>(key: string, fallback: T): T => {
  try { const v = localStorage.getItem(key); return v ? (JSON.parse(v) as T) : fallback; } catch { return fallback; }
};
const writeJson = (key: string, value: unknown) => {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full or blocked: the leg stays in memory */ }
};

export type SubmitOutcome =
  | { status: 'filed'; mark?: string }
  | { status: 'queued'; reason: string }
  | { status: 'refused'; reason: string }
  | { status: 'unclear'; reason: string };

async function recordLeg(item: OutboxItem): Promise<string> {
  if (item.kind === 'own' && item.own) {
    const { data, error } = await supabase.rpc('record_delivery_event', {
      p_note: item.subjectId,
      p_event_type: item.own.eventType,
      p_actor_role: 'carrier',
      p_outcome: item.own.outcome ?? null,
      p_details: item.own.details,
      p_packaging: item.own.packaging,
      p_event_timestamp: item.eventTimestamp,
      p_issued_offline: item.issuedOffline,
      p_client_token: item.clientToken,
    });
    if (error) throw error;
    return (data as unknown as { event_id: string }).event_id;
  }
  if (item.kind === 'inbound' && item.inbound) {
    const answer = item.inbound;
    const common = {
      p_doc: item.subjectId, p_event_timestamp: item.eventTimestamp,
      p_issued_offline: item.issuedOffline, p_client_token: item.clientToken,
    };
    const { data, error } = answer.kind === 'confirm'
      ? await supabase.rpc('confirm_inbound_receipt', { ...common, p_counts: (answer.counts ?? null) as never })
      : answer.kind === 'collect'
        ? await supabase.rpc('record_inbound_collection', {
          ...common, p_vehicle_number: answer.vehicle, p_transport_type: answer.transportType,
        })
        : await supabase.rpc('record_inbound_delivery_event', {
          ...common, p_event_type: 'Rejection', p_outcome: null, p_rejection_reason: answer.reason,
        });
    if (error) throw error;
    return (data as unknown as { event_id: string }).event_id;
  }
  throw new Error('Nothing to record');
}

const fromTransmit = (r: DeliveryTransmitResult): SubmitOutcome => {
  if (r.ok) return { status: 'filed', mark: r.mark };
  if (r.outcome === 'refused') return { status: 'refused', reason: (r.errors ?? []).join(' · ') || 'AADE refused it.' };
  return { status: 'unclear', reason: `${r.error ?? ''} Check it with AADE before sending again.`.trim() };
};

export type AadeQrTarget =
  | { kind: 'note'; mark: string }
  | { kind: 'group'; expiresAt: string | null; members: { qrUrl: string; mark: string | null }[] }
  | { kind: 'unknown'; reason: string };

export const movementScanService = {
  /** Pulls a scanned movement (or every member of a scanned group) from myAADE into this workspace. */
  async fetchFromAade(workspaceId: string, qrUrl: string): Promise<{ target: AadeQrTarget | null; inserted: number }> {
    const { data, error } = await supabase.functions.invoke('finance-inbound-sync', {
      body: { workspace_id: workspaceId, qr_url: qrUrl },
    });
    if (error) throw await edgeError(error);
    const r = (data as { results?: { error?: string; inserted?: number; target?: AadeQrTarget; skipped?: string }[] })?.results?.[0];
    if (!r) throw new Error('Your myDATA connection is not set up for this workspace (Profile → Keys → myDATA Inbox).');
    if (r.error) throw new Error(r.error);
    if (r.skipped) throw new Error(r.skipped === 'not_entitled' ? 'The Finance module is not enabled for this workspace.' : r.skipped);
    return { target: r.target ?? null, inserted: r.inserted ?? 0 };
  },

  async loadIndex(workspaceId: string): Promise<ScanIndex> {
    const { data, error } = await supabase.rpc('movement_scan_index', { p_workspace: workspaceId });
    if (error) throw error;
    const index = data as unknown as ScanIndex;
    writeJson(INDEX_KEY(workspaceId), index);
    return index;
  },

  cachedIndex(workspaceId: string): ScanIndex | null {
    return readJson<ScanIndex | null>(INDEX_KEY(workspaceId), null);
  },

  outbox(workspaceId: string): OutboxItem[] {
    return readJson<OutboxItem[]>(OUTBOX_KEY(workspaceId), []);
  },

  saveOutbox(workspaceId: string, items: OutboxItem[]) {
    writeJson(OUTBOX_KEY(workspaceId), items);
  },

  /** Record, then file. Without a connection the leg waits on the phone, marked offline (Α.1123). */
  async submit(item: OutboxItem): Promise<SubmitOutcome> {
    const online = typeof navigator === 'undefined' ? true : navigator.onLine;
    const keep = (patch: Partial<OutboxItem>, reason: string): SubmitOutcome => {
      const rest = this.outbox(item.workspaceId).filter((i) => i.clientToken !== item.clientToken);
      this.saveOutbox(item.workspaceId, [...rest, { ...item, ...patch }]);
      return { status: 'queued', reason };
    };
    const drop = () => this.saveOutbox(item.workspaceId,
      this.outbox(item.workspaceId).filter((i) => i.clientToken !== item.clientToken));

    let eventId = item.eventId;
    if (!eventId) {
      if (!online) return keep({ issuedOffline: true }, 'No connection. The leg is kept on this phone and filed when the connection returns.');
      try {
        eventId = await recordLeg(item);
      } catch (e) {
        if (isNetworkFailure(e, typeof navigator === 'undefined' ? true : navigator.onLine)) {
          return keep({ issuedOffline: true }, 'The connection dropped. The leg is kept on this phone and filed when it returns.');
        }
        drop();
        return { status: 'refused', reason: (e as Error).message };
      }
    }
    try {
      const out = fromTransmit(await deliveryLifecycleService.transmit(eventId));
      drop();
      return out;
    } catch (e) {
      if (isNetworkFailure(e, typeof navigator === 'undefined' ? true : navigator.onLine)) {
        return keep({ eventId }, 'Recorded. It is filed with AADE when the connection returns.');
      }
      drop();
      return { status: 'refused', reason: (e as Error).message };
    }
  },

  /** Sends what the phone is holding, oldest first; stops at the first leg that still cannot travel. */
  async flush(workspaceId: string): Promise<{ sent: number; failed: { label: string; reason: string }[] }> {
    let sent = 0;
    const failed: { label: string; reason: string }[] = [];
    const items = [...this.outbox(workspaceId)].sort((a, b) => a.eventTimestamp.localeCompare(b.eventTimestamp));
    for (const item of items) {
      const r = await this.submit(item);
      if (r.status === 'queued') break;
      if (r.status === 'filed') sent += 1;
      else failed.push({ label: item.label, reason: r.reason });
    }
    return { sent, failed };
  },

};
