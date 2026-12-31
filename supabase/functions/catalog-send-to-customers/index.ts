/** catalog-send-to-customers */
import { createClient } from '@supabase/supabase-js';
import { jsonResponse } from '../_shared/http.ts';
import { catalogPublicUrl } from '../_shared/catalogPublicUrl.generated.ts';
import { corsHeaders } from '../_shared/cors.ts';
import { emailRefusal } from '../_shared/email-refusal.ts';
import { withApiLogging } from '../_shared/api-logger.ts';
import { emitFlowEvent } from '../_shared/flow-events.ts';
// One answer to "may this workspace send" (#357 AE-1).
import { resolveWorkspaceEmailSender } from '../_shared/email-sender.ts';
import { userHasWorkspaceCapability } from '../_shared/auth.ts';
import { authenticate as authenticateCaller } from '../_shared/auth.ts';
import { OFFERED_EMAIL_PROVIDER_NAMES } from '../_shared/emailProviders.generated.ts';

const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const PUBLIC_APP_URL = (Deno.env.get('PUBLIC_APP_URL') || 'https://app.materialshub.gr').replace(/\/$/, '');

interface SendRequest {
  action: 'preview' | 'send';
  catalog_id: string;
  category_ids: string[];
  // Optional admin overrides
  subject?: string;
  message_body?: string;
  // If true, every resolved recipient gets a catalog_email_grants row written
  // before send. Lets the admin add one-off guests via the categories without
  // pre-staging them in users/contacts.
  ensure_grants?: boolean;
  client_token?: string;
}

interface RecipientRow {
  email: string;
  member_kind: string | null;
  user_id: string | null;
  crm_contact_id: string | null;
  crm_company_id: string | null;
  display_name: string | null;
  category_ids: string[];
  category_slugs: string[];
}

interface SendResponse {
  success: boolean;
  send_batch_id?: string;
  recipients_count?: number;
  sent_count?: number;
  failed_count?: number;
  recipients?: RecipientRow[];
  error?: string;
}

async function authenticate(req: Request): Promise<{ ok: boolean; userId?: string; keyWorkspaceId?: string | null; error?: string }> {
  const auth = req.headers.get('Authorization') || '';
  const token = auth.replace(/^Bearer\s+/i, '').trim();
  if (!token) return { ok: false, error: 'Missing Authorization header' };
  if (token === supabaseServiceKey) return { ok: true };
  try {
    const caller = await authenticateCaller(req, { requireUser: true });
    if (!caller.success || !caller.userId) return { ok: false, error: caller.error || 'Invalid JWT' };
    return { ok: true, userId: caller.userId, keyWorkspaceId: caller.apiKey ? caller.apiKey.workspace_id : undefined };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Auth failed' };
  }
}

