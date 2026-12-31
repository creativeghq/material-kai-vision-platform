/** What a rule does with an email: send a copy, label it, file its document. */
import type { DbClient } from './supabase-client.ts';
import { escapeHtml } from './html.ts';
import { base64UrlToBytes, bytesToBase64, parseGmailPayload, parseAddress, type GmailPart } from './mail-mime.ts';
import { EMAIL_ADDRESS, gmailAccessToken, gmailFetch, gmailHeader, gmailLabelId, sendPreparedGmail } from './gmail-client.ts';
import { gmailAttachmentKey } from './gmail-reads.ts';
import { htmlToText } from './crm/leadCapture.ts';
import { operatorInboxFrom } from './operator-inbox-from.ts';
import { resolveWorkspaceEmailSender } from './email-sender.ts';
import { mailFileKey, RULE_COPY_HEADER } from './mail-rules.ts';
import { MAIL_COPY_MAX_ADDRESSES, splitAddresses } from './mailRules.generated.ts';
import { INVOICE_MIME, ingestSupplierDocument } from './finance/invoice-extraction.ts';

// deno-lint-ignore no-explicit-any
type Db = any;

const COPY_LIMIT_BYTES = 20 * 1024 * 1024;
const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';

export interface MailActionScope { workspaceId: string; privateTo: string | null; ownerUserId: string | null }

interface Account { id: string; user_id: string; workspace_id: string; email: string; display_name: string | null; status: string; is_shared: boolean }
interface MailFile { key: string; name: string; mime: string; bytes: Uint8Array }
interface LoadedMail {
  from: string; sentAt: string | null; subject: string; text: string; files: MailFile[]; ourMailbox: string | null;
  account: Account | null; inboxMessageId: string | null;
}

type Outcome = Record<string, unknown>;
const skip = (reason: string): Outcome => ({ skipped: true, reason });
const id = (v: unknown) => (typeof v === 'string' && v && !v.includes('{{') ? v : null);

const otherCompany = (data: Record<string, unknown>) => new Set(Array.isArray(data.leave_out) ? data.leave_out.map(String) : []);

/** The mailbox the email came from, when this rule may act on it. */
async function accountOf(db: Db, scope: MailActionScope, data: Record<string, unknown>): Promise<Account | null> {
  const accountId = id(data.account_id);
  if (!accountId) return null;
  const { data: a } = await db.from('mail_accounts')
    .select('id, user_id, workspace_id, email, display_name, status, is_shared').eq('id', accountId).maybeSingle();
  if (!a || a.workspace_id !== scope.workspaceId || a.status !== 'active') return null;
  return a.is_shared || (scope.privateTo && a.user_id === scope.privateTo) ? a as Account : null;
}

async function loadMail(db: Db, scope: MailActionScope, data: Record<string, unknown>, wantFiles: boolean): Promise<LoadedMail | null> {
  if (data.source === 'gmail') {
    const account = await accountOf(db, scope, data);
    const messageId = id(data.gmail_message_id);
    if (!account || !messageId || !/^[0-9a-f]+$/i.test(messageId)) return null;
    const token = await gmailAccessToken(db, account);
    const m = await gmailFetch(token, `/messages/${messageId}?format=full`);
    const parsed = parseGmailPayload((m.payload ?? {}) as GmailPart);
    const files: MailFile[] = [];
    if (wantFiles) {
      for (const a of parsed.attachments.filter((x) => !x.inline)) {
        const r = await gmailFetch(token, `/messages/${messageId}/attachments/${encodeURIComponent(a.attachmentId)}`);
        files.push({ key: gmailAttachmentKey(a), name: a.filename, mime: a.mimeType || 'application/octet-stream', bytes: base64UrlToBytes(String(r.data ?? '')) });
      }
    }
    const from = parseAddress(gmailHeader(m, 'From'));
    return {
      from: [from.name, from.address ? `<${from.address}>` : ''].filter(Boolean).join(' '),
      sentAt: m.internalDate ? new Date(Number(m.internalDate)).toISOString() : null,
      subject: gmailHeader(m, 'Subject'), text: parsed.text ?? (parsed.html ? htmlToText(parsed.html) : ''), files, ourMailbox: null, account,
      inboxMessageId: null,
    };
  }
  const messageId = id(data.message_id);
  if (!messageId) return null;
  const { data: msg, error: msgErr } = await db.from('inbox_messages')
    .select('id, body, attachments, metadata, created_at, inbox_threads!inbox_messages_thread_id_fkey!inner(workspace_id)').eq('id', messageId).is('deleted_at', null).maybeSingle();
  if (msgErr) throw new Error(`the message could not be read: ${msgErr.message}`);
  if (!msg || msg.inbox_threads?.workspace_id !== scope.workspaceId) return null;
  const meta = (msg.metadata ?? {}) as Record<string, unknown>;
  const files: MailFile[] = [];
  if (wantFiles) {
    for (const a of (Array.isArray(msg.attachments) ? msg.attachments : []) as Array<Record<string, unknown>>) {
      if (!a.storage_bucket || !a.storage_object_path) continue;
      const { data: blob, error } = await db.storage.from(String(a.storage_bucket)).download(String(a.storage_object_path));
      if (error || !blob) throw new Error(`"${String(a.name ?? 'attachment')}" could not be read`);
      files.push({ key: mailFileKey(a), name: String(a.name ?? 'attachment'), mime: String(a.content_type ?? 'application/octet-stream'), bytes: new Uint8Array(await blob.arrayBuffer()) });
    }
  }
  return {
    from: String(meta.email_from ?? ''), sentAt: String(msg.created_at), subject: String(meta.email_subject ?? ''),
    text: String(msg.body ?? '') || (meta.email_html ? htmlToText(String(meta.email_html)) : ''),
    files, ourMailbox: id(meta.email_to), account: null, inboxMessageId: messageId,
  };
}

