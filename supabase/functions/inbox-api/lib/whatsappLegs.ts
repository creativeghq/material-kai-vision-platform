import type { DbClient } from '../../_shared/supabase-client.ts';
import { HttpError } from '../../_shared/api-logger.ts';
import { sendWhatsAppReply } from '../../_shared/zernio.ts';
import { buildWhatsAppCardMessages, type InboxCard, type WhatsAppCardMessage } from '../../_shared/inbox-cards.ts';
import type { Json, Attachment } from './config.ts';
import { relayBaseMetadata, relaySocialMessage, relayEmailMessage } from './delivery.ts';

/** The WhatsApp sends one stored message needs, and the record of which of them went. */
interface WhatsAppRelayLeg {
  ok: boolean;
  wamid?: string | null;
  error?: string;
}

/** One send: a card message, or the plain text / file message a message without cards is. */
type WhatsAppLeg = Omit<WhatsAppCardMessage, 'attachmentType'> & {
  attachmentType?: 'image' | 'video' | 'audio' | 'file';
};

export async function whatsAppLegsFor(
  db: DbClient,
  body: string | null,
  cards: InboxCard[],
  attachments: Attachment[],
): Promise<WhatsAppLeg[]> {
  // Private bucket, so each file needs a freshly signed URL. Zernio carries ONE attachment per
  // send, so every file is its own leg; the text rides on the first file WhatsApp can caption.
  const stored = attachments.filter((att) => att?.storage_bucket && att?.storage_object_path);
  const files: WhatsAppLeg[] = await Promise.all(stored.map(async (att) => {
    const { data: signed, error: signErr } = await db.storage
      .from(String(att.storage_bucket))
      .createSignedUrl(String(att.storage_object_path), 60 * 60 * 24);
    if (signErr || !signed?.signedUrl) {
      throw new HttpError(502, `Message stored but its attachment could not be prepared for WhatsApp: ${signErr?.message ?? 'no signed url'}`);
    }
    const ct = String(att.content_type || '');
    const attachmentType: WhatsAppLeg['attachmentType'] = ct.startsWith('image/') ? 'image'
      : ct.startsWith('video/') ? 'video'
      : ct.startsWith('audio/') ? 'audio'
      : 'file';
    return { attachmentUrl: signed.signedUrl, attachmentType };
  }));
  if (cards.length) return [...buildWhatsAppCardMessages(cards, body), ...files];
  if (!body) return files.length ? files : [{}];
  const carrier = files.findIndex((f) => f.attachmentType !== 'audio');
  if (carrier < 0) return [{ message: body }, ...files];
  return files.map((f, i) => (i === carrier ? { message: body, ...f } : f))
    .sort((x, y) => Number(!!y.message) - Number(!!x.message));
}

export async function relayWhatsAppLegs(
  db: DbClient,
  opts: {
    messageId: string;
    accountId: string;
    conversationId: string;
    legs: WhatsAppLeg[];
    /** Legs already recorded on the row — a resume skips the ones that went. */
    done: WhatsAppRelayLeg[];
    replyToWamid?: string;
    baseMetadata: Record<string, unknown>;
  },
): Promise<{ legs: WhatsAppRelayLeg[]; failedAt: number | null }> {
  const legs: WhatsAppRelayLeg[] = opts.legs.map((_, i) => opts.done[i] ?? { ok: false });
  let failedAt: number | null = null;
  const write = async (status: 'sent' | 'partial' | 'relay_failed') => {
    const wamids = legs.filter((l) => l.ok && l.wamid).map((l) => String(l.wamid));
    await db.from('inbox_messages').update({
      metadata: {
        ...opts.baseMetadata,
        channel: 'whatsapp',
        wamid: wamids[0] ?? null,
        wamids,
        relay_legs: legs,
        // Explicit failure marker (pipeline convention #1) — emptiness alone is ambiguous, and
        // `partial` is its own word because "some of it reached the customer" is neither.
        delivery_status: status,
      },
    }).eq('id', opts.messageId);
  };
  for (let i = 0; i < opts.legs.length; i++) {
    if (legs[i].ok) continue;
    const res = await sendWhatsAppReply({
      accountId: opts.accountId,
      conversationId: opts.conversationId,
      ...opts.legs[i],
      // Quoting applies to the first send only; the rest follow it.
      replyTo: i === 0 ? opts.replyToWamid : undefined,
    });
    const ok = !!(res as { success?: boolean })?.success;
    legs[i] = ok
      ? { ok: true, wamid: (res as { messageId?: string })?.messageId ?? null }
      : { ok: false, error: String((res as { error?: unknown })?.error ?? 'WhatsApp relay failed') };
    if (!ok) { failedAt = i; break; } // a leg that could not be sent must not be followed by the rest as if it had
    await write(i === opts.legs.length - 1 ? 'sent' : 'partial');
  }
  const okCount = legs.filter((l) => l.ok).length;
  await write(okCount === opts.legs.length ? 'sent' : okCount > 0 ? 'partial' : 'relay_failed');
  return { legs, failedAt };
}