Deno.serve(withApiLogging('catalog-send-to-customers', async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return jsonResponse({ success: false, error: 'Method not allowed' }, 405);

  const auth = await authenticate(req);
  if (!auth.ok) return jsonResponse({ success: false, error: auth.error || 'Unauthorized' }, 401);

  const supabase = createClient(supabaseUrl, supabaseServiceKey);

  try {
    const body: SendRequest = await req.json();
    if (!body.catalog_id) return jsonResponse({ success: false, error: 'catalog_id required' }, 400);
    if (!Array.isArray(body.category_ids) || body.category_ids.length === 0) {
      return jsonResponse({ success: false, error: 'category_ids required' }, 400);
    }

    const { data: catalog, error: catErr } = await supabase
      .from('presentation_catalogs')
      .select('id, owner_user_id, workspace_id, title, subtitle, slug, status')
      .eq('id', body.catalog_id)
      .single();
    if (catErr || !catalog) return jsonResponse({ success: false, error: 'Catalog not found' }, 404);
    if (auth.keyWorkspaceId !== undefined && catalog.workspace_id !== auth.keyWorkspaceId) {
      return jsonResponse({ success: false, error: 'Catalog not found' }, 404);
    }
    // Mailing N customers is checked against the CATALOG's workspace, never a global account tier.
    if (auth.userId && !(await userHasWorkspaceCapability(
      supabase, auth.userId, catalog.workspace_id, ['marketing.email', 'workspace.manage'],
    ))) {
      return jsonResponse({ success: false, error: 'Catalog not found' }, 404);
    }
    if (catalog.status !== 'published') {
      return jsonResponse({
        success: false,
        error: `Catalog must be published before sending. Current status: ${catalog.status}.`,
      }, 422);
    }
    if (!catalog.slug) {
      return jsonResponse({ success: false, error: 'Catalog has no public slug.' }, 422);
    }

    const { data: rec, error: recErr } = await supabase.rpc('crm_categories_resolve_recipients_ws', {
      p_workspace_id: catalog.workspace_id,
      p_category_ids: body.category_ids,
    });
    if (recErr) return jsonResponse({ success: false, error: recErr.message }, 500);
    const recipients: RecipientRow[] = (rec || []) as RecipientRow[];

    if (body.action === 'preview') {
      return jsonResponse({
        success: true,
        recipients_count: recipients.length,
        recipients,
      });
    }

    if (recipients.length === 0) {
      return jsonResponse({ success: false, error: 'No recipients matched the selected categories.' }, 400);
    }
    const clientToken = typeof body.client_token === 'string' && UUID_RE.test(body.client_token)
      ? body.client_token.toLowerCase() : null;
    if (!clientToken) {
      return jsonResponse({ success: false, error: 'client_token (uuid) is required to send' }, 400);
    }

    let sendBatchId: string = crypto.randomUUID();
    const subject = body.subject?.trim() || `${catalog.title} — new catalog`;
    // The link a CUSTOMER receives. A handle-less workspace would otherwise mail out
    // `/c/undefined/<slug>` — a dead link, in a message that cannot be unsent.
    const { data: sendWs } = await supabase
      .from('workspaces').select('public_handle').eq('id', catalog.workspace_id).maybeSingle();
    const publicUrl = catalogPublicUrl(PUBLIC_APP_URL, sendWs?.public_handle ?? null, catalog.slug);
    if (!publicUrl) {
      return jsonResponse({ error: 'This workspace has no public handle yet, so the catalog has no public URL to send. Set one at Catalogs → Public address.' }, 400);
    }

    // Sender display name (user) + workspace brand identity (finance_settings, Option A).
    const { data: senderProfile } = await supabase
      .from('user_profiles')
      .select('full_name, email')
      .eq('user_id', catalog.owner_user_id)
      .maybeSingle();
    // Branding from the catalog's OWN workspace (matches the quote path). Fall back to the
    // owner-membership guess only for legacy rows with a null workspace_id.
    let ownerWsId: string | null = catalog.workspace_id ?? null;
    if (!ownerWsId) {
      const { data: ownerMembers } = await supabase
        .from('workspace_members').select('workspace_id, role').eq('user_id', catalog.owner_user_id).eq('status', 'active').limit(50);
      ownerWsId = (ownerMembers?.find((m: any) => m.role === 'owner') ?? ownerMembers?.find((m: any) => m.role === 'admin') ?? ownerMembers?.[0])?.workspace_id ?? null;
    }
    const { data: ownerFs } = ownerWsId
      ? await supabase.from('finance_settings').select('business_name, branding_contact_line').eq('workspace_id', ownerWsId).maybeSingle()
      : { data: null as any };
    const senderCompany = ownerFs?.business_name || '';
    const senderContact = ownerFs?.branding_contact_line || '';
    const senderName = senderProfile?.full_name || senderCompany || senderProfile?.email || 'Material KAI';

    // Optional ensure_grants — write catalog_email_grants for every recipient
    // so anyone whose category-membership came from a CRM contact (not a
    // platform user) still passes the email-gate without a fallback flow.
    if (body.ensure_grants) {
      // The unique index is on lower(email), which an upsert cannot name, so insert only the missing.
      const { data: held, error: heldErr } = await supabase
        .from('catalog_email_grants').select('email').eq('catalog_id', catalog.id);
      if (heldErr) return jsonResponse({ success: false, error: heldErr.message }, 500);
      const has = new Set((held ?? []).map((g: { email: string }) => g.email.toLowerCase()));
      const missing = [...new Set(recipients.map((r) => r.email.trim().toLowerCase()))].filter((e) => e && !has.has(e));
      if (missing.length > 0) {
        const { error: grantErr } = await supabase.from('catalog_email_grants').insert(missing.map((email) => ({
          catalog_id: catalog.id,
          email,
          note: 'auto-granted via catalog send',
          granted_by: auth.userId || catalog.owner_user_id,
        })));
        // Without the grant a recipient gets a link they cannot open, so nothing is sent.
        if (grantErr && grantErr.code !== '23505') return jsonResponse({ success: false, error: grantErr.message }, 500);
      }
    }

    // pre-flight the workspace sender BEFORE looping 200 recipients. The per-recipient send uses
    // requireWorkspaceSender:true, so a workspace with no BYOK Resend would 403 EVERY recipient; but
    // functions.invoke masks the 503 code, so the batch returned success:true with "0 sent / 200 failed"
    // and the frontend's "connect your email" gate never opened. Short-circuit with an actionable code
    // (root workspace is exempt — it sends via the platform sender).
    if (ownerWsId) {
      // ASK THE RESOLVER (#357 AE-1) — this was the fifth hand-written copy of "BYOK complete,
      // or the operator's root workspace". The short-circuit below is still the point: without
      // it `functions.invoke` masks the 503 and the batch returns "0 sent / 200 failed" with no
      // actionable code, so the frontend's "connect your email" gate never opens.
      const sender = await resolveWorkspaceEmailSender(supabase, ownerWsId);
      if (sender.source === 'unconfigured') {
        return jsonResponse({
          success: false, code: 'workspace_sender_required',
          error: `Connect your workspace email (${OFFERED_EMAIL_PROVIDER_NAMES} API key + verified sender) before sending catalogs to customers.`,
        }, 200);
      }
    }

    const claim = await claimSend(supabase, clientToken, catalog.id, auth.userId ?? null, sendBatchId);
    if (claim.kind === 'replay') return jsonResponse({ ...claim.result, replayed: true });
    if (claim.kind === 'busy') {
      return jsonResponse({ success: false, code: 'send_in_progress', error: 'This send is already running. Its result will appear in the send history.' }, 409);
    }
    if (claim.kind === 'foreign') return jsonResponse({ success: false, error: 'client_token belongs to another send' }, 409);
    sendBatchId = claim.sendBatchId;

    const { data: alreadyRecorded, error: recordedErr } = await supabase
      .from('catalog_email_sends').select('recipient_email').eq('send_batch_id', sendBatchId);
    if (recordedErr) return jsonResponse({ success: false, error: recordedErr.message }, 500);
    const done = new Set((alreadyRecorded ?? []).map((r: { recipient_email: string }) => r.recipient_email.toLowerCase()));

    let unrecorded = 0;
    for (const recipient of recipients) {
      if (done.has(recipient.email.toLowerCase())) continue;
      const variables: Record<string, string> = {
        catalog_title: catalog.title,
        catalog_subtitle: catalog.subtitle || '',
        catalog_url: publicUrl,
        recipient_first_name: firstNameFor(recipient),
        sender_name: senderName,
        sender_company: senderCompany,
        sender_contact: senderContact,
        message_body: body.message_body?.trim() || '',
      };

      let status: 'sent' | 'failed' = 'sent';
      let statusMessage: string | null = null;
      let resendMessageId: string | null = null;
      let emailLogId: string | null = null;

      try {
        const { data: dispatch, error: dispatchErr } = await supabase.functions.invoke('email-api', {
          body: {
            action: 'send',
            to: recipient.email,
            subject,
            templateSlug: 'catalog_send.recipient',
            variables,
            emailType: 'marketing',
            tags: {
              feature: 'presentation_catalogs',
              catalog_id: catalog.id,
              send_batch_id: sendBatchId,
            },
            workspace_id: ownerWsId ?? undefined,
            // Catalog marketing to the tenant's customers → must send from the workspace's own
            // BYOK Resend, never the shared platform domain. Root workspace is exempt.
            requireWorkspaceSender: true,
          },
        });
        const refused = await emailRefusal(dispatch, dispatchErr);
        if (refused) {
          status = 'failed';
          statusMessage = refused.error;
        } else {
          resendMessageId = dispatch?.messageId || dispatch?.resend_id || null;
          emailLogId = dispatch?.emailLogId || dispatch?.email_log_id || null;
        }
      } catch (sendErr) {
        status = 'failed';
        statusMessage = sendErr instanceof Error ? sendErr.message : 'send threw';
      }

      const { error: auditErr } = await supabase.from('catalog_email_sends').insert({
        catalog_id: catalog.id,
        send_batch_id: sendBatchId,
        recipient_email: recipient.email,
        recipient_member_kind: recipient.member_kind,
        recipient_user_id: recipient.user_id,
        recipient_crm_contact_id: recipient.crm_contact_id,
        recipient_crm_company_id: recipient.crm_company_id,
        source_category_ids: recipient.category_ids,
        source_category_slugs: recipient.category_slugs,
        subject,
        template_slug: 'catalog_send.recipient',
        email_log_id: emailLogId,
        resend_message_id: resendMessageId,
        status,
        status_message: statusMessage,
        sent_at: status === 'sent' ? new Date().toISOString() : null,
        sent_by: auth.userId || catalog.owner_user_id,
      });

      if (auditErr) {
        console.error(`[catalog-send-to-customers] audit insert failed for ${recipient.email}:`, auditErr);
        unrecorded++;
      }
    }

    const { data: batchRows, error: batchErr } = await supabase
      .from('catalog_email_sends').select('status').eq('send_batch_id', sendBatchId);
    if (batchErr) return jsonResponse({ success: false, error: batchErr.message }, 500);
    const sent = (batchRows ?? []).filter((r: { status: string }) => r.status === 'sent').length;
    const failed = (batchRows ?? []).length - sent + unrecorded;

    // Flows — a catalog was emailed to a batch of customers. Best-effort.
    try {
      await emitFlowEvent('catalog_sent_to_customers', {
        type: 'catalog_sent_to_customers',
        workspace_id: catalog.workspace_id,
        user_id: catalog.owner_user_id,
        catalog_id: catalog.id,
        catalog_title: catalog.title,
        send_batch_id: sendBatchId,
        recipients_count: recipients.length,
        sent_count: sent,
        failed_count: failed,
        title: `Catalog sent: ${catalog.title}`,
        body: `"${catalog.title}" was emailed to ${sent} customer${sent === 1 ? '' : 's'}${failed ? ` (${failed} failed)` : ''}.`,
        action_url: `/catalogs/${catalog.id}`,
      });
    } catch { /* best-effort */ }

    const result = {
      success: true,
      send_batch_id: sendBatchId,
      recipients_count: recipients.length,
      sent_count: sent,
      failed_count: failed,
    };
    const { error: closeErr } = await supabase.from('catalog_send_claims')
      .update({ status: 'done', result, completed_at: new Date().toISOString() })
      .eq('client_token', clientToken);
    if (closeErr) console.error('[catalog-send-to-customers] claim close failed:', closeErr.message);
    return jsonResponse(result);
  } catch (err) {
    console.error('[catalog-send-to-customers] error:', err);
    return jsonResponse({ success: false, error: err instanceof Error ? err.message : 'Send failed' }, 500);
  }
}));

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STALE_CLAIM_MS = 10 * 60_000;

