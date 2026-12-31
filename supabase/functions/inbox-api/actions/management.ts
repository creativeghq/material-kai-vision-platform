import { jsonResponse as json } from '../../_shared/http.ts';
import { HttpError } from '../../_shared/api-logger.ts';
import { wrapUntrusted } from '../../_shared/untrusted.ts';
import { emitFlowEvent, emitFlowEventToWorkspaceRoles } from '../../_shared/flow-events.ts';
import { escapeLike } from '../../_shared/searchFold.ts';
import { callClaudeMessages } from '../../_shared/ai-client.ts';
import { debitExternalServiceCredits } from '../../_shared/credit-utils.ts';
import { refundCredits } from '../../_shared/credit-reserve.ts';
import { loadPrompt } from '../../_shared/prompt-utils.ts';
import { DEFAULT_INBOX_AGENT_ID, type Json } from '../lib/config.ts';
import { callerRoleInWorkspace, resolveThreadAccess, assertThreadVisible, getThreadOrThrow } from '../lib/access.ts';
import { inboxAgentSettings, buildTranscript } from '../lib/agentReplies.ts';
import {
  assertCanAddParticipant, displayName, recordThreadEvent, UNASSIGNABLE_ROLES, AUTOCOMPLETE_PER_MINUTE,
  findContactByPhoneDigits,
} from '../lib/threads.ts';
import { EMAIL_ADDRESS } from '../lib/delivery.ts';
import type { InboxCall } from './call.ts';

