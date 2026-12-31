// deno-lint-ignore-file no-explicit-any
// Contracts & e-signature API. One entity, three contexts (hr | finance | project).
// PUBLIC (token, no auth) — the signer's page:
//   { action:'resolve_token', token }                         → { contract } | { not_found } | { signed }
//   { action:'sign', token, signer_name, signer_email?, signature_image? } → { success, contract_id }
// AUTHED (session JWT) — management:
//   create | list | get | update | send | void
// SECURITY: verify_jwt is disabled so the public sign path works; management actions call
// authenticate() + the module/entitlement gates, then perform the actual writes through a
// USER-context client so the context-branched RLS (hr→admin, finance→finance-manager,
// project→member) is the real enforcement — no service-role body-trust (invariant 1).
import { createClient } from '@supabase/supabase-js';
import { jsonResponse as json } from '../_shared/http.ts';
import { corsHeaders } from '../_shared/cors.ts';
import { bootstrapForFunction } from '../_shared/secrets-bootstrap.ts';
import { withApiLogging, HttpError } from '../_shared/api-logger.ts';
import { authenticate, userHasWorkspaceCapability } from '../_shared/auth.ts';
import { assertEntitled } from '../_shared/entitlement.ts';
import { isModuleEnabled } from '../_shared/modules/registry.ts';
import { emitFlowEvent } from '../_shared/flow-events.ts';
import { escapeHtml } from '../_shared/html.ts';
import { emailButton, emailHero, emailNext, emailNote } from '../_shared/email-parts.ts';
import { findOrCreateParty, normalizeEmail } from '../_shared/crm-party.ts';
import { recordPageEvent } from '../_shared/document-events.ts';
import { contractContentHash, SIGNED_FIELDS } from '../_shared/contract-hash.ts';
import { getTrustedClientIp } from '../_shared/client-ip.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;


// One source (#391) — the generated mirror. This was one of five hand-written copies.
import { isContractContext } from '../_shared/contractVocabulary.generated.ts';
// Fields a caller may write (no status / token / workspace / created_by — those are server-set).
// The editable fields ARE the signed fields — one list, in _shared/contract-hash.ts. Keeping a
// second copy here is how the hash would come to cover something a user can change without it
// (#356 `RC-1`).
const WRITABLE = SIGNED_FIELDS;
/** Statuses after which a contract's TERMS are settled (#356 `RC-1`). */
const IMMUTABLE_STATUSES = ['signed', 'void'] as const;

const SUBJECT_COLS = ['hr_employee_id', 'customer_company_id', 'supplier_company_id', 'order_id', 'quote_id', 'project_id', 'property_id'] as const;

function pick(body: any, cols: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const c of cols) if (body?.[c] !== undefined) out[c] = body[c];
  return out;
}

