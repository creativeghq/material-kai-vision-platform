import { authenticate, userHasWorkspaceCapability } from '../_shared/auth.ts';
import { isWorkspaceEntitled } from '../_shared/entitlement.ts';
import { HttpError, withApiLogging } from '../_shared/api-logger.ts';
import { bootstrapForFunction } from '../_shared/secrets-bootstrap.ts';
import { corsHeaders } from '../_shared/cors.ts';
import { jsonResponse } from '../_shared/http.ts';
import { emitFlowEventToWorkspaceRoles } from '../_shared/flow-events.ts';
import {
  buildDeliveryRequest, deliveryRequestProblems, matchHistoryEvent, mydataEnvironmentOf, silenceProvesUnfiled,
  normalizeVat, parseDeliveryResponse, parseDeliveryStatus, buildGroupQrRequest, parseGroupQrResponse,
  type DeliveryEventForFiling, type DeliveryNoteForFiling,
} from '../_shared/fiscal/delivery-lifecycle.ts';
import { MydataEndpointRefused, mydataFetch, resolveMydataBase } from '../_shared/aade/mydata-endpoint.ts';

const CALL_TIMEOUT_MS = 45_000;
const RECONCILE_AFTER_MS = 2 * 60_000;

interface Creds { aade_user_id: string; subscription_key: string; base_url: string | null }

async function credentialsFor(service: any, workspaceId: string): Promise<Creds> {
  const { data } = await service
    .from('workspace_inbound_credentials')
    .select('aade_user_id, subscription_key, base_url, enabled')
    .eq('workspace_id', workspaceId)
    .maybeSingle();
  if (!data?.enabled || !data.aade_user_id || !data.subscription_key) {
    throw new HttpError(400, 'Your ΑΑΔΕ myDATA credentials are not configured. Add your own user id and '
      + 'subscription key under Profile → Keys → myDATA Inbox. Lifecycle legs are filed under the '
      + 'business\'s own credentials, never the platform\'s.');
  }
  return data as Creds;
}

function aadeHeaders(creds: Creds): Record<string, string> {
  return {
    'aade-user-id': creds.aade_user_id,
    'Ocp-Apim-Subscription-Key': creds.subscription_key,
  };
}

async function baseOf(creds: Creds): Promise<string> {
  try {
    return await resolveMydataBase(creds.base_url);
  } catch (e) {
    if (e instanceof MydataEndpointRefused) throw new HttpError(400, e.message);
    throw e;
  }
}

type Subject = DeliveryNoteForFiling & {
  id: string; workspace_id: string; delivery_note_number: string | null; fiscal_cancellation_mark: string | null;
  /** Set for a supplier's movement we RECEIVED; legs then key on inbound_document_id. */
  inbound: boolean; issuer_vat: string | null;
};

async function loadNote(service: any, noteId: string): Promise<Subject | null> {
  const { data } = await service
    .from('delivery_notes')
    .select('id, workspace_id, delivery_note_number, fiscal_mark, fiscal_aade_qr_url, fiscal_cancellation_mark')
    .eq('id', noteId).maybeSingle();
  return data ? { ...data, inbound: false, issuer_vat: null } : null;
}

async function loadInbound(service: any, docId: string): Promise<Subject | null> {
  const { data } = await service
    .from('inbound_documents')
    .select('id, workspace_id, series, aa, mark, qr_code_url, cancelled_by_mark, issuer_vat, is_delivery_note')
    .eq('id', docId).maybeSingle();
  if (!data?.is_delivery_note) return null;
  return {
    id: data.id, workspace_id: data.workspace_id,
    delivery_note_number: [data.series, data.aa].filter(Boolean).join('-') || null,
    fiscal_mark: data.mark ?? null, fiscal_aade_qr_url: data.qr_code_url ?? null,
    fiscal_cancellation_mark: data.cancelled_by_mark ?? null,
    inbound: true, issuer_vat: data.issuer_vat ?? null,
  };
}

