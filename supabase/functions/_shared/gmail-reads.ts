/** Reads a Gmail message's documents and card once, and keeps the answer in `mail_message_reads`. */
import { gmailFetch } from './gmail-client.ts';
import { base64UrlToBytes, type ParsedGmailMessage } from './mail-mime.ts';
import { attachmentFamily, classifyOne, MAX_DOCUMENT_BYTES, type AttachmentDocument } from './inbox-attachment-intelligence.ts';
import { readMailCard } from './mail-card.ts';
import type { MailCard } from './mailCards.generated.ts';

// deno-lint-ignore no-explicit-any
type Db = any;

const MAX_DOCUMENTS = 6;

export interface GmailRead { documents: Record<string, AttachmentDocument>; card: MailCard | null }

/** Gmail's attachment ids change on every fetch, so a file is known by its name and size. */
export const gmailAttachmentKey = (a: { filename: string; size: number }) => `${a.filename}|${a.size}`;

export async function cachedGmailReads(db: Db, accountId: string, messageIds: string[]): Promise<Map<string, GmailRead>> {
  if (!messageIds.length) return new Map();
  const { data, error } = await db.from('mail_message_reads').select('gmail_message_id, documents, card')
    .eq('account_id', accountId).in('gmail_message_id', messageIds);
  if (error) { console.error('[gmail-reads] cache read failed', error.message); return new Map(); }
  return new Map(((data ?? []) as Array<{ gmail_message_id: string; documents: Record<string, AttachmentDocument>; card: MailCard | null }>)
    .map((r) => [r.gmail_message_id, { documents: r.documents ?? {}, card: r.card }]));
}

export async function readGmailMessage(
  db: Db, token: string,
  args: {
    accountId: string; workspaceId: string; payerUserId: string; messageId: string; sentAt: string | null;
    parsed: ParsedGmailMessage; force?: boolean; card?: boolean;
  },
): Promise<GmailRead> {
  const had = (await cachedGmailReads(db, args.accountId, [args.messageId])).get(args.messageId);
  const documents: Record<string, AttachmentDocument> = { ...(had?.documents ?? {}) };
  const ctx = { userId: args.payerUserId, workspaceId: args.workspaceId, meta: { account_id: args.accountId, gmail_message_id: args.messageId } };
  let wrote = !had;

  const files = args.parsed.attachments.filter((a) => !a.inline).slice(0, MAX_DOCUMENTS);
  for (const a of files) {
    const rec = { name: a.filename, content_type: a.mimeType, size: a.size };
    const family = attachmentFamily(rec);
    const key = gmailAttachmentKey(a);
    if ((family !== 'pdf' && family !== 'image') || a.size > MAX_DOCUMENT_BYTES) continue;
    if (!args.force && documents[key]?.status === 'ok') continue;
    try {
      const r = await gmailFetch(token, `/messages/${args.messageId}/attachments/${encodeURIComponent(a.attachmentId)}`);
      documents[key] = await classifyOne(db, rec, family, base64UrlToBytes(String(r.data ?? '')), ctx);
    } catch (err) {
      documents[key] = { status: 'failed', classified_at: new Date().toISOString(), error: err instanceof Error ? err.message : String(err) };
    }
    wrote = true;
  }

  let card = had?.card ?? null;
  if (args.card !== false && (args.force || card?.status !== 'ok')) {
    card = await readMailCard(db, {
      subject: args.parsed.headers.subject ?? '', text: args.parsed.text, html: args.parsed.html, sentAt: args.sentAt,
    }, ctx, args.force);
    if (card) wrote = true;
  }

  if (wrote) {
    const { error } = await db.from('mail_message_reads').upsert({
      account_id: args.accountId, gmail_message_id: args.messageId, documents, card, read_at: new Date().toISOString(),
    }, { onConflict: 'account_id,gmail_message_id' });
    if (error) console.error('[gmail-reads] read not kept', args.messageId, error.message);
  }
  return { documents, card };
}