export async function forwardMessage(db: DbClient, scope: MailActionScope, config: Record<string, unknown>, data: Record<string, unknown>): Promise<Outcome> {
  const asked = splitAddresses(String(config.to ?? ''));
  const to = asked.filter((a) => EMAIL_ADDRESS.test(a)).slice(0, MAIL_COPY_MAX_ADDRESSES);
  const notSentTo = asked.filter((a) => !to.includes(a));
  if (!to.length) return skip('no_valid_address_to_copy_to');
  const mail = await loadMail(db, scope, data, config.with_attachments !== false);
  if (!mail) return skip('email_not_found_or_not_allowed');
  let total = 0;
  const left: string[] = [];
  const others = otherCompany(data);
  const files = mail.files.filter((f) => {
    if (others.has(f.key)) return false;
    if (total + f.bytes.byteLength > COPY_LIMIT_BYTES) { left.push(f.name); return false; }
    total += f.bytes.byteLength;
    return true;
  });
  const note = String(config.note ?? '').trim();
  const head = [
    ...(note ? [note, ''] : []),
    ...(left.length ? [`Too large to attach: ${left.join(', ')}`, ''] : []),
    '---------- Forwarded message ----------',
    `From: ${mail.from}`,
    ...(mail.sentAt ? [`Date: ${mail.sentAt.slice(0, 16).replace('T', ' ')} UTC`] : []),
    `Subject: ${mail.subject || '(no subject)'}`, '',
  ].join('\n');
  const text = `${head}\n${mail.text}`.trim();
  const subject = /^(fwd?|πρθ):/i.test(mail.subject) ? mail.subject : `Fwd: ${mail.subject || '(no subject)'}`;
  const headers = { [RULE_COPY_HEADER]: '1' };

  if (mail.account) {
    const sent = await sendPreparedGmail(db, mail.account, {
      to, cc: [], bcc: [], subject, text, thread_id: null, reply_to_message_id: null, headers,
      attachments: files.map((f) => ({ filename: f.name, contentType: f.mime, base64: bytesToBase64(f.bytes) })),
    });
    return { sent: true, to, not_sent_to: notSentTo, from: mail.account.email, attachments: files.length, message_id: sent.message_id, left_out: left, other_company: [...others] };
  }
  const personal = mail.ourMailbox ? await operatorInboxFrom(db, scope.workspaceId, mail.ourMailbox) : null;
  if (!personal && (await resolveWorkspaceEmailSender(db, scope.workspaceId)).source !== 'workspace') {
    throw new Error('email_sender_not_configured: connect your own email sender under Profile → Keys, then approve or re-run this rule.');
  }
  const res = await fetch(`${SUPABASE_URL}/functions/v1/email-api`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'send', to, subject, text, html: `<div style="white-space:pre-wrap">${escapeHtml(text)}</div>`, headers,
      ...(personal ? { from: personal.from, ...(personal.fromName ? { fromName: personal.fromName } : {}) } : {}),
      ...(files.length ? { attachments: files.map((f) => ({ filename: f.name, content: bytesToBase64(f.bytes) })) } : {}),
      emailType: 'agent_reply', workspace_id: scope.workspaceId, tags: { feature: 'mail_rule_copy' },
    }),
  });
  const out = await res.json().catch(() => ({})) as { success?: boolean; error?: string };
  if (!res.ok || out.success === false) throw new Error(`The copy to ${to.join(', ')} was not sent: ${out.error ?? res.status}`);
  return { sent: true, to, not_sent_to: notSentTo, attachments: files.length, left_out: left, other_company: [...others] };
}