const subjectColumn = (s: Subject) => (s.inbound ? 'inbound_document_id' : 'delivery_note_id');

async function ourVatFor(service: any, workspaceId: string): Promise<string> {
  const { data } = await service
    .from('finance_settings').select('business_vat').eq('workspace_id', workspaceId).maybeSingle();
  return normalizeVat(data?.business_vat);
}

/** A party that is not the issuer names the issuer, or AADE cannot find the mark. */
async function fetchStatus(creds: Creds, mark: string, issuerVat?: string | null) {
  const base = await baseOf(creds);
  const q = new URLSearchParams({ mark });
  if (issuerVat) q.set('issuerVatNumber', normalizeVat(issuerVat));
  const res = await mydataFetch(`${base}/GetDeliveryNoteStatus?${q}`, {
    method: 'GET',
    headers: aadeHeaders(creds),
    signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
  }).catch((e) => {
    if (e instanceof MydataEndpointRefused) throw new HttpError(502, e.message);
    throw e;
  });
  if (!res.ok) {
    await res.body?.cancel();
    throw new HttpError(res.status === 401 || res.status === 403 ? 400 : 502,
      `AADE GetDeliveryNoteStatus answered HTTP ${res.status}.`);
  }
  return parseDeliveryStatus(await res.text().catch(() => ''));
}

async function importHistory(service: any, noteId: string, status: { history: unknown[] }): Promise<number> {
  if (!status.history.length) return 0;
  const { data, error } = await service.rpc('import_movement_history', { p_note: noteId, p_events: status.history });
  if (error) throw new HttpError(500, `AADE answered, but saving its history failed: ${error.message}`);
  return Number(data ?? 0);
}

async function syncMovements(service: any, userId: string, body: Record<string, unknown> | null): Promise<Response> {
  const ids = Array.isArray(body?.delivery_note_ids) ? [...new Set((body!.delivery_note_ids as unknown[]).map(String))] : [];
  if (!ids.length || ids.length > GROUP_MAX) throw new HttpError(400, `Send 1 to ${GROUP_MAX} delivery notes.`);
  const { data: notes, error } = await service.from('delivery_notes').select('id, workspace_id, fiscal_mark').in('id', ids);
  if (error) throw new HttpError(500, error.message);
  const workspaceId = notes?.[0]?.workspace_id;
  if (!workspaceId || notes.length !== ids.length || notes.some((n: any) => n.workspace_id !== workspaceId)) throw new HttpError(404, 'not found');
  await legGate(service, userId, workspaceId);
  const open = notes.filter((n: any) => n.fiscal_mark);
  const creds = await credentialsFor(service, workspaceId);
  let checked = 0;
  let imported = 0;
  for (const n of open as { id: string; fiscal_mark: string }[]) {
    try {
      imported += await importHistory(service, n.id, await fetchStatus(creds, n.fiscal_mark));
      checked += 1;
    } catch (e) {
      return jsonResponse({ ok: false, checked, imported, remaining: open.length - checked, error: (e as Error).message });
    }
  }
  return jsonResponse({ ok: true, checked, imported });
}

const GROUP_MAX = 30;

async function legGate(service: any, userId: string, workspaceId: string) {
  if (!(await userHasWorkspaceCapability(service, userId, workspaceId, 'movement.record'))) throw new HttpError(404, 'not found');
  if (!(await isWorkspaceEntitled(service, workspaceId, 'sales-finance'))) {
    throw new HttpError(402, 'The Finance module is not enabled for this workspace');
  }
}

