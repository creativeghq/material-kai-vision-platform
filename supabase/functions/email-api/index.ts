/**
 * Email API Edge Function
 * Handles email sending, contacts and analytics via the workspace's provider (Resend or send.io);
 * platform domain management stays on the operator's Resend account
 *
 * Authentication:
 * - Secret key (apikey header): Full admin access
 * - User JWT (Authorization header): User-specific operations
 */

import { createClient } from '@supabase/supabase-js';
import { renderReactEmailTemplate } from '../_shared/react-email-renderer.ts';
import { renderTemplateWithVariables } from '../_shared/email-template-vars.ts';
import { corsHeaders } from '../_shared/cors.ts';
import { assertEntitled } from '../_shared/entitlement.ts';
import { authenticate, isAdminAccess, userHasWorkspaceCapability, listWorkspaceIdsWithCapability, callerIsPlatformOperator } from '../_shared/auth.ts';
import { withApiLogging, HttpError } from '../_shared/api-logger.ts';
import { notConfiguredResponse } from '../_shared/api-provider-errors.ts';
import { resolveWorkspaceEmailSender, workspaceEmailDesign, checkWorkspaceSendQuota, platformEmailCredential } from '../_shared/email-sender.ts';
import { EMAIL_PROVIDERS, OFFERED_EMAIL_PROVIDER_NAMES, type EmailProviderInfo } from '../_shared/emailProviders.generated.ts';
import { paletteFor } from '../_shared/email-parts.ts';
import { wrapInLayout, htmlToPlainText, fillPlain, DEFAULT_LAYOUT_HTML, LAYOUT_PREVIEW_SAMPLE, LayoutHasNoContentSlot } from '../_shared/email-layout.ts';
import { recordEmailEvent, DOCUMENT_ENTITY_TYPES } from '../_shared/document-events.ts';
import type { DocumentEntityType } from '../_shared/document-events.ts';

/** Which document is this email about? */
function resolveEntityLink(body: SendEmailRequest): { entityType: DocumentEntityType | null; entityId: string | null } {
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const known = new Set<string>(DOCUMENT_ENTITY_TYPES);

  let type = body.entityType ?? null;
  let id = body.entityId ?? null;

  if (!type || !id) {
    const tags = body.tags ?? {};
    // Ordered: the first tag that names a document wins. `statement` has no id of
    // its own on the send (it is party-scoped), so it is resolved by the caller.
    const TAG_KEYS: Array<[string, DocumentEntityType]> = [
      ['invoice_id', 'invoice'],
      ['quote_id', 'quote'],
      ['contract_id', 'contract'],
      ['order_id', 'order'],
      ['catalog_id', 'catalog'],
      ['property_id', 'property_listing'],
    ];
    for (const [key, mapped] of TAG_KEYS) {
      if (tags[key]) { type = mapped; id = tags[key]; break; }
    }
  }

  if (!type || !id || !known.has(type) || !UUID_RE.test(id)) return { entityType: null, entityId: null };
  return { entityType: type as DocumentEntityType, entityId: id };
}

interface SendEmailRequest {
  /** Client-minted per send and kept across a failure: a retry with the same key replays the stored send. */
  idempotencyKey?: string;
  to: string | string[];
  from?: string;
  fromName?: string;
  subject: string;
  html?: string;
  text?: string;
  /** Inbox preview snippet (preheader) — injected as a hidden preheader at the top of the HTML so it
   *  shows after the subject in the recipient's inbox list. Used by marketing campaigns. */
  previewText?: string;
  templateSlug?: string;
  /** Overrides the template's subject_template when a templateSlug is used (variables still rendered).
   *  Marketing campaigns pass the campaign's own subject_line here so it wins over the template subject. */
  subjectOverride?: string;
  variables?: Record<string, string>;
  cc?: string[];
  bcc?: string[];
  replyTo?: string;
  tags?: Record<string, string>;
  /**
   * Delivery trail (#delivery-trail): which document this email is about. Set
   * these and the invoice/quote/contract list shows sent → delivered → opened
   * for it. Falls back to the `tags` a caller already sends — see resolveEntityLink.
   */
  entityType?: DocumentEntityType;
  entityId?: string;
  /**
   * The send CLASS, declared rather than inferred from which function happened to call
   * (#229 §6 / #342). `agent_reply` is an Inbox/assistant reply on an email thread: it must
   * never borrow the finance sending identity, and `email_logs` records it so you can query
   * after the fact whether any invoice ever went out on an agent reply path.
   */
  emailType?: 'transactional' | 'marketing' | 'notification' | 'agent_reply';
  /**
   * Extra SMTP headers. Used by the Inbox email channel for RFC 5322 threading
   * (`In-Reply-To` / `References`) and the auto-reply markers an assistant reply carries.
   * Merged UNDER the platform's own headers so a caller cannot overwrite List-Unsubscribe.
   */
  headers?: Record<string, string>;
  /** Resend attachments — base64 content (no data: prefix). */
  attachments?: Array<{ filename: string; content: string }>;
  /** When set, the send uses this workspace's BYOK Resend key + sender (workspace_email_config)
   *  and counts against its platform-controlled daily cap. Omit for platform/system sends. */
  workspace_id?: string;
  /** Business-document sends. A tenant with no verified BYOK sender is refused for EVERY send;
   *  the root workspace's own sender IS the platform sender, so it is never refused for lacking
   *  BYOK (that refusal blocked every invoice, quote and statement the operator's business sent). */
  requireWorkspaceSender?: boolean;
  /** WHOSE email this is, for the log row only — never for sender selection or quota. */
  attribution_workspace_id?: string;
}

/** The provider a call goes to, from the resolved sender — never a hardcoded host. */
interface ProviderCreds { apiKey: string; apiBase: string; label: string; audienceColumn: EmailProviderInfo['audienceColumn'] }

