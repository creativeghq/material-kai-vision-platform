import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { corsHeaders } from '../_shared/cors.ts';
import { withApiLogging, HttpError } from '../_shared/api-logger.ts';
import { jsonResponse } from '../_shared/http.ts';
import { authenticate, userHasWorkspaceCapability } from '../_shared/auth.ts';
import { bootstrapForFunction } from '../_shared/secrets-bootstrap.ts';
import { encodeBase64 } from 'https://deno.land/std@0.224.0/encoding/base64.ts';
import { buildCreditNoteInputFromDb, buildInvoiceInputFromDb } from '../_shared/fiscal/invoice-builder.ts';
import { serialiseEn16931Ubl } from '../_shared/fiscal/en16931-ubl.ts';
import { fiscalDate } from '../_shared/fiscal/types.ts';
import { AccessPointError, peppolCredentials, storecove } from '../_shared/peppol/storecove.ts';
import { lookupPeppolDirectory } from '../_shared/peppol/directory.ts';
import { parseParticipant } from '../_shared/peppol/participant.ts';
import { receivePeppol, refreshDelivery } from '../_shared/peppol/receive.ts';

const STALE_CLAIM_MS = 5 * 60_000;
const LIVE = ['issued', 'paid', 'partially_paid', 'overdue'];

interface LegalEntity { id?: number; party_name?: string; peppol_identifiers?: { scheme: string; identifier: string }[] }
interface Subject { key: 'invoice_id' | 'credit_note_id'; id: string; noun: 'invoice' | 'credit note' }
interface Transmission { id: string; idempotency_guid: string; submission_guid: string | null; status: string; updated_at: string; error: string | null }

async function connect(db: SupabaseClient, workspaceId: string, userId: string, body: Record<string, unknown>) {
  if (body.disconnect === true) {
    const { error } = await db.from('workspace_peppol_credentials')
      .update({ enabled: false, updated_by: userId, updated_at: new Date().toISOString() }).eq('workspace_id', workspaceId);
    if (error) throw new HttpError(500, error.message);
    return { ok: true, enabled: false };
  }
  const apiKey = String(body.api_key ?? '').trim();
  const legalEntityId = Number(body.legal_entity_id);
  if (apiKey.length < 16) throw new HttpError(400, 'Paste the Storecove API key.');
  if (!Number.isSafeInteger(legalEntityId) || legalEntityId <= 0) throw new HttpError(400, 'The legal entity ID is a number.');
  let entity: LegalEntity | null;
  try {
    entity = await storecove<LegalEntity>(apiKey, 'GET', `/legal_entities/${legalEntityId}`);
  } catch (e) {
    if (e instanceof AccessPointError && (e.status === 401 || e.status === 403)) throw new HttpError(400, 'Storecove does not accept this API key.');
    if (e instanceof AccessPointError && e.status === 404) throw new HttpError(400, 'This Storecove account has no such legal entity.');
    throw new HttpError(502, 'Storecove could not be reached. Nothing was saved.');
  }
  const { error } = await db.rpc('peppol_store_credentials', {
    p_workspace_id: workspaceId, p_api_key: apiKey, p_legal_entity_id: legalEntityId,
    p_name: entity?.party_name ?? null,
    p_identifiers: (entity?.peppol_identifiers ?? []).map((i) => `${i.scheme} ${i.identifier}`), p_user: userId,
  });
  if (error) throw new HttpError(500, error.message);
  return { ok: true, enabled: true, name: entity?.party_name ?? null, identifiers: entity?.peppol_identifiers?.length ?? 0 };
}

async function participantFor(db: SupabaseClient, company: Record<string, unknown>, vat: string) {
  const known = parseParticipant(company.peppol_participant_id as string | null);
  if (known) return known;
  let listing;
  try { listing = await lookupPeppolDirectory(vat); } catch {
    throw new HttpError(502, 'The Peppol Directory could not be reached. Nothing was sent.');
  }
  const { error } = await db.from('crm_companies').update({
    peppol_participant_id: listing.participant, peppol_accepts_invoices: listing.participant ? listing.acceptsInvoices : null,
    peppol_checked_at: new Date().toISOString(),
  }).eq('id', company.id as string);
  if (error) console.error('[peppol] the lookup could not be saved', error.message);
  return parseParticipant(listing.participant);
}