export async function managementActions({ db, userId, action, payload, operator }: InboxCall): Promise<Response | null> {
  switch (action) {
    // Add this conversation's counterparty to the CRM — because a PERSON pressed the button.
    //
    // The webhook used to do this on its own for every unknown number that wrote in, which is how
    // the CRM filled with records named after a phone number. It links an existing contact and
    // creates nothing; this is the deliberate other half, offered from the WhatsApp tab of the
    // profile drawer.
    case 'create_contact_from_thread': {
      const threadId = String(payload.thread_id || '');
      if (!threadId) throw new HttpError(400, 'thread_id is required');
      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      assertThreadVisible(access);
      if (!access.isMember) throw new HttpError(403, 'Only thread members may add a contact');

      const workspaceId = String(thread.workspace_id);
      const tmeta = (thread.metadata as Json) || {};
      const waProfile = (tmeta.wa_profile ?? {}) as Record<string, unknown>;
      const phone = String(tmeta.contact_phone || '').trim();
      const senderEmail = thread.channel === 'email' ? String(tmeta.email_from || '').trim().toLowerCase() : '';
      if (!phone && !EMAIL_ADDRESS.test(senderEmail)) {
        throw new HttpError(400, 'This conversation has no phone number or email address to file against');
      }

      // Already linked, or already in the CRM under this number? Then say so rather than making a
      // second record — the whole point of moving this behind a button is to stop duplicating people.
      const { data: existingP } = await db.from('inbox_participants')
        .select('id, contact_id').eq('thread_id', threadId).eq('participant_type', 'customer')
        .limit(1).maybeSingle();
      const participant = existingP as { id?: string; contact_id?: string } | null;
      if (participant?.contact_id) {
        return json({ ok: true, contact_id: participant.contact_id, created: false, reason: 'already linked' });
      }

      const digits = phone.replace(/[^\d]/g, '');
      let contactId: string | null;
      if (phone) {
        contactId = await findContactByPhoneDigits(db, workspaceId, digits);
      } else {
        const { data: dupe, error: dupeErr } = await db.from('crm_contacts')
          .select('id').eq('workspace_id', workspaceId)
          .ilike('email', escapeLike(senderEmail)).limit(1).maybeSingle();
        if (dupeErr) throw new HttpError(500, `Could not check the CRM for this sender: ${dupeErr.message}`);
        contactId = (dupe as { id?: string } | null)?.id ?? null;
      }
      let created = false;

      if (!contactId) {
        // Prefer what the caller typed, then what WhatsApp reports, and only fall back to the
        // number. A record named after a phone number is the thing we are trying to stop making.
        const name = String(payload.name || waProfile.name || (phone ? thread.subject : '') || '').trim() || phone || senderEmail;
        const { data: made, error: makeErr } = await db.from('crm_contacts').insert({
          workspace_id: workspaceId,
          name,
          phone: phone ? `+${digits}` : null,
          email: senderEmail || (payload.email as string | undefined) || (waProfile.email as string | undefined) || null,
          company: (payload.company as string | undefined) || null,
          website: Array.isArray(waProfile.websites) ? String(waProfile.websites[0] ?? '') || null : null,
          city: (waProfile.address as string | undefined) || null,
          created_by: userId,
          lead_source: phone ? 'whatsapp' : 'email',
        }).select('id').single();
        if (makeErr) throw new HttpError(500, `Could not create the contact: ${makeErr.message}`);
        contactId = (made as { id: string }).id;
        created = true;

        await emitFlowEventToWorkspaceRoles(workspaceId, ['owner', 'admin'], 'crm_contact_created', (uid: string) => ({
          type: 'crm_contact_created', workspace_id: workspaceId, user_id: uid,
          contact_id: contactId, contact_name: name, lead_source: phone ? 'whatsapp' : 'email',
          title: 'New CRM contact', body: `${name} was added from ${phone ? 'a WhatsApp' : 'an email'} conversation.`,
          action_url: `/crm/contacts/${contactId}`,
        })).catch(() => {});
      }

      // Adopt the conversation that was already here.
      if (participant?.id) {
        await db.from('inbox_participants').update({ contact_id: contactId }).eq('id', participant.id);
      } else {
        await db.from('inbox_participants').insert({
          thread_id: threadId, participant_type: 'customer', contact_id: contactId, thread_role: 'participant',
        });
      }
      return json({ ok: true, contact_id: contactId, created });
    }

    // File the BUSINESS behind this conversation.
    //
    // The counterparty on a trade channel is usually a company, and until now the only thing a
    // thread could be linked to was a person — so the drawer had to GUESS the company from the
    // contact's most recent quote, and a supplier we had never bought from was invisible. The
    // company itself is created through crm-api like every other business (duplicate guard, VAT
    // stamping, flow event); this action only records who the conversation belongs to.
    case 'link_company_to_thread': {
      const threadId = String(payload.thread_id || '');
      const companyId = String(payload.company_id || '');
      if (!threadId || !companyId) throw new HttpError(400, 'thread_id and company_id are required');
      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      assertThreadVisible(access);
      if (!access.isMember) throw new HttpError(403, 'Only thread members may link a business');

      const workspaceId = String(thread.workspace_id);
      // Invariant 1: this is a service-role client and company_id came from the body. 404 rather
      // than 403 on a mismatch, so the id space cannot be walked.
      const { data: company } = await db.from('crm_companies')
        .select('id, name, workspace_id').eq('id', companyId).maybeSingle();
      const co = company as { id: string; name: string | null; workspace_id: string } | null;
      if (!co || co.workspace_id !== workspaceId) throw new HttpError(404, 'No such business');

      const { data: existingP } = await db.from('inbox_participants')
        .select('id, contact_id, company_id').eq('thread_id', threadId)
        .eq('participant_type', 'customer').neq('status', 'removed')
        .order('contact_id', { ascending: false, nullsFirst: false }).limit(1).maybeSingle();
      const participant = existingP as { id?: string; contact_id?: string | null; company_id?: string | null } | null;

      if (participant?.id) {
        await db.from('inbox_participants').update({ company_id: companyId }).eq('id', participant.id);
      } else {
        // A business line with no named person is a complete answer, so the customer row is
        // created with a company and no contact rather than not created at all.
        await db.from('inbox_participants').insert({
          thread_id: threadId, participant_type: 'customer',
          company_id: companyId, thread_role: 'participant',
        });
      }

      // A contact already on this thread works AT that business — record it, because
      // `bind_party_company` re-points their next quote or invoice at the company and a link the
      // operator cannot see is one they cannot correct.
      let contactLinked = false;
      if (participant?.contact_id) {
        const { error: linkErr } = await db.from('crm_company_contacts').insert({
          company_id: companyId, contact_id: participant.contact_id, is_primary: true,
          notes: 'Linked from the Inbox conversation.',
        });
        // A unique violation means somebody already filed it, which is the outcome we wanted.
        contactLinked = !linkErr || linkErr.code === '23505';
        if (linkErr && linkErr.code !== '23505') {
          console.warn('[inbox-api] company linked to the thread but NOT to the contact', linkErr.message);
        }
      }

      // Their number belongs to the business now, so the next conversation from it resolves
      // without anyone pressing this button again.
      const phone = String(((thread.metadata as Json) || {}).contact_phone || '').trim();
      if (phone) {
        // Scoped to COMPANY rows: every reader of this — the resolver included — filters on
        // `company_id is not null`, so a contact-only row for the same number is not the row that
        // makes the next conversation resolve by itself.
        const { data: known, error: knownErr } = await db.from('crm_phones')
          .select('id').eq('workspace_id', workspaceId).eq('phone_normalized', phone)
          .not('company_id', 'is', null).limit(1).maybeSingle();
        if (!known && !knownErr) {
          await db.from('crm_phones').insert({
            workspace_id: workspaceId, company_id: companyId,
            label: thread.channel === 'whatsapp' ? 'WhatsApp' : 'Inbox',
            phone, phone_type: thread.channel === 'whatsapp' ? 'whatsapp' : 'other',
            is_primary: false, created_by: userId,
            notes: 'The number that contacted us.',
          });
        }
      }

      return json({ ok: true, company_id: companyId, company_name: co.name, contact_linked: contactLinked });
    }

    // Turn this conversation into a piece of work.
    //
    // `create_contact_from_thread` files the PERSON and stops there, and the platform could then do
    // nothing with them: the flow engine's CRM actions all mutate a record that must already exist,
    // and nothing anywhere creates a deal. One RPC rather than four writes from here — contact,
    // participant link, deal and activity have to land together, or an operator is left holding a
    // contact with no deal and a button that is still armed (anti-regression rule 4).
    case 'promote_thread': {
      const threadId = String(payload.thread_id || '');
      if (!threadId) throw new HttpError(400, 'thread_id is required');
      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      assertThreadVisible(access);
      if (!access.isMember) throw new HttpError(403, 'Only thread members may open a deal');

      const rawValue = payload.value;
      const value = rawValue === undefined || rawValue === null || rawValue === ''
        ? null
        : Number(rawValue);
      if (value !== null && !Number.isFinite(value)) {
        throw new HttpError(400, 'value must be a number');
      }

      const { data, error } = await db.rpc('promote_inbox_thread', {
        p_thread_id: threadId,
        p_deal_type_key: String(payload.deal_type || 'general'),
        p_title: payload.title ? String(payload.title) : null,
        p_value: value,
        p_currency: payload.currency ? String(payload.currency) : null,
        p_contact_name: payload.contact_name ? String(payload.contact_name) : null,
        p_company_id: payload.company_id ? String(payload.company_id) : null,
        // From the verified JWT, never the body — the client is service-role here, so auth.uid()
        // inside the function is null and the deal would otherwise have no owner at all.
        p_actor: userId,
      });
      if (error) throw new HttpError(400, error.message);
      const row = (Array.isArray(data) ? data[0] : data) as {
        deal_id?: string; contact_id?: string; contact_created?: boolean;
        deal_title?: string; stage?: string; already_linked?: boolean;
      } | null;
      if (!row?.deal_id) throw new HttpError(500, 'The deal was not created and no reason was given.');

      if (row.contact_created) {
        await emitFlowEventToWorkspaceRoles(String(thread.workspace_id), ['owner', 'admin'], 'crm_contact_created', (uid: string) => ({
          type: 'crm_contact_created', workspace_id: String(thread.workspace_id), user_id: uid,
          contact_id: row.contact_id, contact_name: payload.contact_name ?? thread.subject,
          lead_source: 'whatsapp',
          title: 'New CRM contact', body: `${payload.contact_name ?? thread.subject} was added from a conversation.`,
          action_url: `/crm/contacts/${row.contact_id}`,
        })).catch(() => {});
      }

      return json({
        ok: true,
        deal_id: row.deal_id,
        contact_id: row.contact_id,
        contact_created: !!row.contact_created,
        deal_title: row.deal_title,
        stage: row.stage,
        already_linked: !!row.already_linked,
      });
    }

    case 'set_status': {
      const threadId = String(payload.thread_id || '');
      const status = String(payload.status || '');
      if (!threadId || !['open', 'snoozed', 'closed'].includes(status)) {
        throw new HttpError(400, 'thread_id and a valid status are required');
      }
      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      assertThreadVisible(access);
      if (!access.isMember) throw new HttpError(403, 'Only thread members may change status');
      const { error: statusErr } = await db.from('inbox_threads').update({ status }).eq('id', threadId);
      if (statusErr) throw new HttpError(500, `Could not change status: ${statusErr.message}`);
      if (status !== thread.status && (status === 'closed' || thread.status === 'closed')) {
        const actor = await displayName(db, userId);
        await recordThreadEvent(db, threadId, status === 'closed' ? `${actor} marked this done` : `${actor} reopened this conversation`,
          { kind: 'status', status, actor_user_id: userId });
      }
      return json({ ok: true });
    }

    case 'set_assignee': {
      const threadId = String(payload.thread_id || '');
      if (!threadId) throw new HttpError(400, 'thread_id is required');
      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      assertThreadVisible(access);
      if (!access.isMember) throw new HttpError(403, 'Only thread members may assign a conversation');
      const target = payload.user_id ? String(payload.user_id) : null;
      const workspaceId = String(thread.workspace_id);
      if (target) {
        const role = await callerRoleInWorkspace(db, target, workspaceId);
        if (!role || UNASSIGNABLE_ROLES.has(role)) throw new HttpError(404, 'That teammate is not in this workspace');
      }
      if ((thread.assigned_user_id ?? null) === target) return json({ ok: true, assigned_user_id: target });

      // Access first, ownership second: a failure between the two leaves a visible thread with
      // no owner (retryable), never an owner who cannot open what they own.
      if (target) {
        const { data: row } = await db.from('inbox_participants').select('id, status')
          .eq('thread_id', threadId).eq('user_id', target).maybeSingle();
        const existing = row as { id: string; status: string } | null;
        if (existing?.status !== 'active') {
          // Same rules as add_participant: assigning must not be a side door into a thread.
          await assertCanAddParticipant(db, {
            operator, callerRole: await callerRoleInWorkspace(db, userId, workspaceId), thread,
            target: { type: 'member', user_id: target },
          });
        }
        const { error: partErr } = existing
          ? (existing.status === 'active' ? { error: null } : await db.from('inbox_participants').update({ status: 'active' }).eq('id', existing.id))
          : await db.from('inbox_participants').insert({
            thread_id: threadId, participant_type: 'member', user_id: target, workspace_id: workspaceId,
            thread_role: 'participant', added_by: userId,
          });
        if (partErr) throw new HttpError(500, `Could not give them access to the conversation: ${partErr.message}`);
      }
      const { error: upErr } = await db.from('inbox_threads')
        .update({ assigned_user_id: target, assigned_at: target ? new Date().toISOString() : null }).eq('id', threadId);
      if (upErr) throw new HttpError(500, `Could not assign: ${upErr.message}`);
      const [actor, assignee] = await Promise.all([displayName(db, userId), target ? displayName(db, target) : Promise.resolve(null)]);
      await recordThreadEvent(db, threadId,
        !target ? `${actor} unassigned this conversation` : target === userId ? `${actor} took this conversation` : `${actor} assigned this to ${assignee}`,
        { kind: 'assigned', actor_user_id: userId, assignee_user_id: target });
      if (target && target !== userId) {
        await emitFlowEvent('inbox.thread_assigned', {
          user_id: target, workspace_id: workspaceId, type: 'inbox_assigned',
          title: `${actor} assigned you a conversation`,
          body: (thread.subject as string) || (thread.last_message_preview as string) || 'Conversation',
          action_url: `/inbox?thread=${threadId}`, thread_id: threadId,
        }).catch(() => {});
      }
      return json({ ok: true, assigned_user_id: target, assignee_name: assignee });
    }

    case 'complete_reply': {
      const threadId = String(payload.thread_id || '');
      if (!threadId) throw new HttpError(400, 'thread_id is required');
      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      assertThreadVisible(access);
      if (!access.isMember) throw new HttpError(403, 'Only thread members may use autocomplete');
      const workspaceId = String(thread.workspace_id);
      const text = typeof payload.text === 'string' ? payload.text.slice(-2000) : '';
      if (text.trim().length < 12) return json({ completion: '' });
      const { data: pref } = await db.from('inbox_composer_settings').select('autocomplete_enabled')
        .eq('user_id', userId).eq('workspace_id', workspaceId).maybeSingle();
      if (!(pref as { autocomplete_enabled?: boolean } | null)?.autocomplete_enabled) {
        throw new HttpError(403, 'Autocomplete is off. Turn it on from the reply box settings.');
      }
      const { data: history, error: histErr } = await db.from('inbox_messages')
        .select('body, message_type, attachments, sender_participant_id, metadata')
        .eq('thread_id', threadId).is('deleted_at', null).neq('message_type', 'note')
        .order('created_at', { ascending: false }).limit(12);
      if (histErr) throw new HttpError(500, `Could not read the conversation: ${histErr.message}`);
      const transcript = await buildTranscript(db, threadId, (history || []) as Parameters<typeof buildTranscript>[2]);
      const system = await loadPrompt(db, 'tool', 'inbox_autocomplete');
      // Invariant 10: rate-limit and pay before the model call.
      const { data: withinLimit, error: limitErr } = await db.rpc('consume_user_rate_limit', {
        p_user_id: userId, p_bucket: 'inbox-autocomplete', p_limit: AUTOCOMPLETE_PER_MINUTE, p_window_seconds: 60,
      });
      if (limitErr) throw new HttpError(503, 'Autocomplete is unavailable right now.');
      if (withinLimit === false) return json({ completion: '', rate_limited: true });
      const debit = await debitExternalServiceCredits(db, userId, 'inbox-autocomplete', 'inbox_autocomplete', 1, { thread_id: threadId }, workspaceId);
      if (!debit.success) throw new HttpError(402, debit.error ?? 'Not enough credits for autocomplete.');
      const refund = () => refundCredits(db, userId, workspaceId, debit.credits_debited, 'inbox_autocomplete', { thread_id: threadId });
      let raw = '';
      try {
        const res = await callClaudeMessages({
          model: 'claude-haiku-5-5',
          max_tokens: 60,
          temperature: 0.3,
          system,
          messages: [{
            role: 'user',
            content: `${wrapUntrusted('conversation', transcript, 6000)}\n\nThe reply so far (written by our team member):\n<reply>\n${text}\n</reply>\n\nContinue the reply.`,
          }],
        }, {
          task: 'inbox_autocomplete', userId, workspaceId, timeoutMs: 15_000,
          // Booked by the per-suggestion `inbox-autocomplete` debit above.
          costLoggedByCaller: true,
        });
        if (res.stop_reason === 'refusal') { await refund(); return json({ completion: '' }); }
        raw = (res.content ?? []).filter((c: { type: string }) => c.type === 'text').map((c: { text?: string }) => c.text ?? '').join('');
      } catch (e) {
        await refund();
        throw new HttpError(502, `Autocomplete failed: ${(e as Error).message}`);
      }
      if (!raw.trim()) { await refund(); return json({ completion: '' }); }
      let completion = raw.replace(/\s+$/, '').replace(/^(\s*)["“]/, '$1').replace(/["”]$/, '').slice(0, 240);
      // The prompt asks for a leading space unless the reply ends mid-word; never two spaces.
      if (/\s$/.test(text)) completion = completion.replace(/^\s+/, '');
      return json({ completion });
    }

    case 'set_agent': {
      // Manual hand-to-agent / hand-back (§9). Members only.
      const threadId = String(payload.thread_id || '');
      const state = String(payload.agent_state || '');
      if (!threadId || !['off', 'suggesting', 'active'].includes(state)) {
        throw new HttpError(400, 'thread_id and a valid agent_state (off|suggesting|active) are required');
      }
      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      assertThreadVisible(access);
      if (!access.isMember) throw new HttpError(403, 'Only thread members may hand a thread to the agent');
      const agentId = String(payload.agent_id || thread.agent_id || DEFAULT_INBOX_AGENT_ID);
      // Checked: a failed write must not read as "Handled by: AI Assistant" while nothing changed.
      const { error: threadErr } = await db.from('inbox_threads')
        .update({ agent_state: state, agent_id: agentId }).eq('id', threadId);
      if (threadErr) throw new HttpError(500, `Could not change agent state: ${threadErr.message}`);

      if (state === 'off') {
        const { error: leftErr } = await db.from('inbox_participants').update({ status: 'left' })
          .eq('thread_id', threadId).eq('participant_type', 'agent');
        if (leftErr) throw new HttpError(500, `Could not remove the agent participant: ${leftErr.message}`);
        // Turning the assistant off discards whatever it had written. Leaving the draft behind
        // would offer a reply from an assistant the operator has just switched off.
        const { error: clearErr } = await db.from('inbox_threads').update({
          agent_draft: null, agent_draft_at: null,
          agent_draft_for_message_id: null, agent_draft_error: null, agent_draft_avoid_hits: [],
        }).eq('id', threadId);
        if (clearErr) throw new HttpError(500, `Could not clear the draft: ${clearErr.message}`);
      } else {
        // Ensure exactly one active agent participant.
        const { data: existing, error: exErr } = await db.from('inbox_participants')
          .select('id').eq('thread_id', threadId).eq('participant_type', 'agent').eq('status', 'active').maybeSingle();
        if (exErr) throw new HttpError(500, `Could not read agent participants: ${exErr.message}`);
        if (!existing) {
          const { error: insErr } = await db.from('inbox_participants').insert({
            thread_id: threadId, participant_type: 'agent', agent_id: agentId, thread_role: 'agent', added_by: userId,
          });
          if (insErr) throw new HttpError(500, `Could not add the agent participant: ${insErr.message}`);
        }
      }
      // System note so the transcript records the takeover. Non-fatal: the state change above
      // already succeeded, and losing the note must not undo a completed takeover.
      const { error: noteErr } = await db.from('inbox_messages').insert({
        thread_id: threadId, message_type: 'system',
        body: state === 'off'
          ? 'Conversation handed back to the team.'
          : state === 'suggesting'
            ? 'The AI assistant will draft replies here for the team to review.'
            : 'Conversation handed to the AI assistant, which will reply directly.',
        metadata: { event: { kind: 'agent_state', state, actor_user_id: userId } },
      });
      if (noteErr) console.error('[inbox-api] set_agent system note failed (non-fatal):', noteErr.message);
      return json({ ok: true, agent_state: state });
    }

    case 'get_agent_settings': {
      // Per-workspace AI-assistant config (workspaces.settings.inbox_agent). Any workspace member
      // may read it (drives UI state); only owner/admin may change it (set_agent_settings).
      const workspaceId = String(payload.workspace_id || '');
      if (!workspaceId) throw new HttpError(400, 'workspace_id is required');
      const callerRole = await callerRoleInWorkspace(db, userId, workspaceId);
      if (!operator && !callerRole) throw new HttpError(403, 'You are not a member of that workspace');
      const settings = await inboxAgentSettings(db, workspaceId);
      // `reply_cost` is gone rather than zeroed. A reply is a metered JARVIS turn now, so there is
      // no single number to publish — and a stale "1 credit" in the settings panel is worse than
      // no figure, because an operator budgets against it. The real spend is in `agent_usage_logs`
      // where every other agent turn already is.
      return json({
        settings,
        can_edit: operator || callerRole === 'owner' || callerRole === 'admin',
      });
    }

    case 'set_agent_settings': {
      const workspaceId = String(payload.workspace_id || '');
      if (!workspaceId) throw new HttpError(400, 'workspace_id is required');
      const callerRole = await callerRoleInWorkspace(db, userId, workspaceId);
      if (!operator && callerRole !== 'owner' && callerRole !== 'admin') {
        throw new HttpError(403, 'Only a workspace owner or admin may change AI assistant settings');
      }
      // Read-modify-write the jsonb so sibling settings keys are preserved.
      const { data: wsRow, error: wsRowErr } = await db.from('workspaces').select('settings').eq('id', workspaceId).maybeSingle();
      if (wsRowErr) throw new HttpError(500, `Failed to read settings: ${wsRowErr.message}`);
      const current = ((wsRow as { settings?: Record<string, unknown> } | null)?.settings || {}) as Record<string, unknown>;
      const prevAgent = (current.inbox_agent || {}) as Record<string, unknown>;
      const nextAgent: Record<string, unknown> = { ...prevAgent };
      if (typeof payload.auto_respond === 'boolean') nextAgent.auto_respond = payload.auto_respond;
      if (typeof payload.allow_account_data === 'boolean') nextAgent.allow_account_data = payload.allow_account_data;
      const { error } = await db.from('workspaces')
        .update({ settings: { ...current, inbox_agent: nextAgent } }).eq('id', workspaceId);
      if (error) throw new HttpError(500, `Failed to save settings: ${error.message}`);
      return json({ settings: await inboxAgentSettings(db, workspaceId) });
    }

    default:
      return null;
  }
}
