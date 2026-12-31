import type { SupabaseClient } from '@supabase/supabase-js';
import { parseEn16931, type ParsedEn16931 } from '../finance/en16931-parse.ts';
import { AccessPointError, storecove, type PeppolCredentials } from './storecove.ts';

const MAX_PER_RUN = 60;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const AADE_UNIT: Record<string, number> = { C62: 1, H87: 1, EA: 1, XPP: 1, KGM: 2, LTR: 3, MTR: 4, MTK: 5, MTQ: 6 };
const vatKey = (v: string | null | undefined) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^[A-Z]{2}(?=[0-9A-Z]*[0-9])/, '');

export interface PeppolReceived {
  received: number;
  matched: number;
  delivery_updates: number;
  remaining: boolean;
  error: string | null;
}

interface QueueItem { guid: string; body?: string }
interface Original { legalEntityId?: number; direction?: string; original?: string }

/** The value of the first `document_guid` anywhere in an event: its envelope is not in the published API file. */
export function documentGuidOf(body: string | undefined): string | null {
  let found: string | null = null;
  const walk = (v: unknown): void => {
    if (found || v === null || typeof v !== 'object') return;
    for (const [k, x] of Object.entries(v)) {
      if (k === 'document_guid' && typeof x === 'string' && x) { found = x; return; }
      walk(x);
    }
  };
  try { walk(JSON.parse(body ?? 'null')); } catch { return null; }
  return found;
}

export function decodeOriginal(original: string): string {
  const text = original.trim();
  if (text.startsWith('<')) return text;
  return new TextDecoder().decode(Uint8Array.from(atob(text.replace(/\s/g, '')), (c) => c.charCodeAt(0))).replace(/^\uFEFF/, '').trim();
}

export function greekNumber(id: string | null): { docType: string; series: string; aa: string } | null {
  const p = String(id ?? '').split('|');
  return p.length === 6 && /^\d{9}$/.test(p[0]) ? { docType: p[3], series: p[4], aa: p[5] } : null;
}

export function inboundRowOf(parsed: ParsedEn16931, xml: string, guid: string, receivedAt: string) {
  const greek = greekNumber(parsed.number);
  const credit = parsed.kind === 'credit_note';
  const lines = parsed.lines.map((l, i) => ({
    line_number: i + 1,
    item_code: null,
    item_description: l.name || null,
    quantity: l.quantity,
    measurement_unit: l.unitCode ? AADE_UNIT[l.unitCode] ?? null : null,
    net_value: l.net,
    vat_category: null,
    vat_amount: l.net !== null && l.vatPercent !== null ? Math.round(l.net * l.vatPercent) / 100 : null,
    comments: null,
  }));
  const lineNet = lines.reduce((s, l) => s + (l.net_value ?? 0), 0);
  return {
    source: 'peppol',
    source_format: 'en16931_ubl',
    delivery_channel: 'peppol',
    status: 'new',
    doc_type: greek?.docType ?? (credit ? '14.31' : null),
    series: greek?.series ?? null,
    aa: greek?.aa ?? null,
    supplier_invoice_number: greek ? `${greek.series} ${greek.aa}`.trim() : parsed.number,
    issuer_vat: parsed.supplier.vat,
    issuer_name: parsed.supplier.name,
    issuer_country: parsed.supplier.country,
    issue_date: parsed.issueDate,
    currency: parsed.currency ?? 'EUR',
    total_net: parsed.totals.net,
    total_vat: parsed.totals.vat,
    total_gross: parsed.totals.gross,
    lines,
    lines_source: lines.length ? 'document' : 'none',
    lines_reconciled: parsed.totals.net !== null && Math.abs(lineNet - parsed.totals.net) <= 0.02,
    received_at: receivedAt,
    source_ref: { peppol_guid: guid, ...(parsed.mark && /^\d+$/.test(parsed.mark) ? { mark: parsed.mark } : {}) },
    raw: { en16931_xml: xml, en16931_parsed: parsed },
  };
}

async function store(db: SupabaseClient, workspaceId: string, guid: string, xml: string): Promise<'received' | 'matched'> {
  const { data: seen, error: seenErr } = await db.from('inbound_documents').select('id')
    .eq('workspace_id', workspaceId).eq('source_ref->>peppol_guid', guid).limit(1);
  if (seenErr) throw new Error(seenErr.message);
  if (seen?.length) return 'matched';

  const now = new Date().toISOString();
  const parsed = parseEn16931(xml);
  // Kept and shown for a person to look at: deleting the only copy of an invoice is not an option.
  const row = parsed ? inboundRowOf(parsed, xml, guid, now) : {
    source: 'peppol', source_format: 'other', delivery_channel: 'peppol', status: 'unconfirmed', lines: [], lines_source: 'none',
    received_at: now, source_ref: { peppol_guid: guid }, raw: { en16931_xml: xml, en16931_parse_error: 'unreadable' },
  };

  if (parsed) {
    const mark = (row.source_ref as { mark?: string }).mark;
    const number = (row as { supplier_invoice_number?: string | null }).supplier_invoice_number;
    const filters = [mark && `mark.eq.${mark}`, number && `supplier_invoice_number.eq."${number.replace(/["\\]/g, '\\$&')}"`].filter(Boolean).join(',');
    if (filters) {
      const { data, error } = await db.from('inbound_documents').select('id, mark, issuer_vat, source_ref, raw')
        .eq('workspace_id', workspaceId).neq('source', 'peppol').neq('status', 'dismissed').or(filters);
      if (error) throw new Error(error.message);
      const held = (data ?? []).find((h) => (mark && h.mark === mark) || (!!parsed.supplier.vat && vatKey(h.issuer_vat) === vatKey(parsed.supplier.vat)));
      if (held) {
        const { error: upErr } = await db.from('inbound_documents').update({
          source_ref: { ...(held.source_ref ?? {}), peppol_guid: guid },
          raw: { ...(held.raw ?? {}), en16931_xml: xml, en16931_parsed: parsed },
        }).eq('id', held.id).eq('workspace_id', workspaceId);
        if (upErr) throw new Error(upErr.message);
        return 'matched';
      }
    }
  }

  const { error } = await db.from('inbound_documents').insert({ ...row, workspace_id: workspaceId });
  if (error && error.code !== '23505') throw new Error(error.message);
  return error ? 'matched' : 'received';
}

