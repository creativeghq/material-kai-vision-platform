import type { DbClient } from '../../_shared/supabase-client.ts';
import { HttpError } from '../../_shared/api-logger.ts';
import { emitInboxMessageEvent } from '../../_shared/flow-events.ts';
import { loadEmailSignature, signEmail } from '../../_shared/email-signature.ts';
import { operatorInboxFrom } from '../../_shared/operator-inbox-from.ts';
import { sendSocialCommentReply, sendSocialDirectMessage } from '../../_shared/zernio.ts';
import { buildEmailCardsHtml, buildEmailCardsText, cardsPreview, fitTextWithCards, type InboxCard } from '../../_shared/inbox-cards.ts';
import { buildOutboundMessageId, buildReplyToAddress } from '../../_shared/inbound-email.ts';
import { escapeHtml } from '../../_shared/html.ts';
import { hasEmailMarkup, renderEmailMarkup } from '../../_shared/emailMarkup.generated.ts';
import { withTrackingPixel } from '../../_shared/mail-tracking.ts';
import { SUPABASE_URL, SERVICE_ROLE_KEY, ATTACHMENT_BUCKET, type Json, type Attachment } from './config.ts';
import { whatsAppLegsFor, relayWhatsAppLegs, whatsAppLegFailure } from './whatsappLegs.ts';

export function assertReplyable(thread: Record<string, unknown>, messageType: string): void {
  const meta = (thread.metadata ?? {}) as Record<string, unknown>;
  if (thread.channel === 'social' && meta.social_kind === 'lead' && messageType !== 'note') {
    throw new HttpError(400, 'A lead form has no conversation to reply into. Contact the person with the details they gave, or leave a note.');
  }
}

/** Persist a message, bump the thread, fan out the channel relay + the in-app bell. */
const EMAIL_ATTACHMENT_LIMIT_BYTES = 25 * 1024 * 1024;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** Reads a message's stored files for an email send; refuses rather than send a reply short of a file. */
async function emailAttachmentsFor(db: DbClient, attachments: Attachment[]): Promise<Array<{ filename: string; content: string }>> {
  const out: Array<{ filename: string; content: string }> = [];
  let total = 0;
  for (const att of attachments) {
    const name = att.name || att.storage_object_path.split('/').pop() || 'attachment';
    const { data, error } = await db.storage.from(att.storage_bucket || ATTACHMENT_BUCKET).download(att.storage_object_path);
    if (error || !data) throw new HttpError(502, `Message stored but NOT delivered: "${name}" could not be read to attach.`);
    const bytes = new Uint8Array(await data.arrayBuffer());
    total += bytes.length;
    if (total > EMAIL_ATTACHMENT_LIMIT_BYTES) {
      throw new HttpError(413, 'Message stored but NOT delivered: attachments exceed 25 MB for one email.');
    }
    out.push({ filename: name, content: bytesToBase64(bytes) });
  }
  return out;
}

const EMAIL_COPY_LIMIT = 20;

export const EMAIL_ADDRESS = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;

/** CC/BCC as the member typed them → bare, deduped addresses; refuses a malformed one rather than drop it. */
export function cleanEmailCopies(raw: { cc?: unknown; bcc?: unknown } | undefined, exclude: string[]): { cc: string[]; bcc: string[] } {
  const seen = new Set(exclude.map((a) => a.toLowerCase()).filter(Boolean));
  const pick = (list: unknown): string[] => {
    if (list == null) return [];
    if (!Array.isArray(list)) throw new HttpError(400, 'cc and bcc must be lists of addresses');
    const out: string[] = [];
    for (const item of list) {
      const addr = String(item ?? '').trim().toLowerCase();
      if (!addr) continue;
      if (!EMAIL_ADDRESS.test(addr)) throw new HttpError(400, `"${addr}" is not an email address`);
      if (seen.has(addr)) continue;
      seen.add(addr);
      out.push(addr);
    }
    return out;
  };
  const cc = pick(raw?.cc);
  const bcc = pick(raw?.bcc);
  if (cc.length + bcc.length > EMAIL_COPY_LIMIT) throw new HttpError(400, `At most ${EMAIL_COPY_LIMIT} CC/BCC addresses per email`);
  return { cc, bcc };
}