async function claim(db: SupabaseClient, workspaceId: string, subject: Subject, receiver: string, userId: string): Promise<Transmission> {
  const cols = 'id, idempotency_guid, submission_guid, status, updated_at, error';
  const { data, error } = await db.from('peppol_transmissions')
    .insert({ workspace_id: workspaceId, [subject.key]: subject.id, receiver, sent_by: userId }).select(cols).single();
  if (!error) return data as Transmission;
  if (error.code !== '23505') throw new HttpError(500, error.message);
  // An unanswered send is repeated under the SAME idempotency guid, which the access point refuses to process twice.
  const { data: again, error: againErr } = await db.from('peppol_transmissions')
    .update({ status: 'sending', updated_at: new Date().toISOString() })
    .eq(subject.key, subject.id)
    .or(`status.eq.unknown,and(status.eq.sending,updated_at.lt.${new Date(Date.now() - STALE_CLAIM_MS).toISOString()})`)
    .select(cols).maybeSingle();
  if (againErr) throw new HttpError(500, againErr.message);
  if (!again) throw new HttpError(409, `This ${subject.noun} was already sent through Peppol, or is being sent now.`);
  return again as Transmission;
}

async function send(db: SupabaseClient, workspaceId: string, userId: string, subject: Subject) {
  const { noun } = subject;
  const credit = subject.key === 'credit_note_id';
  const { data: note } = credit
    ? await db.from('credit_notes').select('id, status, fiscal_mark, fiscal_aade_qr_url, invoice_id')
      .eq('id', subject.id).eq('workspace_id', workspaceId).maybeSingle()
    : { data: null };
  if (credit && !note) throw new HttpError(404, 'Credit note not found');
  const { data: inv } = await db.from('invoices')
    .select('id, status, fiscal_mark, fiscal_aade_qr_url, customer_company_id, due_at, issued_at, transport_date')
    .eq('id', note?.invoice_id ?? subject.id).eq('workspace_id', workspaceId).maybeSingle();
  if (!inv) throw new HttpError(404, 'Invoice not found');
  const doc = note ?? inv;
  if (credit ? doc.status !== 'issued' : !LIVE.includes(doc.status)) throw new HttpError(400, `Only an issued ${noun} can be sent.`);
  if (!doc.fiscal_mark) throw new HttpError(400, `File the ${noun} with ΑΑΔΕ first: a Greek document on Peppol must state its MARK.`);
  if (!inv.customer_company_id) throw new HttpError(400, `Peppol is between businesses. This ${noun} has no company as customer.`);
  const creds = await peppolCredentials(db, workspaceId);
  if (!creds) throw new HttpError(400, 'Peppol is not connected. Add your Storecove key in Profile → Keys.');

  const [{ data: company }, { data: fs }] = await Promise.all([
    db.from('crm_companies').select('id, peppol_participant_id').eq('id', inv.customer_company_id).eq('workspace_id', workspaceId).maybeSingle(),
    db.from('finance_settings').select('bank_iban, bank_bic').eq('workspace_id', workspaceId).maybeSingle(),
  ]);
  if (!company) throw new HttpError(404, 'Customer not found');

  let input;
  try { input = await (credit ? buildCreditNoteInputFromDb : buildInvoiceInputFromDb)(db, subject.id); } catch (e) {
    throw new HttpError(422, e instanceof Error ? e.message : String(e));
  }
  const buyer = input.counterpart;
  const prefix = buyer.country === 'GR' ? 'EL' : buyer.country;
  const vat = buyer.vatNumber.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  const receiver = await participantFor(db, company, vat.startsWith(prefix) ? vat : `${prefix}${vat}`);
  if (!receiver) return { ok: false, not_listed: true, error: 'This customer is not on Peppol. Send the PDF by email instead.' };

  const built = serialiseEn16931Ubl(input, {
    buyerEndpoint: { scheme: receiver.scheme, id: receiver.id },
    buyerReference: `${input.header.series ?? ''} ${input.header.aa}`.trim(),
    mark: String(doc.fiscal_mark),
    verificationUrl: doc.fiscal_aade_qr_url ?? undefined,
    dueDate: !credit && inv.due_at ? fiscalDate(inv.due_at) : undefined,
    deliveryDate: inv.transport_date ? String(inv.transport_date).slice(0, 10) : undefined,
    deliveryCountry: ['1.2', '1.3'].includes(input.correctedInvoice?.invoiceType ?? input.header.invoiceType) ? buyer.country : undefined,
    // A credit note asks for no payment, so it names no account to pay into.
    ...(credit ? {} : { iban: fs?.bank_iban ?? undefined, bic: fs?.bank_bic ?? undefined }),
  });
  if (!built.ok) throw new HttpError(422, built.refusals.join(' '));

  try {
    const reach = await storecove<{ code?: string }>(creds.apiKey, 'POST', '/discovery/receives', {
      documentTypes: [credit ? 'creditnote' : 'invoice'], network: 'peppol', metaScheme: 'iso6523-actorid-upis', scheme: receiver.schemeName, identifier: receiver.id,
    });
    if (reach?.code !== 'OK') return { ok: false, not_listed: true, error: `This customer does not receive ${noun}s through Peppol. Send the PDF by email instead.` };
  } catch (e) {
    throw new HttpError(502, `Storecove could not check the customer, so nothing was sent: ${e instanceof Error ? e.message : String(e)}`);
  }

  const t = await claim(db, workspaceId, subject, `${receiver.schemeName} ${receiver.id}`, userId);
  const stamp = async (patch: Record<string, unknown>) => {
    const { error } = await db.from('peppol_transmissions').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', t.id);
    if (error) throw new HttpError(500, `The result of the send could not be saved: ${error.message}. Do not send again.`);
  };
  let guid: string | undefined;
  try {
    const res = await storecove<{ guid?: string }>(creds.apiKey, 'POST', '/document_submissions', {
      legalEntityId: creds.legalEntityId,
      idempotencyGuid: t.idempotency_guid,
      routing: { eIdentifiers: [{ scheme: receiver.schemeName, id: receiver.id }] },
      document: {
        documentType: 'invoice', // Storecove's word for both; the UBL root says which one it is
        rawDocumentData: { document: encodeBase64(new TextEncoder().encode(built.xml)), parseStrategy: 'ubl' },
      },
    });
    guid = res?.guid;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (e instanceof AccessPointError && e.status >= 400 && e.status < 500) {
      if (e.status === 422 && /idempot/i.test(msg)) {
        await stamp({ status: 'submitted', error: null });
        return { ok: true, status: 'submitted', receiver: `${receiver.schemeName} ${receiver.id}` };
      }
      await stamp({ status: 'failed', error: msg.slice(0, 600) });
      return { ok: false, error: `Peppol refused the ${noun}: ${msg}` };
    }
    await stamp({ status: 'unknown', error: msg.slice(0, 600) });
    throw new HttpError(502, `There was no answer, so the ${noun} may have been sent. Sending again is safe: it cannot go out twice.`);
  }
  await stamp({ status: 'submitted', submission_guid: guid ?? null, error: null });
  return { ok: true, status: 'submitted', receiver: `${receiver.schemeName} ${receiver.id}`, warnings: built.warnings };
}

