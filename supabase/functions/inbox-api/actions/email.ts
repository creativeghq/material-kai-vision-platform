import { jsonResponse as json } from '../../_shared/http.ts';
import { HttpError } from '../../_shared/api-logger.ts';
import { brandDraftCheck, loadBrandContext } from '../../_shared/brand-context.ts';
import { OPERATOR_INSTRUCTION_MAX } from '../../_shared/customer-audience.ts';
import { allocateUserEmailAddress, resolveCustomer } from '../../_shared/inbound-email.ts';
import { resolveSecret } from '../../_shared/secrets.ts';
import { runAgentTurn } from '../../_shared/agent-chat-once.ts';
import { loadPrompt } from '../../_shared/prompt-utils.ts';
import { DEFAULT_INBOX_AGENT_ID, DEFAULT_INBOUND_DOMAIN, type Attachment } from '../lib/config.ts';
import {
  BUSINESS_ROLES, callerRoleInWorkspace, resolveThreadAccess, assertThreadVisible, ensureMemberParticipant,
  getThreadOrThrow,
} from '../lib/access.ts';
import { buildTranscript, buildAgentDraft } from '../lib/agentReplies.ts';
import { getOrCreateShareLink } from '../lib/threads.ts';
import { normalizeAttachments } from '../lib/attachments.ts';
import { resumeStoredMessage } from '../lib/whatsappLegs.ts';
import { EMAIL_ADDRESS, cleanEmailCopies, insertMessageAndNotify } from '../lib/delivery.ts';
import type { InboxCall } from './call.ts';

