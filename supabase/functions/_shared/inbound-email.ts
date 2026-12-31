/** Inbound email → the unified Inbox. Issue #342 §1–§2. */

// Mapped in supabase/functions/deno.json, like @supabase/supabase-js. MIME parsing has no
// business being hand-rolled: encoded-words, folded headers, nested multiparts and
// quoted-printable are exactly where a bespoke parser silently loses a customer's order.
import PostalMime from 'postal-mime';
import type { DbClient } from './supabase-client.ts';
import { emitFlowEvent, emitFlowEventToWorkspaceRoles, emitInboxMessageEvent } from './flow-events.ts';
import { inboxAutopilotSettings } from './inbox-autopilot.ts';
import { billingUser, enrichInboundAttachments } from './inbox-attachment-intelligence.ts';
import { readMailCard } from './mail-card.ts';
import { activeMailRules, mailFileKey, RULE_COPY_HEADER, runMailRules } from './mail-rules.ts';
import type { MailRuleDocument } from './mailRules.generated.ts';
import { htmlToText } from './crm/leadCapture.ts';
import { runInBackground } from './background.ts';
import { isAutoReply } from './mail-auto-reply.ts';
import { escapeLike } from './searchFold.ts';
import { findExistingParty, findOrCreateParty } from './crm-party.ts';
import { resolveSecret } from './secrets.ts';

/** Private bucket for the raw `.eml`. Registered in `build_storage_reference_set()`. */
export const RAW_EMAIL_BUCKET = 'pdf-documents';
/** Where an INBOUND attachment lands — the PRIVATE bucket (#357 AE-9). */
export const ATTACHMENT_BUCKET = 'pdf-documents';

/** How far back the subject+sender heuristic (ladder step 3) is allowed to look. */
const THREAD_HEURISTIC_DAYS = 30;

export type InboundOutcome =
  | 'routed_inbox'
  | 'rejected_unknown_address'
  | 'dropped_inbound_disabled'
  | 'quarantined_auth_fail'
  | 'suppressed_loop'
  | 'duplicate'
  | 'error';

export interface InboundEnvelope {
  from: string | null;
  to: string | null;
  message_id: string | null;
  subject: string | null;
  size: number | null;
  storage_path?: string | null;
}

/** The address row a message was accepted for. */
interface ResolvedAddress {
  id: string;
  user_id: string;
  workspace_id: string;
  full_address: string;
  auto_reply_enabled: boolean;
  agent_ref: string | null;
}

// ── envelope + addressing helpers ───────────────────────────────────────────────────────────
// Pure and Deno-free, so they live next door and are unit-tested directly
// (tests/unit/inboundEmailAddressing.test.ts). Re-exported here so callers see one module.
export {
  bareAddress,
  normalizeSubject,
  parseMessageIdRefs,
  normalizeMessageId,
  buildOutboundMessageId,
  threadIdFromOurMessageId,
  splitPlusTag,
  threadIdFromTag,
  buildReplyToAddress,
  handleFromIdentity,
  validateChosenLocalPart,
  RESERVED_LOCAL_PARTS,
} from './inbound-email-addressing.ts';
export type { LocalPartRejection } from './inbound-email-addressing.ts';
import {
  bareAddress,
  splitPlusTag,
  threadIdFromTag,
  normalizeSubject,
  parseMessageIdRefs,
  normalizeMessageId,
  threadIdFromOurMessageId,
  handleFromIdentity,
  validateChosenLocalPart,
  canonicalMailbox,
} from './inbound-email-addressing.ts';
import type { LocalPartRejection } from './inbound-email-addressing.ts';

// ── address allocation (touches the database, so it stays here) ────────────────────────────

/** The outcome of asking for an address. `taken` is a normal answer, not a failure. */
export type AddressAllocation =
  | { ok: true; id: string; full_address: string; created: boolean }
  | { ok: false; reason: 'taken'; suggested: string }
  | { ok: false; reason: 'invalid'; detail: LocalPartRejection }
  | { ok: false; reason: 'error'; message: string };

/**
 * Get-or-create this user's inbound address. Local parts are GLOBALLY unique because every tenant
 * shares one receiving domain.
 */
export async function allocateUserEmailAddress(
  db: DbClient,
  args: { userId: string; workspaceId: string; domain: string; localPart?: string | null },
): Promise<AddressAllocation> {
  const { data: existing } = await db
    .from('user_email_addresses')
    .select('id, full_address')
    .eq('user_id', args.userId)
    .maybeSingle();
  if (existing) {
    const row = existing as { id: string; full_address: string };
    return { ok: true, ...row, created: false };
  }

  let local: string;
  if (args.localPart != null && String(args.localPart).trim() !== '') {
    const checked = validateChosenLocalPart(args.localPart);
    if (!checked.ok) return { ok: false, reason: 'invalid', detail: checked.reason };
    local = checked.localPart;
  } else {
    const { data: profile } = await db
      .from('user_profiles').select('full_name, email').eq('user_id', args.userId).maybeSingle();
    const p = (profile as { full_name?: string; email?: string } | null) ?? null;
    local = handleFromIdentity(p?.full_name ?? null, p?.email ?? null);
    // A derived handle can land on a reserved name — `Ada Support` slugs to `support`. Refuse it
    // the same way a typed one is refused, rather than minting an address that speaks for the
    // platform.
    const checked = validateChosenLocalPart(local);
    if (!checked.ok) return { ok: false, reason: 'taken', suggested: local };
  }

  const full = `${local}@${args.domain}`.toLowerCase();
  const { data, error } = await db
    .from('user_email_addresses')
    .insert({
      user_id: args.userId,
      workspace_id: args.workspaceId,
      local_part: local,
      full_address: full,
    })
    .select('id, full_address')
    .single();

  if (!error && data) {
    const row = data as { id: string; full_address: string };
    return { ok: true, ...row, created: true };
  }

  // 23505 on user_id means a concurrent request already allocated for this user — re-read and
  // return theirs. On full_address it means the handle belongs to someone else.
  if (error && error.code === '23505') {
    const { data: raced } = await db
      .from('user_email_addresses').select('id, full_address')
      .eq('user_id', args.userId).maybeSingle();
    if (raced) return { ok: true, ...(raced as { id: string; full_address: string }), created: false };
    return { ok: false, reason: 'taken', suggested: local };
  }

  console.warn('[inbound-email] address allocation failed:', error?.message);
  return { ok: false, reason: 'error', message: error?.message ?? 'unknown' };
}

