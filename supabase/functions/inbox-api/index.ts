// inbox-api — Multi-Tenant Inbox (P1: schema + directional ACL + channel send-router).
// One action-discriminated edge function (merge rule). Two auth branches in one function
// (precedent: moodboard-sheet-share resolves both a JWT and a token path):
//   • JWT actions  — authenticated member/operator/customer-account flows.
//   • Token actions — service-role, unauthenticated; a tokenized customer with scoped
//                     read/reply to ONE thread, plus the token_claim conversion handshake.

import { jsonResponse as json } from '../_shared/http.ts';
import { createClient } from '@supabase/supabase-js';
import { corsHeaders } from '../_shared/cors.ts';
import { withApiLogging, HttpError } from '../_shared/api-logger.ts';
import { authenticate } from '../_shared/auth.ts';
import { runInBackground } from '../_shared/background.ts';
import { brandDraftCheck, loadBrandContext } from '../_shared/brand-context.ts';
import { ensureZernioSecrets } from '../_shared/zernio.ts';
import { bootstrapForFunction } from '../_shared/secrets-bootstrap.ts';
import { SUPABASE_URL, SERVICE_ROLE_KEY, type Json } from './lib/config.ts';
import { callerRoleInWorkspace, ensureMemberParticipant, whatsappWindow, getThreadOrThrow, workspaceOwner } from './lib/access.ts';
import { maybeRunOrderIntake, maybeRunAgentReply, buildAgentDraft } from './lib/agentReplies.ts';
import { maybeAutoLabel } from './lib/autoLabel.ts';
import { insertMessageAndNotify } from './lib/delivery.ts';
import { handleJwtAction } from './signedInActions.ts';
import { handleTokenAction, TOKEN_ACTIONS } from './guestActions.ts';
import { handleProfileContact } from './profileContact.ts';