export async function labelMessage(db: Db, scope: MailActionScope, config: Record<string, unknown>, data: Record<string, unknown>): Promise<Outcome> {
  const name = String(config.label ?? '').trim().slice(0, 60);
  if (!name) return skip('no_label_named');
  if (data.source === 'gmail') {
    const account = await accountOf(db, scope, data);
    const threadId = id(data.gmail_thread_id);
    if (!account || !threadId || !/^[0-9a-f]+$/i.test(threadId)) return skip('email_not_found_or_not_allowed');
    const token = await gmailAccessToken(db, account);
    const labelId = await gmailLabelId(token, name, true);
    await gmailFetch(token, `/threads/${threadId}/modify`, { method: 'POST', body: JSON.stringify({ addLabelIds: [labelId] }) });
    return { labelled: name };
  }
  const threadId = id(data.thread_id);
  if (!threadId) return skip('unresolved_thread');
  const { data: thread } = await db.from('inbox_threads').select('id').eq('id', threadId).eq('workspace_id', scope.workspaceId).maybeSingle();
  if (!thread) return skip('email_not_found_or_not_allowed');
  const { data: labels, error } = await db.from('inbox_labels').select('id, name').eq('workspace_id', scope.workspaceId);
  if (error) throw new Error(`labels could not be read: ${error.message}`);
  let labelId = (labels as Array<{ id: string; name: string }>).find((l) => l.name.toLowerCase() === name.toLowerCase())?.id;
  if (!labelId) {
    const { data: made, error: mErr } = await db.from('inbox_labels')
      .insert({ workspace_id: scope.workspaceId, name, created_by: scope.ownerUserId }).select('id').single();
    if (mErr) throw new Error(`label "${name}" could not be made: ${mErr.message}`);
    labelId = String(made.id);
  }
  const { error: addErr } = await db.from('inbox_thread_labels')
    .upsert({ thread_id: threadId, label_id: labelId, created_by: null }, { onConflict: 'thread_id,label_id', ignoreDuplicates: true });
  if (addErr) throw new Error(`label "${name}" was not added: ${addErr.message}`);
  return { labelled: name };
}

/** Files the attached invoices with the supplier documents, where a person reviews them. Nothing is booked. */
export async function fileSupplierDocument(db: DbClient, scope: MailActionScope, data: Record<string, unknown>): Promise<Outcome> {
  if (!scope.ownerUserId) return skip('rule_has_no_owner');
  const mail = await loadMail(db, scope, data, true);
  if (!mail) return skip('email_not_found_or_not_allowed');
  const filed: Array<{ name: string; outcome: string; doc_id?: string }> = [];
  const others = otherCompany(data);
  for (const [index, f] of mail.files.entries()) {
    if (others.has(f.key) || !INVOICE_MIME.test(f.mime)) continue;
    const r = await ingestSupplierDocument(db, db, {
      workspaceId: scope.workspaceId, userId: scope.ownerUserId, bytes: f.bytes, mime: f.mime, name: f.name,
      target: { kind: 'create', source: 'email', ...(mail.inboxMessageId ? { origin: { inbox_message_id: mail.inboxMessageId, attachment_index: index } } : {}) },
    });
    if (r.outcome === 'failed') throw new Error(`"${f.name}" was not filed: ${r.error}`);
    filed.push({ name: f.name, outcome: r.outcome, ...('doc_id' in r ? { doc_id: r.doc_id } : {}) });
  }
  return filed.length ? { filed } : skip('no_readable_document_attached');
}
