import { jsonResponse as json } from '../../_shared/http.ts';
import { HttpError } from '../../_shared/api-logger.ts';
import { addCalendarDays } from '../../_shared/calendar.ts';
import { emitFlowEvent } from '../../_shared/flow-events.ts';
import type { Attachment } from '../lib/config.ts';
import {
  BUSINESS_ROLES, callerRoleInWorkspace, resolveThreadAccess, assertThreadVisible, ensureMemberParticipant,
  whatsappWindow, getThreadOrThrow,
} from '../lib/access.ts';
import { labelRulePatch } from '../lib/autoLabel.ts';
import { INBOX_CHANNELS, parseThreadCursor } from '../lib/threads.ts';
import { insertMessageAndNotify } from '../lib/delivery.ts';
import type { InboxCall } from './call.ts';

export async function organisingActions({ db, userId, action, payload, operator }: InboxCall): Promise<Response | null> {
  switch (action) {
    case 'pin_message': {
      const threadId = String(payload.thread_id || '');
      const messageId = String(payload.message_id || '');
      if (!threadId || !messageId) throw new HttpError(400, 'thread_id and message_id are required');
      const pinned = payload.pinned !== false;

      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      assertThreadVisible(access);
      if (!access.isMember) throw new HttpError(403, 'Only members may pin a message');

      const { data: target } = await db.from('inbox_messages')
        .select('id').eq('id', messageId).eq('thread_id', threadId).is('deleted_at', null).maybeSingle();
      if (!target) throw new HttpError(404, 'Message not found');

      const { error } = await db.rpc('inbox_message_merge_metadata', {
        p_message_id: messageId,
        p_patch: pinned
          ? { pinned_at: new Date().toISOString(), pinned_by: userId }
          : { pinned_at: null, pinned_by: null },
      });
      if (error) throw new HttpError(500, `Could not pin the message: ${error.message}`);
      return json({ ok: true, pinned });
    }

    /*
     * star_message — MY bookmark on a message. See `pin_message` for why it is a separate table.
     *
     * Read access is enough: a customer on a shared thread may star their own conversation's
     * messages, and a star is visible to nobody else, so there is nothing for a narrower gate to
     * protect. The row is keyed on the verified JWT's user id, never on a body-supplied one.
     */
    case 'star_message': {
      const threadId = String(payload.thread_id || '');
      const messageId = String(payload.message_id || '');
      if (!threadId || !messageId) throw new HttpError(400, 'thread_id and message_id are required');
      const starred = payload.starred !== false;

      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      assertThreadVisible(access);

      const { data: target } = await db.from('inbox_messages')
        .select('id').eq('id', messageId).eq('thread_id', threadId).maybeSingle();
      if (!target) throw new HttpError(404, 'Message not found');

      if (starred) {
        const { error } = await db.from('inbox_message_stars')
          .upsert({ message_id: messageId, user_id: userId }, { onConflict: 'message_id,user_id' });
        if (error) throw new HttpError(500, `Could not star the message: ${error.message}`);
      } else {
        const { error } = await db.from('inbox_message_stars')
          .delete().eq('message_id', messageId).eq('user_id', userId);
        if (error) throw new HttpError(500, `Could not unstar the message: ${error.message}`);
      }
      return json({ ok: true, starred });
    }

    /* forward_message — send what somebody said into another conversation. */
    case 'forward_message': {
      const fromThreadId = String(payload.thread_id || '');
      const messageId = String(payload.message_id || '');
      const toThreadId = String(payload.to_thread_id || '');
      if (!fromThreadId || !messageId || !toThreadId) {
        throw new HttpError(400, 'thread_id, message_id and to_thread_id are required');
      }
      if (fromThreadId === toThreadId) throw new HttpError(400, 'That message is already in this conversation');

      const fromThread = await getThreadOrThrow(db, fromThreadId);
      const fromAccess = await resolveThreadAccess(db, userId, fromThread, operator);
      assertThreadVisible(fromAccess);
      if (!fromAccess.isMember) throw new HttpError(403, 'Only members may forward a message');

      const toThread = await getThreadOrThrow(db, toThreadId);
      const toAccess = await resolveThreadAccess(db, userId, toThread, operator);
      assertThreadVisible(toAccess);
      if (!toAccess.isMember) throw new HttpError(403, 'You are not a member of that conversation');

      const { data: source } = await db.from('inbox_messages')
        .select('id, body, attachments, message_type')
        .eq('id', messageId).eq('thread_id', fromThreadId).is('deleted_at', null).maybeSingle();
      if (!source) throw new HttpError(404, 'Message not found');
      const src = source as { body: string | null; attachments: Attachment[] | null; message_type: string };
      if (!src.body && !(src.attachments || []).length) {
        throw new HttpError(400, 'There is nothing in that message to forward');
      }

      // The 24h window applies to a forward exactly as it applies to anything else we send — it
      // is an outbound freeform WhatsApp message however it happened to be composed.
      if (toThread.channel === 'whatsapp') {
        const w = await whatsappWindow(db, toThreadId, toThread);
        if (!w.open) {
          throw new HttpError(409, 'WhatsApp 24h service window is closed on that conversation — an approved template is required.');
        }
      }

      let senderParticipantId = toAccess.participant?.id ?? null;
      if (!senderParticipantId) senderParticipantId = await ensureMemberParticipant(db, toThread, userId);

      const msg = await insertMessageAndNotify(db, {
        thread: toThread,
        senderParticipantId,
        body: src.body,
        // The SAME files, not copies: an attachment row points at a stored object or an external
        // URL, and duplicating the bytes to forward a photo would double the bucket for nothing.
        attachments: (src.attachments || []) as Attachment[],
        // A private note forwarded into another conversation stops being private, so it goes as
        // an ordinary message and the operator sees it as one.
        messageType: 'text',
        senderUserId: userId,
        senderLabel: 'Forwarded message',
      });

      // Marked as forwarded so the transcript can say so. WhatsApp shows the reader that tag for
      // the same reason: words written elsewhere, to someone else, should not read as the
      // sender's own.
      await db.rpc('inbox_message_merge_metadata', {
        p_message_id: String((msg as { id: string }).id),
        p_patch: { forwarded_from: { thread_id: fromThreadId, message_id: messageId } },
      });
      return json({ message: msg });
    }

    /* delete_message — take a message out of THIS inbox. */
    case 'delete_message': {
      const threadId = String(payload.thread_id || '');
      const messageId = String(payload.message_id || '');
      if (!threadId || !messageId) throw new HttpError(400, 'thread_id and message_id are required');

      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      assertThreadVisible(access);
      if (!access.isMember) throw new HttpError(403, 'Only members may remove a message');

      const { data: target } = await db.from('inbox_messages')
        .select('id, sender_participant_id, deleted_at')
        .eq('id', messageId).eq('thread_id', threadId).maybeSingle();
      if (!target) throw new HttpError(404, 'Message not found');
      const tgt = target as { sender_participant_id: string | null; deleted_at: string | null };
      if (tgt.deleted_at) return json({ ok: true, already: true });

      // Your own message, or an owner/admin tidying the shared inbox. A member cannot remove a
      // colleague's note or a customer's words on somebody else's behalf.
      const mine = !!access.participant && tgt.sender_participant_id === access.participant.id;
      if (!mine && !operator) {
        const role = await callerRoleInWorkspace(db, userId, String(thread.workspace_id));
        if (role !== 'owner' && role !== 'admin') {
          throw new HttpError(403, 'Only the sender, or a workspace owner or admin, may remove a message');
        }
      }

      const { error } = await db.from('inbox_messages')
        .update({ deleted_at: new Date().toISOString() }).eq('id', messageId);
      if (error) throw new HttpError(500, `Could not remove the message: ${error.message}`);
      return json({ ok: true });
    }

    /*
     * set_follow_up — "bring this back on Thursday", and optionally "chase them if they have not
     * replied by then".
     */
    case 'set_follow_up': {
      const threadId = String(payload.thread_id || '');
      if (!threadId) throw new HttpError(400, 'thread_id is required');

      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      assertThreadVisible(access);
      if (!access.isMember) throw new HttpError(403, 'Only members may set a follow-up');

      // Either an explicit moment or a number of days. `days` is the form the operator actually
      // thinks in ("chase them in 3 days") and is resolved here rather than in the browser, so a
      // client with a wrong clock cannot schedule a chase into the past.
      let at: Date;
      if (payload.at) {
        at = new Date(String(payload.at));
        if (Number.isNaN(at.getTime())) throw new HttpError(400, 'at is not a valid date');
      } else if (payload.days != null) {
        const days = Number(payload.days);
        if (!Number.isFinite(days) || days <= 0 || days > 365) {
          throw new HttpError(400, 'days must be between 1 and 365');
        }
        // A calendar-day step, not `days * 86_400_000`: a DST day is 23 or 25 hours, so the
        // millisecond form lands "same time in 3 days" an hour off across the change. Stepped in
        // the operator's timezone (Europe/Athens for every workspace today — there is no
        // per-workspace business timezone yet, and a UTC step would be the same defect renamed).
        at = addCalendarDays(new Date(), Math.round(days), 'Europe/Athens');
      } else {
        throw new HttpError(400, 'at or days is required');
      }
      if (at.getTime() < Date.now() - 60_000) {
        throw new HttpError(400, 'That follow-up time has already passed');
      }

      const message = typeof payload.message === 'string' && payload.message.trim()
        ? payload.message.trim().slice(0, 4000)
        : null;
      const note = typeof payload.note === 'string' && payload.note.trim()
        ? payload.note.trim().slice(0, 500)
        : null;

      const { error } = await db.from('inbox_threads').update({
        follow_up_at: at.toISOString(),
        follow_up_note: note,
        follow_up_message: message,
        follow_up_set_by: userId,
        // Re-arming clears the previous outcome: a new follow-up has not fired and has not failed.
        follow_up_fired_at: null,
        follow_up_error: null,
        status: 'snoozed',
      }).eq('id', threadId);
      if (error) throw new HttpError(500, `Could not set the follow-up: ${error.message}`);

      /*
       * WhatsApp will refuse an automatic send outside Meta's 24-hour service window, and a
       * follow-up is almost always days away — so for most WhatsApp threads the chase CANNOT go
       * out and the reminder is what actually happens.
       *
       * Returned as a warning at the moment of scheduling, not discovered three days later. The
       * alternative is the operator believing a message went out that never did, which is the
       * same shape as a sent bubble for a message Meta refused.
       */
      let warning: string | null = null;
      if (message && thread.channel === 'whatsapp') {
        const w = await whatsappWindow(db, threadId, thread);
        const windowEndsMs = w.expires_at ? new Date(w.expires_at).getTime() : 0;
        if (!w.open || at.getTime() > windowEndsMs) {
          warning = 'WhatsApp only accepts a freeform message inside the 24-hour service window, '
            + 'which will have closed by then. You will be reminded, and the message will not be '
            + 'sent unless the customer writes again first.';
        }
      }
      return json({ ok: true, follow_up_at: at.toISOString(), warning });
    }

    /* clear_follow_up — call it off. The thread goes back to Open, since Follow-up with no date
     * is the state this whole change exists to remove. */
    case 'clear_follow_up': {
      const threadId = String(payload.thread_id || '');
      if (!threadId) throw new HttpError(400, 'thread_id is required');
      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      assertThreadVisible(access);
      if (!access.isMember) throw new HttpError(403, 'Only members may clear a follow-up');

      const { error } = await db.from('inbox_threads').update({
        follow_up_at: null,
        follow_up_note: null,
        follow_up_message: null,
        follow_up_set_by: null,
        follow_up_fired_at: null,
        follow_up_error: null,
        ...(thread.status === 'snoozed' ? { status: 'open' } : {}),
      }).eq('id', threadId);
      if (error) throw new HttpError(500, `Could not clear the follow-up: ${error.message}`);
      return json({ ok: true });
    }

    case 'search_messages': {
      const workspaceId = String(payload.workspace_id || '');
      if (!workspaceId) throw new HttpError(400, 'workspace_id is required');
      const role = await callerRoleInWorkspace(db, userId, workspaceId);
      if (!operator && !role) throw new HttpError(403, 'You are not a member of that workspace');
      const strings = (v: unknown) => (Array.isArray(v) ? v.map(String).filter(Boolean) : []);
      const when = (v: unknown) => {
        if (typeof v !== 'string' || !v) return null;
        const d = new Date(v);
        return Number.isNaN(d.getTime()) ? null : d.toISOString();
      };
      const cursor = parseThreadCursor(payload.before);
      const q = typeof payload.q === 'string' ? payload.q.trim().slice(0, 100) : '';
      const direction = payload.direction === 'in' || payload.direction === 'out' ? payload.direction : null;
      const limit = Math.min(Math.max(Number(payload.limit) || 50, 1), 200);
      const { data, error } = await db.rpc('inbox_search_messages', {
        p_workspace_id: workspaceId,
        p_user_id: userId,
        p_business: operator || (!!role && BUSINESS_ROLES.has(role)),
        p_q: q || null,
        p_channels: strings(payload.channels).filter((c) => INBOX_CHANNELS.has(c)),
        p_direction: direction,
        p_from: when(payload.from),
        p_to: when(payload.to),
        p_label_ids: strings(payload.label_ids),
        p_has_attachments: payload.has_attachments === true,
        p_before_at: cursor?.at ?? null,
        p_before_id: cursor?.id ?? null,
        p_limit: limit + 1,
      });
      if (error) throw new HttpError(500, `Search failed: ${error.message}`);
      const rows = (data || []) as Array<{ message_id: string; created_at: string }>;
      const page = rows.slice(0, limit);
      const last = page[page.length - 1];
      return json({
        messages: page,
        next_cursor: rows.length > limit && last ? `${last.created_at}|${last.message_id}` : null,
      });
    }

    case 'label_counts': {
      const workspaceId = String(payload.workspace_id || '');
      if (!workspaceId) throw new HttpError(400, 'workspace_id is required');
      const role = await callerRoleInWorkspace(db, userId, workspaceId);
      if (!operator && !role) throw new HttpError(403, 'You are not a member of that workspace');
      const { data, error } = await db.rpc('inbox_label_counts', {
        p_workspace_id: workspaceId, p_user_id: userId, p_business: operator || (!!role && BUSINESS_ROLES.has(role)),
      });
      if (error) throw new HttpError(500, `Could not count labels: ${error.message}`);
      const counts: Record<string, number> = {};
      for (const r of (data || []) as Array<{ label_id: string; open_count: number }>) counts[r.label_id] = r.open_count;
      return json({ counts });
    }

    case 'list_labels': {
      const workspaceId = String(payload.workspace_id || '');
      if (!workspaceId) throw new HttpError(400, 'workspace_id is required');
      const callerRole = await callerRoleInWorkspace(db, userId, workspaceId);
      if (!operator && !callerRole) throw new HttpError(403, 'You are not a member of that workspace');
      const { data: labels } = await db.from('inbox_labels')
        .select('id, name, color, created_at, auto_keywords, auto_channels, ai_instruction')
        .eq('workspace_id', workspaceId)
        .order('name', { ascending: true });
      return json({ labels: labels || [] });
    }

    case 'create_label': {
      const workspaceId = String(payload.workspace_id || '');
      const name = String(payload.name || '').trim();
      const color = String(payload.color || 'slate');
      if (!workspaceId || !name) throw new HttpError(400, 'workspace_id and name are required');
      const callerRole = await callerRoleInWorkspace(db, userId, workspaceId);
      if (!operator && callerRole !== 'owner' && callerRole !== 'admin') {
        throw new HttpError(403, 'Only a workspace owner or admin may manage labels');
      }
      const { data: label, error } = await db.from('inbox_labels')
        .insert({ workspace_id: workspaceId, name, color, created_by: userId, ...labelRulePatch(payload) })
        .select('id, name, color, created_at, auto_keywords, auto_channels, ai_instruction').single();
      if (error) {
        if ((error as { code?: string }).code === '23505') throw new HttpError(409, 'A label with that name already exists');
        throw new HttpError(500, error.message);
      }
      return json({ label });
    }

    case 'update_label': {
      const labelId = String(payload.label_id || '');
      if (!labelId) throw new HttpError(400, 'label_id is required');
      const { data: existing } = await db.from('inbox_labels').select('workspace_id').eq('id', labelId).maybeSingle();
      const wsId = (existing as { workspace_id?: string } | null)?.workspace_id;
      if (!wsId) throw new HttpError(404, 'Label not found');
      const callerRole = await callerRoleInWorkspace(db, userId, wsId);
      if (!operator && callerRole !== 'owner' && callerRole !== 'admin') {
        throw new HttpError(403, 'Only a workspace owner or admin may manage labels');
      }
      const patch: Record<string, unknown> = {};
      if (payload.name != null) {
        const name = String(payload.name).trim();
        if (!name) throw new HttpError(400, 'A label needs a name');
        patch.name = name.slice(0, 60);
      }
      if (payload.color != null) patch.color = String(payload.color);
      Object.assign(patch, labelRulePatch(payload));
      const { data: label, error } = await db.from('inbox_labels').update(patch).eq('id', labelId)
        .select('id, name, color, created_at, auto_keywords, auto_channels, ai_instruction').single();
      if (error) throw new HttpError(500, error.message);
      return json({ label });
    }

    case 'delete_label': {
      const labelId = String(payload.label_id || '');
      if (!labelId) throw new HttpError(400, 'label_id is required');
      const { data: existing } = await db.from('inbox_labels').select('workspace_id').eq('id', labelId).maybeSingle();
      const wsId = (existing as { workspace_id?: string } | null)?.workspace_id;
      if (!wsId) throw new HttpError(404, 'Label not found');
      const callerRole = await callerRoleInWorkspace(db, userId, wsId);
      if (!operator && callerRole !== 'owner' && callerRole !== 'admin') {
        throw new HttpError(403, 'Only a workspace owner or admin may manage labels');
      }
      const { error: delErr } = await db.from('inbox_labels').delete().eq('id', labelId);
      if (delErr) throw new HttpError(500, `Could not delete the label: ${delErr.message}`);
      return json({ ok: true });
    }

    case 'set_thread_labels': {
      const threadId = String(payload.thread_id || '');
      if (!threadId) throw new HttpError(400, 'thread_id is required');
      const labelIds = Array.isArray(payload.label_ids) ? payload.label_ids.map(String) : [];
      if (labelIds.some((id) => !/^[0-9a-f-]{36}$/i.test(id))) throw new HttpError(400, 'label_ids must be label ids');
      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      assertThreadVisible(access);
      if (!access.isMember) throw new HttpError(403, 'Only thread members may label conversations');
      // Validate the labels belong to the thread's workspace (no cross-tenant labels).
      let valid: string[] = [];
      let validNames: string[] = [];
      if (labelIds.length) {
        const { data: ok, error: okErr } = await db.from('inbox_labels')
          .select('id, name').eq('workspace_id', String(thread.workspace_id)).in('id', labelIds);
        if (okErr) throw new HttpError(500, `Could not read the labels: ${okErr.message}`);
        const rows = (ok || []) as Array<{ id: string; name: string }>;
        valid = rows.map((r) => r.id);
        validNames = rows.map((r) => r.name);
      }
      // What was on it BEFORE, so the event can say what was ADDED. A flow that fires on every
      // save would run again each time somebody removes a different label from the same thread.
      const { data: beforeRows, error: beforeErr } = await db.from('inbox_thread_labels')
        .select('label_id').eq('thread_id', threadId);
      if (beforeErr) throw new HttpError(500, `Could not read the current labels: ${beforeErr.message}`);
      const before = new Set(((beforeRows || []) as Array<{ label_id: string }>).map((r) => r.label_id));

      const removed = [...before].filter((id) => !valid.includes(id));
      if (removed.length) {
        const { error: delErr } = await db.from('inbox_thread_labels').delete().eq('thread_id', threadId).in('label_id', removed);
        if (delErr) throw new HttpError(500, `Could not remove labels: ${delErr.message}`);
      }
      const toAdd = valid.filter((id) => !before.has(id));
      if (toAdd.length) {
        const { error: insErr } = await db.from('inbox_thread_labels')
          .insert(toAdd.map((label_id) => ({ thread_id: threadId, label_id, created_by: userId })));
        if (insErr) throw new HttpError(500, `Could not add labels: ${insErr.message}`);
      }

      /* `inbox.thread_labeled` — "tell me when a conversation is marked Urgent". */
      const addedIds = valid.filter((id) => !before.has(id));
      if (addedIds.length) {
        const addedNames = addedIds
          .map((id) => validNames[valid.indexOf(id)])
          .filter((n): n is string => !!n);
        await emitFlowEvent('inbox.thread_labeled', {
          workspace_id: (thread as { workspace_id?: string }).workspace_id ?? null,
          user_id: userId,
          type: 'inbox_labeled',
          title: `Conversation labeled ${addedNames.join(', ')}`,
          body: (thread as { subject?: string }).subject || 'Conversation',
          action_url: `/inbox?thread=${threadId}`,
          thread_id: threadId,
          label_ids: addedIds,
          label_names: addedNames,
          // The full set after the change, for a condition that wants "carries BOTH of these".
          all_label_ids: valid,
          all_label_names: validNames,
        }).catch(() => {});
      }
      return json({ ok: true, label_ids: valid });
    }

    default:
      return null;
  }
}