Deno.serve(withApiLogging('contracts-api', async (req: Request) => {
  await bootstrapForFunction();
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);

  let body: any;
  try { body = await req.json(); } catch { return json({ error: 'invalid JSON' }, 400); }
  const action = String(body?.action ?? '').trim();
  if (!action) return json({ error: 'action is required' }, 400);

  const service = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

  // ─────────────────────────── PUBLIC (token) ───────────────────────────
  if (action === 'resolve_token' || action === 'sign') {
    const token = String(body?.token ?? '');
    if (token.length < 32) return json({ error: 'invalid token' }, 400);

    const { data: c } = await service
      .from('contracts')
      // Every field in SIGNED_FIELDS is selected here because the signature is hashed over them
      // (#356 `RC-1`). Hashing a column that was never selected would silently hash `undefined`
      // and produce a binding that verifies against nothing.
      .select('id, workspace_id, title, body_markdown, status, counterparty_name, counterparty_email, contract_type, currency, value, effective_date, expiry_date, sign_token_expires_at, created_by, context')
      .eq('sign_token', token)
      .maybeSingle();

    if (!c) return json({ not_found: true });
    const expired = c.sign_token_expires_at && new Date(c.sign_token_expires_at).getTime() < Date.now();

    if (action === 'resolve_token') {
      if (c.status === 'signed') return json({ signed: true, contract: { title: c.title } });
      if (c.status === 'void' || c.status === 'declined' || expired) return json({ not_found: true });

      // Delivery trail: the counterparty has the contract open. Recorded only on
      // the branch that actually returns the body — a lookup that resolves to
      // "voided" or "expired" is not someone reading the contract.
      recordPageEvent(service, req, 'viewed', {
        entityType: 'contract',
        entityId: c.id,
        workspaceId: c.workspace_id,
        metadata: { surface: 'sign_link', title: c.title },
      }).catch(() => {});

      return json({
        contract: {
          title: c.title,
          body_markdown: c.body_markdown,
          counterparty_name: c.counterparty_name,
          contract_type: c.contract_type,
          value: c.value,
          currency: c.currency,
          effective_date: c.effective_date,
          expiry_date: c.expiry_date,
        },
        content_hash: await contractContentHash(c as unknown as Record<string, unknown>),
      });
    }

    // sign
    if (c.status === 'signed') return json({ error: 'This contract is already signed.' }, 409);
    if (c.status !== 'sent' || expired) return json({ error: 'This contract is not open for signing.' }, 410);
    const signerName = String(body?.signer_name ?? '').trim().slice(0, 160);
    if (!signerName) return json({ error: 'signer_name is required' }, 400);

    // The TRUSTED hop, not the leftmost header entry.
    //
    // `x-forwarded-for.split(',')[0]` is whatever the caller put there — so the address recorded
    // against a signature, the one a dispute would actually rely on, was chosen by the signer.
    // Invariant 10 says to take the trusted hop for a QUOTA; evidence deserves it at least as
    // much. `getTrustedClientIp` prefers `cf-connecting-ip` and otherwise takes the LAST hop.
    const trustedIp = getTrustedClientIp(req);
    const ip = trustedIp === 'unknown' ? null : trustedIp;
    const ua = req.headers.get('user-agent')?.slice(0, 400) ?? null;
    // What is being signed, hashed over the substantive terms exactly as they stand right now
    // (#356 `RC-1`). Without this the signature row said who and when and nothing about WHAT, so
    // a later edit to `value` reattached this signature to different terms with no way to tell.
    const signedHash = await contractContentHash(c as unknown as Record<string, unknown>);
    // The signer binds to the terms they were SHOWN, never to whatever the row holds at submit.
    if (String(body?.content_hash ?? '') !== signedHash) {
      return json({ error: 'The terms of this contract changed after you opened it. Reload the page to read the current version before signing.', code: 'terms_changed' }, 409);
    }

    // ONE TRANSACTION, with the status flip as the CLAIM.
    const { data: signResult, error: signErr } = await service.rpc('sign_contract', {
      p_token: token,
      p_signer_name: signerName,
      p_content_hash: signedHash,
      p_signer_email: typeof body?.signer_email === 'string' ? body.signer_email.slice(0, 200) : null,
      p_signature_image: typeof body?.signature_image === 'string' ? body.signature_image.slice(0, 200_000) : null,
      p_ip: ip,
      p_user_agent: ua,
    });
    if (signErr) return json({ error: 'Could not record signature' }, 500);
    const outcome = signResult as { ok: boolean; reason?: string } | null;
    if (!outcome?.ok) {
      // The RPC re-checks under the claim, so these are the authoritative answers — the reads
      // above are only there to fail fast and to build the hash.
      if (outcome?.reason === 'already_signed') return json({ error: 'This contract is already signed.' }, 409);
      if (outcome?.reason === 'not_found') return json({ not_found: true });
      return json({ error: 'This contract is not open for signing.' }, 410);
    }

    // Terminal outcome on the trail: 'signed' outranks every view, so the list
    // shows the result rather than "viewed 3x" next to a completed contract.
    recordPageEvent(service, req, 'signed', {
      entityType: 'contract',
      entityId: c.id,
      workspaceId: c.workspace_id,
      actorEmail: typeof body?.signer_email === 'string' ? body.signer_email.slice(0, 200) : null,
      metadata: { signer_name: signerName },
    }).catch(() => {});

    // Flows — notify the contract owner. Best-effort.
    try {
      await emitFlowEvent('contract_signed', {
        type: 'contract_signed',
        workspace_id: c.workspace_id,
        user_id: c.created_by,
        contract_id: c.id,
        context: c.context,
        signer_name: signerName,
        title: `Contract signed: "${c.title}"`,
        body: `${signerName} signed "${c.title}".`,
        action_url: '/contracts',
      });
    } catch { /* never fail the public sign on a flow emit */ }

    return json({ success: true, contract_id: c.id });
  }

  // ─────────────────────────── AUTHED (management) ───────────────────────────
  const auth = await authenticate(req, { requireUser: true });
  if (!auth.success || !auth.userId) return json({ error: auth.error || 'Unauthorized' }, 401);
  const userId = auth.userId;
  const workspaceId = String(body?.workspace_id ?? '').trim();
  if (!workspaceId) return json({ error: 'workspace_id is required' }, 400);

  // Gate: tenancy → module publish → entitlement (matches hr-api ordering).
  // An estate agent holds none of the office capabilities: property contracts only, and RLS narrows
  // those to the agent's own listings.
  const officeAccess = await userHasWorkspaceCapability(service, userId, workspaceId, ['quotes.use', 'finance.manage', 'hr.manage']);
  if (!officeAccess && !(await userHasWorkspaceCapability(service, userId, workspaceId, 'realestate.listings.manage'))) return json({ error: 'not found' }, 404);
  if (!(await isModuleEnabled(service, 'contracts'))) throw new HttpError(404, 'Contracts module is not available');
  const ent = await assertEntitled(service, workspaceId, 'contracts');
  if (!ent.ok) return ent.response;

  // Writes go through the USER client so context-branched RLS is the enforcement.
  const authHeader = req.headers.get('Authorization') ?? '';
  const asUser = auth.supabaseAsUser
    ?? createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: authHeader } }, auth: { persistSession: false } });

  if (!officeAccess && action !== 'list') {
    if (action === 'create') {
      if (body?.context !== 'realestate' || !body?.property_id) return json({ error: 'You can only add contracts to your own listings.' }, 403);
    } else {
      const { data: own } = await asUser.from('contracts').select('id')
        .eq('id', String(body?.id ?? '')).eq('workspace_id', workspaceId).eq('context', 'realestate').maybeSingle();
      if (!own) return json({ error: 'not found' }, 404);
    }
  }

  if (action === 'create') {
    const subjectTables: Record<(typeof SUBJECT_COLS)[number], string> = {
      hr_employee_id: 'hr_employees', customer_company_id: 'crm_companies', supplier_company_id: 'crm_companies',
      order_id: 'orders', quote_id: 'quotes', project_id: 'projects', property_id: 'properties',
    };
    for (const col of SUBJECT_COLS) {
      const ref = body?.[col];
      if (ref === undefined || ref === null || ref === '') continue;
      const { data: row } = await service.from(subjectTables[col]).select('workspace_id').eq('id', String(ref)).maybeSingle();
      if ((row as { workspace_id?: string } | null)?.workspace_id !== workspaceId) return json({ error: `${col} not found` }, 404);
    }
    const context = String(body?.context ?? '');
    if (!isContractContext(context)) return json({ error: 'context must be hr | finance | project | realestate' }, 400);
    if (!String(body?.title ?? '').trim()) return json({ error: 'title is required' }, 400);
    const payload: Record<string, unknown> = {
      workspace_id: workspaceId,
      context,
      created_by: userId,
      ...pick(body, WRITABLE),
      ...pick(body, SUBJECT_COLS),
    };

    // Shared-spine link: resolve the free-text counterparty to a crm_contacts row so a contract
    // party is the SAME person the CRM/Finance/RE modules see. Best-effort — never block contract
    // creation on the link (matches the degrade-silently pattern used across ingest paths).
    if (!payload.crm_contact_id && (body?.counterparty_email || body?.counterparty_name)) {
      try {
        const email = normalizeEmail(body?.counterparty_email);
        const name = String(body?.counterparty_name ?? '').trim() || email || 'Contract counterparty';
        const party = await findOrCreateParty(
          asUser, 'crm_contacts', workspaceId, { email, name },
          { name, email, created_by: userId, lead_source: 'contract' },
        );
        // `asUser` means an RLS denial resolves rather than throws, so a failed link must be logged.
        if (party.status === 'unavailable' || party.status === 'failed') {
          console.error('[contracts-api] spine link: contact find-or-create failed:', party.message);
        }
        const contactId = party.status === 'found' || party.status === 'created' ? party.id : null;
        if (contactId) payload.crm_contact_id = contactId;
      } catch (e) { console.error('[contracts-api] spine link threw — contract has no crm_contact_id:', e); }
    }

    const { data, error } = await asUser.from('contracts').insert(payload).select().single();
    if (error) return json({ error: error.message }, error.code === '42501' ? 403 : 400);
    return json({ contract: data });
  }

  if (action === 'list') {
    let q = asUser.from('contracts').select('*').eq('workspace_id', workspaceId).order('created_at', { ascending: false }).limit(200);
    if (!officeAccess) q = q.eq('context', 'realestate');
    else if (body?.context) q = q.eq('context', String(body.context));
    for (const col of SUBJECT_COLS) if (body?.[col]) q = q.eq(col, String(body[col]));
    if (body?.status) q = q.eq('status', String(body.status));
    const { data, error } = await q;
    if (error) return json({ error: error.message }, 400);
    return json({ contracts: data ?? [] });
  }

  if (action === 'get') {
    const id = String(body?.id ?? '');
    if (!id) return json({ error: 'id is required' }, 400);
    const { data, error } = await asUser.from('contracts').select('*').eq('id', id).eq('workspace_id', workspaceId).maybeSingle();
    if (error) return json({ error: error.message }, 400);
    if (!data) return json({ error: 'not found' }, 404);
    const { data: sigs } = await asUser.from('contract_signatures').select('*').eq('contract_id', id).order('signed_at', { ascending: true });
    return json({ contract: data, signatures: sigs ?? [] });
  }

  if (action === 'update') {
    const id = String(body?.id ?? '');
    if (!id) return json({ error: 'id is required' }, 400);
    const patch = pick(body, WRITABLE);
    if (Object.keys(patch).length === 0) return json({ error: 'nothing to update' }, 400);
    // Status is part of the WHERE clause, not a read-then-write: a check done first would leave
    // a window in which the counterparty signs between the read and the update, which is exactly
    // the case that matters. 0 rows back then means "not found OR already settled", and the
    // follow-up read below is what tells those apart for the error message only.
    // Changing the terms of a SENT contract withdraws its signing link: the counterparty may be
    // reading the old version, and a signature must bind to what was shown.
    const sentEdit = await asUser.from('contracts')
      .update({ ...patch, status: 'draft', sign_token: null, sign_token_expires_at: null })
      .eq('id', id).eq('workspace_id', workspaceId).eq('status', 'sent')
      .select().maybeSingle();
    if (sentEdit.error) return json({ error: sentEdit.error.message }, sentEdit.error.code === '42501' ? 403 : 400);
    if (sentEdit.data) return json({ contract: sentEdit.data, signing_link_withdrawn: true });
    let uq = asUser.from('contracts').update(patch).eq('id', id).eq('workspace_id', workspaceId);
    for (const st of IMMUTABLE_STATUSES) uq = uq.neq('status', st);
    const { data, error } = await uq.select().maybeSingle();
    if (error) return json({ error: error.message }, error.code === '42501' ? 403 : 400);
    if (!data) {
      const { data: existing } = await asUser.from('contracts')
        .select('status').eq('id', id).eq('workspace_id', workspaceId).maybeSingle();
      if (!existing) return json({ error: 'not found' }, 404);
      return json({
        error: `This contract is ${existing.status} and its terms can no longer be changed. `
          + 'Void it and raise a new one if the terms need to differ.',
        status: existing.status,
      }, 409);
    }
    return json({ contract: data });
  }

  if (action === 'send') {
    const id = String(body?.id ?? '');
    if (!id) return json({ error: 'id is required' }, 400);
    const token = crypto.randomUUID() + crypto.randomUUID().replace(/-/g, '');
    const expires = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString();
    // #356 `RC-2`: minting a fresh token for an already-signed contract reopens it for signature,
    // which is what made `RC-1` reachable through the ordinary UI rather than only by direct API
    // call. Same compare-and-swap shape as `update`.
    let sq = asUser.from('contracts')
      .update({ status: 'sent', sign_token: token, sign_token_expires_at: expires, sent_at: new Date().toISOString() })
      .eq('id', id).eq('workspace_id', workspaceId);
    for (const st of IMMUTABLE_STATUSES) sq = sq.neq('status', st);
    const { data, error } = await sq.select().maybeSingle();
    if (error) return json({ error: error.message }, error.code === '42501' ? 403 : 400);
    if (!data) {
      const { data: existing } = await asUser.from('contracts')
        .select('status').eq('id', id).eq('workspace_id', workspaceId).maybeSingle();
      if (!existing) return json({ error: 'not found' }, 404);
      return json({
        error: `This contract is ${existing.status} and cannot be sent for signature again.`,
        status: existing.status,
      }, 409);
    }

    // Actually email the counterparty the signing link (the whole point of "send"). Best-effort — the
    // token/link is still returned so the caller can copy it if the email can't go out. Transactional
    // (a signing request), so it uses the workspace's own sender via workspace_id.
    let emailed = false;
    const toEmail = String((data as { counterparty_email?: string }).counterparty_email ?? '').trim();
    if (toEmail) {
      try {
        const appBase = (Deno.env.get('PUBLIC_APP_URL') || 'https://app.materialshub.gr').replace(/\/+$/, '');
        const signUrl = `${appBase}/sign/${token}`;
        const title = String((data as { title?: string }).title ?? 'a contract');
        const party = String((data as { counterparty_name?: string }).counterparty_name ?? '').trim();
        const html = emailHero('pen-line', 'Ready for your signature', title)
          + `<p>${party ? `Hello ${escapeHtml(party)},` : 'Hello,'}</p>`
          + `<p>Thank you for working with us. <strong>${escapeHtml(title)}</strong> is ready for you to read and sign online. No printing needed.</p>`
          + emailButton('Review and Sign', signUrl, true)
          + emailNext('How it works', ['Read the document at your own pace.', 'Sign it on your phone or computer.'])
          + emailNote("This link expires in 30 days. If you weren't expecting this, you can ignore this email.");
        const resp = await fetch(`${SUPABASE_URL}/functions/v1/email-api`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${SERVICE_KEY}` },
          body: JSON.stringify({
            action: 'send', to: toEmail, subject: `Signature requested: ${title}`,
            html, emailType: 'transactional', workspace_id: workspaceId,
            tags: { feature: 'contracts', contract_id: id },
          }),
        });
        emailed = resp.ok;
      } catch (_) { /* best-effort; link still returned */ }
    }
    return json({ contract: data, sign_token: token, sign_path: `/sign/${token}`, emailed });
  }

  if (action === 'void') {
    const id = String(body?.id ?? '');
    if (!id) return json({ error: 'id is required' }, 400);
    // #356 `RC-2`. A SIGNED contract is a concluded agreement; erasing it to 'void' would drop
    // the executed document out of every status-filtered list while its signatures stayed on
    // file. Terminating a signed agreement is a business act with its own paperwork, not a
    // status flip. Voiding an already-void contract is simply a no-op worth reporting.
    let vq = asUser.from('contracts').update({ status: 'void', sign_token: null })
      .eq('id', id).eq('workspace_id', workspaceId);
    for (const st of IMMUTABLE_STATUSES) vq = vq.neq('status', st);
    const { data, error } = await vq.select().maybeSingle();
    if (error) return json({ error: error.message }, error.code === '42501' ? 403 : 400);
    if (!data) {
      const { data: existing } = await asUser.from('contracts')
        .select('status').eq('id', id).eq('workspace_id', workspaceId).maybeSingle();
      if (!existing) return json({ error: 'not found' }, 404);
      return json({
        error: existing.status === 'signed'
          ? 'This contract is signed. A concluded agreement cannot be voided — record its '
            + 'termination instead.'
          : `This contract is already ${existing.status}.`,
        status: existing.status,
      }, 409);
    }
    return json({ contract: data });
  }

  return json({ error: `Unknown action: ${action}` }, 400);
}));
