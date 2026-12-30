import { jsonResponse as json } from '../../_shared/http.ts';
import { HttpError } from '../../_shared/api-logger.ts';
import { sendWhatsAppMessage, zernioApi } from '../../_shared/zernio.ts';
import { WHATSAPP_FORM_SCREEN, whatsAppFormToken } from '../../_shared/whatsappForms.generated.ts';
import { isWorkspaceEntitled } from '../../_shared/entitlement.ts';
import { debitExternalServiceCredits } from '../../_shared/credit-utils.ts';
import { priceWhatsAppMessage } from '../../_shared/whatsapp-rates.ts';
import { isFixtureWorkspace } from '../../_shared/fixture-guard.ts';
import {
  orderedTemplateParams, refundWhatsAppCredits, renderTemplate, resolveSendableTemplate, toE164, whyNotSendable,
} from '../../_shared/whatsapp-templates.ts';
import type { Json } from '../lib/config.ts';
import { BUSINESS_ROLES, callerRoleInWorkspace, resolveThreadAccess, ensureMemberParticipant, getThreadOrThrow } from '../lib/access.ts';
import { getOrCreateShareLink } from '../lib/threads.ts';
import { insertMessageAndNotify } from '../lib/delivery.ts';
import type { InboxCall } from './call.ts';