// ── gates ───────────────────────────────────────────────────────────────────────────────────

/*
 * `AuthResults`, `parseAuthResults` and `dkimAlignedWith` moved to `_shared/email-auth.ts` and
 * are re-exported here so every import site keeps working.
 *
 * They left because THIS module cannot be unit-tested: it imports `flow-events.ts`, which reads
 * `Deno.env` at module load, so vitest cannot load it at all. The DKIM alignment rule is exactly
 * the logic that most needs a test — it is the difference between "a signature verified" and
 * "the sender is who they say" (#357 AE-5) — and it had none.
 */
export type { AuthResults } from './email-auth.ts';
export { parseAuthResults, dkimAlignedWith } from './email-auth.ts';
// Also imported: a re-export does not bind the name locally, and the type is used below.
import type { AuthResults } from './email-auth.ts';

/** True when the message must never be auto-replied to (it is itself automated, or it is us). */
export function isAutomatedSender(headers: Map<string, string>, from: string | null): boolean {
  const autoSubmitted = (headers.get('auto-submitted') || '').toLowerCase();
  if (autoSubmitted && autoSubmitted !== 'no') return true;

  const precedence = (headers.get('precedence') || '').toLowerCase();
  if (['bulk', 'list', 'junk', 'auto_reply'].includes(precedence)) return true;

  if (headers.has('x-auto-response-suppress')) return true;
  if (headers.has('list-unsubscribe') || headers.has('list-id')) return true;

  const addr = bareAddress(from);
  if (!addr) return true; // a null/empty return-path is a bounce
  const local = addr.split('@')[0];
  if (['mailer-daemon', 'postmaster', 'no-reply', 'noreply', 'do-not-reply', 'donotreply'].includes(local)) {
    return true;
  }
  return false;
}

/**
 * Is this sender one of OUR users' platform addresses? Used three ways (#229 §5): never
 * auto-reply to one (the loop guard), attribute the message to that user instead of filing a
 * colleague as a customer, and default the Inbox composer to `internal`.
 */
/** `x@<email_settings.inbox_from_domain>` IS the stored mailbox `x@<INBOUND_EMAIL_DOMAIN>`. */
export async function toInboxMailbox(db: DbClient, address: string | null): Promise<string | null> {
  const [receiving, alias] = await Promise.all([
    resolveSecret(db, 'INBOUND_EMAIL_DOMAIN'),
    db.from('email_settings').select('setting_value').eq('setting_key', 'inbox_from_domain').maybeSingle(),
  ]);
  const receivingDomain = (receiving.value || 'mail.materialshub.gr').trim().toLowerCase();
  const aliasDomain = String((alias.data as { setting_value?: unknown } | null)?.setting_value ?? '').trim().toLowerCase();
  return canonicalMailbox(address, receivingDomain, aliasDomain ? [aliasDomain] : []);
}

export async function isPlatformAddress(db: DbClient, address: string | null): Promise<
  { user_id: string; workspace_id: string } | null
> {
  const addr = await toInboxMailbox(db, address);
  if (!addr) return null;
  const { data } = await db
    .from('user_email_addresses')
    .select('user_id, workspace_id')
    .eq('full_address', addr)
    .maybeSingle();
  return (data as { user_id: string; workspace_id: string } | null) ?? null;
}

// ── ladder 2a: which workspace / user ───────────────────────────────────────────────────────

/**
 * Recipient address → the address row. This is the ONLY thing that selects a tenant. An inactive
 * address resolves to null exactly like a nonexistent one, so a disabled mailbox does not confirm
 * it ever existed.
 */
export async function resolveRecipient(db: DbClient, to: string | null): Promise<ResolvedAddress | null> {
  // Match on the BASE address: replies come back to `basilis+t.<threadId>@…`, which is the same
  // mailbox. Looking up the tagged form verbatim would reject every reply to our own mail.
  const { base } = splitPlusTag(to);
  if (!base) return null;
  const { data, error } = await db
    .from('user_email_addresses')
    .select('id, user_id, workspace_id, full_address, auto_reply_enabled, agent_ref')
    .eq('full_address', base)
    .eq('is_active', true)
    .maybeSingle();
  // null means "no such mailbox" and the Worker bounces it for good, so a failed read must throw.
  if (error) throw new Error(`recipient lookup failed: ${error.message}`);
  return (data as ResolvedAddress | null) ?? null;
}

