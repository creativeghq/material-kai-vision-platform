import { authenticate } from '../_shared/auth.ts';
import { isWorkspaceEntitled } from '../_shared/entitlement.ts';
import { HttpError, withApiLogging } from '../_shared/api-logger.ts';
import { bootstrapForFunction } from '../_shared/secrets-bootstrap.ts';
import { corsHeaders } from '../_shared/cors.ts';
import { jsonResponse } from '../_shared/http.ts';
import { mydataCountry } from '../_shared/fiscal/types.ts';
import {
  buildExpenseEnvelope, expenseEnvelopeProblems, parseSendResponse,
  type ExpenseEnvelopeInput, type ExpenseLine,
} from '../_shared/fiscal/mydata-expense-envelope.ts';
import { MydataEndpointRefused, mydataFetch, resolveMydataBase } from '../_shared/aade/mydata-endpoint.ts';

interface Creds { aade_user_id: string; subscription_key: string; base_url: string | null }

async function credentialsFor(service: any, workspaceId: string): Promise<Creds> {
  const { data } = await service
    .from('workspace_inbound_credentials')
    .select('aade_user_id, subscription_key, base_url, enabled')
    .eq('workspace_id', workspaceId)
    .maybeSingle();
  if (!data?.enabled || !data.aade_user_id || !data.subscription_key) {
    throw new HttpError(400, 'ΑΑΔΕ credentials are not configured for this workspace.');
  }
  return data as Creds;
}

async function post(creds: Creds, path: string, body: string): Promise<Response> {
  try {
    const base = await resolveMydataBase(creds.base_url);
    return await mydataFetch(`${base}/${path}`, {
      method: 'POST',
      headers: {
        'aade-user-id': creds.aade_user_id,
        'Ocp-Apim-Subscription-Key': creds.subscription_key,
        'Content-Type': 'application/xml',
      },
      body,
    });
  } catch (e) {
    if (e instanceof MydataEndpointRefused) throw new HttpError(400, e.message);
    throw e;
  }
}

type Classified = { line_number?: number; classification_type?: string | null; classification_category?: string | null; amount?: number };

function linesFor(doc: any): ExpenseLine[] {
  const given: Classified[] = Array.isArray(doc.expenses_classification) ? doc.expenses_classification : [];
  const of = (lineNumber: number, net: number) => given
    .filter((c) => Number(c.line_number ?? 1) === lineNumber)
    .map((c) => ({
      type: c.classification_type ?? undefined,
      category: c.classification_category ?? undefined,
      amount: Number(c.amount ?? net),
    }));
  const docLines: any[] = Array.isArray(doc.lines) && doc.lines.length ? doc.lines : [{
    line_number: 1, net_value: doc.total_net, vat_amount: doc.total_vat,
    vat_category: doc.vat_category, vat_exemption_category: doc.vat_exemption_category,
  }];
  return docLines.map((l: any, i: number) => {
    const lineNumber = Number(l.line_number ?? i + 1);
    const netValue = Number(l.net_value ?? 0);
    return {
      lineNumber,
      netValue,
      vatCategory: Number(l.vat_category ?? (Number(l.vat_amount ?? 0) > 0 ? 1 : 7)),
      vatAmount: Number(l.vat_amount ?? 0),
      vatExemptionCategory: l.vat_exemption_category ? Number(l.vat_exemption_category) : undefined,
      classifications: of(lineNumber, netValue),
    };
  });
}

const addressFor = (a: any) => (a?.postal_code && a?.city
  ? { street: a.street ?? undefined, number: a.number ?? undefined, postalCode: String(a.postal_code), city: String(a.city) }
  : undefined);