async function status(db: SupabaseClient, workspaceId: string, subject: Subject) {
  const { data: t, error } = await db.from('peppol_transmissions')
    .select('id, receiver, status, error, submission_guid, created_at, updated_at')
    .eq('workspace_id', workspaceId).eq(subject.key, subject.id).order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (error) throw new HttpError(500, error.message);
  if (!t) return { ok: true, transmission: null };
  let checkError: string | null = null;
  if (t.status === 'submitted' && t.submission_guid) {
    const creds = await peppolCredentials(db, workspaceId);
    if (creds) {
      try { t.status = await refreshDelivery(db, creds, t); } catch (e) {
        checkError = e instanceof Error ? e.message : String(e);
      }
    }
  }
  return { ok: true, transmission: t, check_error: checkError };
}

Deno.serve(withApiLogging('finance-peppol', async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') throw new HttpError(405, 'POST only');
  await bootstrapForFunction();
  const auth = await authenticate(req, { requireUser: true });
  if (!auth.success || !auth.userId) throw new HttpError(401, auth.error || 'Unauthorized');
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const action = String(body.action ?? '');
  const workspaceId = String(body.workspace_id ?? '');
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const capability = action === 'credentials' ? 'workspace.manage' : 'finance.operate';
  if (!workspaceId || (auth.apiKey?.workspace_id && auth.apiKey.workspace_id !== workspaceId)
    || !(await userHasWorkspaceCapability(db, auth.userId, workspaceId, capability))) {
    throw new HttpError(404, 'not found');
  }

  if (action === 'credentials') return jsonResponse(await connect(db, workspaceId, auth.userId, body));
  if (action === 'receive') {
    const creds = await peppolCredentials(db, workspaceId);
    if (!creds) throw new HttpError(400, 'Peppol is not connected. Add your Storecove key in Profile → Keys.');
    return jsonResponse(await receivePeppol(db, workspaceId, creds));
  }
  const subject: Subject = body.credit_note_id
    ? { key: 'credit_note_id', id: String(body.credit_note_id), noun: 'credit note' }
    : { key: 'invoice_id', id: String(body.invoice_id ?? ''), noun: 'invoice' };
  if (!subject.id) throw new HttpError(400, 'invoice_id or credit_note_id is required');
  if (action === 'send') return jsonResponse(await send(db, workspaceId, auth.userId, subject));
  if (action === 'status') return jsonResponse(await status(db, workspaceId, subject));
  throw new HttpError(400, `unknown action "${action}"`);
}));