type MessageOpens = Record<string, { count: number; first_opened_at: string | null; last_opened_at: string | null }>;

/** Read receipts for tracked emails — staff only; a customer never sees whether they were tracked. */
export async function messageOpens(db: DbClient, messageIds: string[]): Promise<MessageOpens> {
  if (!messageIds.length) return {};
  const { data, error } = await db.from('mail_open_tracking')
    .select('inbox_message_id, open_count, first_opened_at, last_opened_at').in('inbox_message_id', messageIds);
  if (error) { console.error('[inbox-api] open tracking read failed', error.message); return {}; }
  const out: MessageOpens = {};
  for (const r of (data ?? []) as Array<{ inbox_message_id: string; open_count: number; first_opened_at: string | null; last_opened_at: string | null }>) {
    const prev = out[r.inbox_message_id];
    out[r.inbox_message_id] = {
      count: (prev?.count ?? 0) + r.open_count,
      first_opened_at: [prev?.first_opened_at, r.first_opened_at].filter(Boolean).sort()[0] ?? null,
      last_opened_at: [prev?.last_opened_at, r.last_opened_at].filter(Boolean).sort().pop() ?? null,
    };
  }
  return out;
}

/** A message's metadata minus the previous relay outcome, so a resend records only its own. */
export function relayBaseMetadata(msg: Record<string, unknown>): Record<string, unknown> {
  const { relay_error: _e, delivery_status: _d, ...rest } = ((msg.metadata as Record<string, unknown> | null) ?? {});
  return rest;
}

/** Relay a stored message to its social thread; records `delivery_status` and throws 502 on failure. */
export async function relaySocialMessage(
  db: DbClient,
  thread: Record<string, unknown>,
  msg: Record<string, unknown>,
  ctx: { body: string | null; cards: InboxCard[] },
): Promise<void> {
  const { body, cards } = ctx;
  const storedMetadata = relayBaseMetadata(msg);
  // Social relay. A `social` thread is one of two things and they relay to DIFFERENT endpoints:
  // a comment thread (many commenters under one of our posts) or a 1:1 DM. Sending one down the
  // other's path would either post a private answer publicly under a post, or silently drop a
  // public reply into a DM nobody is in — both "succeed" at the API layer.
  const meta = (thread.metadata as Json) || {};
  const accountId = String(meta.zernio_account_id || '');
  const kind = String(meta.social_kind || '');
  // A social DM or comment has no card layout of its own: the cards go as lines under the
  // text, fitted to the tightest platform cap (Instagram DMs take 1,000 characters) — the
  // member's words are never cut, and cards that do not fit are counted, not dropped silently.
  const socialText = cards.length ? fitTextWithCards(body, cards, 1000) : String(body);
  let res: { success?: boolean; messageId?: string; error?: string } = { success: false, error: 'unrouted' };

  if (!accountId) {
    throw new HttpError(502, 'Message stored but NOT delivered: this social thread has no connected account.');
  }

  if (kind === 'comments') {
    const postId = String(meta.zernio_post_id || '');
    if (!postId) throw new HttpError(502, 'Message stored but NOT delivered: the thread has no post id.');

    // Reply UNDER the comment we are answering, not as a fresh top-level comment: a
    // top-level comment does not notify the person who asked, so the answer is written and
    // never read. The target is the most recent inbound comment on the thread, which is what
    // the transcript shows the operator replying to.
    const { data: lastInbound } = await db
      .from('inbox_messages').select('metadata')
      .eq('thread_id', thread.id)
      .eq('metadata->>direction', 'incoming')
      .order('created_at', { ascending: false })
      .limit(1).maybeSingle();
    const commentId = (lastInbound?.metadata as Json | undefined)?.comment_id as string | undefined;

    res = await sendSocialCommentReply({ accountId, postId, message: socialText, commentId });
  } else {
    const participantId = String(meta.participant_id || '');
    if (!participantId) throw new HttpError(502, 'Message stored but NOT delivered: the thread has no recipient.');
    res = await sendSocialDirectMessage({ accountId, participantId, message: socialText });
  }

  const relayOk = !!res?.success;
  // This row carries the provider id that delivery receipts match on, plus the only record
  // of whether the relay worked. Losing it silently means receipts never apply to this
  // message and the failure marker is gone — so read the error rather than assume.
  const { error: metaErr } = await db.from('inbox_messages').update({
    metadata: {
      // Merge, never replace: the insert already stored `cards` / `reply_to` here.
      ...storedMetadata,
      channel: 'social',
      direction: 'outgoing',
      social_kind: kind,
      wamid: res?.messageId ?? null,
      relay: res,
      delivery_status: relayOk ? 'sent' : 'relay_failed',
    },
  }).eq('id', (msg as { id: string }).id);
  if (metaErr) console.error('[inbox-api] social relay metadata write FAILED', (msg as { id: string }).id, metaErr);

  // Same contract as the WhatsApp branch: these helpers never throw, so an unread result
  // leaves a delivered-looking bubble in the operator's thread that nobody ever received.
  if (!relayOk) {
    throw new HttpError(502, `Message stored but NOT delivered: ${String(res?.error ?? 'social relay failed')}`);
  }
}