export async function whatsappActions({ db, userId, action, payload, operator }: InboxCall): Promise<Response | null> {
  switch (action) {
    case 'create_customer_thread': {
      // A member starts a conversation WITH a customer (CRM contact). If the contact has a claimed
      // account they see it in their inbox + get notified; otherwise a /i/:token share link is returned.
      const workspaceId = String(payload.workspace_id || '');
      const contactId = String(payload.contact_id || '');
      if (!workspaceId || !contactId) throw new HttpError(400, 'workspace_id and contact_id are required');
      const callerRole = await callerRoleInWorkspace(db, userId, workspaceId);
      if (!operator && (!callerRole || !BUSINESS_ROLES.has(callerRole))) {
        throw new HttpError(403, 'Only a business member may start a customer conversation');
      }
      const { data: contact } = await db
        .from('crm_contacts')
        .select('id, name, first_name, last_name, user_id, workspace_id')
        .eq('id', contactId)
        .maybeSingle();
      const c = contact as {
        id?: string; name?: string; first_name?: string; last_name?: string; user_id?: string; workspace_id?: string;
      } | null;
      if (!c || c.workspace_id !== workspaceId) throw new HttpError(404, 'Contact not found in this workspace');

      const subject = payload.subject != null && String(payload.subject).trim()
        ? String(payload.subject).trim()
        : (c.name || [c.first_name, c.last_name].filter(Boolean).join(' ') || 'Customer conversation');

      const { data: thread, error } = await db.from('inbox_threads').insert({
        workspace_id: workspaceId, thread_type: 'customer', channel: 'internal',
        subject, created_by: userId, metadata: {},
      }).select('*').single();
      if (error) throw new HttpError(500, `Failed to create conversation: ${error.message}`);
      const threadId = (thread as { id: string }).id;

      // Creator (member owner) + the customer participant (user_id set when the contact has an
      // account so insertMessageAndNotify can fan a bell/email out to them).
      const { data: creatorP } = await db.from('inbox_participants').insert({
        thread_id: threadId, participant_type: 'member', user_id: userId,
        workspace_id: workspaceId, thread_role: 'owner', added_by: userId,
      }).select('id').single();
      await db.from('inbox_participants').insert({
        thread_id: threadId, participant_type: 'customer',
        contact_id: contactId, user_id: c.user_id ?? null,
        thread_role: 'participant', added_by: userId,
      });

      const firstMsg = payload.message != null ? String(payload.message).trim() : '';
      if (firstMsg) {
        await insertMessageAndNotify(db, {
          thread: thread as Record<string, unknown>,
          senderParticipantId: (creatorP as { id?: string } | null)?.id ?? null,
          body: firstMsg, attachments: [], messageType: 'text',
          senderUserId: userId, senderLabel: 'You',
        });
      }

      const share_url = c.user_id ? null : await getOrCreateShareLink(db, threadId, contactId);
      return json({ thread_id: threadId, share_url, has_account: !!c.user_id });
    }

    case 'list_whatsapp_templates': {
      const thread = await getThreadOrThrow(db, String(payload.thread_id || ''));
      const access = await resolveThreadAccess(db, userId, thread, operator);
      if (!access.isMember) throw new HttpError(404, 'Conversation not found');
      const { data, error } = await db.from('messaging_templates')
        .select('id, name, content, variables, category, whatsapp_language_code')
        .eq('workspace_id', String(thread.workspace_id)).eq('channel_type', 'whatsapp')
        .eq('approval_status', 'approved').neq('is_active', false)
        .not('whatsapp_template_name', 'is', null)
        .order('name', { ascending: true });
      if (error) throw new HttpError(500, `Could not load templates: ${error.message}`);
      return json({ templates: data ?? [] });
    }

    case 'list_whatsapp_forms': {
      const thread = await getThreadOrThrow(db, String(payload.thread_id || ''));
      const access = await resolveThreadAccess(db, userId, thread, operator);
      if (!access.isMember) throw new HttpError(404, 'Conversation not found');
      const accountId = String(((thread.metadata || {}) as Record<string, unknown>).zernio_account_id || '');
      const { data, error } = await db.from('whatsapp_forms')
        .select('id, name, purpose, intro, cta, fields')
        .eq('workspace_id', String(thread.workspace_id)).eq('status', 'published').eq('zernio_account_id', accountId)
        .order('name', { ascending: true });
      if (error) throw new HttpError(500, `Could not load forms: ${error.message}`);
      return json({ forms: data ?? [] });
    }

    case 'send_whatsapp_form': {
      const thread = await getThreadOrThrow(db, String(payload.thread_id || ''));
      const access = await resolveThreadAccess(db, userId, thread, operator);
      if (!access.isMember) throw new HttpError(404, 'Conversation not found');
      if (thread.channel !== 'whatsapp') throw new HttpError(400, 'Forms are for WhatsApp conversations');
      const workspaceId = String(thread.workspace_id);
      const meta = (thread.metadata || {}) as Record<string, unknown>;
      const accountId = String(meta.zernio_account_id || '');
      const to = toE164(String(meta.contact_phone || ''));
      if (!accountId || !to) throw new HttpError(409, 'This conversation has no WhatsApp number to send to.');
      if (!(await isWorkspaceEntitled(db, workspaceId, 'messaging'))) {
        throw new HttpError(402, 'WhatsApp forms need the Messaging module.');
      }
      const { data: form } = await db.from('whatsapp_forms')
        .select('id, name, intro, cta, status, zernio_flow_id, zernio_account_id')
        .eq('id', String(payload.form_id || '')).eq('workspace_id', workspaceId).maybeSingle();
      if (!form) throw new HttpError(404, 'Form not found');
      if (form.status !== 'published') throw new HttpError(409, 'Publish this form before sending it.');
      if (form.zernio_account_id !== accountId) throw new HttpError(409, 'This form belongs to another WhatsApp number.');
      const refusal = await whyNotSendable(db, { workspaceId, to, isTemplate: false });
      if (refusal) throw new HttpError(409, refusal);

      const formToken = typeof payload.client_token === 'string' && /^[0-9a-f-]{36}$/i.test(payload.client_token)
        ? payload.client_token : null;
      if (formToken) {
        const { data: prior, error: priorErr } = await db.from('inbox_messages').select('*')
          .eq('thread_id', String(thread.id)).eq('metadata->>client_token', formToken)
          .is('deleted_at', null).limit(1).maybeSingle();
        if (priorErr) throw new HttpError(500, `Could not check for an earlier send: ${priorErr.message}`);
        if (prior) {
          if (((prior as { metadata?: Json }).metadata ?? {}).delivery_status === 'sent') return json({ message: prior, resumed: true });
          throw new HttpError(409, 'This form is already being sent. Refresh the conversation before sending it again.');
        }
      }

      const body = String(payload.body ?? '').trim().slice(0, 1024) || form.intro || `Please fill in: ${form.name}`;
      let senderParticipantId = access.participant?.id ?? null;
      if (!senderParticipantId) senderParticipantId = await ensureMemberParticipant(db, thread, userId);
      const formMeta = {
        channel: 'whatsapp', direction: 'outgoing',
        whatsapp_form: { form_id: form.id, name: form.name },
        ...(formToken ? { client_token: formToken } : {}),
      };
      const { data: pending, error: pendingErr } = await db.from('inbox_messages').insert({
        thread_id: thread.id, sender_participant_id: senderParticipantId, body: `${body}\n\n[${form.cta}] · ${form.name}`,
        attachments: [], message_type: 'text',
        metadata: { ...formMeta, delivery_status: 'sending' },
      }).select('id').single();
      if (pendingErr) {
        if (pendingErr.code === '23505') throw new HttpError(409, 'This form is already being sent.');
        throw new HttpError(500, `Form NOT sent: the message could not be stored (${pendingErr.message})`);
      }
      const pendingId = (pending as { id: string }).id;

      const fixture = await isFixtureWorkspace(db, workspaceId);
      let wamid: string | null = null;
      if (!fixture) {
        try {
          const res = await zernioApi('POST', '/whatsapp/flows/send', {
            accountId, to, flow_id: form.zernio_flow_id, flow_cta: form.cta, body,
            flow_token: whatsAppFormToken(String(form.zernio_flow_id), String(form.id)),
            flow_action: 'navigate', flow_action_payload: { screen: WHATSAPP_FORM_SCREEN },
          });
          wamid = res?.messageId ?? null;
        } catch (e) {
          const { error: dropErr } = await db.from('inbox_messages').delete().eq('id', pendingId);
          if (dropErr) console.error('[inbox-api] unsent form row could not be removed', pendingId, dropErr.message);
          throw new HttpError(502, `Form NOT sent: ${e instanceof Error ? e.message : String(e)}`);
        }
      }

      const { data: msg, error: msgErr } = await db.from('inbox_messages').update({
        metadata: { ...formMeta, wamid, delivery_status: 'sent' },
      }).eq('id', pendingId).select('*').single();
      if (msgErr) console.error('[inbox-api] form sent but its message row FAILED', thread.id, msgErr);
      const { error: threadErr } = await db.from('inbox_threads')
        .update({ last_message_at: new Date().toISOString(), last_message_preview: `${form.name} (form)` })
        .eq('id', thread.id);
      if (threadErr) console.error('[inbox-api] form sent but the thread preview FAILED', thread.id, threadErr);
      return json({ message: msg ?? null });
    }

    case 'send_whatsapp_template': {
      const thread = await getThreadOrThrow(db, String(payload.thread_id || ''));
      const access = await resolveThreadAccess(db, userId, thread, operator);
      if (!access.isMember) throw new HttpError(404, 'Conversation not found');
      if (thread.channel !== 'whatsapp') throw new HttpError(400, 'Templates are for WhatsApp conversations');
      const workspaceId = String(thread.workspace_id);
      const meta = (thread.metadata || {}) as Record<string, unknown>;
      const accountId = String(meta.zernio_account_id || '');
      const to = toE164(String(meta.contact_phone || ''));
      if (!accountId || !to) throw new HttpError(409, 'This conversation has no WhatsApp number to send to.');
      if (!(await isWorkspaceEntitled(db, workspaceId, 'messaging'))) {
        throw new HttpError(402, 'WhatsApp templates need the Messaging module.');
      }
      const resolved = await resolveSendableTemplate(db, workspaceId, String(payload.template_id || ''));
      if ('error' in resolved) throw new HttpError(404, resolved.error);
      const template = resolved.template;
      const variables: Record<string, string> = {};
      const rawVars = (payload.variables ?? {}) as Record<string, unknown>;
      for (const name of (Array.isArray(template.variables) ? template.variables : []) as string[]) {
        const v = String(rawVars[name] ?? '').trim();
        if (!v) throw new HttpError(400, `Fill in "${name}" before sending`);
        variables[name] = v.slice(0, 1000);
      }
      const refusal = await whyNotSendable(db, { workspaceId, to, isTemplate: true });
      if (refusal) throw new HttpError(409, refusal);

      const clientToken = typeof payload.client_token === 'string' && /^[0-9a-f-]{36}$/i.test(payload.client_token)
        ? payload.client_token : null;
      if (clientToken) {
        const { data: prior, error: priorErr } = await db.from('inbox_messages').select('*')
          .eq('thread_id', String(thread.id)).eq('metadata->>client_token', clientToken)
          .is('deleted_at', null).limit(1).maybeSingle();
        if (priorErr) throw new HttpError(500, `Could not check for an earlier send: ${priorErr.message}`);
        if (prior) {
          const priorStatus = ((prior as { metadata?: Json }).metadata ?? {}).delivery_status;
          if (priorStatus === 'sent') return json({ message: prior, resumed: true });
          throw new HttpError(409, 'This template is already being sent. Refresh the conversation before sending it again.');
        }
      }

      const priced = await priceWhatsAppMessage(db, { to, isTemplate: true, category: template.category ?? null });
      const debit = await debitExternalServiceCredits(
        db, userId, priced.serviceKey, 'messaging_whatsapp', 1,
        { to, template_id: template.id, thread_id: thread.id, rate_country: priced.country, rate_category: priced.category },
        workspaceId, {}, priced.costPerUnit,
      );
      if (!debit.success) throw new HttpError(402, debit.error || 'Insufficient credits');

      const body = renderTemplate(template.content, variables);
      let senderParticipantId = access.participant?.id ?? null;
      if (!senderParticipantId) senderParticipantId = await ensureMemberParticipant(db, thread, userId);
      const templateMeta = {
        channel: 'whatsapp', direction: 'outgoing',
        template: { id: template.id, name: template.name },
        ...(clientToken ? { client_token: clientToken } : {}),
      };
      const { data: pending, error: pendingErr } = await db.from('inbox_messages').insert({
        thread_id: thread.id, sender_participant_id: senderParticipantId, body, attachments: [], message_type: 'text',
        metadata: { ...templateMeta, delivery_status: 'sending' },
      }).select('id').single();
      if (pendingErr) {
        await refundWhatsAppCredits(db, userId, debit.credits_debited ?? 0, to);
        if (pendingErr.code === '23505') throw new HttpError(409, 'This template is already being sent.');
        throw new HttpError(500, `Template NOT sent: the message could not be stored (${pendingErr.message})`);
      }
      const pendingId = (pending as { id: string }).id;
      const fixture = await isFixtureWorkspace(db, workspaceId);
      const sent = fixture
        ? { success: true, messageId: undefined as string | undefined, error: undefined as string | undefined }
        : await sendWhatsAppMessage({
          accountId, to, message: body,
          templateName: template.whatsapp_template_name,
          templateLanguage: template.whatsapp_language_code || undefined,
          templateParams: orderedTemplateParams(template, variables),
        }).catch((e: unknown) => ({ success: false, messageId: undefined, error: e instanceof Error ? e.message : String(e) }));
      if (!sent.success) {
        await refundWhatsAppCredits(db, userId, debit.credits_debited ?? 0, to);
        const { error: dropErr } = await db.from('inbox_messages').delete().eq('id', pendingId);
        if (dropErr) console.error('[inbox-api] unsent template row could not be removed', pendingId, dropErr.message);
        throw new HttpError(502, `Template NOT sent: ${sent.error ?? 'WhatsApp refused it'}`);
      }

      const { data: msg, error: msgErr } = await db.from('inbox_messages').update({
        metadata: { ...templateMeta, wamid: sent.messageId ?? null, delivery_status: 'sent' },
      }).eq('id', pendingId).select('*').single();
      if (msgErr) console.error('[inbox-api] template sent but its message row FAILED', thread.id, msgErr);
      const { error: threadErr } = await db.from('inbox_threads')
        .update({ last_message_at: new Date().toISOString(), last_message_preview: body.replace(/\s+/g, ' ').slice(0, 140) })
        .eq('id', thread.id);
      if (threadErr) console.error('[inbox-api] template sent but the thread preview FAILED', thread.id, threadErr);
      return json({ message: msg ?? null });
    }

    default:
      return null;
  }
}