type SendClaim =
  | { kind: 'claimed'; sendBatchId: string }
  | { kind: 'replay'; result: Record<string, unknown> }
  | { kind: 'busy' }
  | { kind: 'foreign' };

/** A stale `sending` claim is RESUMED on its own batch: recipients already recorded are skipped. */
async function claimSend(
  supabase: any, token: string, catalogId: string, userId: string | null, batchId: string,
): Promise<SendClaim> {
  const { error: insErr } = await supabase.from('catalog_send_claims').insert({
    client_token: token, catalog_id: catalogId, claimed_by: userId, send_batch_id: batchId,
  });
  if (!insErr) return { kind: 'claimed', sendBatchId: batchId };
  if (insErr.code !== '23505') throw new Error(`Could not claim the send: ${insErr.message}`);

  const { data: row, error: readErr } = await supabase.from('catalog_send_claims')
    .select('catalog_id, send_batch_id, status, result, created_at').eq('client_token', token).maybeSingle();
  if (readErr || !row) throw new Error(`Could not read the send claim: ${readErr?.message ?? 'missing'}`);
  if (row.catalog_id !== catalogId) return { kind: 'foreign' };
  if (row.status === 'done' && row.result) return { kind: 'replay', result: row.result };
  if (Date.now() - new Date(row.created_at).getTime() < STALE_CLAIM_MS) return { kind: 'busy' };

  const { data: taken, error: takeErr } = await supabase.from('catalog_send_claims')
    .update({ created_at: new Date().toISOString() })
    .eq('client_token', token).eq('status', 'sending').eq('created_at', row.created_at)
    .select('send_batch_id');
  if (takeErr) throw new Error(`Could not resume the send: ${takeErr.message}`);
  return (taken ?? []).length === 1 ? { kind: 'claimed', sendBatchId: row.send_batch_id } : { kind: 'busy' };
}

function firstNameFor(r: RecipientRow): string {
  if (r.display_name) {
    const first = r.display_name.split(/\s+/)[0];
    if (first) return first;
  }
  // Fallback to the email local-part — typical pattern for cold recipients
  const local = r.email.split('@')[0];
  return local.charAt(0).toUpperCase() + local.slice(1);
}