/** AADE GenerateGroupQRCode over several of OUR movements, so a carrier or customer scans one code for all of them. */
async function generateGroupQr(service: any, userId: string, body: Record<string, unknown> | null): Promise<Response> {
  const ids = Array.isArray(body?.delivery_note_ids) ? [...new Set((body!.delivery_note_ids as unknown[]).map(String))] : [];
  if (ids.length < 2) throw new HttpError(400, 'A group QR needs at least two delivery notes.');
  if (ids.length > GROUP_MAX) throw new HttpError(400, `A group QR takes at most ${GROUP_MAX} delivery notes here.`);
  const { data: notes } = await service.from('delivery_notes')
    .select('id, workspace_id, delivery_note_number, fiscal_aade_qr_url, fiscal_cancellation_mark, status')
    .in('id', ids);
  if (!notes || notes.length !== ids.length) throw new HttpError(404, 'not found');
  const workspaceId = notes[0].workspace_id;
  if (notes.some((n: any) => n.workspace_id !== workspaceId)) throw new HttpError(404, 'not found');
  await legGate(service, userId, workspaceId);
  const bad = notes.filter((n: any) => !n.fiscal_aade_qr_url || n.fiscal_cancellation_mark || ['void', 'draft'].includes(n.status));
  if (bad.length) {
    throw new HttpError(409, `${bad.map((n: any) => n.delivery_note_number ?? n.id).join(', ')}: not transmitted to AADE or cancelled, so it has no live QR to group.`);
  }
  const envs = new Set(notes.map((n: any) => mydataEnvironmentOf(n.fiscal_aade_qr_url)));
  if (envs.size > 1) throw new HttpError(409, 'These notes were issued in different AADE environments and cannot share a group.');

  const creds = await credentialsFor(service, workspaceId);
  const base = await baseOf(creds);
  const legEnv = mydataEnvironmentOf(base);
  const noteEnv = [...envs][0];
  if (noteEnv && legEnv && noteEnv !== legEnv) {
    throw new HttpError(409, `These notes were issued in AADE's ${noteEnv} environment and your myDATA connection points at ${legEnv}.`);
  }
  const qrUrls = ids.map((id) => notes.find((n: any) => n.id === id).fiscal_aade_qr_url as string);
  const res = await mydataFetch(`${base}/GenerateGroupQRCode`, {
    method: 'POST',
    headers: { ...aadeHeaders(creds), 'Content-Type': 'application/xml' },
    body: buildGroupQrRequest(qrUrls),
    signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
  }).catch((e) => {
    if (e instanceof MydataEndpointRefused) throw new HttpError(502, e.message);
    throw new HttpError(502, `AADE GenerateGroupQRCode did not answer (${(e as Error).message}).`);
  });
  const text = await res.text().catch(() => '');
  const out = parseGroupQrResponse(text);
  if (!res.ok || out.statusCode !== 'Success' || !out.groupQrUrl) {
    const why = out.errors.join(' · ') || out.statusCode || `HTTP ${res.status}`;
    throw new HttpError(res.status === 401 || res.status === 403 ? 400 : 502, `AADE did not create the group QR: ${why}`);
  }
  const expiresAt = out.expiresAt && !Number.isNaN(new Date(out.expiresAt).getTime()) ? new Date(out.expiresAt).toISOString() : null;
  const { data: row, error } = await service.from('delivery_note_qr_groups').insert({
    workspace_id: workspaceId, group_qr_url: out.groupQrUrl, qr_urls: qrUrls, delivery_note_ids: ids,
    expires_at: expiresAt, created_by: userId,
  }).select('id').single();
  if (error) throw new HttpError(500, `AADE created the group QR, but saving it failed: ${error.message}. QR: ${out.groupQrUrl}`);
  return jsonResponse({ ok: true, id: row.id, group_qr_url: out.groupQrUrl, count: out.count ?? ids.length, expires_at: expiresAt ?? out.expiresAt });
}