export async function emailActions({ db, userId, action, payload, operator }: InboxCall): Promise<Response | null> {
  switch (action) {
    case 'compose_email': {
      const workspaceId = String(payload.workspace_id || '');
      if (!workspaceId) throw new HttpError(400, 'workspace_id is required');
      const callerRole = await callerRoleInWorkspace(db, userId, workspaceId);
      if (!operator && (!callerRole || !BUSINESS_ROLES.has(callerRole))) {
        throw new HttpError(403, 'Only a business member may send email from the Inbox');
      }
      const to = String(payload.to ?? '').trim().toLowerCase();
      if (!EMAIL_ADDRESS.test(to)) throw new HttpError(400, 'A valid To address is required');
      const subject = String(payload.subject ?? '').trim().slice(0, 300);
      if (!subject) throw new HttpError(400, 'A subject is required');
      const body = payload.body != null && String(payload.body).trim() ? String(payload.body) : null;
      const emailCopies = cleanEmailCopies({ cc: payload.email_cc, bcc: payload.email_bcc }, [to]);
      const hasFiles = Array.isArray(payload.attachments) && payload.attachments.length > 0;
      if (!body && !hasFiles) throw new HttpError(400, 'Write a message or attach a file');

      const { data: mailbox } = await db
        .from('user_email_addresses').select('id, full_address, is_active')
        .eq('user_id', userId).maybeSingle();
      const box = mailbox as { id: string; full_address: string; is_active: boolean } | null;
      if (!box?.full_address || !box.is_active) {
        throw new HttpError(409, 'You have no active Inbox address to send from. Set one up in Inbox settings first.');
      }

      let leadId: string | null = null;
      if (payload.lead_id) {
        const { data: l } = await db.from('crm_leads').select('id, workspace_id')
          .eq('id', String(payload.lead_id)).maybeSingle();
        if (!l || (l as { workspace_id: string }).workspace_id !== workspaceId) throw new HttpError(404, 'Lead not found in this workspace');
        leadId = (l as { id: string }).id;
      }

      let contactId: string | null = null;
      if (payload.contact_id) {
        const { data: c } = await db.from('crm_contacts').select('id, workspace_id')
          .eq('id', String(payload.contact_id)).maybeSingle();
        if (!c || (c as { workspace_id: string }).workspace_id !== workspaceId) throw new HttpError(404, 'Contact not found in this workspace');
        contactId = (c as { id: string }).id;
      } else {
        // A lead is not a contact: match an existing one, never create one for it.
        contactId = (await resolveCustomer(db, workspaceId, to, null, leadId ? null : userId)).contactId;
      }

      const composeToken = typeof payload.client_token === 'string' && /^[0-9a-f-]{36}$/i.test(payload.client_token)
        ? payload.client_token : null;
      let priorThread: Record<string, unknown> | null = null;
      if (composeToken) {
        const { data: prior, error: priorErr } = await db.from('inbox_threads').select('*')
          .eq('workspace_id', workspaceId).eq('created_by', userId)
          .eq('metadata->>compose_client_token', composeToken).limit(1).maybeSingle();
        if (priorErr) throw new HttpError(500, `Could not check for an earlier send: ${priorErr.message}`);
        priorThread = (prior as Record<string, unknown> | null) ?? null;
        if (priorThread) {
          try {
            const resumed = await resumeStoredMessage(db, priorThread, composeToken, userId);
            if (resumed) return json({ thread_id: priorThread.id, delivery_error: null, resumed: true });
          } catch (e) {
            if (e instanceof HttpError && e.status === 502) return json({ thread_id: priorThread.id, delivery_error: e.message, resumed: true });
            throw e;
          }
        }
      }

      let thread: Record<string, unknown>;
      let creatorParticipantId: string | null;
      if (priorThread) {
        thread = priorThread;
        creatorParticipantId = await ensureMemberParticipant(db, priorThread, userId);
      } else {
        const { data: created, error } = await db.from('inbox_threads').insert({
          workspace_id: workspaceId, thread_type: 'customer', channel: 'email',
          subject, status: 'open', created_by: userId, last_message_at: new Date().toISOString(),
          metadata: {
            email_to: box.full_address.toLowerCase(), email_from: to, email_address_id: box.id,
            ...(leadId ? { lead_id: leadId } : {}), ...(composeToken ? { compose_client_token: composeToken } : {}),
          },
        }).select('*').single();
        if (error?.code === '23505') throw new HttpError(409, 'This email is already being sent. Refresh the Inbox before sending it again.');
        if (error) throw new HttpError(500, `Failed to create conversation: ${error.message}`);
        thread = created as Record<string, unknown>;
        const { data: creatorP, error: ownerErr } = await db.from('inbox_participants').insert({
          thread_id: thread.id, participant_type: 'member', user_id: userId,
          workspace_id: workspaceId, thread_role: 'owner', added_by: userId,
        }).select('id').single();
        if (ownerErr) throw new HttpError(500, `Failed to add you to the conversation: ${ownerErr.message}`);
        creatorParticipantId = (creatorP as { id: string }).id;
      }
      const threadId = String(thread.id);
      if (contactId && !priorThread) {
        const { error: custErr } = await db.from('inbox_participants').insert({
          thread_id: threadId, participant_type: 'customer', contact_id: contactId,
          thread_role: 'participant', added_by: userId,
        });
        if (custErr) console.error('[inbox-api] compose_email: customer participant insert failed', threadId, custErr);
      }

      let attachments: Attachment[];
      try {
        attachments = await normalizeAttachments(db, threadId, payload.attachments);
      } catch (e) {
        if (!priorThread) {
          const { error: delErr } = await db.from('inbox_threads').delete().eq('id', threadId);
          if (delErr) console.error('[inbox-api] compose_email: could not remove the empty thread', threadId, delErr);
        }
        throw e;
      }
      try {
        await insertMessageAndNotify(db, {
          thread,
          senderParticipantId: creatorParticipantId,
          body, attachments, messageType: 'text', senderUserId: userId, senderLabel: 'You',
          emailCopies, trackOpens: payload.track_opens === true,
          signature: payload.include_signature !== false,
          clientToken: composeToken,
        });
      } catch (e) {
        if (e instanceof HttpError && e.status === 502) return json({ thread_id: threadId, delivery_error: e.message });
        throw e;
      }
      if (leadId) {
        const { error: actErr } = await db.from('crm_activities').insert({
          target_kind: 'lead', target_id: leadId, workspace_id: workspaceId, actor_user_id: userId,
          activity_type: 'email_sent', title: `Email sent to ${to}`, description: subject,
          metadata: { recipients: [to], inbox_thread_id: threadId },
        });
        if (actErr) console.error('[inbox-api] compose_email: lead activity not logged', leadId, actErr);
      }
      return json({ thread_id: threadId, delivery_error: null });
    }

    case 'create_share_link': {
      // A copyable /i/:token link for an existing customer/upstream thread.
      const threadId = String(payload.thread_id || '');
      if (!threadId) throw new HttpError(400, 'thread_id is required');
      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      assertThreadVisible(access);
      if (!access.isMember) throw new HttpError(403, 'Only thread members may create a share link');
      if (String(thread.thread_type) === 'internal') {
        throw new HttpError(400, 'Internal team conversations cannot be shared');
      }
      const { data: cust } = await db.from('inbox_participants')
        .select('contact_id').eq('thread_id', threadId).eq('participant_type', 'customer')
        .not('contact_id', 'is', null).limit(1).maybeSingle();
      const url = await getOrCreateShareLink(db, threadId, (cust as { contact_id?: string } | null)?.contact_id ?? null);
      return json({ url });
    }

    case 'assist': {
      const threadId = String(payload.thread_id || '');
      if (!threadId) throw new HttpError(400, 'thread_id is required');
      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      if (!access.isMember) throw new HttpError(404, 'Conversation not found');
      const mode = String(payload.mode || '');
      if (!['summary', 'actions', 'ask', 'rewrite', 'shorten', 'formal', 'followup'].includes(mode)) throw new HttpError(400, 'Unknown assist mode');
      const question = typeof payload.question === 'string' ? payload.question.trim().slice(0, 500) : '';
      const draftText = typeof payload.text === 'string' ? payload.text.trim().slice(0, 8000) : '';
      if (['rewrite', 'shorten', 'formal'].includes(mode) && !draftText) throw new HttpError(400, 'Write something first, then rewrite it');
      if (mode === 'ask' && !question) throw new HttpError(400, 'Ask a question');
      const { data: history, error: histErr } = await db.from('inbox_messages')
        .select('body, message_type, attachments, sender_participant_id, metadata')
        .eq('thread_id', threadId).is('deleted_at', null).neq('message_type', 'note')
        .order('created_at', { ascending: false }).limit(30);
      if (histErr) throw new HttpError(500, `Could not read the conversation: ${histErr.message}`);
      const transcript = await buildTranscript(db, threadId, (history || []) as Parameters<typeof buildTranscript>[2]);
      if (!transcript.trim()) throw new HttpError(400, 'This conversation has nothing to read yet');
      const base = await loadPrompt(db, 'tool', `mail_assist_${mode}`);
      const turn = await runAgentTurn({
        agentId: DEFAULT_INBOX_AGENT_ID, threadId, workspaceId: String(thread.workspace_id), userId,
        transcript: transcript + (draftText ? `\n\n---\n\nOur draft:\n${draftText}` : ''),
        operatorInstruction: mode === 'ask' ? `${base}\nQuestion: ${question}` : base,
      });
      if (!turn.ok) {
        if (turn.status === 402) throw new HttpError(402, 'Not enough credits for the assistant.');
        throw new HttpError(502, `The assistant did not answer: ${turn.error}`);
      }
      if (!turn.text) throw new HttpError(502, 'The assistant produced nothing — try again.');
      const avoidHits = ['rewrite', 'shorten', 'formal', 'followup'].includes(mode)
        ? brandDraftCheck(await loadBrandContext(db, String(thread.workspace_id)), turn.text).avoid_hits
        : [];
      return json({ text: turn.text, mode, avoid_hits: avoidHits });
    }

    case 'suggest_reply': {
      // "Help me write" — the assistant drafts the next reply for a member to review/edit/send.
      // Uses the same injection-proof, thread-scoped brain as the auto-reply, but returns the draft
      // instead of posting it. Billed to the workspace pool (member's balance) like an auto-reply.
      const threadId = String(payload.thread_id || '');
      if (!threadId) throw new HttpError(400, 'thread_id is required');
      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      assertThreadVisible(access);
      if (!access.isMember) throw new HttpError(403, 'Only thread members may draft AI replies');
      const workspaceId = String(thread.workspace_id);

      // No debit here: agent-chat meters the turn in agent_usage_logs; a fee on top would bill it twice.
      const instruction = typeof payload.instruction === 'string' ? payload.instruction.trim().slice(0, OPERATOR_INSTRUCTION_MAX) : '';
      const draft = await buildAgentDraft(db, thread, {
        userId, task: 'inbox_agent_suggest', operatorInstruction: instruction || undefined,
      });
      if (!draft) {
        // An empty draft is either "the credit gate said no" or "the turn produced nothing". Both
        // leave the member exactly where they were, with nothing charged.
        throw new HttpError(502, 'The assistant could not draft a reply — try again.');
      }
      const brandCheck = brandDraftCheck(await loadBrandContext(db, workspaceId), draft);
      return json({ draft, avoid_hits: brandCheck.avoid_hits, brand_checked: brandCheck.checked });
    }

    // ── Inbound email address (#342 §1) ───────────────────────────────────────────────────
    //
    // One address per USER, on the shared receiving domain. Get-or-create: without this the
    // address table is read-only and every inbound message resolves to nothing, which is exactly
    // the state the feature shipped in until this action existed.

    case 'get_my_email_address': {
      const domain = (await resolveSecret(db, 'INBOUND_EMAIL_DOMAIN')).value || DEFAULT_INBOUND_DOMAIN;
      // The workspace the mail files into. A user can be in several, so it must be exactly one;
      // default to the one they are asking from and let them move it.
      const workspaceId = String(payload.workspace_id || '');
      if (!workspaceId) throw new HttpError(400, 'workspace_id is required');
      const callerRole = await callerRoleInWorkspace(db, userId, workspaceId);
      if (!operator && !callerRole) throw new HttpError(403, 'You are not a member of that workspace');

      const { data: existing } = await db
        .from('user_email_addresses')
        .select('id, full_address, workspace_id, auto_reply_enabled, agent_ref, is_active')
        .eq('user_id', userId)
        .maybeSingle();

      // Allocated on first read, not behind a button. This was explicit — "an address is a
      // published identity, so it appears when the user asks for one" — and in practice that
      // reasoning cost every new user a step before their Inbox could receive anything, which is
      // a worse trade than minting a mailbox nobody ends up using. Opening the Inbox IS the ask.
      // Still idempotent: user_id is UNIQUE, so a second reader gets the first one's address.
      if (!existing) {
        const result = await allocateUserEmailAddress(db, {
          userId, workspaceId, domain,
          // Only supplied on the second attempt, after the derived handle came back taken.
          localPart: payload.local_part ? String(payload.local_part) : null,
        });
        if (!result.ok) {
          // `taken` and `invalid` are answers, not failures: there is no address yet and the user
          // has to choose one. A 500 here would read as "the platform is broken" for what is
          // simply two people sharing a name.
          if (result.reason === 'taken') {
            return json({
              address: null, domain, can_allocate: true,
              conflict: 'taken', suggested_local_part: result.suggested,
            });
          }
          if (result.reason === 'invalid') {
            return json({
              address: null, domain, can_allocate: true,
              conflict: 'invalid', invalid_reason: result.detail,
            });
          }
          throw new HttpError(500, 'Could not allocate an email address');
        }
      }

      const { data: row } = await db
        .from('user_email_addresses')
        .select('id, full_address, workspace_id, auto_reply_enabled, agent_ref, is_active')
        .eq('user_id', userId)
        .maybeSingle();
      return json({ address: row, domain, can_allocate: false });
    }

    case 'set_email_address_settings': {
      const { data: row } = await db
        .from('user_email_addresses').select('id, workspace_id').eq('user_id', userId).maybeSingle();
      if (!row) throw new HttpError(404, 'You do not have an email address yet');

      const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (typeof payload.auto_reply_enabled === 'boolean') patch.auto_reply_enabled = payload.auto_reply_enabled;
      if (typeof payload.is_active === 'boolean') patch.is_active = payload.is_active;
      if ('agent_ref' in payload) patch.agent_ref = payload.agent_ref ? String(payload.agent_ref) : null;
      if (payload.workspace_id) {
        // Moving the address moves where a stranger's mail lands, so it must be a workspace the
        // caller actually belongs to — never trusted from the body (invariant 1).
        const target = String(payload.workspace_id);
        const role = await callerRoleInWorkspace(db, userId, target);
        if (!operator && !role) throw new HttpError(403, 'You are not a member of that workspace');
        patch.workspace_id = target;
      }

      const { error } = await db.from('user_email_addresses').update(patch).eq('id', (row as { id: string }).id);
      if (error) throw new HttpError(500, `Failed to save: ${error.message}`);

      const { data: fresh } = await db
        .from('user_email_addresses')
        .select('id, full_address, workspace_id, auto_reply_enabled, agent_ref, is_active')
        .eq('user_id', userId).maybeSingle();
      return json({ address: fresh });
    }

    default:
      return null;
  }
}