// ── ladder 2c: which customer ───────────────────────────────────────────────────────────────

export interface ResolvedCustomer {
  contactId: string | null;
  companyId: string | null;
  /** A platform colleague rather than a customer — attributed, never filed in CRM. */
  platformUserId: string | null;
  created: boolean;
}

/**
 * Sender → CRM contact, workspace-scoped. Creates the contact on a miss so an order from a new
 * customer is not dropped, and emits `crm_contact_created` so the "new lead" flow runs for it —
 * the same best-effort emit `zernio-webhook-handler` performs for a WhatsApp lead.
 */
export async function resolveCustomer(
  db: DbClient,
  workspaceId: string,
  fromAddress: string | null,
  fromName: string | null,
  createdBy: string | null,
): Promise<ResolvedCustomer> {
  const addr = bareAddress(fromAddress);
  const empty: ResolvedCustomer = { contactId: null, companyId: null, platformUserId: null, created: false };
  if (!addr) return empty;

  // A colleague emailing in is a member, not a customer. Without this every internal email
  // quietly files a teammate as a lead.
  const platform = await isPlatformAddress(db, addr);
  if (platform) return { ...empty, platformUserId: platform.user_id };

  const existing = await findExistingParty(db, 'crm_contacts', workspaceId, { email: addr }, { nameFallback: 'never' });
  if (existing.status === 'unavailable') throw new Error(`crm_contacts lookup failed: ${existing.message}`);

  let contactId = existing.status === 'duplicate' ? existing.existing.id : null;
  let created = false;

  if (!contactId) {
    if (!createdBy) return empty; // crm_contacts.created_by is NOT NULL
    const made = await findOrCreateParty(db, 'crm_contacts', workspaceId, { email: addr }, {
      name: fromName || addr,
      email: addr,
      created_by: createdBy,
      lead_source: 'email',
    });
    if (made.status === 'unavailable' || made.status === 'failed') {
      console.error('[inbound-email] sender contact not created', workspaceId, made.message);
      return empty;
    }
    contactId = made.id;
    created = made.status === 'created';

    if (created) {
      try {
        await emitFlowEventToWorkspaceRoles(workspaceId, ['owner', 'admin'], 'crm_contact_created', (uid: string) => ({
          type: 'crm_contact_created',
          workspace_id: workspaceId,
          user_id: uid,
          contact_id: contactId,
          contact_name: fromName || addr,
          lead_source: 'email',
          title: 'New email lead',
          body: `${fromName || addr} emailed you.`,
          action_url: `/crm/contacts/${contactId}`,
        }));
      } catch { /* best-effort */ }
    }
  }

  // Company rollup — what makes B2B pricing resolve on the right layer.
  let companyId: string | null = null;
  if (contactId) {
    const { data: link } = await db
      .from('crm_company_contacts')
      .select('company_id')
      .eq('contact_id', contactId)
      .limit(1)
      .maybeSingle();
    companyId = (link as { company_id?: string } | null)?.company_id ?? null;
  }

  return { contactId, companyId, platformUserId: null, created };
}

// ── ladder 2b: which thread ─────────────────────────────────────────────────────────────────

/**
 * Four steps, exact first. Steps 1–2 are deterministic; step 3 is the only fuzzy one and is
 * fenced hard (still `open`, same recipient AND sender, within 30 days) so a stale conversation
 * can never absorb a new one.
 */