/** Relay a stored message by email; records `delivery_status` and throws 502 on failure. */
export async function relayEmailMessage(
  db: DbClient,
  thread: Record<string, unknown>,
  msg: Record<string, unknown>,
  opts: {
    messageType: string;
    body: string | null;
    cards: InboxCard[];
    attachments: Attachment[];
    emailCopies?: { cc: string[]; bcc: string[] };
    trackOpens?: boolean;
    signature?: boolean;
    senderUserId?: string | null;
  },
): Promise<void> {
  const { messageType, body, cards, attachments } = opts;
  const threadId = String(thread.id);
  // Email relay (#342). Without this an email thread is write-only: a member replies, sees their
  // own bubble, the composer clears — and the customer is never sent anything. Same failure the
  // WhatsApp branch above was fixed for, so it is built the same way: send, CHECK the result, and
  // fail loudly rather than leave a delivered-looking message that never left.
  const meta = (thread.metadata as Json) || {};
  let toAddress = String(meta.email_from || '');
  const ourMailbox = String(meta.email_to || '');
  // A recipient with no mailbox to send FROM used to fall straight through this branch: the
  // member saw their own reply, the composer cleared, and nothing left the building. Inbound
  // mail always carries `email_to`, but a public-profile enquiry files even when the owner's
  // address could not be allocated (two people wanting the same handle), so the state is
  // reachable — and a skipped relay is indistinguishable from a delivered one.
  if (toAddress && !ourMailbox) {
    throw new HttpError(
      502,
      'Message stored but NOT delivered: this conversation has no address to send from. '
        + 'Pick your inbox email address first, then resend.',
    );
  }
  if (toAddress && ourMailbox) {
    const messageId = (msg as { id: string }).id;
    const domain = ourMailbox.split('@')[1] || '';

    // Everything the customer's client needs to keep this in ONE conversation:
    //  • Reply-To carries the thread id, which is what actually threads the reply (the
    //    recipient address is the one field no intermediary rewrites).
    //  • In-Reply-To / References chain to their last message, so clients nest it visually.
    // A sender who is not on the conversation (#485 I-8) never becomes where the reply goes.
    const { data: lastInbound } = await db
      .from('inbox_messages')
      .select('metadata')
      .eq('thread_id', threadId)
      .eq('metadata->>direction', 'incoming')
      .or('metadata->>sender_unverified.is.null,metadata->>sender_unverified.neq.true')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    const inboundMeta = (lastInbound as { metadata?: Record<string, unknown> } | null)?.metadata ?? {};
    const inboundId = (inboundMeta.email_message_id ?? null) as string | null;
    // An unauthenticated From can be anyone's, so its Reply-To must not redirect a reply carrying that customer's account.
    const replyTo = Array.isArray(inboundMeta.email_reply_to) && inboundMeta.sender_authenticated !== false
      ? String(inboundMeta.email_reply_to[0] ?? '') : '';
    if (replyTo) toAddress = replyTo;
    const copies = cleanEmailCopies(opts.emailCopies, [toAddress, ourMailbox]);

    const ourMessageId = buildOutboundMessageId(threadId, messageId, domain);
    const headers: Record<string, string> = { 'Message-ID': `<${ourMessageId}>` };
    if (inboundId) {
      const { data: chainRows } = await db.from('inbox_messages')
        .select('metadata')
        .eq('thread_id', threadId).neq('id', messageId).not('metadata->>email_message_id', 'is', null)
        .order('created_at', { ascending: false }).limit(20);
      const chain = ((chainRows || []) as Array<{ metadata?: { email_message_id?: string } }>)
        .map((r) => r.metadata?.email_message_id).filter((id): id is string => !!id).reverse();
      if (!chain.includes(inboundId)) chain.push(inboundId);
      headers['In-Reply-To'] = `<${inboundId}>`;
      headers['References'] = chain.map((id) => `<${id}>`).join(' ');
    }
    // An assistant-authored reply is marked as automated so a customer's autoresponder does not
    // ping-pong with ours. A finance document must NEVER carry these (guarded by
    // tests/security/inbound-email-isolation.test.ts).
    if (messageType === 'agent') {
      headers['Auto-Submitted'] = 'auto-replied';
      headers['Precedence'] = 'auto_reply';
    }

    const subjectBase = String(thread.subject || 'Your message');
    const subject = !lastInbound || /^re:/i.test(subjectBase) ? subjectBase : `Re: ${subjectBase}`;
    const [emailAttachments, signature] = await Promise.all([
      emailAttachmentsFor(db, attachments),
      opts.signature && opts.senderUserId
        ? loadEmailSignature(db, opts.senderUserId, String(thread.workspace_id))
        : Promise.resolve(null),
    ]);
    const unsignedText = cards.length
      ? buildEmailCardsText(cards, body)
      : (body ?? `Attached: ${emailAttachments.map((a) => a.filename).join(', ')}`);
    const bodyHtml = cards.length
      ? buildEmailCardsHtml(cards, body)
      : hasEmailMarkup(body) ? renderEmailMarkup(String(body), escapeHtml) : null;
    const signed = signature
      ? signEmail(unsignedText, signature, (t) => (hasEmailMarkup(t) ? renderEmailMarkup(t, escapeHtml) : null), cards.length ? bodyHtml : null)
      : null;
    const text = signed ? signed.text : unsignedText;

    let trackId: string | null = null;
    if (opts.trackOpens && opts.senderUserId) {
      trackId = crypto.randomUUID();
      const { error: trackErr } = await db.from('mail_open_tracking').insert({
        id: trackId, workspace_id: String(thread.workspace_id), user_id: opts.senderUserId, kind: 'platform',
        inbox_message_id: messageId, recipients: [toAddress, ...copies.cc].join(', ').slice(0, 500),
      });
      if (trackErr) { console.error('[inbox-api] open tracking unavailable, sending untracked', trackErr.message); trackId = null; }
    }
    const markupHtml = signed ? signed.html : bodyHtml;
    const html = trackId ? withTrackingPixel(markupHtml, text, trackId) : markupHtml;

    const personalFrom = await operatorInboxFrom(db, String(thread.workspace_id), ourMailbox);
    const { data: claimRows, error: claimErr } = await db.from('inbox_messages')
      .update({ metadata: { ...relayBaseMetadata(msg), delivery_status: 'sending' } })
      .eq('id', messageId)
      .or('metadata->>delivery_status.is.null,metadata->>delivery_status.eq.resending')
      .select('id');
    if (claimErr) throw new HttpError(500, `Message stored but NOT sent: could not claim it for sending (${claimErr.message})`);
    if (!(claimRows as unknown[] | null)?.length) throw new HttpError(409, 'This message is already being sent.');
    let sendErr: string | null = null;
    try {
      const res = await fetch(`${SUPABASE_URL}/functions/v1/email-api`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          action: 'send',
          to: toAddress,
          ...(personalFrom ? { from: personalFrom.from, ...(personalFrom.fromName ? { fromName: personalFrom.fromName } : {}) } : {}),
          ...(copies.cc.length ? { cc: copies.cc } : {}),
          ...(copies.bcc.length ? { bcc: copies.bcc } : {}),
          subject,
          // HTML only from the two builders that escape everything first (invariant 11).
          text,
          ...(html ? { html } : {}),
          ...(emailAttachments.length ? { attachments: emailAttachments } : {}),
          replyTo: buildReplyToAddress(personalFrom ? personalFrom.from : ourMailbox, threadId),
          headers,
          emailType: 'agent_reply',
          workspace_id: String(thread.workspace_id),
          // Deliberately NOT requireWorkspaceSender: an inbox reply is not a business document
          // and must never be pinned to (or borrow) the finance sending identity.
          tags: { feature: 'inbox_email_reply', thread_id: threadId },
        }),
      });
      if (!res.ok) sendErr = `email-api returned ${res.status}`;
      else {
        const payload = await res.json().catch(() => null) as { success?: boolean; error?: string } | null;
        if (payload && payload.success === false) sendErr = payload.error || 'send failed';
      }
    } catch (e) {
      sendErr = e instanceof Error ? e.message : String(e);
    }

    const { error: stampErr } = await db.from('inbox_messages').update({
      metadata: {
        ...relayBaseMetadata(msg),
        channel: 'email',
        direction: 'outgoing',
        // Stored so a reply quoting this Message-ID threads via ladder step 1.
        email_message_id: ourMessageId,
        email_to: toAddress,
        ...(signature ? { email_signature: signature.text } : {}),
        ...(copies.cc.length ? { email_cc: copies.cc } : {}),
        ...(copies.bcc.length ? { email_bcc: copies.bcc } : {}),
        delivery_status: sendErr ? 'relay_failed' : 'sent',
        ...(sendErr ? { relay_error: sendErr } : {}),
      },
    }).eq('id', messageId).eq('metadata->>delivery_status', 'sending');
    if (stampErr) {
      // The row stays 'sending', which no resend claims, so a delivered email is never re-sent.
      console.error('[inbox-api] email relay outcome not recorded', messageId, sendErr ? 'failed' : 'sent', stampErr.message);
      if (!sendErr) return;
    }

    if (sendErr) {
      throw new HttpError(502, `Message stored but NOT delivered by email: ${sendErr}`);
    }
  }
}

