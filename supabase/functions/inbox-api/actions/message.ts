import { jsonResponse as json } from '../../_shared/http.ts';
import { HttpError } from '../../_shared/api-logger.ts';
import { runInBackground } from '../../_shared/background.ts';
import { setMessageReaction, sendCommentPrivateReply, setCommentHidden, markConversationRead } from '../../_shared/zernio.ts';
import type { InboxCard } from '../../_shared/inbox-cards.ts';
import type { Json } from '../lib/config.ts';
import {
  callerParticipant, resolveThreadAccess, assertThreadVisible, ensureMemberParticipant, whatsappWindow,
  getThreadOrThrow,
} from '../lib/access.ts';
import { maybeRunOrderIntake, maybeRunAgentReply, agentDraftStamp } from '../lib/agentReplies.ts';
import { maybeAutoLabel } from '../lib/autoLabel.ts';
import { normalizeAttachments, assertAttachmentsAllowed, resolveInboxCards } from '../lib/attachments.ts';
import { assertReplyable, cleanEmailCopies, insertMessageAndNotify } from '../lib/delivery.ts';
import { resumeStoredMessage } from '../lib/whatsappLegs.ts';
import type { InboxCall } from './call.ts';

export async function messageActions({ db, userId, action, payload, operator }: InboxCall): Promise<Response | null> {
  switch (action) {
    // React to a message with an emoji — the affordance WhatsApp has and this inbox did not.
    //
    // One reaction per person per message is the platform rule, so setting a second REPLACES the
    // first and clearing takes no emoji. The local row is updated optimistically; the
    // `reaction.received` webhook follows and reconciles, including for a reaction added on the
    // phone rather than here.
    case 'react_message': {
      const threadId = String(payload.thread_id || '');
      const messageId = String(payload.message_id || '');
      if (!threadId || !messageId) throw new HttpError(400, 'thread_id and message_id are required');
      const emoji = payload.emoji == null ? null : String(payload.emoji);

      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      assertThreadVisible(access);
      if (!access.isMember) throw new HttpError(403, 'Only members may react');

      const { data: target } = await db
        .from('inbox_messages').select('id, metadata')
        .eq('id', messageId).eq('thread_id', threadId).maybeSingle();
      if (!target) throw new HttpError(404, 'Message not found');
      const tmeta = ((target as { metadata?: Record<string, unknown> }).metadata ?? {}) as Record<string, unknown>;

      if (thread.channel === 'whatsapp') {
        const meta = (thread.metadata as Json) || {};
        const conversationId = String(meta.zernio_conversation_id || '');
        const wamid = typeof tmeta.wamid === 'string' ? tmeta.wamid : '';
        if (!conversationId || !wamid) {
          throw new HttpError(409, 'That message has no platform id to react to.');
        }
        const res = await setMessageReaction({ conversationId, messageId: wamid, emoji });
        if (!res.success) {
          // Not stored on failure: a reaction shown here that the customer never sees is the same
          // lie as a sent bubble for a message WhatsApp refused.
          throw new HttpError(502, `WhatsApp rejected the reaction: ${res.error ?? 'unknown error'}`);
        }
      }

      const existing: string[] = Array.isArray(tmeta.reactions) ? tmeta.reactions as string[] : [];
      const next = emoji ? [...existing.filter((r) => r !== emoji), emoji] : [];
      const { error: reactErr } = await db.rpc('inbox_message_merge_metadata', {
        p_message_id: messageId,
        p_patch: { reactions: next },
      });
      if (reactErr) throw new HttpError(500, `Could not record the reaction: ${reactErr.message}`);
      return json({ ok: true, reactions: next });
    }

    case 'send_message': {
      const threadId = String(payload.thread_id || '');
      if (!threadId) throw new HttpError(400, 'thread_id is required');
      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      assertThreadVisible(access);
      const messageType = String(payload.message_type || 'text') as 'text' | 'note';
      if (messageType === 'note' && !access.isMember) {
        throw new HttpError(403, 'Only members may leave private notes');
      }
      assertAttachmentsAllowed(thread, messageType, payload.attachments);
      assertReplyable(thread, messageType);
      const body = payload.body != null ? String(payload.body) : null;
      // WhatsApp: freeform replies only inside Meta's 24h service window. Notes (internal) exempt.
      // Checked FIRST — it is the cheap refusal, and everything below (uploads, card pricing) is
      // work thrown away when it fails.
      if (thread.channel === 'whatsapp' && messageType !== 'note') {
        const w = await whatsappWindow(db, threadId, thread);
        if (!w.open) {
          // Name the reason. "The window is closed" with no anchor is unfalsifiable to the person
          // reading it, and the operator who reported this was looking at a message they had sent
          // twenty minutes earlier — an outbound message does not open the window, but nothing on
          // screen said so.
          const why = w.last_inbound_at
            ? `the customer last wrote on ${w.last_inbound_at}`
            : w.source === 'unknown'
              ? 'we could not reach WhatsApp to check when the customer last wrote'
              : 'this customer has never written to us, so no window has opened';
          throw new HttpError(409, `WhatsApp 24h service window is closed (${why}) — an approved template is required to message this customer again.`);
        }
      }
      // A retry of a message that was already STORED (the composer keeps its token across a
      // failure): resume what did not go, never store it twice. Members' customer-facing
      // messages only — that is the only path with several sends per row.
      const clientToken = typeof payload.client_token === 'string' && /^[0-9a-f-]{36}$/i.test(payload.client_token)
        ? payload.client_token : null;
      if (clientToken && access.isMember && messageType !== 'note') {
        const resumed = await resumeStoredMessage(db, thread, clientToken, userId);
        if (resumed) return json({ message: resumed, resumed: true });
      }
      // Catalog cards (`/product`, `/service` in the composer). Members only — a customer has no
      // catalog to offer — customer-facing only (a private note relays nowhere), and ids only:
      // the card the customer sees is resolved server-side. Independent of the uploads, so both
      // run at once.
      const [attachments, cards] = await Promise.all([
        normalizeAttachments(db, threadId, payload.attachments),
        access.isMember && messageType !== 'note'
          ? resolveInboxCards(db, thread, payload.cards)
          : Promise.resolve([] as InboxCard[]),
      ]);
      if (!body && attachments.length === 0 && cards.length === 0) {
        throw new HttpError(400, 'message body, attachment or catalog card required');
      }
      const emailCopies = thread.channel === 'email' && access.isMember && messageType !== 'note'
        ? cleanEmailCopies({ cc: payload.email_cc, bcc: payload.email_bcc }, [])
        : undefined;
      // A member replying to a shared workspace thread they hadn't joined becomes a participant.
      let senderParticipantId = access.participant?.id ?? null;
      if (!senderParticipantId && access.isMember) {
        senderParticipantId = await ensureMemberParticipant(db, thread, userId);
      }
      // Replying TO a specific message. We hold our own message ids; WhatsApp wants the platform
      // id, so resolve it here rather than trusting the client to hand us a wamid. A note is
      // internal and has nothing to quote on the platform.
      let replyToWamid: string | undefined;
      const replyToId = payload.reply_to_message_id ? String(payload.reply_to_message_id) : '';
      if (replyToId && messageType !== 'note') {
        const { data: target } = await db
          .from('inbox_messages').select('metadata, thread_id')
          .eq('id', replyToId).eq('thread_id', threadId).maybeSingle();
        const wamid = (target as { metadata?: Record<string, unknown> } | null)?.metadata?.wamid;
        // Scoped to THIS thread: quoting a message from another conversation would either fail at
        // the platform or, worse, quote a stranger's words into someone else's chat.
        if (typeof wamid === 'string' && wamid) replyToWamid = wamid;
      }

      const msg = await insertMessageAndNotify(db, {
        thread,
        senderParticipantId,
        body,
        attachments,
        messageType: messageType === 'note' ? 'note' : 'text',
        senderUserId: userId,
        senderLabel: 'New message',
        replyToWamid,
        replyToMessageId: replyToWamid ? replyToId : undefined,
        cards,
        clientToken,
        emailCopies,
        trackOpens: payload.track_opens === true,
        signature: access.isMember && messageType !== 'note' && payload.include_signature === true,
        agentDraft: access.isMember && messageType !== 'note'
          ? agentDraftStamp(payload.agent_draft_text, body, userId) : undefined,
      });
      if (messageType !== 'note') {
        const { error: draftErr } = await db.from('inbox_drafts').delete().eq('user_id', userId).eq('thread_id', threadId);
        if (draftErr) console.error('[inbox-api] message sent but its draft was not cleared', threadId, draftErr);
      }
      // Mark the sender as caught up.
      if (senderParticipantId) {
        await db.from('inbox_participants').update({ last_read_at: new Date().toISOString() }).eq('id', senderParticipantId);
      }
      if (!access.isMember && messageType !== 'note') {
        // Intake FIRST, so the proposal exists before the assistant answers and the reply can
        // acknowledge the order rather than contradict it. No-op unless the workspace opted in.
        await maybeRunOrderIntake(db, threadId);
        runInBackground(maybeAutoLabel(db, threadId), `inbox-autolabel:${threadId}`);
        // A customer (claimed-account) message lets the agent take first crack. No-op unless the
        // thread is agent-active; maybeRunAgentReply gates + bills internally.
        await maybeRunAgentReply(db, threadId);
      } else if (access.isMember && messageType === 'text' && thread.agent_state === 'active') {
        // Human takeover: a staff reply pauses the assistant so it stops auto-replying. Resume via
        // the Bot toggle (set_agent → 'active'). Notes don't pause (they're private to members).
        await db.from('inbox_threads').update({ agent_state: 'paused' }).eq('id', threadId);
      }
      return json({ message: msg });
    }

    case 'schedule_message': {
      const threadId = String(payload.thread_id || '');
      if (!threadId) throw new HttpError(400, 'thread_id is required');
      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      if (!access.isMember) throw new HttpError(404, 'Conversation not found');
      const body = payload.body != null && String(payload.body).trim() ? String(payload.body) : null;
      const sendAt = new Date(String(payload.send_at ?? ''));
      const now = Date.now();
      if (Number.isNaN(sendAt.getTime()) || sendAt.getTime() < now + 60_000 || sendAt.getTime() > now + 366 * 86_400_000) {
        throw new HttpError(400, 'Pick a send time between a minute and a year from now');
      }
      const copies = thread.channel === 'email'
        ? cleanEmailCopies({ cc: payload.email_cc, bcc: payload.email_bcc }, [])
        : { cc: [], bcc: [] };
      assertAttachmentsAllowed(thread, 'text', payload.attachments);
      assertReplyable(thread, 'text');
      const attachments = await normalizeAttachments(db, threadId, payload.attachments);
      if (!body && attachments.length === 0) throw new HttpError(400, 'Write a message or attach a file');
      const { data, error } = await db.from('mail_scheduled_sends').insert({
        user_id: userId, workspace_id: String(thread.workspace_id), kind: 'inbox', inbox_thread_id: threadId,
        payload: {
          body, attachments, email_cc: copies.cc, email_bcc: copies.bcc, track_opens: payload.track_opens === true,
          include_signature: payload.include_signature === true,
          ...(payload.reply_to_message_id ? { reply_to_message_id: String(payload.reply_to_message_id) } : {}),
        },
        send_at: sendAt.toISOString(),
        summary: (body ?? attachments.map((a) => a.name ?? 'file').join(', ')).replace(/\s+/g, ' ').slice(0, 200),
        recipients: String(thread.subject ?? '').slice(0, 300),
      }).select('id, send_at').single();
      if (error) throw new HttpError(500, `Could not schedule: ${error.message}`);
      return json({ ok: true, scheduled: data });
    }

    case 'mark_read': {
      const threadId = String(payload.thread_id || '');
      if (!threadId) throw new HttpError(400, 'thread_id is required');
      const me = await callerParticipant(db, threadId, userId);
      // 404, not 403 (#359 CM-11): "you are not a participant" confirms the thread is real.
      if (!me) throw new HttpError(404, 'Conversation not found');
      const { error: readErr } = await db.from('inbox_participants')
        .update({ last_read_at: new Date().toISOString() }).eq('id', me.id);
      if (readErr) throw new HttpError(500, `Could not mark the thread read: ${readErr.message}`);

      // Tell the platform as well. We tracked read state only locally, so the customer's
      // "seen" indicator never moved and Zernio's unread counts drifted permanently from ours.
      // Best-effort by design — failing to sync a read receipt must not fail the operator's read.
      const thread = await getThreadOrThrow(db, threadId);
      const convId = String(((thread.metadata as Json) || {}).zernio_conversation_id || '');
      if (convId && (thread.channel === 'whatsapp' || thread.channel === 'social')) {
        await markConversationRead(convId);
      }
      return json({ ok: true });
    }

    // ── Answer a public comment PRIVATELY ────────────────────────────────
    // The agent is instructed in prose to "invite them to message us directly". This does it:
    // the customer gets the specific answer by DM without it being published under the post.
    // Instagram and Facebook allow exactly ONE private reply per comment, inside a limited
    // window — so a failure here is final, and is surfaced rather than swallowed.
    case 'comment_private_reply': {
      const threadId = String(payload.thread_id || '');
      const messageId = String(payload.message_id || '');
      const body = String(payload.body || '').trim();
      if (!threadId || !messageId || !body) {
        throw new HttpError(400, 'thread_id, message_id and body are required');
      }
      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      if (!access.isMember && !operator) throw new HttpError(404, 'Conversation not found');

      const meta = (thread.metadata as Json) || {};
      if (thread.channel !== 'social' || meta.social_kind !== 'comments') {
        throw new HttpError(400, 'Only a social comment can be answered privately');
      }
      const { data: srcMsg } = await db.from('inbox_messages')
        .select('metadata').eq('id', messageId).eq('thread_id', threadId).maybeSingle();
      const commentId = ((srcMsg?.metadata as Json | undefined) || {}).comment_id as string | undefined;
      if (!commentId) throw new HttpError(400, 'That message is not a comment');

      const res = await sendCommentPrivateReply({
        accountId: String(meta.zernio_account_id || ''),
        postId: String(meta.zernio_post_id || ''),
        commentId,
        message: body,
      });
      if (!res.success) throw new HttpError(502, `Private reply not delivered: ${res.error ?? 'refused'}`);

      // Recorded as a NOTE, deliberately: it is not part of the public comment transcript, and
      // rendering it as an ordinary reply would read as though it had been posted under the post.
      const { error: noteErr } = await db.from('inbox_messages').insert({
        thread_id: threadId,
        message_type: 'note',
        body: `Sent privately to the commenter: ${body}`,
        attachments: [],
        metadata: { channel: 'social', social_kind: 'private_reply', comment_id: commentId, relay: res },
      });
      if (noteErr) console.error('[inbox-api] private reply sent but its note FAILED', threadId, noteErr);

      return json({ ok: true, message_id: res.messageId ?? null });
    }

    // ── Hide / unhide a comment (spam and abuse under our own posts) ─────
    case 'set_comment_hidden': {
      const threadId = String(payload.thread_id || '');
      const messageId = String(payload.message_id || '');
      const hidden = payload.hidden !== false;
      if (!threadId || !messageId) throw new HttpError(400, 'thread_id and message_id are required');

      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      if (!access.isMember && !operator) throw new HttpError(404, 'Conversation not found');

      const meta = (thread.metadata as Json) || {};
      if (thread.channel !== 'social' || meta.social_kind !== 'comments') {
        throw new HttpError(400, 'Only a social comment can be hidden');
      }
      const { data: srcMsg, error: srcErr } = await db.from('inbox_messages')
        .select('metadata').eq('id', messageId).eq('thread_id', threadId).maybeSingle();
      if (srcErr) throw srcErr;
      const srcMeta = ((srcMsg?.metadata as Json | undefined) || {});
      const commentId = srcMeta.comment_id as string | undefined;
      if (!commentId) throw new HttpError(400, 'That message is not a comment');

      const res = await setCommentHidden({
        accountId: String(meta.zernio_account_id || ''),
        postId: String(meta.zernio_post_id || ''),
        commentId,
        hidden,
      });
      if (!res.success) throw new HttpError(502, `Could not ${hidden ? 'hide' : 'unhide'} the comment: ${res.error ?? 'refused'}`);

      const { error: hidErr } = await db.from('inbox_messages')
        .update({ metadata: { ...srcMeta, hidden_on_platform: hidden } })
        .eq('id', messageId);
      if (hidErr) console.error('[inbox-api] comment hidden but the local flag FAILED', messageId, hidErr);

      return json({ ok: true, hidden });
    }

    default:
      return null;
  }
}