export async function resolveThread(
  db: DbClient,
  opts: {
    workspaceId: string;
    toAddress: string;
    fromAddress: string;
    inReplyTo: string | null;
    references: string | null;
    subject: string | null;
  },
): Promise<{ threadId: string | null; matchedBy: 'reply_tag' | 'token' | 'message_id' | 'heuristic' | null }> {
  const refs = parseMessageIdRefs(opts.inReplyTo, opts.references);

  // 0. The recipient tag. We sent `Reply-To: basilis+t.<threadId>@…`, so a reply carries the
  //    thread in the field mail is ROUTED on — the one part of the round trip no intermediary
  //    rewrites. Still workspace-checked: the tag is attacker-supplied like anything else.
  const tagThread = threadIdFromTag(splitPlusTag(opts.toAddress).tag);
  if (tagThread) {
    const { data } = await db
      .from('inbox_threads').select('id')
      .eq('id', tagThread).eq('workspace_id', opts.workspaceId).maybeSingle();
    if ((data as { id?: string } | null)?.id) return { threadId: tagThread, matchedBy: 'reply_tag' };
  }

  // 1. Our own Message-ID token, when the ESP passed our header through unaltered.
  for (const ref of refs) {
    const threadId = threadIdFromOurMessageId(ref);
    if (!threadId) continue;
    const { data } = await db
      .from('inbox_threads')
      .select('id')
      .eq('id', threadId)
      .eq('workspace_id', opts.workspaceId)  // never cross a tenant on a sender-supplied id
      .maybeSingle();
    if ((data as { id?: string } | null)?.id) return { threadId, matchedBy: 'token' };
  }

  // 2. A Message-ID we stored — covers replies to mail we did not originate (the customer
  //    forwarded us into an existing chain) and our own sends before the token existed.
  if (refs.length) {
    const { data } = await db
      .from('inbox_messages')
      .select('thread_id, inbox_threads!inbox_messages_thread_id_fkey!inner(workspace_id)')
      .in('metadata->>email_message_id', refs)
      .eq('inbox_threads.workspace_id', opts.workspaceId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    const threadId = (data as { thread_id?: string } | null)?.thread_id ?? null;
    if (threadId) return { threadId, matchedBy: 'message_id' };
  }

  // 3. Heuristic. Same pair of addresses, same normalized subject, still open, still recent.
  const norm = normalizeSubject(opts.subject);
  if (norm) {
    const since = new Date(Date.now() - THREAD_HEURISTIC_DAYS * 86400_000).toISOString();
    const { data } = await db
      .from('inbox_threads')
      .select('id, subject, metadata, last_message_at')
      .eq('workspace_id', opts.workspaceId)
      .eq('channel', 'email')
      .eq('status', 'open')
      .gte('last_message_at', since)
      .order('last_message_at', { ascending: false })
      .limit(50);
    for (const t of (data || []) as Array<{ id: string; subject: string | null; metadata: Record<string, unknown> }>) {
      const meta = (t.metadata || {}) as { email_to?: string; email_from?: string };
      // Compare the BASE mailbox: metadata stores the untagged address, while opts.toAddress may
      // carry a +t.<threadId> tag that step 0 already tried and failed on.
      if ((meta.email_to || '').toLowerCase() !== (splitPlusTag(opts.toAddress).base || '')) continue;
      if ((meta.email_from || '').toLowerCase() !== opts.fromAddress) continue;
      if (normalizeSubject(t.subject) !== norm) continue;
      return { threadId: t.id, matchedBy: 'heuristic' };
    }
  }

  // 4. New conversation.
  return { threadId: null, matchedBy: null };
}

// ── parsing + persistence ───────────────────────────────────────────────────────────────────

export interface ParsedInbound {
  headers: Map<string, string>;
  from: { address: string | null; name: string | null };
  to: string[];
  cc: string[];
  replyTo: string[];
  subject: string | null;
  messageId: string | null;
  inReplyTo: string | null;
  references: string | null;
  text: string | null;
  html: string | null;
  attachments: Array<{ filename: string; mimeType: string; content: Uint8Array<ArrayBuffer>; size: number; contentId?: string | null }>;
}

function addressList(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  return list.flatMap((a: { address?: string; group?: unknown[] }) => (a.group ? addressList(a.group) : [bareAddress(a.address ?? null)]))
    .filter((x): x is string => !!x);
}

/** Raw RFC822 → the fields the Inbox needs. No interpretation beyond decoding. */
export async function parseRawEmail(raw: ArrayBuffer): Promise<ParsedInbound> {
  // Raw bytes, never base64: string round-trips of a 20 MB part hit the edge limit (546).
  const email = await PostalMime.parse(raw, { attachmentEncoding: 'arraybuffer' });

  const headers = new Map<string, string>();
  for (const h of (email.headers || []) as Array<{ key: string; value: string }>) {
    // postal-mime returns headers in reverse order; first write wins so we keep the topmost
    // (most recently added by the receiving infrastructure) copy of a repeated header.
    if (!headers.has(h.key.toLowerCase())) headers.set(h.key.toLowerCase(), h.value);
  }

  const all = ((email.attachments || []) as Array<{
    filename?: string; mimeType?: string; content?: ArrayBuffer | Uint8Array | string; contentId?: string;
  }>)
    .map((a, i) => {
      const content: Uint8Array<ArrayBuffer> = a.content instanceof ArrayBuffer
        ? new Uint8Array(a.content)
        : a.content instanceof Uint8Array ? new Uint8Array(a.content) : new Uint8Array(0);
      return {
        filename: a.filename || `attachment-${i + 1}`,
        mimeType: a.mimeType || 'application/octet-stream',
        content,
        size: content.byteLength,
        contentId: a.contentId ? a.contentId.trim().replace(/^<|>$/g, '') || null : null,
      };
    })
    .filter((a) => a.size > 0);

  // A forward can carry the same file twice (outer message + the embedded original).
  const seen = new Set<string>();
  const attachments: ParsedInbound['attachments'] = [];
  for (const a of all) {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', a.content));
    const key = `${a.filename}|${Array.from(digest.subarray(0, 12)).join('.')}`;
    if (seen.has(key)) continue;
    seen.add(key);
    attachments.push(a);
  }

  return {
    headers,
    from: {
      address: bareAddress(email.from?.address ?? null),
      name: email.from?.name || null,
    },
    to: addressList(email.to),
    cc: addressList(email.cc),
    replyTo: addressList(email.replyTo),
    subject: email.subject || null,
    messageId: normalizeMessageId(email.messageId),
    inReplyTo: email.inReplyTo || null,
    references: email.references || null,
    text: email.text || null,
    html: email.html || null,
    attachments,
  };
}

/** First active owner/admin of a workspace — the fallback author for rows that need one. */
export async function workspaceOwner(db: DbClient, workspaceId: string): Promise<string | null> {
  const { data } = await db
    .from('workspace_members')
    .select('user_id')
    .eq('workspace_id', workspaceId)
    .in('role', ['owner', 'admin'])
    .eq('status', 'active')
    .limit(1)
    .maybeSingle();
  return (data as { user_id?: string } | null)?.user_id ?? null;
}

/**
 * Store attachments under the prefix #209 already protects (`inbox/{thread_id}/`), so they need
 * no new `build_storage_reference_set()` branch and are prefix-deleted with the thread.
 * Returns `inbox_messages.attachments` entries — a path pair, never a persisted URL.
 */
export async function storeAttachments(
  db: DbClient,
  threadId: string,
  attachments: ParsedInbound['attachments'],
): Promise<Array<Record<string, unknown>>> {
  const out: Array<Record<string, unknown>> = [];
  for (const [i, att] of attachments.entries()) {
    const safeName = att.filename.replace(/[^\w.\-]+/g, '_').slice(0, 120);
    const path = `inbox/${threadId}/${Date.now()}-${i}-${safeName}`;
    const { error } = await db.storage
      .from(ATTACHMENT_BUCKET)
      .upload(path, att.content, { contentType: att.mimeType, upsert: false });
    if (error) {
      /** AN EXPLICIT FAILURE MARKER, not a silent skip (pipeline convention 1, #357 AE-9). */
      console.error(`[inbound-email] attachment "${att.filename}" (${att.mimeType}) failed to store:`, error.message);
      out.push({
        storage_bucket: null,
        storage_object_path: null,
        name: att.filename,
        content_type: att.mimeType,
        size: att.size,
        store_failed: true,
        store_error: error.message,
      });
      continue;
    }
    out.push({
      storage_bucket: ATTACHMENT_BUCKET,
      storage_object_path: path,
      name: att.filename,
      content_type: att.mimeType,
      size: att.size,
      ...(att.contentId ? { content_id: att.contentId } : {}),
    });
  }
  return out;
}

/** Append an outcome row. Envelope + verdict only — never a body (PII stays in the raw .eml). */
export async function logInbound(
  db: DbClient,
  row: {
    workspaceId?: string | null;
    envelope: InboundEnvelope;
    matchedAddressId?: string | null;
    auth?: AuthResults | null;
    outcome: InboundOutcome;
    threadId?: string | null;
    error?: string | null;
  },
): Promise<void> {
  try {
    await db.from('agent_email_inbound_log').insert({
      workspace_id: row.workspaceId ?? null,
      message_id: normalizeMessageId(row.envelope.message_id),
      from_addr: bareAddress(row.envelope.from),
      to_addr: bareAddress(row.envelope.to),
      matched_address_id: row.matchedAddressId ?? null,
      spf: row.auth?.spf ?? null,
      dkim: row.auth?.dkim ?? null,
      dmarc: row.auth?.dmarc ?? null,
      outcome: row.outcome,
      thread_id: row.threadId ?? null,
      storage_path: row.envelope.storage_path ?? null,
      size_bytes: row.envelope.size ?? null,
      error: row.error ?? null,
    });
  } catch (e) {
    console.error('[inbound-email] failed to write the inbound log:', e);
  }
}

/**
 * Already DELIVERED this Message-ID to this address? A run still `processing` is not delivered:
 * it goes to claimInbound, which takes over a stale claim or answers "retry later" for a live one.
 */
export async function alreadyProcessed(
  db: DbClient,
  rawMessageId: string | null,
  matchedAddressId?: string | null,
): Promise<boolean> {
  const messageId = normalizeMessageId(rawMessageId);
  if (!messageId) return false;
  let q = db
    .from('agent_email_inbound_log')
    .select('id')
    .eq('message_id', messageId)
    .in('outcome', ['routed_inbox', 'quarantined_auth_fail']);
  if (matchedAddressId) q = q.eq('matched_address_id', matchedAddressId);
  const { data, error } = await q.limit(1).maybeSingle();
  if (error) throw new Error(`inbound dedupe read failed: ${error.message}`);
  return Boolean((data as { id?: string } | null)?.id);
}

/** A claim older than this is a crashed run, and a retry may take it over. */
const INBOUND_CLAIM_STALE_MS = 10 * 60_000;

export type InboundClaim =
  | { kind: 'claimed'; id: string }
  | { kind: 'duplicate' }
  | { kind: 'unclaimed' };

/**
 * Claim (message_id, address) BEFORE delivery, so a retry that arrives mid-delivery is a duplicate.
 * `unclaimed` means the claim schema is not in place yet (CHECK refuses 'processing'): deliver anyway.
 */
export async function claimInbound(
  db: DbClient,
  row: { workspaceId: string; envelope: InboundEnvelope; matchedAddressId: string },
): Promise<InboundClaim> {
  const messageId = normalizeMessageId(row.envelope.message_id);
  if (!messageId) return { kind: 'unclaimed' };
  const { data, error } = await db.from('agent_email_inbound_log').insert({
    workspace_id: row.workspaceId,
    message_id: messageId,
    from_addr: bareAddress(row.envelope.from),
    to_addr: bareAddress(row.envelope.to),
    matched_address_id: row.matchedAddressId,
    outcome: 'processing',
    storage_path: row.envelope.storage_path ?? null,
    size_bytes: row.envelope.size ?? null,
  }).select('id').single();
  if (!error) return { kind: 'claimed', id: (data as { id: string }).id };
  if (error.code === '23514') return { kind: 'unclaimed' };
  if (error.code !== '23505') throw new Error(`inbound claim failed: ${error.message}`);

  const staleBefore = new Date(Date.now() - INBOUND_CLAIM_STALE_MS).toISOString();
  const { data: taken, error: takeErr } = await db.from('agent_email_inbound_log')
    .update({ created_at: new Date().toISOString(), storage_path: row.envelope.storage_path ?? null })
    .eq('message_id', messageId).eq('matched_address_id', row.matchedAddressId)
    .eq('outcome', 'processing').lt('created_at', staleBefore)
    .select('id');
  if (takeErr) throw new Error(`inbound claim takeover failed: ${takeErr.message}`);
  const stale = ((taken as Array<{ id: string }> | null) ?? [])[0];
  return stale ? { kind: 'claimed', id: stale.id } : { kind: 'duplicate' };
}

/** Settle a claim with the run's outcome; an error releases it so the sender's retry can deliver. */
export async function settleInboundClaim(
  db: DbClient,
  claimId: string,
  result: { outcome: 'routed_inbox' | 'quarantined_auth_fail' | 'error'; threadId?: string | null; auth?: AuthResults | null; error?: string | null },
): Promise<void> {
  const { error } = await db.from('agent_email_inbound_log').update({
    outcome: result.outcome,
    thread_id: result.threadId ?? null,
    spf: result.auth?.spf ?? null,
    dkim: result.auth?.dkim ?? null,
    dmarc: result.auth?.dmarc ?? null,
    error: result.error ?? null,
  }).eq('id', claimId);
  if (error) console.error('[inbound-email] could not settle the inbound claim', claimId, error.message);
}

/**
 * Find-or-create the email thread and post the message. Mirrors the WhatsApp inbound shape in
 * `zernio-webhook-handler` — customer participant (contact-only, never an app account) plus an
 * assign-on-first-message owner participant.
 */
export async function deliverToInbox(
  db: DbClient,
  args: {
    address: ResolvedAddress;
    parsed: ParsedInbound;
    customer: ResolvedCustomer;
    toAddress: string;
    fromAddress: string;
    storagePath: string | null;
    autoReplyAllowed: boolean;
    /** Failed DMARC: a thread of its own, no CRM link, no document intake. */
    quarantined?: boolean;
    /** DMARC pass or a DKIM signature aligned with From. Only then may Reply-To redirect our reply. */
    senderAuthenticated?: boolean;
  },
): Promise<{ threadId: string; created: boolean; senderUnverified: boolean }> {
  const { address, parsed, customer } = args;
  const workspaceId = address.workspace_id;

  const found = args.quarantined ? { threadId: null, matchedBy: null } : await resolveThread(db, {
    workspaceId,
    toAddress: args.toAddress,
    fromAddress: args.fromAddress,
    inReplyTo: parsed.inReplyTo,
    references: parsed.references,
    subject: parsed.subject,
  });

  const meta = {
    // The untagged mailbox. Storing the tagged form would make the heuristic compare a value that
    // differs on every reply, and would leak a thread id into a field used for matching.
    email_to: splitPlusTag(args.toAddress).base ?? args.toAddress,
    email_from: args.fromAddress,
    email_address_id: address.id,
    raw_storage_bucket: RAW_EMAIL_BUCKET,
    raw_storage_path: args.storagePath,
    ...(args.quarantined ? { auth_failed: true } : {}),
  };

  let threadId = found.threadId;
  let created = false;
  let customerParticipantId: string | null = null;
  let senderUnverified = false;

  if (!threadId) {
    // Auto-engage the assistant only when the workspace has explicitly turned it ON and the
    // message is not itself automated — the same rule, from the same place, the WhatsApp path
    // applies. This was `auto_respond !== false`: unset meant yes. See _shared/inbox-autopilot.ts.
    const { autoRespond: workspaceWantsAutopilot } = await inboxAutopilotSettings(db, workspaceId);
    const autoRespond = workspaceWantsAutopilot && args.autoReplyAllowed;

    const { data: thread, error } = await db
      .from('inbox_threads')
      .insert({
        workspace_id: workspaceId,
        thread_type: 'customer',
        channel: 'email',
        subject: parsed.subject || args.fromAddress,
        status: 'open',
        metadata: meta,
        agent_state: autoRespond ? 'active' : 'off',
        agent_id: autoRespond ? (address.agent_ref || 'kai') : null,
        last_message_at: new Date().toISOString(),
        // Mail addressed to a person is theirs to answer.
        assigned_user_id: address.user_id,
        assigned_at: new Date().toISOString(),
      })
      .select('id')
      .single();
    // Throw so the Worker sees a failure and the sending server retries, rather than losing it.
    if (error) throw new Error(`inbox_threads insert failed: ${error.message}`);
    threadId = (thread as { id: string }).id;
    created = true;

    if (args.quarantined) {
      const { error: warnErr } = await db.from('inbox_messages').insert({
        thread_id: threadId, message_type: 'system',
        body: `This email failed sender authentication (DMARC), so it may not be from ${args.fromAddress}. `
          + 'It is not linked to any contact, its attachments were not read, and the assistant will not answer it. '
          + 'Check with the sender another way before acting on it, especially on payment or bank details.',
        metadata: { event: { kind: 'email_auth_failed' } },
      });
      if (warnErr) throw new Error(`inbox_messages (auth warning) insert failed: ${warnErr.message}`);
    }

    if (autoRespond) {
      await db.from('inbox_participants').insert({
        thread_id: threadId, participant_type: 'agent',
        agent_id: address.agent_ref || 'kai', thread_role: 'agent',
      });
      await db.from('inbox_messages').insert({
        thread_id: threadId, message_type: 'system',
        body: 'The AI assistant is responding to new messages on this conversation.',
      });
    }

    if (customer.contactId) {
      const { data: cust, error: custErr } = await db
        .from('inbox_participants')
        .insert({
          thread_id: threadId, participant_type: 'customer',
          contact_id: customer.contactId, thread_role: 'participant',
        })
        .select('id')
        .single();
      if (custErr) throw new Error(`inbox_participants (customer) insert failed: ${custErr.message}`);
      customerParticipantId = (cust as { id: string }).id;
    }

    // The address owner is the thread owner — mail addressed to a person lands on that person.
    const owner = customer.platformUserId && customer.platformUserId !== address.user_id
      ? address.user_id
      : address.user_id;
    const { error: ownerErr } = await db.from('inbox_participants').insert({
      thread_id: threadId, participant_type: 'member', user_id: owner,
      workspace_id: workspaceId, thread_role: 'owner', added_by: owner,
    });
    if (ownerErr) throw new Error(`inbox_participants (owner) insert failed: ${ownerErr.message}`);

    await emitFlowEvent('inbox.thread_assigned', {
      user_id: owner, type: 'inbox_assigned', workspace_id: workspaceId,
      title: 'You were assigned an email conversation',
      body: parsed.subject || args.fromAddress,
      action_url: `/inbox?thread=${threadId}`, thread_id: threadId,
    }).catch(() => {});
  } else {
    if (customer.contactId) {
      const { data: cp } = await db
        .from('inbox_participants').select('id')
        .eq('thread_id', threadId).eq('contact_id', customer.contactId)
        .limit(1).maybeSingle();
      customerParticipantId = (cp as { id?: string } | null)?.id ?? null;
    }
    // Knowing a Message-ID or reply tag is not being on the conversation: a stranger who was
    // CC'd or forwarded our mail must not become the address our replies go to.
    senderUnverified = !(await isThreadParticipant(db, threadId, args.fromAddress, customerParticipantId));
    const { email_from: _from, ...metaWithoutSender } = meta;
    const { error: mergeErr } = await db.rpc('inbox_thread_merge_metadata', {
      p_thread_id: threadId,
      p_patch: senderUnverified ? metaWithoutSender : meta,
    });
    if (mergeErr) throw new Error(`inbox_threads metadata merge failed: ${mergeErr.message}`);
    // `status` is the trigger's (`inbox_message_moves_thread_state`), decided in one place for every channel.
    const { error: bumpErr } = await db.from('inbox_threads')
      .update({ last_message_at: new Date().toISOString() })
      .eq('id', threadId);
    if (bumpErr) throw new Error(`inbox_threads update failed: ${bumpErr.message}`);
    if (senderUnverified) await holdAgentForUnverifiedSender(db, threadId, args.fromAddress);
  }

  const attachments = await storeAttachments(db, threadId, parsed.attachments);

  const { data: insertedMsg, error: msgErr } = await db.from('inbox_messages').insert({
    thread_id: threadId,
    sender_participant_id: customerParticipantId,
    // Plain text in `body`. The HTML stays in metadata and the client shows it only through
    // sanitizeEmailHtml inside a script-less sandboxed frame (EmailHtmlView) — a stranger's
    // markup is never handed to dangerouslySetInnerHTML (invariant 11).
    body: parsed.text || null,
    attachments,
    message_type: 'text',
    metadata: {
      channel: 'email',
      direction: 'incoming',
      email_message_id: parsed.messageId,
      email_in_reply_to: parsed.inReplyTo,
      email_subject: parsed.subject,
      email_from: args.fromAddress,
      email_to: args.toAddress,
      email_to_all: parsed.to,
      email_cc: parsed.cc,
      email_reply_to: parsed.replyTo,
      email_html: parsed.html,
      thread_matched_by: found.matchedBy,
      sender_authenticated: args.senderAuthenticated === true,
      ...(args.quarantined ? { auth_failed: true } : {}),
      ...(senderUnverified ? { sender_unverified: true } : {}),
      ...(isAutoReply({
        autoSubmitted: parsed.headers.get('auto-submitted'), precedence: parsed.headers.get('precedence'),
        xAutoreply: parsed.headers.get('x-autoreply'), xAutorespond: parsed.headers.get('x-autorespond'), subject: parsed.subject,
      }) ? { auto_reply: true } : {}),
    },
  }).select('id').single();
  if (msgErr) throw new Error(`inbox_messages insert failed: ${msgErr.message}`);

  // READ once the email is filed: an emailed invoice is classified (kind, confidence, reason,
  // the printed header facts), so the thread shows what arrived and the assistant is not left
  // saying it "cannot open" a supplier bill. Each attachment ends with a status on the row; a
  // failure here never loses the email. Off the response path: the mail worker is waiting on
  // this call, and a classification is a model round-trip, not a database write.
  if (insertedMsg?.id && !args.quarantined) {
    const messageId = String(insertedMsg.id);
    runInBackground((async () => {
      let documents: MailRuleDocument[] = [];
      try {
        const read = await enrichInboundAttachments(db, { messageId, threadId, workspaceId, attachments });
        documents = read.flatMap((r) => (r.document?.status === 'ok' ? [{ ...r.document, file: mailFileKey(attachments[r.index]) }] : []));
      } catch (err) {
        console.warn('[inbound-email] attachment enrichment failed:', err instanceof Error ? err.message : String(err));
      }
      await readCardAndRunRules(db, { messageId, threadId, workspaceId, ownerUserId: address.user_id, parsed, from: args.fromAddress, to: args.toAddress, attachmentCount: attachments.length, documents });
    })(), `inbound-email-reader:${messageId}`);
  }

  // The message is filed: nothing below may throw, or the sender's retry files it a second time.
  try {
    const { data: members } = await db
      .from('inbox_participants').select('user_id')
      .eq('thread_id', threadId).eq('participant_type', 'member').eq('status', 'active')
      .not('user_id', 'is', null);
    const preview = (parsed.text || parsed.subject || '[no content]').replace(/\s+/g, ' ').slice(0, 200);
    await emitInboxMessageEvent({
      userIds: ((members || []) as Array<{ user_id: string }>).map((m) => m.user_id),
      threadId,
      workspaceId,
      title: `Email · ${parsed.from.name || args.fromAddress}`,
      body: preview,
    });
  } catch (err) {
    console.error('[inbound-email] filed, but the notification failed:', err instanceof Error ? err.message : String(err));
  }

  return { threadId, created, senderUnverified };
}

async function readCardAndRunRules(
  db: DbClient,
  m: {
    messageId: string; threadId: string; workspaceId: string; ownerUserId: string; parsed: ParsedInbound;
    from: string; to: string; attachmentCount: number; documents: MailRuleDocument[];
  },
): Promise<void> {
  const text = m.parsed.text || (m.parsed.html ? htmlToText(m.parsed.html) : '');
  try {
    const payer = await billingUser(db, m.workspaceId);
    const card = payer
      ? await readMailCard(db, { subject: m.parsed.subject || '', text, html: null, sentAt: new Date().toISOString() },
        { userId: payer, workspaceId: m.workspaceId, meta: { message_id: m.messageId, thread_id: m.threadId } })
      : null;
    if (card) {
      const { error } = await db.rpc('inbox_message_merge_metadata', { p_message_id: m.messageId, p_patch: { mail_card: card } });
      if (error) console.warn('[inbound-email] card not kept:', error.message);
    }
  } catch (err) {
    console.warn('[inbound-email] card read failed:', err instanceof Error ? err.message : String(err));
  }
  if (m.parsed.headers.get(RULE_COPY_HEADER.toLowerCase())) return;
  try {
    await runMailRules(db, await activeMailRules(db, m.workspaceId), {
      source: 'inbox', source_key: 'inbox', workspaceId: m.workspaceId, privateTo: null, notifyUserId: m.ownerUserId,
      messageKey: `inbox:${m.messageId}`, from: m.from, fromName: m.parsed.from.name || null,
      to: [...new Set([m.to, ...m.parsed.to, ...m.parsed.cc])], subject: m.parsed.subject || '', text,
      attachmentCount: m.attachmentCount, documents: m.documents,
      ref: { message_id: m.messageId, thread_id: m.threadId }, actionUrl: `/inbox?thread=${m.threadId}`,
    });
  } catch (err) {
    console.error('[inbound-email] email rules did not run:', err instanceof Error ? err.message : String(err));
  }
}

/** Is this sender already on the thread — its recorded counterparty, an earlier sender, or a linked contact? */
async function isThreadParticipant(
  db: DbClient,
  threadId: string,
  fromAddress: string,
  customerParticipantId: string | null,
): Promise<boolean> {
  if (customerParticipantId) return true;
  const sender = fromAddress.toLowerCase();
  if (!sender) return false;
  const { data: thread, error: threadErr } = await db
    .from('inbox_threads').select('metadata').eq('id', threadId).maybeSingle();
  if (threadErr) return false;
  const recorded = String(((thread as { metadata?: Record<string, unknown> } | null)?.metadata ?? {}).email_from ?? '');
  if (recorded.toLowerCase() === sender) return true;
  const { data: earlier, error: earlierErr } = await db
    .from('inbox_messages').select('id')
    .eq('thread_id', threadId).eq('metadata->>direction', 'incoming')
    .ilike('metadata->>email_from', escapeLike(sender))
    .or('metadata->>sender_unverified.is.null,metadata->>sender_unverified.neq.true')
    .limit(1);
  if (earlierErr) return false;
  return ((earlier as unknown[] | null) ?? []).length > 0;
}

/** The assistant does not answer a sender nobody has verified; a person decides. */
async function holdAgentForUnverifiedSender(db: DbClient, threadId: string, fromAddress: string): Promise<void> {
  const { data: paused, error } = await db.from('inbox_threads')
    .update({ agent_state: 'paused' })
    .eq('id', threadId).eq('agent_state', 'active')
    .select('id');
  if (error) {
    console.error('[inbound-email] could not hold the assistant for an unverified sender', threadId, error.message);
    return;
  }
  if (!((paused as unknown[] | null) ?? []).length) return;
  const { error: noteErr } = await db.from('inbox_messages').insert({
    thread_id: threadId,
    message_type: 'system',
    body: `${fromAddress} is not on this conversation. The assistant is paused until someone on the team checks it.`,
    metadata: { agent_paused_reason: 'unverified_sender' },
  });
  if (noteErr) console.error('[inbound-email] could not record the assistant hold', threadId, noteErr.message);
}
