/** Email Webhooks Handler — two inbound directions, one function (merge rule). */

import { createClient } from '@supabase/supabase-js';
import type { DbClient } from '../_shared/supabase-client.ts';
import { bootstrapForFunction } from '../_shared/secrets-bootstrap.ts';
import { resolveSecret } from '../_shared/secrets.ts';
import { withApiLogging } from '../_shared/api-logger.ts';
import { emitFlowEvent, emitFlowEventToPlatformAdmins, emitFlowEventToWorkspaceRoles } from '../_shared/flow-events.ts';
import { recordEmailEvent } from '../_shared/document-events.ts';
import type { DocumentEntityType, EmailEventType } from '../_shared/document-events.ts';
import {
  RAW_EMAIL_BUCKET,
  alreadyProcessed,
  bareAddress,
  claimInbound,
  deliverToInbox,
  isAutomatedSender,
  isPlatformAddress,
  toInboxMailbox,
  logInbound,
  parseAuthResults,
  // DKIM alignment — a pass for ANY domain is not a pass for THIS sender (#357 AE-5).
  dkimAlignedWith,
  parseRawEmail,
  resolveCustomer,
  resolveRecipient,
  settleInboundClaim,
  workspaceOwner,
  type InboundEnvelope,
} from '../_shared/inbound-email.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, svix-id, svix-timestamp, svix-signature, x-inbound-secret',
};

/** Resend event → delivery-trail event (`document_events.event_type`). */
const DOCUMENT_EVENT_BY_RESEND: Record<string, EmailEventType> = {
  'email.sent': 'sent',
  'email.delivered': 'delivered',
  'email.bounced': 'bounced',
  'email.complained': 'complained',
  'email.opened': 'opened',
  'email.clicked': 'clicked',
};

// Map Resend event types to our internal event_type values
const RESEND_EVENT_MAP: Record<string, string> = {
  'email.sent': 'send',
  'email.delivered': 'delivery',
  'email.delivery_delayed': 'delivery_delayed',
  'email.bounced': 'bounce',
  'email.complained': 'complaint',
  'email.opened': 'open',
  'email.clicked': 'click',
};

interface ResendWebhookEvent {
  type: string;
  created_at: string;
  data: {
    email_id: string;
    from: string;
    to: string[];
    subject: string;
    bounce?: {
      message: string;
    };
    click?: {
      link: string;
    };
  };
}

/** Constant-time string compare — avoids a timing side-channel when checking the webhook signature. */
function timingSafeEqualStr(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Verify Resend webhook signature (Svix-based HMAC-SHA256).
 * Returns true if the signature is valid.
 */
async function verifyResendSignature(
  rawBody: string,
  svixId: string,
  svixTimestamp: string,
  svixSignature: string,
  secret: string,
): Promise<boolean> {
  try {
    // Svix signs: "{svix-id}.{svix-timestamp}.{body}"
    const toSign = `${svixId}.${svixTimestamp}.${rawBody}`;

    // Secret is prefixed with "whsec_" and is base64-encoded
    const secretBytes = Uint8Array.from(
      atob(secret.replace(/^whsec_/, '')),
      (c) => c.charCodeAt(0),
    );

    const key = await crypto.subtle.importKey(
      'raw',
      secretBytes,
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );

    const signatureBuffer = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(toSign));
    const computedSignature = btoa(String.fromCharCode(...new Uint8Array(signatureBuffer)));

    // svix-signature may contain multiple space-separated "v1,<base64>" values
    const signatures = svixSignature.split(' ');
    return signatures.some((sig) => {
      const sigValue = sig.replace(/^v1,/, '');
      return timingSafeEqualStr(sigValue, computedSignature);
    });
  } catch (err) {
    console.error('Signature verification error:', err);
    return false;
  }
}

const inboundJson = (body: Record<string, unknown>, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });

