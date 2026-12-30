import { jsonResponse as json } from '../../_shared/http.ts';
import { HttpError } from '../../_shared/api-logger.ts';
import { resolveSendableTemplate } from '../../_shared/whatsapp-templates.ts';
import { parseOutreachSteps } from '../../_shared/outreach-steps.ts';
import type { Json } from '../lib/config.ts';
import { callerRoleInWorkspace, resolveThreadAccess, assertThreadVisible, whatsappWindow, getThreadOrThrow } from '../lib/access.ts';
import type { InboxCall } from './call.ts';

export async function lifecycleActions({ db, userId, action, payload, operator }: InboxCall): Promise<Response | null> {
  switch (action) {
    case 'archive_thread': {
      // Soft-delete: moves the thread into the 30-day Archived view (purge cron deletes after).
      const threadId = String(payload.thread_id || '');
      if (!threadId) throw new HttpError(400, 'thread_id is required');
      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      assertThreadVisible(access);
      if (!access.isMember) throw new HttpError(403, 'Only thread members may archive conversations');
      await db.from('inbox_threads')
        .update({ archived_at: new Date().toISOString(), status: 'closed' }).eq('id', threadId);
      return json({ ok: true });
    }

    case 'restore_thread': {
      const threadId = String(payload.thread_id || '');
      if (!threadId) throw new HttpError(400, 'thread_id is required');
      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      assertThreadVisible(access);
      if (!access.isMember) throw new HttpError(403, 'Only thread members may restore conversations');
      await db.from('inbox_threads')
        .update({ archived_at: null, status: 'open' }).eq('id', threadId);
      return json({ ok: true });
    }

    case 'outreach_schedule': {
      const threadId = String(payload.thread_id || '');
      if (!threadId) throw new HttpError(400, 'thread_id is required');
      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      if (!access.isMember) throw new HttpError(404, 'Conversation not found');
      if (thread.archived_at) throw new HttpError(409, 'Restore the conversation before scheduling a follow-up');
      const steps = parseOutreachSteps(payload);
      const tpl = payload.wa_template as Json | undefined;
      let waTemplate: { template_id: string; variables: Record<string, string> } | null = null;
      if (tpl && thread.channel === 'whatsapp') {
        const resolved = await resolveSendableTemplate(db, String(thread.workspace_id), String(tpl.template_id || ''));
        if ('error' in resolved) throw new HttpError(404, resolved.error);
        const variables: Record<string, string> = {};
        const rawVars = (tpl.variables ?? {}) as Record<string, unknown>;
        for (const name of (Array.isArray(resolved.template.variables) ? resolved.template.variables : []) as string[]) {
          const v = String(rawVars[name] ?? '').trim();
          if (!v) throw new HttpError(400, `Fill in "${name}" for the template`);
          variables[name] = v.slice(0, 1000);
        }
        waTemplate = { template_id: resolved.template.id, variables };
      }
      const sequenceId = crypto.randomUUID();
      const rows = steps.map((st, i) => ({
        user_id: userId, workspace_id: String(thread.workspace_id), kind: 'inbox', inbox_thread_id: threadId,
        if_no_reply: true, sequence_id: sequenceId, step: i + 1,
        payload: { body: st.body, attachments: [], include_signature: true, ...(waTemplate ? { wa_template: waTemplate } : {}) },
        send_at: st.sendAt,
        summary: st.body.replace(/\s+/g, ' ').slice(0, 200),
        recipients: String(thread.subject ?? '').slice(0, 300),
      }));
      const { data, error } = await db.from('mail_scheduled_sends').insert(rows).select('id, send_at, step');
      if (error) throw new HttpError(500, `Could not schedule the follow-up: ${error.message}`);
      let warning: string | null = null;
      if (thread.channel === 'whatsapp' && !waTemplate) {
        const w = await whatsappWindow(db, threadId, thread);
        const closesAt = w.expires_at ? Date.parse(w.expires_at) : 0;
        if (steps.some((st) => Date.parse(st.sendAt) > closesAt)) {
          warning = 'WhatsApp\'s 24-hour window will be closed by then, so a typed message cannot go out. Pick an approved template to send instead, or you will just be reminded.';
        }
      }
      return json({ ok: true, outreach: data, sequence_id: sequenceId, warning });
    }

    case 'outreach_cancel': {
      const UUID = /^[0-9a-f-]{36}$/i;
      const id = String(payload.id || '');
      const sequenceId = String(payload.sequence_id || '');
      if (!UUID.test(id) && !UUID.test(sequenceId)) throw new HttpError(400, 'id or sequence_id is required');
      let find = db.from('mail_scheduled_sends').select('id, inbox_thread_id').eq('kind', 'inbox').eq('if_no_reply', true).eq('status', 'pending');
      find = UUID.test(sequenceId) ? find.eq('sequence_id', sequenceId) : find.eq('id', id);
      const { data: targets, error: fErr } = await find;
      if (fErr) throw new HttpError(500, fErr.message);
      const rowsFound = (targets ?? []) as Array<{ id: string; inbox_thread_id: string }>;
      if (!rowsFound.length) throw new HttpError(409, 'It is already being sent, or was already cancelled.');
      const thread = await getThreadOrThrow(db, rowsFound[0].inbox_thread_id);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      if (!access.isMember) throw new HttpError(404, 'Conversation not found');
      const { data: done, error } = await db.from('mail_scheduled_sends')
        .update({ status: 'cancelled', cancel_reason: 'user', error: 'Cancelled before it was sent.' })
        .in('id', rowsFound.map((r) => r.id)).eq('inbox_thread_id', thread.id).eq('status', 'pending').select('id');
      if (error) throw new HttpError(500, `Could not cancel: ${error.message}`);
      return json({ ok: true, cancelled: done?.length ?? 0 });
    }

    case 'delete_thread_forever': {
      const threadId = String(payload.thread_id || '');
      if (!threadId) throw new HttpError(400, 'thread_id is required');
      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      assertThreadVisible(access);
      const role = thread.workspace_id ? await callerRoleInWorkspace(db, userId, String(thread.workspace_id)) : null;
      if (role !== 'owner' && role !== 'admin') throw new HttpError(403, 'Only an owner or admin of this workspace can delete a conversation permanently');
      if (!thread.archived_at) throw new HttpError(409, 'Delete it first; a conversation is removed permanently only from Archived');
      const { data: gone, error } = await db.from('inbox_threads').delete().eq('id', threadId).not('archived_at', 'is', null).select('id');
      if (error) throw new HttpError(500, `Could not delete the conversation: ${error.message}`);
      if (!gone?.length) throw new HttpError(409, 'The conversation was restored or already deleted');
      return json({ ok: true });
    }

    default:
      return null;
  }
}