Deno.serve(withApiLogging('finance-mydata-send', async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') throw new HttpError(405, 'POST only');
  await bootstrapForFunction();

  const auth = await authenticate(req, { requireUser: true });
  if (!auth.success || !auth.userId) throw new HttpError(401, 'unauthorized');
  const service = auth.supabase;

  const body = await req.json().catch(() => null) as Record<string, any> | null;
  const action = String(body?.action ?? '');
  const workspaceId = String(body?.workspace_id ?? '');
  if (!action || !workspaceId) throw new HttpError(400, 'action and workspace_id are required');

  const { data: isMgr } = await auth.supabaseAsUser!
    .rpc('is_workspace_finance_manager', { p_workspace_id: workspaceId });
  if (!isMgr) throw new HttpError(404, 'not found');
  if (!(await isWorkspaceEntitled(service, workspaceId, 'sales-finance'))) {
    throw new HttpError(402, 'The Finance module is not enabled for this workspace');
  }

  switch (action) {
    case 'check-rights': {
      const creds = await credentialsFor(service, workspaceId);
      const res = await post(creds, 'SendInvoices', '<not-a-document/>');
      await res.body?.cancel();
      return jsonResponse({
        ok: true,
        canSend: res.status !== 401 && res.status !== 403,
        status: res.status,
        detail: res.status === 401 || res.status === 403
          ? 'ΑΑΔΕ refused the credentials for SendInvoices. The subscription reads your book but may not file.'
          : 'ΑΑΔΕ accepted the call and rejected the document, which is what a malformed probe should do.',
      });
    }

    case 'send': {
      const docId = String(body?.document_id ?? '');
      if (!docId) throw new HttpError(400, 'document_id is required');

      if (body?.filing) {
        const { error: prepErr } = await auth.supabaseAsUser!
          .rpc('prepare_expense_filing', { p_doc_id: docId, p_filing: body.filing });
        if (prepErr) throw new HttpError(prepErr.code === 'P0002' ? 404 : 400, prepErr.message);
      }

      const { data: blockers, error: blockErr } = await auth.supabaseAsUser!
        .rpc('expense_document_send_blockers', { p_doc_id: docId });
      if (blockErr) throw new HttpError(500, blockErr.message);
      if ((blockers ?? []).length) {
        throw new HttpError(400, (blockers as any[]).map((b) => b.blocker ?? b).join(' '));
      }

      const { data: doc } = await service
        .from('inbound_documents').select('*')
        .eq('id', docId).eq('workspace_id', workspaceId).maybeSingle();
      if (!doc) throw new HttpError(404, 'not found');

      const { data: fs } = await service
        .from('finance_settings').select('business_vat')
        .eq('workspace_id', workspaceId).maybeSingle();
      const ourVat = String(fs?.business_vat ?? '').replace(/\D/g, '');
      if (!ourVat) throw new HttpError(400, 'Your own ΑΦΜ is not set.');

      // What a person reviewed, when the document came to us as something else than a myDATA entry.
      const filed = doc.mydata_filing ? { ...doc.mydata_filing, lines: null } : doc;
      const isEntity = String(filed.doc_type ?? '').split('.')[0] === '17';
      const input: ExpenseEnvelopeInput = {
        invoiceType: String(filed.doc_type),
        series: String(filed.series),
        aa: String(filed.aa),
        issueDate: String(filed.issue_date),
        currency: doc.mydata_filing ? 'EUR' : doc.currency ?? 'EUR',
        issuer: isEntity
          ? { vatNumber: ourVat, country: 'GR', branch: 0 }
          : {
            vatNumber: mydataCountry(filed.issuer_country) === 'GR' ? String(filed.issuer_vat ?? '').replace(/\D/g, '') : String(filed.issuer_vat ?? '').trim(),
            country: mydataCountry(filed.issuer_country),
            branch: 0,
            name: filed.issuer_name ?? undefined,
            address: addressFor(filed.issuer_address),
          },
        counterpart: isEntity ? undefined : { vatNumber: ourVat, country: 'GR', branch: 0 },
        lines: linesFor(filed),
        correlatedMark: filed.correlated_mark ?? undefined,
      };

      const problems = expenseEnvelopeProblems(input);
      if (problems.length) throw new HttpError(400, problems.join(' '));

      const creds = await credentialsFor(service, workspaceId);

      // Rule 4: claim before filing. A filing in flight or without an answer blocks a re-send until the
      // sync has asked ΑΑΔΕ whether it holds the document; a refused one may be retried.
      const { data: claimed, error: claimErr } = await service.from('inbound_documents')
        .update({ transmit_attempted_at: new Date().toISOString(), transmit_error: 'transmitting' })
        .eq('id', docId).eq('workspace_id', workspaceId)
        .is('mydata_mark', null)
        .or('transmit_attempted_at.is.null,and(transmit_error.not.is.null,transmit_error.neq.transmitting,transmit_error.not.like.indeterminate*)')
        .select('id');
      if (claimErr) throw new HttpError(500, claimErr.message);
      if (!claimed?.length) {
        throw new HttpError(409, 'This document is already being filed, has been filed, or its last filing has an unknown outcome. Fetch from myAADE before sending again.');
      }

      let outcome: ReturnType<typeof parseSendResponse>;
      try {
        const attempt = async (envelope: ExpenseEnvelopeInput) => {
          const res = await post(creds, 'SendInvoices', buildExpenseEnvelope(envelope));
          return parseSendResponse(res.status, await res.text());
        };
        outcome = await attempt(input);
        // ΑΑΔΕ does not publish which types may name the original (205 = this one may not). A refusal files nothing.
        if (input.correlatedMark && !outcome.ok && !outcome.indeterminate && outcome.errors.some((m) => m.startsWith('205:'))) {
          outcome = await attempt({ ...input, correlatedMark: undefined });
        }
        if (outcome.indeterminate) throw new Error(outcome.errors.join(' '));
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (e instanceof HttpError) {
          await service.from('inbound_documents').update({ transmit_error: msg.slice(0, 500), updated_at: new Date().toISOString() })
            .eq('id', docId).eq('workspace_id', workspaceId);
          throw e;
        }
        await service.from('inbound_documents').update({
          transmit_error: `indeterminate: ${msg.slice(0, 200)} — ΑΑΔΕ may have accepted it; check myDATA before re-sending`,
          updated_at: new Date().toISOString(),
        }).eq('id', docId).eq('workspace_id', workspaceId);
        throw new HttpError(502, 'The filing did not get an answer from ΑΑΔΕ. It may have been accepted. Fetch from myAADE before sending again.');
      }

      const { error: stampErr } = outcome.ok
        ? await service.rpc('stamp_expense_filing', {
          p_doc_id: docId, p_mark: outcome.mark, p_uid: outcome.uid ?? null, p_filed: doc.mydata_filing ?? {},
        })
        : await service.from('inbound_documents').update({
          transmit_error: outcome.errors.join(' · ').slice(0, 1000), updated_at: new Date().toISOString(),
        }).eq('id', docId).eq('workspace_id', workspaceId);
      if (stampErr) {
        if (outcome.ok) {
          throw new HttpError(500, `Filed with ΑΑΔΕ (MARK ${outcome.mark}) but the MARK could not be saved here: ${stampErr.message}. Do not send again.`);
        }
        throw new HttpError(500, stampErr.message);
      }

      if (!outcome.ok) {
        return jsonResponse({ ok: false, errors: outcome.errors, status: outcome.status }, 200);
      }
      return jsonResponse({ ok: true, mark: outcome.mark, uid: outcome.uid });
    }

    default:
      throw new HttpError(400, `unknown action ${action}`);
  }
}));