async function sendViaProvider(creds: Pick<ProviderCreds, 'apiKey' | 'apiBase' | 'label'>, payload: {
  from: string;
  to: string[];
  subject: string;
  html?: string;
  text?: string;
  cc?: string[];
  bcc?: string[];
  reply_to?: string;
  tags?: Array<{ name: string; value: string }>;
  attachments?: Array<{ filename: string; content: string }>;
  /** Custom SMTP headers (e.g. List-Unsubscribe for marketing compliance). */
  headers?: Record<string, string>;
}): Promise<string> {
  if (!creds.apiKey) throw new HttpError(503, `${creds.label} API key is not configured`);

  const res = await fetch(`${creds.apiBase}/emails`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${creds.apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    console.error(`${creds.label} API error response:`, JSON.stringify({ status: res.status, data }));
    const detail = data.message || data.name || `${creds.label} API error: ${res.status} - ${JSON.stringify(data)}`;
    // Resend's own 400/422 is a verdict on THIS payload — an `example.com` recipient, a sender
    // domain nobody verified (KAI-R4, KAI-R6). That is the caller's to fix, so it is a 422
    // here, which api-logger does not page for. Everything else — 401/403 (our key), 429,
    // 5xx — is the upstream's, and stays a 502 so a real bug in this function remains
    // distinguishable from an outage in api_usage_logs.
    const status = res.status === 400 || res.status === 422 ? 422 : 502;
    throw new HttpError(status, detail);
  }

  return data.id as string;
}

// ── Email#1 marketing compliance: unsubscribe injection + suppression ─────────
async function hmacHex(message: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Build the public one-click unsubscribe URL + List-Unsubscribe headers for a marketing send.
 *  The token is an HMAC of `workspace:lower(email)` under CRON_SECRET (verified by email-unsubscribe).
 */
async function buildUnsubscribe(
  workspaceId: string, email: string, fromEmail: string, campaignId?: string | null,
): Promise<{ url: string; headers: Record<string, string> }> {
  const secret = Deno.env.get('CRON_SECRET') || '';
  if (!secret) {
    throw new HttpError(
      503,
      'Cannot send marketing email: CRON_SECRET is unset, so the one-click unsubscribe ' +
      'token cannot be signed. Refusing rather than sending bulk mail with no working ' +
      'opt-out (RFC 8058).',
    );
  }
  const token = await hmacHex(`${workspaceId}:${email.toLowerCase()}`, secret);
  const base = `${Deno.env.get('SUPABASE_URL')}/functions/v1/email-unsubscribe`;
  const qs = `w=${encodeURIComponent(workspaceId)}&e=${encodeURIComponent(email)}&t=${token}` +
    (campaignId ? `&c=${encodeURIComponent(campaignId)}` : '');
  const url = `${base}?${qs}`;
  return {
    url,
    headers: {
      'List-Unsubscribe': `<mailto:${fromEmail}?subject=unsubscribe>, <${url}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  };
}

/**
 * Map a Resend `last_event` (from GET /emails/{id}) onto the timestamp/status columns shared
 * by campaign_recipients + email_logs. `last_event` is the LATEST event only, so a click implies the
 * prior open+delivery — we backfill those. Existing timestamps are preserved (COALESCE-style) by the
 * caller. Returns null for events that don't change our stored state.
 */
type StatsPatch = { status?: string; delivered_at?: string; opened_at?: string; clicked_at?: string; bounced_at?: string; complained_at?: string };
function mapResendEventToPatch(lastEvent: string, nowISO: string): StatsPatch | null {
  switch (lastEvent) {
    case 'delivered':       return { status: 'sent', delivered_at: nowISO };
    case 'opened':          return { status: 'sent', delivered_at: nowISO, opened_at: nowISO };
    case 'clicked':         return { status: 'sent', delivered_at: nowISO, opened_at: nowISO, clicked_at: nowISO };
    case 'bounced':         return { status: 'bounced', bounced_at: nowISO };
    case 'complained':      return { status: 'complained', complained_at: nowISO };
    case 'failed':
    case 'suppressed':
    case 'canceled':        return { status: 'failed' };
    case 'sent':            return { status: 'sent' };
    default:                return null; // queued / scheduled / delivery_delayed → no terminal change
  }
}

// ── Resend Audience/Contacts sync ───────────────────────────────────────
// deno-lint-ignore no-explicit-any
type AnyClient = any;
const CONTACT_SYNC_CAP = 150; // Resend writes per run: 150 × ~0.6s fits the 150s edge ceiling
const CONTACT_WRITE_SPACING_MS = 600;
/** Roles that send mail to customers in their workspace: all but client, employee and the hr (read-only) role. */
/** Who may see how their business's email looks: whoever sets it up, and whoever writes templates. */
const LAYOUT_CAPABILITIES = ['finance.operate', 'marketing.email'] as const;

const EMAIL_SENDER_CAPABILITIES = [
  'crm.view', 'finance.manage', 'invoice.issue', 'quotes.use', 'inbox.use', 'marketing.email',
  'warehouse.manage', 'hr.manage', 'realestate.leads.view',
] as const;

/** Resolve which Resend key to use for CONTACTS ops: the workspace's own BYOK, or — only for the
 *  operator ROOT workspace — the platform key. A non-root workspace without BYOK is NOT allowed
 *  (we must never sync a tenant's CRM into the shared platform audience). */
async function resolveContactsKey(supabase: AnyClient, workspaceId: string): Promise<{ apiKey: string | null; allowed: boolean; creds: ProviderCreds }> {
  // The root exemption lives in the resolver now (#357 AE-1) — it was duplicated here and in the
  // send gate, and two copies of "who may use the platform key" is exactly the rule that must
  // never disagree with itself.
  const sender = await resolveWorkspaceEmailSender(supabase, workspaceId);
  const creds = { apiKey: sender.apiKey, apiBase: sender.apiBase, label: sender.providerLabel, audienceColumn: EMAIL_PROVIDERS[sender.provider].audienceColumn };
  if (sender.source === 'unconfigured') return { apiKey: null, allowed: false, creds };
  return { apiKey: sender.apiKey || null, allowed: true, creds };
}

/** Get-or-create the workspace's Resend audience id (validated; recreated if stale). Persists it on
 *  workspace_email_config (upsert — a root workspace may have no row yet). */
async function ensureAudience(supabase: AnyClient, workspaceId: string, creds: ProviderCreds): Promise<string> {
  const { apiKey, apiBase } = creds;
  const { data: cfg } = await supabase
    .from('workspace_email_config').select('resend_audience_id, sendio_audience_id').eq('workspace_id', workspaceId).maybeSingle();
  let audienceId: string | null = cfg?.[creds.audienceColumn] || null;
  if (audienceId) {
    const check = await fetch(`${apiBase}/audiences/${audienceId}`, { headers: { 'Authorization': `Bearer ${apiKey}` } });
    if (check.ok) return audienceId;
    audienceId = null; // deleted at the provider → recreate
  }
  const res = await fetch(`${apiBase}/audiences`, {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: `Materials Hub — ${workspaceId.slice(0, 8)}` }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.id) throw new HttpError(502, `${creds.label} audience create failed: ${data?.message || res.status}`);
  audienceId = data.id as string;
  await supabase.from('workspace_email_config').upsert(
    { workspace_id: workspaceId, [creds.audienceColumn]: audienceId, updated_at: new Date().toISOString() },
    { onConflict: 'workspace_id' },
  );
  return audienceId;
}

/** Cursor-paged (`limit` + `after`, `has_more`); a provider that ignores the cursor returns everything in one page. */
async function listAudienceContacts(audienceId: string, creds: ProviderCreds): Promise<any[]> {
  const all: any[] = [];
  let after: string | null = null;
  for (let page = 0; page < 1000; page++) {
    const qs = new URLSearchParams({ limit: '100' });
    if (after) qs.set('after', after);
    const res = await fetch(`${creds.apiBase}/audiences/${audienceId}/contacts?${qs}`, { headers: { 'Authorization': `Bearer ${creds.apiKey}` } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new HttpError(502, `${creds.label} contacts list failed: ${data?.message || res.status}`);
    const rows = (data?.data ?? []) as any[];
    all.push(...rows);
    const next = rows.length ? rows[rows.length - 1]?.id : null;
    if (data?.has_more !== true || !next || next === after) return all;
    after = String(next);
  }
  throw new HttpError(502, `${creds.label} contacts list did not finish paging`);
}

/** `resend_audience_sync_set` is set-returning, so PostgREST caps it at 1,000 rows; it orders by email. */
async function readAudienceSyncSet(supabase: AnyClient, workspaceId: string): Promise<{ email: string; display_name: string | null; mailable: boolean }[]> {
  const PAGE = 1000;
  const all: { email: string; display_name: string | null; mailable: boolean }[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase.rpc('resend_audience_sync_set', { p_workspace_id: workspaceId }).range(from, from + PAGE - 1);
    if (error) throw new HttpError(500, `Could not read the CRM address book: ${error.message}`);
    const rows = (data ?? []) as { email: string; display_name: string | null; mailable: boolean }[];
    all.push(...rows);
    if (rows.length < PAGE) return all;
  }
}

function splitName(name: string | null): { first?: string; last?: string } {
  const n = (name ?? '').trim();
  if (!n) return {};
  const parts = n.split(/\s+/);
  return { first: parts[0], last: parts.length > 1 ? parts.slice(1).join(' ') : undefined };
}

/** Resend's default limit is 2 req/s; an unpaced loop 429s from the third write onward. */
async function resendWrite(url: string, method: 'POST' | 'PATCH' | 'DELETE', apiKey: string, body?: unknown): Promise<string | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    await new Promise((r) => setTimeout(r, CONTACT_WRITE_SPACING_MS));
    const r = await fetch(url, {
      method,
      headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (r.ok) return null;
    const data = await r.json().catch(() => ({}));
    if (r.status !== 429) return `${r.status} ${data?.message || data?.name || ''}`.trim();
    const wait = Number(r.headers.get('retry-after'));
    await new Promise((res) => setTimeout(res, Number.isFinite(wait) && wait > 0 ? wait * 1000 : 1500));
  }
  return '429 rate limited';
}

/** Mirror `resend_audience_sync_set` (CRM contacts + companies, with the campaign consent verdict)
 *  into the Resend audience. An address WE suppressed (bounce, complaint, opt-out) is kept there as
 *  unsubscribed; one that merely has no marketing consent is not an unsubscribe, so it is left out of
 *  the audience (and removed if an earlier sync added it flagged unsubscribed). */
async function syncCrmContactsToResend(supabase: AnyClient, workspaceId: string): Promise<{ audience_id: string; added: number; already: number; unsubscribed: number; removed: number; withheld: number; failed: number; total_crm: number; capped: boolean }> {
  const { apiKey, allowed, creds } = await resolveContactsKey(supabase, workspaceId);
  if (!allowed || !apiKey) throw new HttpError(503, 'workspace_sender_required');
  const audienceId = await ensureAudience(supabase, workspaceId, creds);

  const existing = new Map<string, { id: string; unsubscribed: boolean }>();
  for (const c of await listAudienceContacts(audienceId, creds)) {
    if (c?.email) existing.set(String(c.email).trim().toLowerCase(), { id: c.id, unsubscribed: !!c.unsubscribed });
  }

  const book = await readAudienceSyncSet(supabase, workspaceId);
  const suppressed = await loadSuppressedEmails(supabase, workspaceId);

  let added = 0, already = 0, unsubscribed = 0, removed = 0, withheld = 0, failed = 0, writes = 0, capped = false;
  let firstError: string | null = null;
  for (const row of book) {
    const have = existing.get(row.email);
    const noConsentOnly = !row.mailable && !suppressed.has(row.email);
    if (noConsentOnly && !have) { withheld++; continue; }
    if (!noConsentOnly && have && (row.mailable || have.unsubscribed)) { already++; continue; }
    if (writes >= CONTACT_SYNC_CAP) { capped = true; break; }
    writes++;
    let err: string | null;
    if (noConsentOnly && have) {
      err = await resendWrite(`${creds.apiBase}/audiences/${audienceId}/contacts/${have.id}`, 'DELETE', apiKey);
      if (!err) removed++;
    } else if (have) {
      err = await resendWrite(`${creds.apiBase}/audiences/${audienceId}/contacts/${have.id}`, 'PATCH', apiKey, { unsubscribed: true });
      if (!err) unsubscribed++;
    } else {
      const { first, last } = splitName(row.display_name);
      err = await resendWrite(`${creds.apiBase}/audiences/${audienceId}/contacts`, 'POST', apiKey,
        { email: row.email, first_name: first, last_name: last, unsubscribed: !row.mailable });
      if (!err) { if (row.mailable) added++; else unsubscribed++; }
    }
    if (err) { failed++; firstError ??= `${row.email}: ${err}`; }
  }

  await supabase.from('workspace_email_config').update({
    contacts_last_synced_at: new Date().toISOString(),
    contacts_last_sync_count: added,
    contacts_last_sync_error: failed ? `${failed} address(es) not written to ${creds.label} — first: ${firstError}`.slice(0, 500) : null,
  }).eq('workspace_id', workspaceId);

  return { audience_id: audienceId, added, already, unsubscribed, removed, withheld, failed, total_crm: book.length, capped };
}

Deno.serve(withApiLogging('email-api', async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabaseClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    );

    const auth = await authenticate(req);
    if (!auth.success) {
      throw new HttpError(401, auth.error || 'Unauthorized');
    }

    const user = auth.user;

    const url = new URL(req.url);
    const path = url.pathname.split('/').pop();
    const requestBody = req.method === 'POST' ? await req.json() : {};
    const action = requestBody.action || path;

    switch (action) {
      case 'send': {
        if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed');

        const body: SendEmailRequest = requestBody;

        // Reject a malformed recipient BEFORE any provider work. A `to` of the literal string
        // "null" is what a flow template renders when its recipient variable is absent (the
        // seeded Order-Dispatched flow does this whenever the customer has no email on file).
        // Handing that to Resend is a guaranteed rejection that surfaced as a 500 — an
        // our-fault status for what is really a bad request — and left the row stuck at
        // `queued` forever, retried on every re-run.
        const addrOf = (raw: string) => {
          const m = raw.match(/<([^>]+)>\s*$/);   // accept "Name <a@b.com>" as well as "a@b.com"
          return (m ? m[1] : raw).trim();
        };
        const toList = (Array.isArray(body.to) ? body.to : [body.to])
          .map((t) => String(t ?? '').trim())
          .filter(Boolean);
        const toValid = toList.length > 0
          && toList.every((t) => /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(addrOf(t)));
        if (!toValid) {
          throw new HttpError(400, `Invalid recipient address: ${JSON.stringify(body.to ?? null)}`);
        }

        // body.workspace_id picks WHOSE sender and quota: the caller must hold a mail-sending role
        // there. With no workspace the send is on the PLATFORM sender, which is operator-only below.
        const attributionWorkspaceId = body.workspace_id ?? body.attribution_workspace_id ?? null;
        if (!isAdminAccess(auth) && attributionWorkspaceId) {
          if (!(await userHasWorkspaceCapability(supabaseClient, auth.userId, attributionWorkspaceId, EMAIL_SENDER_CAPABILITIES))) {
            return new Response(
              JSON.stringify({ success: false, error: 'Not authorized for the requested workspace sender' }),
              { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
            );
          }
        }

        // Fixture tenants never reach a provider. tests/integration/_harness.ts runs against
        // PRODUCTION on purpose — that is how the suite covers real RLS — and on 2026-07-28 a
        // test flipping a delivery note to `issued` fired the seeded Order-Dispatched flow and
        // produced 134 attempted sends from the production domain.
        if (attributionWorkspaceId) {
          const { data: ws } = await supabaseClient
            .from('workspaces').select('is_fixture').eq('id', attributionWorkspaceId).maybeSingle();
          if (ws?.is_fixture) {
            console.log(`[email-api] fixture workspace ${attributionWorkspaceId} — send suppressed`);
            return new Response(
              JSON.stringify({
                success: true, skipped: 'fixture_workspace',
                detail: 'Workspace is flagged is_fixture; no message was sent to a provider.',
              }),
              { headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
            );
          }
        }

        const idempotencyKey = typeof body.idempotencyKey === 'string' && /^[A-Za-z0-9:_-]{16,200}$/.test(body.idempotencyKey)
          ? body.idempotencyKey : null;
        const replayPriorSend = async (): Promise<Response | null> => {
          if (!idempotencyKey) return null;
          const { data: prior, error: priorErr } = await supabaseClient.from('email_logs')
            .select('id, status, message_id, created_by, workspace_id').eq('idempotency_key', idempotencyKey).maybeSingle();
          if (priorErr) throw new HttpError(500, `Could not check for an earlier send: ${priorErr.message}`);
          if (!prior) return null;
          const p = prior as { id: string; status: string; message_id: string | null; created_by: string | null; workspace_id: string | null };
          const sameCaller = (p.created_by ?? null) === (user?.id ?? null) && (p.workspace_id ?? null) === (attributionWorkspaceId ?? null);
          if (!sameCaller) throw new HttpError(409, 'This send key is already in use.');
          if (p.status === 'queued') throw new HttpError(409, 'This email is already being sent.');
          return new Response(
            JSON.stringify({ success: true, replayed: true, messageId: p.message_id, logId: p.id }),
            { headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
          );
        };
        { const replay = await replayPriorSend(); if (replay) return replay; }

        // Resolve the Resend key + sender: the workspace's own BYOK config wins when set,
        // otherwise the platform key + global email_settings sender.
        const sender = await resolveWorkspaceEmailSender(supabaseClient, body.workspace_id);

        const link = resolveEntityLink(body);
        const recordFailure = async (reason: string, emailLogId: string | null = null) => {
          if (!link.entityType || !link.entityId) return;
          await recordEmailEvent(supabaseClient, 'send_failed', {
            entityType: link.entityType,
            entityId: link.entityId,
            workspaceId: attributionWorkspaceId,
            ownerUserId: attributionWorkspaceId ? null : (user?.id ?? null),
            actorEmail: toList[0],
            actorUserId: user?.id ?? null,
            emailLogId,
            metadata: { reason },
          });
        };

        /** BYOK gate, now for EVERY send rather than the ones that opted in (#357 AE-1). */
        if (sender.source === 'unconfigured') {
          await recordFailure('Your workspace has no email sender connected. Add one in Profile → Keys.');
          return new Response(
            JSON.stringify({
              success: false,
              error: sender.reason
                ?? `This workspace must connect its own email provider (${OFFERED_EMAIL_PROVIDER_NAMES} API key + verified sender) before sending email.`,
              code: 'workspace_sender_required',
            }),
            { status: 503, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
          );
        }
        if (sender.source !== 'workspace' && !isAdminAccess(auth) && !(await callerIsPlatformOperator(auth))) {
          return new Response(
            JSON.stringify({ success: false, error: 'Email send requires operator privileges' }),
            { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
          );
        }

        // Pre-flight: require a Resend API key. Without this, sendViaResend()
        // throws deep inside the send pipeline and surfaces as an opaque 500.
        // Returning 503 with code='provider_not_configured' lets the frontend
        // surface a meaningful "ask your admin to set this" message.
        if (!sender.apiKey) {
          return notConfiguredResponse(
            {
              provider: sender.providerLabel,
              envVarHint: sender.source === 'platform' ? `Set ${EMAIL_PROVIDERS[sender.provider].platformKeyEnv} on the host, or paste it` : `Paste the ${sender.providerLabel} API key`,
              settingsPath: '/admin/modules/email/settings → Keys (or your workspace email settings)',
            },
            corsHeaders,
          );
        }

        // Enforce the platform-controlled per-workspace daily send cap (no-op for system sends
        // that carry no workspace_id).
        const quota = await checkWorkspaceSendQuota(supabaseClient, body.workspace_id);
        if (!quota.allowed) {
          return new Response(
            JSON.stringify({
              success: false,
              error: `Daily email limit reached for this workspace (${quota.used}/${quota.limit}). Try again tomorrow.`,
              code: 'workspace_email_quota_exceeded',
              used: quota.used,
              limit: quota.limit,
            }),
            { status: 429, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
          );
        }

        // ── Email#1: opt-out enforcement + compliance merge-vars ────────────────────
        // The suppression check used to be nested inside `if (body.emailType === 'marketing')`,
        // and `emailType` is CLIENT-SUPPLIED with a 'transactional' default — so omitting the
        // field skipped suppression entirely, and so did setting it.
        let unsubHeaders: Record<string, string> | undefined;

        // Which sends may skip an opt-out, and it is NOT a caller-declared class.
        const TRANSACTIONAL_FEATURES = new Set([
          'invoice_email',        // finance-send-invoice-email — a fiscal document
          'finance_statement',    // finance-send-statement — an account statement
          'finance_digest',       // finance-digest-aggregate — to the workspace's OWN staff
          'quotes',               // send-quote-email — a quote the customer asked for
          'contracts',            // contracts-api — a contract to sign
          'purchase_orders',      // generate-purchase-sheet-pdf — a PO to a supplier
          'crm_meeting_reminder', // crm-meeting-reminders — a meeting they already accepted
          'inbox_email_reply',    // inbox-api — a reply on a thread they wrote to
          'role_upgrade_requests',// role-upgrade-requests — an account notice
          'vendor_report',        // _shared/real-estate — to a property's own vendor
          // A one-time code the person just asked for, in order to reply. Suppressing it would
          // silently break the reply they are in the middle of (#357 AE-12).
          'inbox_thread_verification', // inbox-api — sender verification for a /i/:token link
          'order_email',          // finance-send-document-email — an order confirmation / PO
          'credit_note_email',    // finance-send-document-email — a fiscal document
          'delivery_note_email',  // finance-send-document-email — a movement document
          'customer_account_login', // customer-account-login — a sign-in code they just asked for
        ]);
        const sendFeature = typeof body.tags?.feature === 'string' ? body.tags.feature : null;
        const suppressionExempt = isAdminAccess(auth)
          && sendFeature !== null
          && TRANSACTIONAL_FEATURES.has(sendFeature);

        // `attributionWorkspaceId`, not `body.workspace_id`: an operator flow mailing a tenant's
        // customer carries no workspace_id and that opt-out still holds. No workspace at all →
        // the platform list (hard bounces/complaints only), whatever the feature.
        const suppressionLookup = attributionWorkspaceId
          ? (suppressionExempt ? null : (emails: string[]) => supabaseClient
            .from('email_unsubscribes').select('email').eq('workspace_id', attributionWorkspaceId).in('email', emails))
          : (emails: string[]) => supabaseClient
            .from('platform_email_suppressions').select('email').in('email', emails);
        if (suppressionLookup) {
          const recipients = [
            ...(Array.isArray(body.to) ? body.to : [body.to]),
            ...(body.cc ?? []),
            ...(body.bcc ?? []),
          ].filter((a): a is string => typeof a === 'string' && a.trim().length > 0);
          const lowered = [...new Set(recipients.map((a) => a.trim().toLowerCase()))];

          if (lowered.length > 0) {
            const { data: supp, error: suppError } = await suppressionLookup(lowered);
            // FAIL CLOSED. The old code destructured `{ data }` only, so a failed lookup left
            // `supp` undefined, `if (supp)` false, and the send went out — a compliance control
            // that switches itself off exactly when it cannot do its job. Refuse instead.
            if (suppError) {
              return new Response(
                JSON.stringify({
                  success: false,
                  error: 'Could not check the unsubscribe list; the send was refused rather than risk mailing an opted-out recipient.',
                  code: 'suppression_check_failed',
                }),
                { status: 503, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
              );
            }
            const blocked = new Set((supp ?? []).map((r: { email: string }) => String(r.email).toLowerCase()));
            if (blocked.size > 0) {
              const keep = (a: string) => !blocked.has(a.trim().toLowerCase());
              const remainingTo = (Array.isArray(body.to) ? body.to : [body.to]).filter((a) => typeof a === 'string' && keep(a));
              // Every addressee opted out — nothing left to send to.
              if (remainingTo.length === 0) {
                return new Response(
                  JSON.stringify({ success: false, suppressed: true, code: 'recipient_unsubscribed' }),
                  { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
                );
              }
              // Partial: drop the opted-out addressees and send to the rest. Dropping is the
              // whole point — refusing the batch would punish the recipients who never opted out.
              body.to = remainingTo.length === 1 ? remainingTo[0] : remainingTo;
              if (body.cc) body.cc = body.cc.filter(keep);
              if (body.bcc) body.bcc = body.bcc.filter(keep);
            }
          }
        }

        if (body.emailType === 'marketing') {
          // Compliance is per-(workspace, recipient): the suppression list is workspace-scoped and the
          // unsubscribe token is minted for ONE address. So a marketing send MUST carry a workspace_id
          // and target exactly one recipient — otherwise the opt-out link would be minted for the wrong
          // person. Bulk marketing is fanned out one-recipient-per-send by campaign-processor, so this
          // never blocks that path.
          // Read AFTER the suppression filter above, which may have rewritten body.to.
          const primaryTo = Array.isArray(body.to) ? body.to[0] : body.to;
          if (!body.workspace_id) {
            throw new HttpError(400, 'A marketing email requires workspace_id (for suppression + a workspace-scoped unsubscribe link).');
          }
          if (Array.isArray(body.to) && body.to.length > 1) {
            throw new HttpError(400, 'A marketing email must target a single recipient — use campaign_recipients for bulk sends.');
          }
          if (!primaryTo) throw new HttpError(400, 'No recipient for the marketing send.');
          const fromForUnsub = body.from || sender.fromEmail || '';
          if (!fromForUnsub) {
            // The second silent path (#387), and it produced the identical outcome: no
            // from-address meant `built` was null, so the headers vanished and the body
            // link degraded to the anonymous fallback. `List-Unsubscribe` needs a
            // mailto, so there is nothing to build — and a marketing send with no
            // sender address should not be going out regardless.
            throw new HttpError(
              400,
              'Cannot send marketing email without a from-address: the List-Unsubscribe ' +
              'mailto cannot be built, and a bulk send needs a working opt-out.',
            );
          }
          const built = await buildUnsubscribe(
            body.workspace_id,
            String(primaryTo),
            fromForUnsub,
            (body.tags?.campaign_id as string | undefined) ?? null,
          );
          const appBase = (Deno.env.get('PUBLIC_APP_URL') || 'https://app.materialshub.gr').replace(/\/+$/, '');
          const sysVars: Record<string, string> = {
            // No `|| ${appBase}/unsubscribe` fallback any more. A link that carries
            // neither workspace nor recipient token cannot identify who clicked, so it
            // reads as compliance while being unable to honour the request.
            unsubscribeUrl: built.url,
            companyName: sender.fromName || body.fromName || 'Materials Hub',
            currentYear: String(new Date().getFullYear()),
            platformUrl: appBase,
          };
          // System-computed compliance placeholders WIN over caller-supplied variables — a stale/forged
          // caller unsubscribeUrl must never replace the real HMAC opt-out link (which the header also uses).
          body.variables = { ...(body.variables || {}), ...sysVars };
          unsubHeaders = built.headers;
        }

        let htmlBody = body.html;
        let textBody = body.text;
        let subject = body.subject;
        let templateId: string | undefined;

        if (body.templateSlug) {
          const { data: template, error: templateError } = await supabaseClient
            .from('email_templates')
            .select('*')
            .eq('slug', body.templateSlug)
            .eq('is_active', true)
            .single();

          if (templateError || !template) {
            throw new HttpError(404, `Template not found: ${body.templateSlug}`);
          }

          templateId = template.id;
          const variables = body.variables || {};
          // {{{raw}}} only for a PLATFORM template — a tenant's is filled with campaign data.
          const allowRaw = template.workspace_id === null && template.is_system === true;
          // NB: schema columns are subject_template / html_template / text_template
          // (this used to reference template.subject / .html_content / .text_content
          // which silently fell through to the caller-supplied html — confusing the
          // first send-email path that doesn't pre-render a fallback).
          // subjectOverride (campaign subject_line) wins over the template's own subject when supplied.
          subject = renderTemplateWithVariables(body.subjectOverride || template.subject_template || body.subject, variables);

          // react_code is executed via import() in the edge worker
          // (arbitrary JS + all platform secrets). Only ever run it for platform-authored
          // SYSTEM templates — never tenant-authored ones. The DB trigger already blocks
          // non-operators from writing react_code/is_system; this is defense-in-depth.
          if (template.react_code && template.is_system === true) {
            try {
              htmlBody = await renderReactEmailTemplate(template.react_code, variables);
              if (!textBody) {
                textBody = htmlToPlainText(htmlBody);
              }
            } catch (error) {
              console.error('Error rendering React Email template, falling back to HTML:', error);
              if (template.html_template) {
                htmlBody = renderTemplateWithVariables(template.html_template, variables, { allowRaw });
              } else {
                throw new Error('Failed to render email template');
              }
            }
          } else if (template.html_template) {
            htmlBody = renderTemplateWithVariables(template.html_template, variables, { allowRaw });
            if (template.text_template) {
              textBody = renderTemplateWithVariables(template.text_template, variables);
            }
          } else {
            throw new HttpError(400, 'Template has no content');
          }
        }

        if (!htmlBody && !textBody) {
          throw new HttpError(400, 'Either html or text body must be provided');
        }

        // A SLOT in the layout, not a prepend: prepended, it landed before `<!doctype html>`
        // on every template shipping a full document, which is invalid and clients drop it.
        const preheader = body.previewText
          ? fillPlain(body.previewText, body.variables || {})
          : '';

        // From the UNWRAPPED body: derived after the wrap, the <style> block lands in the text part.
        if (!textBody && htmlBody) textBody = htmlToPlainText(htmlBody);

        // Sender comes from the resolved BYOK/platform config (see resolveWorkspaceEmailSender).
        // We deliberately do NOT fall back to a bogus `noreply@example.com` — that domain is
        // unverified, so Resend rejects it (and a silent fallback masks a real misconfiguration).
        // If neither the request nor the resolved config supplies a real sender, fail loudly.
        const fromEmail = body.from || sender.fromEmail;
        if (!fromEmail) {
          // 503, matching `workspace_sender_required` above: the platform is not configured
          // to send, which is an operator problem to fix — not a malformed request and not a
          // crash in this handler.
          throw new HttpError(
            503,
            'No sender address configured. Set a workspace sender (workspace_email_config) or ' +
            '`default_from_email` in email_settings, or pass `from` in the request.',
          );
        }
        const fromName = body.fromName || sender.fromName;
        const fromAddress = fromName ? `${fromName} <${fromEmail}>` : fromEmail;

        // THE one place a brand shell is applied. 112 of the last 113 sends carried raw HTML and
        // no template, so a layout attached to `email_templates` would dress almost nothing.
        // A conversation reply is a personal email; the sender's signature carries the identity.
        let layoutSource = 'none';
        if (htmlBody && body.emailType !== 'agent_reply') {
          try {
            const wrapped = wrapInLayout(htmlBody, {
              layoutHtml: sender.layoutHtml,
              kind: sender.source === 'workspace' ? 'workspace' : 'operator',
              brand: {
                ...sender.brand,
                brandName: sender.brand.brandName || fromName || fromEmail,
                senderName: fromName || sender.brand.senderName,
                senderEmail: fromEmail,
              },
              preheader,
              // Only a marketing send has a token minted for this one recipient.
              unsubscribeUrl: body.emailType === 'marketing'
                ? (body.variables?.unsubscribeUrl || undefined)
                : undefined,
            });
            htmlBody = wrapped.html;
            layoutSource = wrapped.source;
          } catch (err) {
            if (err instanceof LayoutHasNoContentSlot) throw new HttpError(500, err.message);
            throw err;
          }
        }
        // Reply-To default: the caller's explicit replyTo wins; otherwise the resolved sender's
        // configured Reply-To (workspace BYOK reply_to, or the platform default_reply_to). This
        // makes the workspace's Reply-To apply to every send automatically.
        const replyTo = body.replyTo || sender.replyTo || undefined;
        const toAddresses = Array.isArray(body.to) ? body.to : [body.to];

        // Delivery trail: accept the document link either as first-class fields
        // or from the `tags` the existing senders already pass (finance-send-invoice-email
        // sends `{ feature:'invoice_email', invoice_id }`), so those keep working
        // unchanged. Validated against the registry — an unknown type would fail
        // the email_logs CHECK and take the whole send down with it.
        const { entityType, entityId } = link;

        // Get domain for tracking
        const domain = fromEmail.split('@')[1];
        const { data: domainData } = await supabaseClient
          .from('email_domains')
          .select('id')
          .eq('domain', domain)
          .maybeSingle();

        // Create email log
        const { data: logData, error: logError } = await supabaseClient
          .from('email_logs')
          .insert({
            template_id: templateId,
            domain_id: domainData?.id,
            from_email: fromEmail,
            from_name: fromName,
            to_email: toAddresses[0],
            cc_emails: body.cc,
            bcc_emails: body.bcc,
            reply_to: replyTo,
            subject,
            html_body: htmlBody,
            text_body: textBody,
            status: 'queued',
            email_type: body.emailType || 'transactional',
            tags: body.tags || {},
            variables: body.variables || {},
            // `skipped_full_document` is the queryable trace of a body that bypassed the brand.
            metadata: { layout_source: layoutSource },
            provider: sender.provider,
            workspace_id: attributionWorkspaceId,
            // Delivery trail: which document this email is about. Real columns,
            // not a `tags` jsonb probe — the webhook fans provider events to
            // document_events off this pair, and a list page joins on it.
            // Both or neither (CHECK email_logs_entity_pair_check).
            entity_type: entityType,
            entity_id: entityId,
            // Server-to-server callers (Flows send_email, send-quote-email, price/
            // mention alerts, …) authenticate with the secret key and carry no user,
            // so auth.user is null. created_by is nullable for exactly these system
            // sends — guard it so the whole send doesn't 500 on `null.id`.
            created_by: user?.id ?? null,
            idempotency_key: idempotencyKey,
          })
          .select()
          .single();

        if (logError?.code === '23505' && idempotencyKey) {
          const replay = await replayPriorSend();
          if (replay) return replay;
        }

        // Guard BOTH the error and a null row: a successful insert whose RETURNING
        // row is hidden by RLS yields logData=null with no error. Without this guard
        // the code would send the email and then 500 on `logData.id` (reading 'id'
        // of null) — emailing the recipient but reporting failure to the caller.
        if (logError || !logData) {
          throw new HttpError(500, `Failed to create email log: ${logError?.message ?? 'insert returned no row (check email_logs RLS)'}`);
        }

        const tags = Object.entries(body.tags || {}).map(([name, value]) => ({ name, value }));
        if (!tags.some(t => t.name === 'type')) {
          tags.push({ name: 'type', value: body.emailType || 'transactional' });
        }

        // The row was inserted as 'queued' a few lines up. If the send throws — no
        // RESEND_API_KEY, a Resend 4xx/5xx, a network fault — that row has to reach a
        // TERMINAL state here, because nothing else will ever touch it: there is no
        // drainer, no retry and no reaper for email_logs. Before this catch existed a
        // failed send left `status='queued'`, `error_message` NULL and
        // `updated_at == created_at` forever, and the caller's 500 was the only trace.
        let messageId: string;
        const callerHeaders = Object.fromEntries(Object.entries(body.headers || {})
          .filter(([name]) => EMAIL_PROVIDERS[sender.provider].acceptsMessageId || name.toLowerCase() !== 'message-id'));
        try {
          messageId = await sendViaProvider({ apiKey: sender.apiKey, apiBase: sender.apiBase, label: sender.providerLabel }, {
            from: fromAddress,
            to: toAddresses,
            subject,
            html: htmlBody,
            text: textBody,
            cc: body.cc,
            bcc: body.bcc,
            reply_to: replyTo,
            tags,
            attachments: body.attachments,
            // Caller headers first so the platform's own (List-Unsubscribe) always win a clash.
            headers: { ...callerHeaders, ...(unsubHeaders || {}) },
          });
        } catch (sendErr) {
          const reason = sendErr instanceof Error ? sendErr.message : String(sendErr);
          // Best-effort: a failure to record the failure must not mask the send failure.
          const { error: markErr } = await supabaseClient
            .from('email_logs')
            .update({ status: 'failed', error_message: reason, idempotency_key: null })
            .eq('id', logData.id);
          if (markErr) {
            console.error(
              `[email-api] send failed AND could not mark log ${logData.id} failed: ${markErr.message}`,
            );
          }
          await recordFailure(reason, logData.id);
          throw sendErr;
        }

        // Update log with Resend message ID
        await supabaseClient
          .from('email_logs')
          .update({ message_id: messageId, status: 'sent', sent_at: new Date().toISOString() })
          .eq('id', logData.id);

        // Open the delivery trail. This is the ONLY event we can record ourselves —
        // delivered/opened/clicked/bounced all arrive later from the webhook. Without
        // it a document that was emailed but whose webhook never fired would read
        // 'not_sent', which is the silent-zero shape this platform keeps hitting:
        // the operator would re-send an invoice the customer already has.
        if (entityType && entityId) {
          await recordEmailEvent(supabaseClient, 'sent', {
            entityType,
            entityId,
            workspaceId: attributionWorkspaceId,
            // A send with no resolvable workspace still needs SOME tenancy or the
            // row is unreadable by anyone (document_events_scope_ck / RLS). Fall
            // back to the sender only when there is no workspace — setting both
            // would leave the trail readable to someone later removed from it.
            ownerUserId: attributionWorkspaceId ? null : (user?.id ?? null),
            actorEmail: toAddresses[0],
            actorUserId: user?.id ?? null,
            emailLogId: logData.id,
            metadata: { subject, email_type: body.emailType || 'transactional' },
          });
        }

        return new Response(
          JSON.stringify({ success: true, messageId, logId: logData.id }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      case 'sync-campaign-stats': {
        // Pull delivery/open/click/bounce status for a workspace's campaign from its OWN
        // Resend account (GET /emails/{id}). Marketing sends go out under the tenant's Resend, so
        // their events never reach our webhook — this on-demand poll backfills the stats.
        if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed');
        const campaignId = String(requestBody.campaign_id ?? '');
        const wsId = String(requestBody.workspace_id ?? '');
        if (!campaignId || !wsId) throw new HttpError(400, 'campaign_id and workspace_id are required');

        // Tenancy: caller must belong to the workspace (admin-secret server callers exempt). 404 on
        // mismatch to avoid id enumeration.
        if (!isAdminAccess(auth)) {
          if (!auth.userId || !(await userHasWorkspaceCapability(supabaseClient, auth.userId, wsId, 'marketing.email'))) {
            throw new HttpError(404, 'not found');
          }
        }
        // Paid add-on (email-marketing, EUR 9/mo, its own Stripe product). The nav tile is
        // hidden without it, but this endpoint is reachable directly — nav is UX, the API
        // boundary is the security line. assertEntitled fails CLOSED.
        {
          const ent = await assertEntitled(supabaseClient, wsId, 'email-marketing');
          if (!ent.ok) return ent.response;
        }

        // The campaign must belong to the workspace.
        const { data: campaign } = await supabaseClient
          .from('campaigns').select('id, workspace_id').eq('id', campaignId).maybeSingle();
        if (!campaign || campaign.workspace_id !== wsId) throw new HttpError(404, 'not found');

        // Poll the workspace's OWN Resend. The operator ROOT workspace is exempt from BYOK — it
        // polls the platform Resend key (its campaigns went out under it).
        const statsSender = await resolveWorkspaceEmailSender(supabaseClient, wsId);
        if (statsSender.source !== 'workspace') {
          const { data: ws } = await supabaseClient.from('workspaces').select('is_root').eq('id', wsId).maybeSingle();
          if (ws?.is_root !== true) {
            return new Response(
              JSON.stringify({ success: false, code: 'workspace_sender_required', error: 'Configure your workspace email provider to sync stats.' }),
              { status: 503, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
            );
          }
        }
        if (!statsSender.apiKey) {
          return new Response(
            JSON.stringify({ success: false, code: 'provider_not_configured', error: `No ${statsSender.providerLabel} API key configured.` }),
            { status: 503, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
          );
        }

        // Poll Resend once per dispatched recipient (GET /emails/{id}). That's rate-limited + costs
        // edge time, so it's capped per call — but the cap must NOT be silent: we count the total
        // dispatched and report whether coverage was partial so the UI can prompt another sync.
        const STATS_POLL_CAP = 300;
        const { count: totalDispatched } = await supabaseClient
          .from('campaign_recipients')
          .select('id', { count: 'exact', head: true })
          .eq('campaign_id', campaignId)
          .not('email_log_id', 'is', null);
        // A delivered mail can still be opened or clicked, so only a click, bounce or complaint ends
        // polling — within STATS_POLL_WINDOW_DAYS of the send. Least-recently-polled first.
        const STATS_POLL_WINDOW_DAYS = 30;
        const pollSince = new Date(Date.now() - STATS_POLL_WINDOW_DAYS * 86_400_000).toISOString();
        const { data: recips, error: recipsErr } = await supabaseClient
          .from('campaign_recipients')
          .select('id, email_log_id, status, delivered_at, opened_at, clicked_at, bounced_at, complained_at')
          .eq('campaign_id', campaignId)
          .not('email_log_id', 'is', null)
          .is('clicked_at', null).is('bounced_at', null).is('complained_at', null)
          .not('status', 'in', '(failed,bounced,complained)')
          .gte('sent_at', pollSince)
          .order('updated_at', { ascending: true, nullsFirst: true })
          .limit(STATS_POLL_CAP);
        if (recipsErr) throw new HttpError(500, `Could not read campaign recipients: ${recipsErr.message}`);
        const logIds = [...new Set((recips ?? []).map((r: any) => r.email_log_id).filter(Boolean))];
        const { data: logs } = logIds.length
          ? await supabaseClient.from('email_logs').select('id, message_id, provider').in('id', logIds)
          : { data: [] as any[] };
        // A message id is only meaningful at the provider that issued it; a NULL provider predates
        // the column and was Resend. Sends from a provider the workspace has since left are skipped.
        const msgByLog = new Map((logs ?? [])
          .filter((l: any) => (l.provider ?? 'resend') === statsSender.provider)
          .map((l: any) => [l.id, l.message_id]));
        const otherProvider = (logs ?? []).length - msgByLog.size;

        const nowISO = new Date().toISOString();
        let updated = 0;
        const byStatus: Record<string, number> = {};
        for (const r of recips ?? []) {
          const messageId = msgByLog.get(r.email_log_id);
          if (!messageId) continue;
          let ev = '';
          try {
            const res = await fetch(`${statsSender.apiBase}/emails/${messageId}`, {
              headers: { 'Authorization': `Bearer ${statsSender.apiKey}` },
            });
            if (!res.ok) continue;
            const data = await res.json();
            ev = String(data?.last_event ?? '');
          } catch (_) { continue; }
          const patch = mapResendEventToPatch(ev, nowISO);
          if (!patch) {
            await supabaseClient.from('campaign_recipients').update({ updated_at: nowISO }).eq('id', r.id);
            continue;
          }
          // Preserve existing timestamps (first-seen wins) so repeated syncs don't shift them.
          const recipPatch: Record<string, unknown> = { ...patch };
          for (const k of ['delivered_at', 'opened_at', 'clicked_at', 'bounced_at', 'complained_at'] as const) {
            if ((recipPatch as any)[k] && (r as any)[k]) (recipPatch as any)[k] = (r as any)[k];
          }
          const changed = Object.entries(recipPatch).some(([k, v]) => (r as any)[k] !== v);
          recipPatch.updated_at = nowISO;
          if (!changed) {
            await supabaseClient.from('campaign_recipients').update({ updated_at: nowISO }).eq('id', r.id);
            continue;
          }
          // `updated++` and the per-status tally below report these as applied, so a discarded
          // result meant the sync claimed work it never did (#347 audit).
          const { error: recipErr } = await supabaseClient.from('campaign_recipients').update(recipPatch).eq('id', r.id);
          if (recipErr) { console.error('[email-api] recipient status update failed', r.id, recipErr); continue; }
          // Mirror to email_logs so the admin analytics surface reflects it too.
          const logPatch: Record<string, unknown> = { ...recipPatch };
          delete logPatch.updated_at;
          const { error: logErr } = await supabaseClient.from('email_logs').update(logPatch).eq('id', r.email_log_id);
          if (logErr) console.error('[email-api] email_logs mirror failed', r.email_log_id, logErr);
          updated++;
          byStatus[ev] = (byStatus[ev] ?? 0) + 1;
        }

        // `capped` = more open recipients than one call polls; the UI offers "Sync again".
        const capped = (recips ?? []).length >= STATS_POLL_CAP;
        return new Response(
          JSON.stringify({
            success: true, updated, synced: (recips ?? []).length, by_status: byStatus,
            total_dispatched: totalDispatched ?? null, capped,
            skipped_other_provider: otherProvider,
          }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
        );
      }

      case 'resend-contacts': {
        // List the workspace's Resend audience contacts + sync settings. Ensures the audience exists.
        if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed');
        const wsId = String(requestBody.workspace_id ?? '');
        if (!wsId) throw new HttpError(400, 'workspace_id is required');
        if (!isAdminAccess(auth)) {
          if (!auth.userId || !(await userHasWorkspaceCapability(supabaseClient, auth.userId, wsId, 'marketing.email'))) throw new HttpError(404, 'not found');
        }
        // Paid add-on (email-marketing, EUR 9/mo, its own Stripe product). The nav tile is
        // hidden without it, but this endpoint is reachable directly — nav is UX, the API
        // boundary is the security line. assertEntitled fails CLOSED.
        {
          const ent = await assertEntitled(supabaseClient, wsId, 'email-marketing');
          if (!ent.ok) return ent.response;
        }
        const { apiKey, allowed, creds } = await resolveContactsKey(supabaseClient, wsId);
        const { data: cfg } = await supabaseClient
          .from('workspace_email_config')
          .select('contacts_auto_sync, contacts_last_synced_at, contacts_last_sync_count, contacts_last_sync_error')
          .eq('workspace_id', wsId).maybeSingle();
        if (!allowed || !apiKey) {
          // Not configured to sync (non-root tenant without BYOK). Return settings so the UI can
          // render the "configure Resend" state instead of erroring.
          return new Response(
            JSON.stringify({ success: true, allowed: false, provider_label: creds.label, contacts: [], auto_sync: cfg?.contacts_auto_sync ?? false, last_synced_at: cfg?.contacts_last_synced_at ?? null, last_sync_count: cfg?.contacts_last_sync_count ?? null }),
            { headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
          );
        }
        const audienceId = await ensureAudience(supabaseClient, wsId, creds);
        const contacts = (await listAudienceContacts(audienceId, creds)).map((c: any) => ({
          id: c.id, email: c.email, first_name: c.first_name ?? null, last_name: c.last_name ?? null,
          unsubscribed: !!c.unsubscribed, created_at: c.created_at ?? null,
        }));
        return new Response(
          JSON.stringify({
            success: true, allowed: true, provider_label: creds.label, audience_id: audienceId, contacts,
            auto_sync: cfg?.contacts_auto_sync ?? false,
            last_synced_at: cfg?.contacts_last_synced_at ?? null,
            last_sync_count: cfg?.contacts_last_sync_count ?? null,
            last_sync_error: cfg?.contacts_last_sync_error ?? null,
          }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
        );
      }

      case 'sync-resend-contacts': {
        if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed');
        const wsId = String(requestBody.workspace_id ?? '');
        if (!wsId) throw new HttpError(400, 'workspace_id is required');
        if (!isAdminAccess(auth)) {
          if (!auth.userId || !(await userHasWorkspaceCapability(supabaseClient, auth.userId, wsId, 'marketing.email'))) throw new HttpError(404, 'not found');
        }
        // Paid add-on (email-marketing, EUR 9/mo, its own Stripe product). The nav tile is
        // hidden without it, but this endpoint is reachable directly — nav is UX, the API
        // boundary is the security line. assertEntitled fails CLOSED.
        {
          const ent = await assertEntitled(supabaseClient, wsId, 'email-marketing');
          if (!ent.ok) return ent.response;
        }
        try {
          const summary = await syncCrmContactsToResend(supabaseClient, wsId);
          return new Response(JSON.stringify({ success: true, ...summary }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
        } catch (e) {
          if (e instanceof HttpError && e.status === 503) {
            return new Response(
              JSON.stringify({ success: false, code: 'workspace_sender_required', error: `Connect your workspace email provider (${OFFERED_EMAIL_PROVIDER_NAMES}) to sync contacts.` }),
              { status: 503, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
            );
          }
          // Persist the error so the UI's "last sync" can surface it.
          await supabaseClient.from('workspace_email_config').update({ contacts_last_sync_error: (e as Error).message?.slice(0, 500) ?? 'sync failed' }).eq('workspace_id', wsId);
          throw e;
        }
      }

      case 'set-resend-contact-sync': {
        if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed');
        const wsId = String(requestBody.workspace_id ?? '');
        if (!wsId) throw new HttpError(400, 'workspace_id is required');
        if (typeof requestBody.auto_sync !== 'boolean') throw new HttpError(400, 'auto_sync (boolean) is required');
        if (!isAdminAccess(auth)) {
          if (!auth.userId || !(await userHasWorkspaceCapability(supabaseClient, auth.userId, wsId, 'marketing.email'))) throw new HttpError(404, 'not found');
        }
        // Paid add-on (email-marketing, EUR 9/mo, its own Stripe product). The nav tile is
        // hidden without it, but this endpoint is reachable directly — nav is UX, the API
        // boundary is the security line. assertEntitled fails CLOSED.
        {
          const ent = await assertEntitled(supabaseClient, wsId, 'email-marketing');
          if (!ent.ok) return ent.response;
        }
        const { error: cfgErr } = await supabaseClient.from('workspace_email_config').upsert(
          { workspace_id: wsId, contacts_auto_sync: requestBody.auto_sync, updated_at: new Date().toISOString() },
          { onConflict: 'workspace_id' },
        );
        // The response below echoes the new value back as if it were stored (#347 audit).
        if (cfgErr) throw new HttpError(500, `Could not save the auto-sync setting: ${cfgErr.message}`);
        return new Response(JSON.stringify({ success: true, auto_sync: requestBody.auto_sync }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
      }

      case 'layout': {
        // The default never ships to the client as a second copy — the UI asks for it here.
        const b = (requestBody ?? {}) as {
          layoutHtml?: string | null;
          emailType?: string;
          sampleHtml?: string;
          workspaceId?: string;
          brand?: Record<string, unknown>;
        };
        const wsId = b.workspaceId ?? null;
        if (wsId) {
          if (!isAdminAccess(auth) && !(auth.userId && await userHasWorkspaceCapability(supabaseClient, auth.userId, wsId, LAYOUT_CAPABILITIES))) {
            throw new HttpError(404, 'not found');
          }
        } else if (!isAdminAccess(auth) && !(await callerIsPlatformOperator(auth))) {
          throw new HttpError(403, 'Platform operator access required');
        }
        const { data: ws } = wsId
          ? await supabaseClient.from('workspaces').select('is_root').eq('id', wsId).maybeSingle()
          : { data: null };
        // The root workspace sends in the platform's own design.
        const own = wsId !== null && ws?.is_root !== true;

        const design = own
          ? await workspaceEmailDesign(supabaseClient, wsId)
          : await resolveWorkspaceEmailSender(supabaseClient, null);
        const brand = { ...design.brand };
        for (const key of ['brandName', 'brandUrl', 'logoUrl', 'logoDarkUrl', 'footerNote', 'brandColor'] as const) {
          const draft = b.brand?.[key];
          if (typeof draft === 'string' && (draft.trim() || key === 'footerNote' || key === 'brandColor' || key === 'logoDarkUrl')) {
            brand[key] = draft.trim().slice(0, 500);
          }
        }
        const sample = (b.sampleHtml ?? '').trim() || LAYOUT_PREVIEW_SAMPLE;

        let preview = '';
        let source = 'none';
        let error: string | null = null;
        try {
          const wrapped = wrapInLayout(sample, {
            // `undefined` means "whatever is stored"; an explicit '' previews the built-in default.
            layoutHtml: b.layoutHtml === undefined ? design.layoutHtml : (b.layoutHtml || null),
            kind: own ? 'workspace' : 'operator',
            brand: { ...brand, brandName: brand.brandName || 'Your brand' },
            preheader: 'A one-line preview of what this email says.',
            unsubscribeUrl: b.emailType === 'marketing'
              ? `${(Deno.env.get('PUBLIC_APP_URL') || 'https://app.materialshub.gr').replace(/\/+$/, '')}/unsubscribe?preview=1`
              : undefined,
          });
          preview = wrapped.html;
          source = wrapped.source;
        } catch (err) {
          error = err instanceof Error ? err.message : String(err);
        }

        return new Response(
          JSON.stringify({
            success: error === null,
            error,
            html: preview,
            source,
            palette: paletteFor(own ? 'workspace' : 'operator', brand.brandColor),
            defaultLayout: DEFAULT_LAYOUT_HTML,
          }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
        );
      }

      case 'domain-tracking': {
        // Resend injects the open pixel per DOMAIN and the flag lives only there, so with it
        // off the webhook is wired, subscribed, and simply never called.
        if (!isAdminAccess(auth) && !(await callerIsPlatformOperator(auth))) {
          throw new HttpError(403, 'Platform operator access required');
        }
        const cred = await platformEmailCredential(supabaseClient);
        const key = cred.apiKey;
        const api = cred.provider.apiBase;
        const pName = cred.provider.label;
        if (!key) throw new HttpError(503, `${cred.provider.platformKeyEnv} is not configured`);
        const rHeaders = { 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json' };

        const listRes = await fetch(`${api}/domains`, { headers: rHeaders });
        const list = await listRes.json();
        if (!listRes.ok) throw new HttpError(502, list?.message || `${pName} ${listRes.status}`);

        const body2 = (requestBody ?? {}) as {
          domain?: string;
          set?: { open_tracking?: boolean; click_tracking?: boolean };
        };
        const wanted = (body2.domain || '').trim().toLowerCase();
        const domains: Array<{ id: string; name: string }> = list?.data ?? [];
        const target = wanted ? domains.find(d => d.name.toLowerCase() === wanted) : domains[0];
        if (!target) throw new HttpError(404, `No such domain at ${pName}: ${wanted || '(none configured)'}`);

        if (body2.set && (body2.set.open_tracking !== undefined || body2.set.click_tracking !== undefined)) {
          const patch = await fetch(`${api}/domains/${target.id}`, {
            method: 'PATCH',
            headers: rHeaders,
            body: JSON.stringify(body2.set),
          });
          const patched = await patch.json();
          if (!patch.ok) throw new HttpError(502, patched?.message || `${pName} ${patch.status}`);
        }

        const oneRes = await fetch(`${api}/domains/${target.id}`, { headers: rHeaders });
        const one = await oneRes.json();
        if (!oneRes.ok) throw new HttpError(502, one?.message || `${pName} ${oneRes.status}`);

        const open = one?.open_tracking ?? null;
        const click = one?.click_tracking ?? null;

        // Resend answers 200 to a PATCH it does not apply — measured 2026-09-15 against
        // mail.materialshub.gr, in both snake_case and the SDK's camelCase. Report what the
        // read-back SAYS, not that the request was accepted, or this is a write that lies.
        const asked: Array<[string, boolean, unknown]> = [];
        if (body2.set?.open_tracking !== undefined) asked.push(['open_tracking', body2.set.open_tracking, open]);
        if (body2.set?.click_tracking !== undefined) asked.push(['click_tracking', body2.set.click_tracking, click]);
        const refused = asked.filter(([, want, got]) => want !== got).map(([f]) => f);

        return new Response(
          JSON.stringify({
            success: refused.length === 0,
            domain: one?.name ?? target.name,
            status: one?.status ?? null,
            open_tracking: open,
            click_tracking: click,
            ...(refused.length
              ? {
                  error: `${pName} accepted the request but did not apply ${refused.join(' and ')}. `
                    + 'Tracking needs the tracking-subdomain CNAME in DNS; enable it in the ' + pName
                    + ' dashboard (Domains → this domain), which prompts for the record.',
                  refused,
                }
              : {}),
          }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
        );
      }

      case 'domains': {
        if (req.method !== 'GET' && req.method !== 'POST') throw new HttpError(405, 'Method not allowed');

        const { data, error } = await supabaseClient
          .from('email_domains')
          .select('*')
          .order('is_default', { ascending: false })
          .order('created_at', { ascending: false });

        if (error) throw new Error(`Failed to fetch domains: ${error.message}`);

        return new Response(
          JSON.stringify({ success: true, domains: data }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      case 'add-domain': {
        if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed');

        // `email_domains` is the PLATFORM's Resend registry — no workspace_id, and these routes
        // call Resend with the platform RESEND_API_KEY. `allowedRoles: ['admin','super_admin',
        // 'owner']` is NOT a platform gate: authenticate() matches allowedRoles against
        // workspace_members.role too, so any tenant's workspace owner passed and could add or
        // verify a domain on our own sending account — a domain-reputation and phishing
        // surface, and the same shape that had to be fixed in platform-secrets-admin.
        if (!isAdminAccess(auth) && !(await callerIsPlatformOperator(auth))) {
          throw new HttpError(403, 'Platform operator access required');
        }

        const { domain } = requestBody;
        if (!domain) throw new HttpError(400, 'Domain is required');

        const { data, error } = await supabaseClient
          .from('email_domains')
          .insert({
            domain,
            verification_status: 'pending',
            created_by: user?.id ?? null,
          })
          .select()
          .single();

        if (error) throw new Error(`Failed to add domain: ${error.message}`);

        return new Response(
          JSON.stringify({
            success: true,
            domain: data,
            message: `Domain added. Publish the DNS records shown at ${(await platformEmailCredential(supabaseClient)).provider.domainsUrl.replace(/^https?:\/\//, '')}, then use Check verification here — the status is read from ${(await platformEmailCredential(supabaseClient)).provider.label}, never asserted.`,
          }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      /** ASK RESEND. Never assert (#357 AE-11). */
      case 'verify-domain': {
        if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed');

        // `email_domains` is the PLATFORM's Resend registry — no workspace_id, and these routes
        // call Resend with the platform RESEND_API_KEY. `allowedRoles: ['admin','super_admin',
        // 'owner']` is NOT a platform gate: authenticate() matches allowedRoles against
        // workspace_members.role too, so any tenant's workspace owner passed and could add or
        // verify a domain on our own sending account — a domain-reputation and phishing
        // surface, and the same shape that had to be fixed in platform-secrets-admin.
        if (!isAdminAccess(auth) && !(await callerIsPlatformOperator(auth))) {
          throw new HttpError(403, 'Platform operator access required');
        }

        const { domain } = requestBody;
        if (!domain) throw new HttpError(400, 'Domain is required');

        const cred = await platformEmailCredential(supabaseClient);
        if (!cred.apiKey) throw new HttpError(503, `${cred.provider.platformKeyEnv} is not configured, so the domain status cannot be checked.`);

        const listRes = await fetch(`${cred.provider.apiBase}/domains`, {
          headers: { 'Authorization': `Bearer ${cred.apiKey}` },
        });
        const listJson = await listRes.json().catch(() => ({}));
        if (!listRes.ok) {
          throw new HttpError(502, listJson?.message || `${cred.provider.label} API error: ${listRes.status}`);
        }

        const known: Array<{ id: string; name: string; status: string }> = listJson?.data || [];
        const match = known.find((d) => String(d.name).toLowerCase() === String(domain).toLowerCase());
        // Resend not holding the domain at all is an ANSWER, not a failure: it means the DNS side
        // was never started. It is recorded, so the screen can say that rather than "pending".
        const providerStatus = match ? String(match.status) : 'not_found';
        const verified = providerStatus === 'verified';
        const localStatus = verified ? 'verified' : providerStatus === 'failure' ? 'failed' : 'pending';

        const { error } = await supabaseClient
          .from('email_domains')
          .update({
            verification_status: localStatus,
            is_verified: verified,
            verified_at: verified ? new Date().toISOString() : null,
            provider_status: providerStatus,
            provider_checked_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq('domain', domain);

        if (error) throw new Error(`Failed to update domain: ${error.message}`);

        return new Response(
          JSON.stringify({
            success: true,
            verified,
            verification_status: localStatus,
            provider_status: providerStatus,
            message: verified
              ? `${cred.provider.label} reports ${domain} as verified.`
              : providerStatus === 'not_found'
                ? `${cred.provider.label} does not hold ${domain}. Add it at ${cred.provider.domainsUrl.replace(/^https?:\/\//, '')} and publish the DNS records it shows.`
                : `${cred.provider.label} reports ${domain} as "${providerStatus}". Finish the DNS records at ${cred.provider.domainsUrl.replace(/^https?:\/\//, '')}, then check again.`,
          }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      // The 'logs' action was removed. It ran
      // `select('*')` on email_logs with the SERVICE-ROLE client, no workspace
      // filter and no admin gate, so any signed-in user could read every
      // tenant's rendered email bodies (html_body, text_body, to_email,
      // bcc_emails, variables). It had no caller: the frontend reads email_logs
      // directly via emailService.getEmailLogs(), under RLS, which is correct.

      case 'analytics': {
        let fromDate: string | null = null;
        let toDate: string | null = null;

        if (req.method === 'GET') {
          fromDate = url.searchParams.get('fromDate');
          toDate = url.searchParams.get('toDate');
        } else if (req.method === 'POST') {
          const dateRange = requestBody.dateRange;
          if (dateRange) {
            fromDate = dateRange.start || null;
            toDate = dateRange.end || null;
          }
        }

        // DERIVED FROM email_logs, not from the `email_analytics` table.
        // `email_analytics` has ZERO writers — no code, no trigger, no cron (repo grep: the
        // generated types, this read, and reset-platform's truncate; pg_trigger and
        // pg_proc: nothing). So every rate here read 0% forever while email_logs actually
        // held 134 `failed` / 2 `queued` / 1 `delivered`.
        let query = supabaseClient
          .from('email_logs')
          .select('created_at, sent_at, delivered_at, opened_at, clicked_at, bounced_at, complained_at');
        if (!isAdminAccess(auth)) {
          const wsIds = await listWorkspaceIdsWithCapability(supabaseClient, auth.userId, EMAIL_SENDER_CAPABILITIES);
          if (wsIds.length === 0) {
            return new Response(
              JSON.stringify({
                success: true, totalSent: 0, totalDelivered: 0, totalBounced: 0, totalComplained: 0,
                totalOpened: 0, totalClicked: 0, deliveryRate: 0, bounceRate: 0, complaintRate: 0,
                openRate: 0, clickRate: 0, dailyData: [],
              }),
              { headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
            );
          }
          query = query.in('workspace_id', wsIds);
        }
        if (fromDate) query = query.gte('created_at', fromDate);
        if (toDate) query = query.lte('created_at', toDate);

        const { data, error } = await query.limit(50_000);
        if (error) throw new Error(`Failed to fetch analytics: ${error.message}`);

        type LogRow = {
          created_at: string | null; sent_at: string | null; delivered_at: string | null;
          opened_at: string | null; clicked_at: string | null; bounced_at: string | null;
          complained_at: string | null;
        };
        const rows = (data || []) as LogRow[];

        // A row that reached the provider counts as sent even if the send timestamp is
        // missing — otherwise a failed send vanishes from the denominator and the bounce
        // rate flatters itself.
        const totals = rows.reduce(
          (acc, r) => ({
            totalSent: acc.totalSent + 1,
            totalDelivered: acc.totalDelivered + (r.delivered_at ? 1 : 0),
            totalBounced: acc.totalBounced + (r.bounced_at ? 1 : 0),
            totalComplained: acc.totalComplained + (r.complained_at ? 1 : 0),
            totalOpened: acc.totalOpened + (r.opened_at ? 1 : 0),
            totalClicked: acc.totalClicked + (r.clicked_at ? 1 : 0),
          }),
          { totalSent: 0, totalDelivered: 0, totalBounced: 0, totalComplained: 0, totalOpened: 0, totalClicked: 0 }
        );

        // Per-day series, same field names the previous `email_analytics` rows used so the
        // dashboard's chart binding is unchanged.
        const byDay = new Map<string, { date: string; total_sent: number; total_delivered: number; total_bounced: number; total_complained: number; total_opened: number; total_clicked: number }>();
        for (const r of rows) {
          const day = (r.created_at ?? '').slice(0, 10);
          if (!day) continue;
          const e = byDay.get(day) ?? { date: day, total_sent: 0, total_delivered: 0, total_bounced: 0, total_complained: 0, total_opened: 0, total_clicked: 0 };
          e.total_sent += 1;
          if (r.delivered_at) e.total_delivered += 1;
          if (r.bounced_at) e.total_bounced += 1;
          if (r.complained_at) e.total_complained += 1;
          if (r.opened_at) e.total_opened += 1;
          if (r.clicked_at) e.total_clicked += 1;
          byDay.set(day, e);
        }
        const dailySeries = [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date));

        const deliveryRate = totals.totalSent > 0 ? (totals.totalDelivered / totals.totalSent) * 100 : 0;
        const bounceRate = totals.totalSent > 0 ? (totals.totalBounced / totals.totalSent) * 100 : 0;
        const complaintRate = totals.totalSent > 0 ? (totals.totalComplained / totals.totalSent) * 100 : 0;
        const openRate = totals.totalDelivered > 0 ? (totals.totalOpened / totals.totalDelivered) * 100 : 0;
        const clickRate = totals.totalOpened > 0 ? (totals.totalClicked / totals.totalOpened) * 100 : 0;

        return new Response(
          JSON.stringify({
            success: true,
            totalSent: totals.totalSent,
            totalDelivered: totals.totalDelivered,
            totalBounced: totals.totalBounced,
            totalComplained: totals.totalComplained,
            totalOpened: totals.totalOpened,
            totalClicked: totals.totalClicked,
            deliveryRate: parseFloat(deliveryRate.toFixed(2)),
            bounceRate: parseFloat(bounceRate.toFixed(2)),
            complaintRate: parseFloat(complaintRate.toFixed(2)),
            openRate: parseFloat(openRate.toFixed(2)),
            clickRate: parseFloat(clickRate.toFixed(2)),
            dailyData: dailySeries,
          }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      case 'sync-domains': {
        if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed');

        // `email_domains` is the PLATFORM's Resend registry — no workspace_id, and these routes
        // call Resend with the platform RESEND_API_KEY. `allowedRoles: ['admin','super_admin',
        // 'owner']` is NOT a platform gate: authenticate() matches allowedRoles against
        // workspace_members.role too, so any tenant's workspace owner passed and could add or
        // verify a domain on our own sending account — a domain-reputation and phishing
        // surface, and the same shape that had to be fixed in platform-secrets-admin.
        if (!isAdminAccess(auth) && !(await callerIsPlatformOperator(auth))) {
          throw new HttpError(403, 'Platform operator access required');
        }

        const cred = await platformEmailCredential(supabaseClient);
        if (!cred.apiKey) throw new HttpError(503, `${cred.provider.platformKeyEnv} is not configured`);

        // Fetch domains from the active email provider
        const resendRes = await fetch(`${cred.provider.apiBase}/domains`, {
          headers: { 'Authorization': `Bearer ${cred.apiKey}` },
        });
        const resendData = await resendRes.json();

        if (!resendRes.ok) {
          // 502 for the same reason as the send path: an upstream failure is not a bug here.
          throw new HttpError(502, resendData.message || `${cred.provider.label} API error: ${resendRes.status}`);
        }

        const resendDomains: Array<{ id: string; name: string; status: string }> = resendData.data || [];
        let added = 0;
        let updated = 0;

        for (const rd of resendDomains) {
          const verificationStatus = rd.status === 'verified' ? 'verified' : rd.status === 'failed' ? 'failed' : 'pending';

          const { data: existing, error: existingError } = await supabaseClient
            .from('email_domains')
            .select('id, verification_status')
            .eq('domain', rd.name)
            .maybeSingle();
          if (existingError) throw existingError;

          if (existing) {
            // Update status if changed
            // Provenance is stamped on every pass, not only when the verdict changed: "Resend
            // still says verified, asked a minute ago" and "nobody has asked since March" are
            // different facts, and only one of them is reassuring.
            const nowIso = new Date().toISOString();
            await supabaseClient
              .from('email_domains')
              .update({
                verification_status: verificationStatus,
                is_verified: verificationStatus === 'verified',
                provider_status: rd.status,
                provider_checked_at: nowIso,
                updated_at: nowIso,
              })
              .eq('id', existing.id);
            if (existing.verification_status !== verificationStatus) updated++;
          } else {
            // Insert new domain
            await supabaseClient
              .from('email_domains')
              .insert({
                domain: rd.name,
                verification_status: verificationStatus,
                is_verified: verificationStatus === 'verified',
                provider_status: rd.status,
                provider_checked_at: new Date().toISOString(),
                created_by: user?.id ?? null,
              });
            added++;
          }
        }

        return new Response(
          JSON.stringify({ success: true, added, updated, total: resendDomains.length }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      default:
        throw new HttpError(404, 'Invalid endpoint');
    }
  } catch (error) {
    // Typed client errors carry their own status and skip Sentry via the wrapper.
    if (error instanceof HttpError) throw error;
    console.error('Error:', error);
    // Top-level capture is handled by withApiLogging (returns 5xx → Sentry).
    const errMsg = error instanceof Error ? error.message : String(error);
    // Map a couple of legacy string-thrown client errors; everything else is a genuine
    // (likely transient/server) fault → 500 so it surfaces in Sentry and the client
    // knows it can retry, rather than being mislabeled as a permanent 4xx.
    const statusCode = errMsg.includes('Unauthorized') ? 401 : errMsg.includes('not allowed') ? 405 : 500;
    return new Response(
      JSON.stringify({ success: false, error: errMsg }),
      { status: statusCode, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
}));

/** Addresses this workspace has suppressed (bounce, complaint, opt-out). Throws on a failed read. */
async function loadSuppressedEmails(supabase: AnyClient, workspaceId: string): Promise<Set<string>> {
  const { data, error } = await supabase.from('email_unsubscribes').select('email').eq('workspace_id', workspaceId);
  if (error) throw new HttpError(500, `Could not read the suppression list: ${error.message}`);
  return new Set((data ?? []).map((u: { email: string }) => String(u.email).trim().toLowerCase()));
}
