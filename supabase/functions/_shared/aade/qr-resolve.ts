import { groupIdCandidates, parseDeliveryStatus, parseGroupQrDetails } from '../fiscal/delivery-lifecycle.ts';
import { mydataFetch } from './mydata-endpoint.ts';

const TIMEOUT_MS = 30_000;
export const MAX_GROUP_MEMBERS = 30;

export interface MydataCreds { aade_user_id: string; subscription_key: string }

export type QrResolution =
  | { kind: 'note'; qrUrl: string; mark: string }
  | { kind: 'group'; qrUrl: string; groupId: string | null; expiresAt: string | null; members: { qrUrl: string; mark: string | null }[] }
  | { kind: 'unknown'; qrUrl: string; reason: string };

const headers = (c: MydataCreds) => ({ 'aade-user-id': c.aade_user_id, 'Ocp-Apim-Subscription-Key': c.subscription_key });

async function markOf(base: string, creds: MydataCreds, qrUrl: string): Promise<{ mark: string | null; error?: string }> {
  const res = await mydataFetch(`${base}/GetDeliveryNoteStatus?${new URLSearchParams({ qrUrl })}`, {
    headers: headers(creds), signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await res.text().catch(() => '');
  if (res.status === 401 || res.status === 403) throw new Error(`AADE refused the myDATA credentials (${res.status}).`);
  if (!res.ok) return { mark: null, error: `GetDeliveryNoteStatus answered HTTP ${res.status}` };
  const mark = parseDeliveryStatus(text).invoiceMark;
  return { mark: mark && /^\d+$/.test(mark) ? mark : null };
}

/** A scanned AADE QR is one movement or a group of them; a group expands to its members' MARKs. */
export async function resolveAadeQr(base: string, creds: MydataCreds, qrUrl: string): Promise<QrResolution> {
  const single = await markOf(base, creds, qrUrl);
  if (single.mark) return { kind: 'note', qrUrl, mark: single.mark };

  for (const groupId of groupIdCandidates(qrUrl)) {
    const res = await mydataFetch(`${base}/RequestGroupQRDetails?${new URLSearchParams({ groupId })}`, {
      headers: headers(creds), signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await res.text().catch(() => '');
    if (!res.ok) continue;
    const g = parseGroupQrDetails(text);
    if (!g.qrUrls.length) continue;
    const members: { qrUrl: string; mark: string | null }[] = [];
    for (const u of g.qrUrls.slice(0, MAX_GROUP_MEMBERS)) members.push({ qrUrl: u, mark: (await markOf(base, creds, u)).mark });
    return { kind: 'group', qrUrl, groupId: g.groupId ?? groupId, expiresAt: g.expiresAt, members };
  }
  return { kind: 'unknown', qrUrl, reason: single.error ?? 'AADE knows no movement or group for this QR under your ΑΦΜ.' };
}