Deno.serve(withApiLogging('finance-mydata-delivery', async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') throw new HttpError(405, 'POST only');
  await bootstrapForFunction();

  const auth = await authenticate(req, { requireUser: true });
  if (!auth.success || !auth.userId) throw new HttpError(401, 'unauthorized');
  const service = auth.supabase;

  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  const action = String(body?.action ?? '');

  if (action === 'group_qr') return await generateGroupQr(service, auth.userId, body);
  if (action === 'sync_movements') return await syncMovements(service, auth.userId, body);

  let note: Subject | null = null;
  let event: (DeliveryEventForFiling & Record<string, any>) | null = null;
  if (action === 'transmit') {
    const eventId = String(body?.event_id ?? '');
    if (!eventId) throw new HttpError(400, 'event_id is required');
    const { data } = await service.from('delivery_note_events').select('*').eq('id', eventId).maybeSingle();
    if (!data) throw new HttpError(404, 'not found');
    event = data;
    note = data.inbound_document_id
      ? await loadInbound(service, String(data.inbound_document_id))
      : await loadNote(service, String(data.delivery_note_id));
  } else if (action === 'status' || action === 'reconcile') {
    const noteId = String(body?.delivery_note_id ?? '');
    const docId = String(body?.inbound_document_id ?? '');
    if (!noteId && !docId) throw new HttpError(400, 'delivery_note_id or inbound_document_id is required');
    note = docId ? await loadInbound(service, docId) : await loadNote(service, noteId);
  } else {
    throw new HttpError(400, `unknown action ${action}`);
  }
  if (!note) throw new HttpError(404, 'not found');

  const workspaceId = note.workspace_id;
  // Legs are not money: a warehouse login files them, under movement.record.
  await legGate(service, auth.userId, workspaceId);
  const { data: routeRow } = await service.from('finance_settings')
    .select('psda_event_route').eq('workspace_id', workspaceId).maybeSingle();
  const route = routeRow?.psda_event_route ?? 'direct_mydata';
  if (route !== 'direct_mydata') {
    throw new HttpError(409, `Movement legs are set to go through "${route}", which cannot carry them: AADE takes `
      + 'loading, delivery and rejection only through each business’ own myDATA connection. Set the route to direct '
      + 'myDATA in Finance → Settings.');
  }

  if (action === 'status') {
    if (!note.fiscal_mark) throw new HttpError(409, 'The movement has no MARK yet, so AADE has no status for it.');
    const creds = await credentialsFor(service, workspaceId);
    const status = await fetchStatus(creds, note.fiscal_mark, note.issuer_vat);
    return jsonResponse({ ok: true, status, imported: note.inbound ? 0 : await importHistory(service, note.id, status) });
  }

  const ourVat = await ourVatFor(service, workspaceId);

  if (action === 'reconcile') {
    if (!note.fiscal_mark) throw new HttpError(409, 'The movement has no MARK yet, so AADE has no history for it.');
    const cutoff = new Date(Date.now() - RECONCILE_AFTER_MS).toISOString();
    const { data: open } = await service.from('delivery_note_events')
      .select('id, event_type, event_timestamp, transmission_claim_token, transmission_claimed_at')
      .eq(subjectColumn(note), note.id)
      .is('transmitted_at', null)
      .not('transmission_claim_token', 'is', null)
      .lt('transmission_claimed_at', cutoff)
      .order('event_timestamp', { ascending: true });
    if (!open?.length) return jsonResponse({ ok: true, resolved: [], released: [] });

    const creds = await credentialsFor(service, workspaceId);
    const status = await fetchStatus(creds, note.fiscal_mark, note.issuer_vat);
    const { data: held } = await service.from('delivery_note_events')
      .select('mark').eq(subjectColumn(note), note.id).not('mark', 'is', null);
    const inUse = new Set<string>((held ?? []).map((r: { mark: string }) => String(r.mark)));
    const resolved: { event_id: string; mark: string }[] = [];
    const released: string[] = [];
    const unclear: string[] = [];

    for (const leg of open) {
      const hit = matchHistoryEvent(
        { event_type: leg.event_type, claimed_at: leg.transmission_claimed_at, event_timestamp: leg.event_timestamp }, ourVat, status.history, inUse,
      );
      const now = new Date().toISOString();
      if (hit?.mark) {
        const { data: stamped } = await service.from('delivery_note_events').update({
          mark: hit.mark, transmitted_at: now, transmission_error: null,
          transmission_indeterminate_at: null, transmission_status_code: 'Success',
        }).eq('id', leg.id).eq('transmission_claim_token', leg.transmission_claim_token)
          .is('transmitted_at', null).select('id');
        if (stamped?.length) { inUse.add(hit.mark); resolved.push({ event_id: leg.id, mark: hit.mark }); }
      } else if (!silenceProvesUnfiled(status)) {
        unclear.push(leg.id);
      } else {
        const { data: freed } = await service.from('delivery_note_events').update({
          transmission_claim_token: null, transmission_claimed_at: null, transmission_indeterminate_at: null,
          transmission_error: 'AADE has no record of this leg, so it was never filed. It can be sent again.',
        }).eq('id', leg.id).eq('transmission_claim_token', leg.transmission_claim_token)
          .is('transmitted_at', null).select('id');
        if (freed?.length) released.push(leg.id);
      }
    }
    return jsonResponse({
      ok: true, resolved, released, unclear, aade_status: status.statusCode,
      ...(unclear.length ? { note: `AADE shows this movement as ${status.statusRaw ?? 'an unreadable status'} but lists no events for it, `
        + 'so it may already hold this leg. Nothing was sent again; look the movement up in myDATAapp.' } : {}),
    });
  }

  if (!event) throw new HttpError(404, 'not found');
  if (event.transmitted_at) {
    return jsonResponse({ ok: true, already: true, mark: event.mark, transmitted_at: event.transmitted_at });
  }
  if (event.transmission_claim_token) {
    const stale = event.transmission_indeterminate_at
      || Date.now() - new Date(event.transmission_claimed_at).getTime() > RECONCILE_AFTER_MS;
    throw new HttpError(409, stale
      ? 'The last attempt to file this leg did not come back with an answer, so AADE may already hold it. '
        + 'Check it with AADE before anything is sent again.'
      : 'This leg is being filed right now.');
  }
  if (note.fiscal_cancellation_mark) throw new HttpError(409, 'This movement was cancelled with AADE; it has no lifecycle to file.');

  const { data: unfiled } = await service.from('delivery_note_events')
    .select('id, event_timestamp, created_at, actor_vat').eq(subjectColumn(note), note.id).is('transmitted_at', null);
  const at = (r: { event_timestamp: string; created_at: string }) =>
    [new Date(r.event_timestamp).getTime(), new Date(r.created_at).getTime()];
  const [ts, cs] = at(event as any);
  const earlier = (unfiled ?? []).some((r: any) => {
    if (r.id === event!.id) return false;
    // Another party's leg is theirs to file; it must not hold ours back.
    if (r.actor_vat && normalizeVat(r.actor_vat) !== ourVat) return false;
    const [t, c] = at(r);
    return t < ts || (t === ts && c < cs);
  });
  if (earlier) throw new HttpError(409, 'An earlier leg of this movement has not been filed yet. File the legs in order.');

  const problems = deliveryRequestProblems(event, note, ourVat);
  if (problems.length) throw new HttpError(400, problems.join(' '));
  const request = buildDeliveryRequest(event, note);
  const creds = await credentialsFor(service, workspaceId);
  const base = await baseOf(creds);
  const noteEnv = mydataEnvironmentOf(note.fiscal_aade_qr_url);
  const legEnv = mydataEnvironmentOf(base);
  if (noteEnv && legEnv && noteEnv !== legEnv) {
    throw new HttpError(409, `This movement was issued in AADE's ${noteEnv} environment and your myDATA connection `
      + `points at ${legEnv}. AADE refuses a leg filed in the other environment; it is not sent.`);
  }

  const alert = (title: string, why: string) => emitFlowEventToWorkspaceRoles(
    workspaceId, ['owner', 'admin', 'accountant', 'warehouse'], 'fiscal_document_rejected',
    (uid) => ({
      type: 'fiscal_document_rejected', user_id: uid, reason: 'movement_leg', title,
      body: `${why} Open the movement to see what happened.`,
      action_url: note!.inbound ? '/warehouse?tab=inbound' : `/finance/delivery-notes/${note!.id}`,
      workspace_id: workspaceId,
    }),
  ).catch(() => {});
  const noteLabel = note.delivery_note_number ?? note.id;

  const token = crypto.randomUUID();
  const claimedAt = new Date().toISOString();
  const { data: claimed, error: claimErr } = await service.from('delivery_note_events').update({
    transmission_claim_token: token, transmission_claimed_at: claimedAt, transmitted_by: auth.userId,
  }).eq('id', event.id).is('transmitted_at', null).is('transmission_claim_token', null).select('id');
  if (claimErr) throw new HttpError(500, claimErr.message);
  if (!claimed?.length) throw new HttpError(409, 'This leg is already being filed.');

  const stamp = (patch: Record<string, unknown>) => service.from('delivery_note_events')
    .update(patch).eq('id', event!.id).eq('transmission_claim_token', token);

  let httpStatus = 0;
  let text = '';
  try {
    const res = await mydataFetch(`${base}/${request.method}`, {
      method: 'POST',
      headers: { ...aadeHeaders(creds), 'Content-Type': 'application/xml' },
      body: request.body,
      signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
    });
    httpStatus = res.status;
    text = await res.text();
  } catch (err) {
    const reason = `The call to AADE ${request.method} did not complete (${(err as Error).message}). AADE may have registered the leg.`;
    await stamp({
      transmission_indeterminate_at: new Date().toISOString(),
      transmission_status_code: httpStatus ? `HTTP ${httpStatus}` : 'no_response',
      transmission_error: reason,
    });
    await alert(`Movement ${noteLabel}: AADE did not answer`, `${reason} Check it with AADE before sending it again.`);
    return jsonResponse({ ok: false, outcome: 'indeterminate', error: reason }, 200);
  }

  const outcome = parseDeliveryResponse(httpStatus, text, request.markField);
  if (outcome.kind === 'accepted') {
    const { error } = await stamp({
      mark: outcome.mark, transmitted_at: new Date().toISOString(), transmission_error: null,
      transmission_indeterminate_at: null, transmission_status_code: outcome.statusCode,
    });
    if (error) {
      await stamp({ transmission_indeterminate_at: new Date().toISOString(),
        transmission_error: `Filed with AADE as MARK ${outcome.mark}, but recording it failed: ${error.message}` });
      return jsonResponse({ ok: false, outcome: 'indeterminate', mark: outcome.mark, error: error.message }, 200);
    }
    return jsonResponse({ ok: true, outcome: 'accepted', mark: outcome.mark });
  }
  if (outcome.kind === 'refused') {
    await stamp({
      transmission_claim_token: null, transmission_claimed_at: null, transmission_indeterminate_at: null,
      transmission_status_code: outcome.statusCode, transmission_error: outcome.errors.join(' · '),
    });
    await alert(`Movement ${noteLabel}: AADE refused the ${request.method} leg`, `AADE answered: ${outcome.errors.join(' · ')}.`);
    return jsonResponse({ ok: false, outcome: 'refused', errors: outcome.errors, status: outcome.statusCode }, 200);
  }
  await stamp({
    transmission_indeterminate_at: new Date().toISOString(),
    transmission_status_code: outcome.statusCode, transmission_error: outcome.reason,
  });
  await alert(`Movement ${noteLabel}: AADE's answer was unclear`, `${outcome.reason} AADE may hold the leg; check before resending.`);
  return jsonResponse({ ok: false, outcome: 'indeterminate', error: outcome.reason }, 200);
}));