async function handler(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed');

  // Env-first / DB-fallback secrets (ANTHROPIC_API_KEY for agent replies). authenticate() also
  // bootstraps, but the token + internal branches skip it, so do it up front.
  await bootstrapForFunction();

  const payload = (await req.json().catch(() => ({}))) as Json;
  const action = String(payload.action || '');
  if (!action) throw new HttpError(400, 'action is required');

  const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

  // The send-router relays WhatsApp and social replies through Zernio, and bootstrapForFunction()
  // above CANNOT surface a DB-only key on the edge runtime (Deno.env.set throws there). Without
  // this, every operator reply on a connected thread relayed with an empty bearer and came back
  // 401 — stored, shown in the transcript, never delivered.
  await ensureZernioSecrets(db);

  /* A scheduled message, sent by mail-scheduler as the person who scheduled it; every access check runs again now. */
  if (action === 'internal_scheduled_send') {
    const authHeader = req.headers.get('authorization') || '';
    if (authHeader !== `Bearer ${SERVICE_ROLE_KEY}`) throw new HttpError(401, 'Unauthorized');
    const { data: row, error } = await db.from('mail_scheduled_sends')
      .select('id, user_id, inbox_thread_id, payload, status, kind, if_no_reply').eq('id', String(payload.scheduled_id || '')).maybeSingle();
    if (error) throw new HttpError(500, error.message);
    if (!row || row.kind !== 'inbox' || row.status !== 'sending') throw new HttpError(409, 'That scheduled message is not claimed for sending');
    const p = (row.payload ?? {}) as Json;
    const tpl = p.wa_template as { template_id?: string; variables?: Record<string, string> } | undefined;
    if (row.if_no_reply && tpl?.template_id) {
      const thread = await getThreadOrThrow(db, String(row.inbox_thread_id));
      if (thread.channel === 'whatsapp' && !(await whatsappWindow(db, String(row.inbox_thread_id), thread)).open) {
        return handleJwtAction(db, String(row.user_id), 'send_whatsapp_template', {
          thread_id: row.inbox_thread_id, template_id: tpl.template_id, variables: tpl.variables ?? {},
        });
      }
    }
    return handleJwtAction(db, String(row.user_id), 'send_message', {
      thread_id: row.inbox_thread_id, body: p.body ?? undefined, attachments: p.attachments ?? [],
      email_cc: p.email_cc ?? [], email_bcc: p.email_bcc ?? [], track_opens: p.track_opens === true,
      include_signature: p.include_signature === true,
      ...(p.reply_to_message_id ? { reply_to_message_id: p.reply_to_message_id } : {}),
      client_token: row.id,
    });
  }

  /* internal_send_follow_up — the scheduled chase, sent by the cron as the person who scheduled it. */
  if (action === 'internal_send_follow_up') {
    const authHeader = req.headers.get('authorization') || '';
    if (authHeader !== `Bearer ${SERVICE_ROLE_KEY}`) throw new HttpError(401, 'Unauthorized');

    const threadId = String(payload.thread_id || '');
    const body = String(payload.body || '').trim();
    const senderUserId = String(payload.sender_user_id || '');
    if (!threadId || !body || !senderUserId) {
      throw new HttpError(400, 'thread_id, body and sender_user_id are required');
    }

    const thread = await getThreadOrThrow(db, threadId);

    // The scheduler must still be on the workspace. Somebody who has left cannot be made to send
    // a message months later, and a departed colleague's name on a fresh customer message is a
    // worse failure than the chase not going out.
    const role = await callerRoleInWorkspace(db, senderUserId, String(thread.workspace_id));
    if (!role) throw new HttpError(403, 'The person who scheduled this is no longer on the workspace');

    if (thread.channel === 'whatsapp') {
      const w = await whatsappWindow(db, threadId, thread);
      if (!w.open) {
        // 409, and named. This is the EXPECTED outcome for most WhatsApp follow-ups — the window
        // is 24 hours and a chase is days away — so it has to arrive at the operator as a fact
        // about Meta's rules rather than as "something went wrong".
        throw new HttpError(409, 'WhatsApp 24h service window is closed — a freeform follow-up cannot be sent. An approved template is required.');
      }
    }

    const senderParticipantId = await ensureMemberParticipant(db, thread, senderUserId);
    const msg = await insertMessageAndNotify(db, {
      thread,
      senderParticipantId,
      body,
      attachments: [],
      messageType: 'text',
      senderUserId,
      senderLabel: 'Follow-up sent',
      signature: true,
    });
    return json({ ok: true, message_id: (msg as { id?: string }).id ?? null });
  }

  /*
   * internal_draft_reply — write the draft the operator will find waiting.
   *
   * Same brain as the auto-reply and the "Draft with AI" button (`buildAgentDraft`); the
   * difference is only who reads it first. The cron has already CLAIMED the thread, so this fills
   * in the text and records a failure on the row rather than swallowing it.
   */
  if (action === 'internal_draft_reply') {
    const authHeader = req.headers.get('authorization') || '';
    if (authHeader !== `Bearer ${SERVICE_ROLE_KEY}`) throw new HttpError(401, 'Unauthorized');
    const threadId = String(payload.thread_id || '');
    const messageId = String(payload.message_id || '');
    if (!threadId || !messageId) throw new HttpError(400, 'thread_id and message_id are required');

    const thread = await getThreadOrThrow(db, threadId);
    if (thread.agent_state !== 'suggesting') {
      // Switched off between the claim and here. Not an error, and not a draft either.
      return json({ ok: true, skipped: 'agent_state is no longer suggesting' });
    }

    const owner = await workspaceOwner(db, String(thread.workspace_id));
    if (!owner) throw new HttpError(409, 'This workspace has no owner to bill the draft to');

    let draft = '';
    let failure: string | null = null;
    let avoidHits: string[] = [];
    try {
      draft = await buildAgentDraft(db, thread, { userId: owner, task: 'inbox_agent_suggest' });
      if (!draft) failure = 'The assistant produced no reply.';
      else avoidHits = brandDraftCheck(await loadBrandContext(db, String(thread.workspace_id)), draft).avoid_hits;
    } catch (e) {
      failure = e instanceof Error ? e.message : String(e);
    }

    // Only write against the message we were claimed for. A customer who wrote again while the
    // model was thinking has already moved the claim on, and overwriting it would put an answer
    // to the previous question in front of the operator as though it were current.
    const { data: written, error: writeErr } = await db.from('inbox_threads')
      .update({
        agent_draft: failure ? null : draft,
        agent_draft_error: failure ? failure.slice(0, 500) : null,
        agent_draft_avoid_hits: failure ? [] : avoidHits,
        agent_draft_at: new Date().toISOString(),
      })
      .eq('id', threadId)
      .eq('agent_draft_for_message_id', messageId)
      .select('id');
    if (writeErr) throw new HttpError(500, `Could not store the draft: ${writeErr.message}`);
    if (!written || written.length === 0) {
      return json({ ok: true, skipped: 'the conversation moved on while the draft was being written' });
    }
    return json({ ok: true, drafted: !failure, error: failure, avoid_hits: avoidHits });
  }

  // Internal branch — function-to-function (e.g. the Zernio webhook after a WhatsApp inbound).
  // Guarded by the service-role bearer; never reachable by external callers.
  if (action === 'internal_agent_reply') {
    const authHeader = req.headers.get('authorization') || '';
    if (authHeader !== `Bearer ${SERVICE_ROLE_KEY}`) throw new HttpError(401, 'Unauthorized');
    const threadId = String(payload.thread_id || '');
    // #342: this is the shared inbound chokepoint for BOTH channels — zernio-webhook-handler
    // (WhatsApp) and email-webhooks (email) already call it, so neither needed a change to get
    // order intake. Intake runs first so the assistant's reply can acknowledge the order.
    runInBackground(
      (async () => {
        await maybeRunOrderIntake(db, threadId);
        await maybeAutoLabel(db, threadId);
        await maybeRunAgentReply(db, threadId);
      })(),
      `inbox-agent-reply:${threadId}`,
    );
    return json({ ok: true, queued: true });
  }

  // token_claim is the POST-signup conversion handshake — it enrolls a
  // user into the dealer workspace and links their account to the CRM contact. It must be
  // AUTHENTICATED and adopt the caller's OWN id; previously it took user_id from the body
  // on the unauthenticated token path, letting anyone with the invite token force-enroll an
  // arbitrary victim. Require a JWT and override any body user_id with the verified caller.
  if (action === 'token_claim') {
    const claimAuth = await authenticate(req, { requireUser: true });
    if (!claimAuth.success || !claimAuth.userId) {
      return json({ error: claimAuth.error || 'Unauthorized' }, 401);
    }
    return handleTokenAction(db, action, { ...payload, user_id: claimAuth.userId });
  }

  // Public branch — genuinely anonymous visitor on a public profile page. Turnstile + rate
  // limited inside the handler; writes only a `source: public_profile` thread + its message.
  if (action === 'profile_contact') {
    return handleProfileContact(db, req, payload);
  }

  // Token branch — unauthenticated customer, service-role only.
  if (TOKEN_ACTIONS.has(action)) {
    return handleTokenAction(db, action, payload);
  }

  // JWT branch — authenticated member/operator/customer-account.
  const auth = await authenticate(req, { requireUser: true });
  if (!auth.success || !auth.userId) {
    return json({ error: auth.error || 'Unauthorized' }, 401);
  }
  return handleJwtAction(db, auth.userId, action, payload, auth.supabaseAsUser);
}

Deno.serve(withApiLogging('inbox-api', handler));