async function recordDelivery(db: SupabaseClient, workspaceId: string, creds: PeppolCredentials, body: string): Promise<boolean> {
  const guids = [...new Set((body.match(UUID) ?? []).map((g) => g.toLowerCase()))];
  if (!guids.length) return false;
  const { data, error } = await db.from('peppol_transmissions').select('id, submission_guid')
    .eq('workspace_id', workspaceId).in('submission_guid', guids).in('status', ['submitted', 'unknown', 'sending']).limit(1);
  if (error) throw new Error(error.message);
  if (!data?.length) return false;
  return (await refreshDelivery(db, creds, data[0], body)) !== 'submitted';
}

/** Evidence means the document reached the receiver; an event that names a failure means it did not. */
export async function refreshDelivery(
  db: SupabaseClient, creds: PeppolCredentials, t: { id: string; submission_guid: string }, event = '',
): Promise<'delivered' | 'failed' | 'submitted'> {
  let evidence: Record<string, unknown> | null = null;
  try {
    evidence = await storecove<Record<string, unknown>>(creds.apiKey, 'GET', `/document_submissions/${encodeURIComponent(t.submission_guid)}/evidence`);
  } catch (e) {
    if (!(e instanceof AccessPointError) || e.status !== 404) throw e;
  }
  const failed = !evidence && /"(?:event|event_type|status)"\s*:\s*"[^"]*(?:fail|error|reject)/i.test(event);
  if (!evidence && !failed) return 'submitted';
  const { documents: _documents, ...kept } = evidence ?? {};
  const { error } = await db.from('peppol_transmissions').update({
    status: evidence ? 'delivered' : 'failed', evidence: evidence ? kept : null,
    error: failed ? event.slice(0, 600) : null, updated_at: new Date().toISOString(),
  }).eq('id', t.id);
  if (error) throw new Error(error.message);
  return evidence ? 'delivered' : 'failed';
}

/** Drains the access point's queue. An item leaves the queue only after its document is saved here. */
export async function receivePeppol(db: SupabaseClient, workspaceId: string, creds: PeppolCredentials): Promise<PeppolReceived> {
  const out: PeppolReceived = { received: 0, matched: 0, delivery_updates: 0, remaining: false, error: null };
  try {
    for (let i = 0; ; i++) {
      const item = await storecove<QueueItem>(creds.apiKey, 'GET', '/webhook_instances/');
      if (!item?.guid) break;
      if (i >= MAX_PER_RUN) { out.remaining = true; break; }
      const guid = documentGuidOf(item.body);
      let doc: Original | null = null;
      if (guid) {
        try {
          doc = await storecove<Original>(creds.apiKey, 'GET', `/received_documents/${encodeURIComponent(guid)}/original`);
        } catch (e) {
          if (!(e instanceof AccessPointError) || e.status !== 404) throw e;
        }
      }
      if (doc && doc.direction !== 'out' && !doc.original) throw new Error('Storecove announced a document but returned nothing for it.');
      if (guid && doc?.original && doc.direction !== 'out') {
        if (Number(doc.legalEntityId) !== creds.legalEntityId) {
          throw new Error('The next document in this Storecove account belongs to another business. Each business needs its own Storecove account here.');
        }
        out[await store(db, workspaceId, guid, decodeOriginal(doc.original))]++;
      } else if (await recordDelivery(db, workspaceId, creds, item.body ?? '')) {
        out.delivery_updates++;
      }
      await storecove(creds.apiKey, 'DELETE', `/webhook_instances/${encodeURIComponent(item.guid)}`);
    }
  } catch (e) {
    out.error = e instanceof Error ? e.message : String(e);
  }
  const { error } = await db.from('workspace_peppol_credentials').update({
    last_error: out.error?.slice(0, 300) ?? null, ...(out.error ? {} : { last_received_at: new Date().toISOString() }),
  }).eq('workspace_id', workspaceId);
  if (error) console.error('[peppol] the connection state could not be saved', workspaceId, error.message);
  return out;
}