/** What the member is told when a leg failed: which part, and that a retry resumes there. */
export function whatsAppLegFailure(legs: WhatsAppRelayLeg[], failedAt: number, total: number): string {
  const detail = legs[failedAt]?.error ?? 'WhatsApp relay failed';
  const went = legs.filter((l) => l.ok).length;
  if (went === 0) return `Message stored but NOT delivered to WhatsApp: ${detail}`;
  return `Message stored; ${went} of ${total} parts reached WhatsApp and part ${failedAt + 1} did not (${detail}). `
    + 'Press Send again to retry only the missing parts — nothing already delivered is repeated.';
}

/**
 * A retry of a message that was already STORED: resume its WhatsApp legs, or return it as it is.
 *
 * `client_token` is minted by the composer once per send and kept across a failure, so the
 * second click names the first message. A row whose relay is complete is returned unchanged (the
 * first request succeeded and only its response was lost); a row with legs missing gets them
 * sent, and nothing that already went is sent again.
 */
export async function resumeStoredMessage(
  db: DbClient,
  thread: Record<string, unknown>,
  clientToken: string,
  senderUserId: string,
): Promise<Record<string, unknown> | null> {
  const { data: existing } = await db
    .from('inbox_messages').select('*')
    .eq('thread_id', String(thread.id)).eq('metadata->>client_token', clientToken)
    .is('deleted_at', null).limit(1).maybeSingle();
  if (!existing) return null;
  const row = existing as Record<string, unknown>;
  const meta = ((row.metadata as Record<string, unknown> | null) ?? {}) as Record<string, unknown>;
  const status = String(meta.delivery_status ?? '');
  if (status === 'sent') return row;
  if (thread.channel === 'email' || thread.channel === 'social') {
    return await resendStoredRelay(db, thread, row, senderUserId);
  }
  if (thread.channel !== 'whatsapp' || !Array.isArray(meta.relay_legs)) return row;

  const tmeta = (thread.metadata as Json) || {};
  const accountId = String(tmeta.zernio_account_id || '');
  const conversationId = String(tmeta.zernio_conversation_id || '');
  if (!accountId || !conversationId) return row;
  const cards = (Array.isArray(meta.cards) ? meta.cards : []) as InboxCard[];
  const legs = await whatsAppLegsFor(db, (row.body as string | null) ?? null, cards, (row.attachments as Attachment[]) ?? []);
  const { relay_legs: _legs, wamid: _w, wamids: _ws, delivery_status: _ds, channel: _c, ...baseMetadata } = meta;
  const result = await relayWhatsAppLegs(db, {
    messageId: String(row.id), accountId, conversationId, legs,
    done: meta.relay_legs as WhatsAppRelayLeg[], baseMetadata,
  });
  if (result.failedAt !== null) throw new HttpError(502, whatsAppLegFailure(result.legs, result.failedAt, legs.length));
  const { data: fresh } = await db.from('inbox_messages').select('*').eq('id', String(row.id)).maybeSingle();
  return (fresh as Record<string, unknown> | null) ?? row;
}

/** Re-run the email/social relay of a stored row that did not go out; claimed so two retries send once. */
async function resendStoredRelay(
  db: DbClient,
  thread: Record<string, unknown>,
  row: Record<string, unknown>,
  senderUserId: string,
): Promise<Record<string, unknown>> {
  const id = String(row.id);
  const meta = ((row.metadata as Record<string, unknown> | null) ?? {}) as Record<string, unknown>;
  const { data: claimed, error: claimErr } = await db.from('inbox_messages')
    .update({ metadata: { ...meta, delivery_status: 'resending' } })
    .eq('id', id)
    .or('metadata->>delivery_status.is.null,metadata->>delivery_status.eq.relay_failed')
    .select('*');
  if (claimErr) throw new HttpError(500, `Could not resend the message: ${claimErr.message}`);
  const claimedRow = ((claimed as Array<Record<string, unknown>> | null) ?? [])[0];
  if (!claimedRow) throw new HttpError(409, 'This message is already being resent. Refresh the conversation in a moment.');
  const body = (row.body as string | null) ?? null;
  const cards = (Array.isArray(meta.cards) ? meta.cards : []) as InboxCard[];
  try {
    if (thread.channel === 'social') {
      await relaySocialMessage(db, thread, claimedRow, { body, cards });
    } else {
      await relayEmailMessage(db, thread, claimedRow, {
        messageType: String(row.message_type),
        body,
        cards,
        attachments: (row.attachments as Attachment[]) ?? [],
        emailCopies: {
          cc: Array.isArray(meta.email_cc) ? (meta.email_cc as string[]) : [],
          bcc: Array.isArray(meta.email_bcc) ? (meta.email_bcc as string[]) : [],
        },
        signature: typeof meta.email_signature === 'string',
        senderUserId,
      });
    }
  } catch (err) {
    const { error: resetErr } = await db.from('inbox_messages')
      .update({
        metadata: {
          ...relayBaseMetadata(claimedRow),
          delivery_status: 'relay_failed',
          relay_error: (err instanceof Error ? err.message : String(err)).slice(0, 500),
        },
      })
      .eq('id', id).eq('metadata->>delivery_status', 'resending');
    if (resetErr) console.error('[inbox-api] could not record the failed resend', id, resetErr.message);
    throw err;
  }
  await db.from('inbox_messages').update({ metadata: meta })
    .eq('id', id).eq('metadata->>delivery_status', 'resending');
  const { data: fresh } = await db.from('inbox_messages').select('*').eq('id', id).maybeSingle();
  return (fresh as Record<string, unknown> | null) ?? claimedRow;
}