export async function insertMessageAndNotify(
  db: DbClient,
  opts: {
    thread: Record<string, unknown>;
    senderParticipantId: string | null;
    body: string | null;
    attachments: Attachment[];
    messageType: 'text' | 'system' | 'agent' | 'note';
    senderUserId?: string | null;
    senderLabel?: string;
    /** Platform id of the message being replied to — WhatsApp renders it as a quoted block. */
    replyToWamid?: string;
    /** Our own id for the same message, so the transcript can render the quote locally too. */
    replyToMessageId?: string;
    /**
     * Catalog cards, already RESOLVED for this thread's customer by `resolveInboxCards` — never
     * the client's picks. Stored on the message and relayed in each channel's own rich shape.
     */
    cards?: InboxCard[];
    /** The composer's per-send token, so a retry can find and resume THIS message. */
    clientToken?: string | null;
    emailCopies?: { cc: string[]; bcc: string[] };
    trackOpens?: boolean;
    /** Append the sender's saved signature to an outgoing email; the stored body stays unsigned. */
    signature?: boolean;
    /** The AI draft this reply started from, kept so the rewrite can teach the assistant (#640). */
    agentDraft?: { text: string; edited: boolean; sent_by: string };
  },
): Promise<Record<string, unknown>> {
  const { thread, senderParticipantId, body, attachments, messageType, replyToWamid, replyToMessageId } = opts;
  const cards = opts.cards ?? [];
  const threadId = String(thread.id);

  const { data: msg, error } = await db
    .from('inbox_messages')
    .insert({
      thread_id: threadId,
      sender_participant_id: senderParticipantId,
      body,
      attachments,
      message_type: messageType,
      // Recorded so the transcript can render the quoted block locally. WhatsApp shows it on the
      // customer's side from `replyTo`; without this OUR side would show a bare reply and the
      // operator could not see what they had answered.
      ...((replyToMessageId || cards.length || opts.clientToken || opts.agentDraft) ? {
        metadata: {
          ...(replyToMessageId ? { reply_to: replyToMessageId } : {}),
          ...(cards.length ? { cards } : {}),
          ...(opts.clientToken ? { client_token: opts.clientToken } : {}),
          ...(opts.agentDraft ? { agent_draft: opts.agentDraft } : {}),
        },
      } : {}),
    })
    .select('*')
    .single();
  if (error) throw new HttpError(500, `Failed to store message: ${error.message}`);
  const storedMetadata = ((msg as { metadata?: Record<string, unknown> }).metadata ?? {}) as Record<string, unknown>;

  // Denormalized last-message snippet for the mailbox list. Notes are private (never shown to
  // customers) and system events aren't content, so neither updates the preview.
  const preview = (messageType === 'note' || messageType === 'system')
    ? undefined
    : (body ? body.replace(/\s+/g, ' ').slice(0, 140) : cards.length ? cardsPreview(cards) : '[attachment]');
  /* The STATUS is not set here any more, and that is the point. */
  await db
    .from('inbox_threads')
    .update({
      last_message_at: new Date().toISOString(),
      ...(preview !== undefined ? { last_message_preview: preview } : {}),
    })
    .eq('id', threadId);

  // Channel relay (notes never leave the inbox). Member replies + agent replies both relay.
  // The guard used to end in `&& body`, so an ATTACHMENT-ONLY message skipped the relay
  // entirely — even though the caller explicitly permits `body === null` when attachments
  // exist. Combined with the hardcoded `attachmentUrl: undefined`, an operator could attach a
  // spec sheet, see it in their own transcript, and the customer would receive the text alone
  // or nothing at all, with no indication either way.
  if (thread.channel === 'whatsapp' && (messageType === 'text' || messageType === 'agent')
      && (body || attachments.length > 0 || cards.length > 0)) {
    const meta = (thread.metadata as Json) || {};
    const accountId = String(meta.zernio_account_id || '');
    const conversationId = String(meta.zernio_conversation_id || '');
    if (accountId && conversationId) {
      /*
       * Catalog cards go out in WhatsApp's OWN shape — an interactive `cta_url` message (image
       * header, body, link button) per card — never as a pasted URL. The member's text rides in
       * the first card's body when it fits, so the customer reads one thing, not a paragraph
       * followed by a stray box. A file attachment sent alongside cards follows as its own
       * message, because Zernio carries one attachment per send.
       */
      const legs = await whatsAppLegsFor(db, body, cards, attachments);
      const result = await relayWhatsAppLegs(db, {
        messageId: (msg as { id: string }).id,
        accountId, conversationId, legs, done: [], replyToWamid, baseMetadata: storedMetadata,
      });
      if (result.failedAt !== null) {
        throw new HttpError(502, whatsAppLegFailure(result.legs, result.failedAt, legs.length));
      }
    }
  }

  if (thread.channel === 'social' && (messageType === 'text' || messageType === 'agent') && (body || cards.length)) {
    await relaySocialMessage(db, thread, msg as Record<string, unknown>, { body, cards });
  }

  if (thread.channel === 'email' && (messageType === 'text' || messageType === 'agent')
      && (body || cards.length || attachments.length > 0)) {
    await relayEmailMessage(db, thread, msg as Record<string, unknown>, {
      messageType, body, cards, attachments, emailCopies: opts.emailCopies,
      trackOpens: opts.trackOpens, signature: opts.signature, senderUserId: opts.senderUserId,
    });
  }

  // In-app bell to every OTHER active participant that has an account (members + converted
  // customers). Notes go to members only. Pure token customers (no user_id) get no bell.
  if (messageType !== 'system') {
    const { data: parts } = await db
      .from('inbox_participants')
      .select('user_id, participant_type')
      .eq('thread_id', threadId)
      .eq('status', 'active')
      .not('user_id', 'is', null);
    const preview = (body || (cards.length ? cardsPreview(cards) : '[attachment]')).slice(0, 200);
    const subject = (thread.subject as string) || 'New message';
    // Notes go to members only; nobody is told about their own message.
    const recipients = ((parts || []) as Array<{ user_id: string; participant_type: string }>)
      .filter((p) => p.user_id !== opts.senderUserId)
      .filter((p) => messageType !== 'note' || p.participant_type === 'member')
      .map((p) => p.user_id);
    await emitInboxMessageEvent({
      userIds: recipients,
      threadId,
      // Carry the thread's workspace so tenant flows can scope to it.
      workspaceId: (thread as { workspace_id?: string }).workspace_id ?? null,
      title: `${opts.senderLabel || 'New message'} · ${subject}`,
      subject: `New message · ${subject}`,
      body: preview,
    });
  }

  return msg as Record<string, unknown>;
}