/** Inbound branch (#342 §1). Two actions, called in order by the Cloudflare Email Worker: */
async function handleInbound(
  req: Request,
  suppliedSecret: string,
  db: DbClient,
): Promise<Response> {
  // Fail CLOSED. An unset secret must never fall through to processing unauthenticated mail
  // (invariant 6, mirrors stripe-webhooks and the Svix branch below).
  //
  // resolveSecret, NOT Deno.env.get: the Supabase edge runtime throws on Deno.env.set, so
  // secrets-bootstrap cannot put a platform_secrets value into env and a DB-configured secret
  // read through env is undefined for ever. The resolver queries the table directly and still
  // prefers a real deployment env var when one exists.
  const expected = (await resolveSecret(db, 'INBOUND_WEBHOOK_SECRET')).value || '';
  if (!expected) {
    console.error('INBOUND_WEBHOOK_SECRET not set — refusing to process inbound mail');
    return inboundJson({ error: 'Inbound email is not configured' }, 503);
  }
  if (!timingSafeEqualStr(suppliedSecret, expected)) {
    return inboundJson({ error: 'Invalid inbound secret' }, 401);
  }

  let payload: Record<string, unknown>;
  try {
    payload = await req.json();
  } catch {
    return inboundJson({ error: 'Invalid JSON body' }, 400);
  }

  const action = String(payload.action || '');
  const envelope: InboundEnvelope = {
    from: (payload.from as string) ?? null,
    to: await toInboxMailbox(db, (payload.to as string) ?? null),
    message_id: (payload.message_id as string) ?? null,
    subject: (payload.subject as string) ?? null,
    size: (payload.size as number) ?? null,
    storage_path: (payload.storage_path as string) ?? null,
  };

  // ── inbound_begin ────────────────────────────────────────────────────────────────────────
  if (action === 'inbound_begin') {
    const address = await resolveRecipient(db, envelope.to);
    if (!address) {
      await logInbound(db, { envelope, outcome: 'rejected_unknown_address' });
      // Uninformative on purpose — a descriptive refusal is an address-enumeration oracle.
      return inboundJson({ accept: false });
    }

    const now = new Date();
    const yyyy = now.getUTCFullYear();
    const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
    // Timestamp-prefixed so a spoofed duplicate Message-ID can never overwrite a stored message.
    const storagePath = `inbound-email/${yyyy}/${mm}/${now.getTime()}-${crypto.randomUUID()}.eml`;

    const { data, error } = await db.storage
      .from(RAW_EMAIL_BUCKET)
      .createSignedUploadUrl(storagePath);
    if (error || !data?.signedUrl) {
      await logInbound(db, {
        workspaceId: address.workspace_id, envelope, matchedAddressId: address.id,
        outcome: 'error', error: `signed upload url failed: ${error?.message ?? 'unknown'}`,
      });
      return inboundJson({ error: 'Could not allocate storage' }, 503);
    }

    return inboundJson({ accept: true, upload_url: data.signedUrl, storage_path: storagePath });
  }

  // ── inbound_stored ───────────────────────────────────────────────────────────────────────
  if (action !== 'inbound_stored') {
    return inboundJson({ error: `unknown action: ${action}` }, 400);
  }
  if (!envelope.storage_path) {
    return inboundJson({ error: 'storage_path is required' }, 400);
  }

  // Re-resolve the recipient rather than trusting anything carried over from inbound_begin —
  // the tenant binding is derived here, on every call (invariant 1).
  const address = await resolveRecipient(db, envelope.to);
  if (!address) {
    await logInbound(db, { envelope, outcome: 'rejected_unknown_address' });
    return inboundJson({ ok: true, outcome: 'rejected_unknown_address' });
  }

  // Cloudflare retries; a duplicate must not double-post into the thread. Keyed per address, since
  // one message to two of our addresses is legitimately filed twice.
  if (await alreadyProcessed(db, envelope.message_id, address.id)) {
    await logInbound(db, { envelope, matchedAddressId: address.id, outcome: 'duplicate' });
    return inboundJson({ ok: true, outcome: 'duplicate' });
  }

  const { data: blob, error: dlErr } = await db.storage
    .from(RAW_EMAIL_BUCKET)
    .download(envelope.storage_path);
  if (dlErr || !blob) {
    await logInbound(db, {
      workspaceId: address.workspace_id, envelope, matchedAddressId: address.id,
      outcome: 'error', error: `download failed: ${dlErr?.message ?? 'no body'}`,
    });
    // 5xx so the Worker rejects and the sending server retries.
    return inboundJson({ error: 'Could not read the stored message' }, 503);
  }

  const parsed = await parseRawEmail(await blob.arrayBuffer());
  const auth = parseAuthResults(parsed.headers.get('authentication-results'));
  const fromAddress = parsed.from.address || bareAddress(envelope.from) || '';
  const toAddress = bareAddress(envelope.to) || address.full_address;

  const logBase = {
    workspaceId: address.workspace_id,
    envelope: { ...envelope, message_id: parsed.messageId ?? envelope.message_id },
    matchedAddressId: address.id,
    auth,
  };

  /**
   * Spoofing gate. DMARC fail means the sender is not who they claim, so the message is stored
   * and visible but never auto-replied to.
   */
  const dkimVouchesForSender = dkimAlignedWith(fromAddress, auth);
  const dmarcFailed = auth.dmarc === 'fail' && !dkimVouchesForSender;
  if (dmarcFailed) {
    await logInbound(db, { ...logBase, outcome: 'quarantined_auth_fail' });
    return inboundJson({ ok: true, outcome: 'quarantined_auth_fail' });
  }

  // Loop gate: never auto-reply to an autoresponder, a mailing list, a bounce, or ourselves.
  const platformSender = await isPlatformAddress(db, fromAddress);
  const automated = isAutomatedSender(parsed.headers, fromAddress);
  // …and never without the owner having asked for it. `auto_reply_enabled` was resolved and typed
  // but never read, so "Assistant answers email" was a dead switch: the agent answered every
  // message whatever the toggle said, and the column DEFAULTS to false — so an address replied to
  // strangers, unattended and on credit, from the moment it was created. It is also the
  // human-in-the-loop control for invariant 9, which makes it the last switch that may be inert.
  const autoReplyAllowed = address.auto_reply_enabled === true && !automated && !platformSender;

  const claim = await claimInbound(db, {
    workspaceId: address.workspace_id, envelope: logBase.envelope, matchedAddressId: address.id,
  });
  if (claim.kind === 'duplicate') {
    // Another run holds a live claim and has not delivered yet. Not "done": if it fails, the
    // Worker's spooled copy is the only one left, so it must keep it and retry.
    return inboundJson({ pending: true, outcome: 'in_progress' }, 409);
  }

  try {
    const owner = await workspaceOwner(db, address.workspace_id);
    const customer = await resolveCustomer(
      db, address.workspace_id, fromAddress, parsed.from.name, owner ?? address.user_id,
    );
    const { threadId } = await deliverToInbox(db, {
      address, parsed, customer, toAddress, fromAddress,
      storagePath: envelope.storage_path, autoReplyAllowed,
    });

    if (claim.kind === 'claimed') {
      await settleInboundClaim(db, claim.id, { outcome: 'routed_inbox', threadId, auth });
    } else {
      await logInbound(db, { ...logBase, outcome: 'routed_inbox', threadId });
    }

    // Hand off to the single agent/intake chokepoint, exactly as zernio-webhook-handler does. The
    // THREAD's agent_state decides, so a conversation a member handed to the assistant is answered
    // even when the address does not auto-engage new mail. Automated mail never reaches it.
    if (!automated && !platformSender) {
      await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/inbox-api`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ action: 'internal_agent_reply', thread_id: threadId }),
      }).catch(() => {});
    }

    return inboundJson({ ok: true, outcome: 'routed_inbox', thread_id: threadId });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (claim.kind === 'claimed') {
      await settleInboundClaim(db, claim.id, { outcome: 'error', auth, error: msg });
    } else {
      await logInbound(db, { ...logBase, outcome: 'error', error: msg });
    }
    // 5xx so the Worker rejects and the sender retries rather than believing it was delivered.
    return inboundJson({ error: msg }, 503);
  }
}

Deno.serve(withApiLogging('email-webhooks', async (req) => {
  await bootstrapForFunction();
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabaseClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    );

    // Branch discriminator. The header's PRESENCE selects inbound; its VALUE authenticates
    // (verified inside, before anything is parsed). Checked ahead of the Svix branch because
    // that one reads and signature-checks the body for a different sender entirely.
    const inboundSecret = req.headers.get('x-inbound-secret');
    if (inboundSecret !== null) {
      return await handleInbound(req, inboundSecret, supabaseClient);
    }

    // Read raw body (needed for signature verification)
    const rawBody = await req.text();

    // Resend and send.io both sign with Svix; a delivery is genuine if ANY configured secret verifies.
    const webhookSecrets = (await Promise.all(
      ['RESEND_WEBHOOK_SECRET', 'SENDIO_WEBHOOK_SECRET'].map((k) => resolveSecret(supabaseClient, k)),
    )).map((r) => (r.value ?? '').trim()).filter(Boolean);
    if (webhookSecrets.length) {
      const svixId = req.headers.get('svix-id') ?? '';
      const svixTimestamp = req.headers.get('svix-timestamp') ?? '';
      const svixSignature = req.headers.get('svix-signature') ?? '';

      if (!svixId || !svixTimestamp || !svixSignature) {
        console.warn('Missing Svix headers — rejecting webhook');
        return new Response(JSON.stringify({ error: 'Missing webhook signature headers' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      const tsAge = Math.abs(Date.now() / 1000 - Number(svixTimestamp));
      if (isNaN(tsAge) || tsAge > 300) {
        console.warn(`Svix timestamp too old or invalid: age=${tsAge}s`);
        return new Response(JSON.stringify({ error: 'Webhook timestamp expired' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      let valid = false;
      for (const secret of webhookSecrets) {
        if (await verifyResendSignature(rawBody, svixId, svixTimestamp, svixSignature, secret)) { valid = true; break; }
      }
      if (!valid) {
        console.warn('Invalid webhook signature');
        return new Response(JSON.stringify({ error: 'Invalid webhook signature' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    } else {
      // Fail CLOSED — an unset secret must never fall through to processing an unsigned
      // webhook. Mirrors stripe-webhooks.
      console.error('Neither RESEND_WEBHOOK_SECRET nor SENDIO_WEBHOOK_SECRET is set — refusing to process unsigned webhook');
      return new Response(
        JSON.stringify({ error: 'Webhook signature verification not configured' }),
        { status: 503, headers: { 'Content-Type': 'application/json' } },
      );
    }

    let event: ResendWebhookEvent;
    try {
      event = JSON.parse(rawBody);
    } catch {
      // Malformed body is a permanent error — return 400 so Resend does NOT retry.
      return new Response(JSON.stringify({ error: 'Invalid JSON body' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    const eventType = RESEND_EVENT_MAP[event.type];

    if (!eventType) {
      console.log(`Unhandled Resend event type: ${event.type}`);
      return new Response(JSON.stringify({ success: true, message: 'Event type not tracked' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const messageId = event.data.email_id;

    // Find the email log entry by Resend's email ID
    const { data: emailLog, error: logError } = await supabaseClient
      .from('email_logs')
      .select('id, workspace_id, to_email, tags, entity_type, entity_id')
      .eq('message_id', messageId)
      .single();

    if (logError || !emailLog) {
      console.warn('Email log not found for message ID:', messageId);
      // Return 200 so Resend doesn't retry — this can happen for emails sent outside the platform
      return new Response(JSON.stringify({ success: true, message: 'Email log not found' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Build event record
    const eventRecord: Record<string, unknown> = {
      email_log_id: emailLog.id,
      message_id: messageId,
      event_type: eventType,
      timestamp: event.created_at,
      raw_event: event,
    };

    if (event.type === 'email.bounced' && event.data.bounce) {
      // RECORD WHAT THE PROVIDER SAID, not a constant. This was hardcoded to 'Permanent', while
      // the suppression decision forty lines below correctly reads `bounce.type` — so the stored
      // evidence disagreed with the action taken on it: a Transient bounce was written down as
      // Permanent and (rightly) not suppressed, leaving the row unable to explain the behaviour.
      // Anything reading this column for a deliverability report counts every soft bounce as hard.
      const reported = String((event.data as { bounce?: { type?: string } }).bounce?.type ?? '').trim();
      eventRecord.bounce_type = reported || 'Undetermined';
      eventRecord.diagnostic_code = event.data.bounce.message;
    }

    // Insert event record
    const { error: insertError } = await supabaseClient.from('email_events').insert(eventRecord);
    if (insertError) {
      // Transient DB fault — return 500 so Resend retries (4xx is treated as permanent).
      console.error('Failed to insert email_events row:', insertError);
      return new Response(
        JSON.stringify({ success: false, error: 'Failed to persist email event' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    // The DB trigger automatically updates email_logs status based on email_events inserts.
    // For delivery events we also update delivered_at directly as a safety net.
    if (event.type === 'email.delivered') {
      await supabaseClient
        .from('email_logs')
        .update({ status: 'delivered', delivered_at: event.created_at })
        .eq('id', emailLog.id);
    } else if (event.type === 'email.bounced') {
      await supabaseClient
        .from('email_logs')
        .update({ status: 'bounced' })
        .eq('id', emailLog.id);
    } else if (event.type === 'email.complained') {
      await supabaseClient
        .from('email_logs')
        .update({ status: 'complained' })
        .eq('id', emailLog.id);
    } else if (event.type === 'email.opened') {
      await supabaseClient
        .from('email_logs')
        .update({ opened_at: event.created_at })
        .eq('id', emailLog.id);
    } else if (event.type === 'email.clicked') {
      await supabaseClient
        .from('email_logs')
        .update({ clicked_at: event.created_at })
        .eq('id', emailLog.id);
    }

    // Fan the provider event out to the document's delivery trail, so the
    // invoice/quote/contract list can show "delivered, opened 10:02" without a
    // jsonb scan over email_logs.tags. Only emails that declared an entity carry
    // a trail; a system email has no document and correctly records nothing.
    if (emailLog.entity_type && emailLog.entity_id) {
      const trailEvent = DOCUMENT_EVENT_BY_RESEND[event.type];
      if (trailEvent) {
        await recordEmailEvent(supabaseClient, trailEvent, {
          entityType: emailLog.entity_type as DocumentEntityType,
          entityId: emailLog.entity_id,
          workspaceId: emailLog.workspace_id,
          actorEmail: emailLog.to_email,
          emailLogId: emailLog.id,
          occurredAt: event.created_at,
          metadata: event.type === 'email.bounced'
            ? { reason: event.data.bounce?.message ?? null, bounce_type: (event.data as any)?.bounce?.type ?? null }
            : event.type === 'email.clicked'
            ? { link: event.data.click?.link ?? null }
            : {},
        });
      }
    }

    // Email#1 — a spam complaint or a PERMANENT (hard) bounce is a mandatory opt-out. Add the address
    // to this workspace's suppression list so no future marketing send reaches it. A transient/soft
    // bounce (full mailbox, temporary MTA defer) must NOT permanently suppress — those recover, and
    // over-suppressing silently deletes a valid address from all marketing with no path back. Resend's
    // bounce payload carries `type` ∈ Permanent | Transient | Undetermined; only Permanent suppresses.
    // Idempotent; never overwrites an earlier link-based opt-out. Best-effort.
    const bounceType = String((event.data as any)?.bounce?.type ?? '').toLowerCase();
    const isHardBounce = event.type === 'email.bounced' && bounceType === 'permanent';
    if (event.type === 'email.complained' || isHardBounce) {
      const wsId = (emailLog as { workspace_id?: string | null }).workspace_id ?? null;
      const toEmail = (emailLog as { to_email?: string | null }).to_email ?? (event.data.to?.[0] ?? null);
      try {
        if (wsId && toEmail) {
          await supabaseClient.from('email_unsubscribes').upsert({
            workspace_id: wsId,
            email: String(toEmail).toLowerCase(),
            source: event.type === 'email.complained' ? 'complaint' : 'bounce',
            unsubscribed_at: new Date().toISOString(),
          }, { onConflict: 'workspace_id,email', ignoreDuplicates: true });
        } else if (toEmail) {
          const { error: platErr } = await supabaseClient.from('platform_email_suppressions').upsert({
            email: String(toEmail).trim().toLowerCase(),
            source: event.type === 'email.complained' ? 'complaint' : 'bounce',
            reason: event.type === 'email.complained' ? 'marked as spam' : (event.data.bounce?.message ?? null),
            email_log_id: (emailLog as { id?: string }).id ?? null,
          }, { onConflict: 'email', ignoreDuplicates: true });
          if (platErr) console.error(`[email-webhooks] platform suppression of ${toEmail} failed:`, platErr.message);
        } else {
          console.error(`[email-webhooks] ${event.type} could NOT be suppressed: no recipient on the log.`);
        }
      } catch (e) { console.error('suppression upsert failed:', e); }
    }

    // Flows — surface actionable reputation events (bounce / spam complaint) as workspace-scoped
    // triggers so an operator can auto-suppress the contact or alert. Opens/clicks are intentionally
    // NOT emitted (high-volume; the campaign dashboard already aggregates them). Best-effort.
    if (event.type === 'email.bounced' || event.type === 'email.complained') {
      try {
        const tags = (emailLog as any).tags ?? {};
        const wsId = (emailLog as any).workspace_id ?? null;
        const toEmail = (emailLog as any).to_email ?? (event.data.to?.[0] ?? null);
        const isBounce = event.type === 'email.bounced';
        const eventType = isBounce ? 'email_bounced' : 'email_complained';
        const payload = {
          type: eventType,
          workspace_id: wsId,
          email_log_id: (emailLog as any).id,
          email: toEmail,
          campaign_id: tags.campaign_id ?? null,
          recipient_id: tags.recipient_id ?? null,
          reason: isBounce ? (event.data.bounce?.message ?? null) : 'marked as spam',
          title: isBounce ? `Email bounced: ${toEmail ?? 'recipient'}` : `Spam complaint: ${toEmail ?? 'recipient'}`,
          body: isBounce
            ? `${toEmail ?? 'A recipient'} bounced${event.data.bounce?.message ? ` (${event.data.bounce.message})` : ''}.`
            : `${toEmail ?? 'A recipient'} marked a campaign email as spam.`,
          action_url: '/marketing/email?tab=campaigns',
        };
        // Fan out per owner/admin so each event carries a CONCRETE user_id. The seeded
        // default flow ends in `create_notification`, which needs one — a workspace_id
        // alone produces a notification addressed to nobody. Without this fan-out a hard
        // bounce or a spam complaint on an invoice/quote email notifies nobody and the send
        // looks successful forever.
        if (wsId) {
          await emitFlowEventToWorkspaceRoles(wsId, ['owner', 'admin'], eventType,
            (recipientUserId) => ({ ...payload, user_id: recipientUserId }));
        } else {
          // No workspace (a platform send, e.g. a login code): the operator's admins own it.
          const fan = await emitFlowEventToPlatformAdmins(eventType, (recipientUserId) => ({
            ...payload, user_id: recipientUserId, action_url: '/admin/modules/email/settings',
          }));
          if (!fan.ok) console.error(`[email-webhooks] ${eventType} for ${toEmail} reached no platform admin`, fan);
        }
      } catch { /* best-effort — never fail the webhook on a flow emit */ }
    }

    // Engagement events. HIGH-VOLUME: every open/click fires a metered flow run, so operators
    // should pair the trigger with a Filter node (e.g. a specific campaign_id). Still surfaced
    // because they enable drip / re-engagement automations. Best-effort.
    if (event.type === 'email.opened' || event.type === 'email.clicked') {
      try {
        const tags = (emailLog as any).tags ?? {};
        const isClick = event.type === 'email.clicked';
        await emitFlowEvent(isClick ? 'email_clicked' : 'email_opened', {
          type: isClick ? 'email_clicked' : 'email_opened',
          workspace_id: (emailLog as any).workspace_id ?? null,
          email_log_id: (emailLog as any).id,
          email: (emailLog as any).to_email ?? (event.data.to?.[0] ?? null),
          campaign_id: tags.campaign_id ?? null,
          recipient_id: tags.recipient_id ?? null,
          link: isClick ? (event.data.click?.link ?? null) : null,
          title: isClick ? 'Campaign link clicked' : 'Campaign email opened',
          body: `${(emailLog as any).to_email ?? 'A recipient'} ${isClick ? 'clicked a link in' : 'opened'} a campaign email.`,
          action_url: '/marketing/email?tab=campaigns',
        });
      } catch { /* best-effort */ }
    }

    return new Response(JSON.stringify({ success: true, event_type: eventType }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (error) {
    console.error('Error processing Resend webhook:', error);
    // Parse/shape errors are handled inline above with explicit 400s. Anything reaching
    // here is an unexpected (likely transient) server-side fault — return 500 so Resend
    // retries rather than treating it as a permanent 4xx and giving up.
    return new Response(
      JSON.stringify({ success: false, error: error instanceof Error ? error.message : String(error) }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }
}));
