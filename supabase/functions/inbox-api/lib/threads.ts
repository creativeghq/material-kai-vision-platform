import type { DbClient } from '../../_shared/supabase-client.ts';
import { HttpError } from '../../_shared/api-logger.ts';
import { PUBLIC_APP_URL, type Json } from './config.ts';
import { BUSINESS_ROLES, callerRoleInWorkspace, parentWorkspaceId } from './access.ts';

/**
 * Get-or-create a public share token for a customer thread → the `/i/:token` link a member can
 * hand to a customer who has no account yet. Reuses an unclaimed token if one already exists.
 */
/**
 * Lifetime of a customer share link. A conversation link is an invitation, not a standing
 * credential — it exists so one customer can reach one thread while it is being handled.
 */
const SHARE_LINK_TTL_DAYS = 30;

export async function getOrCreateShareLink(
  db: DbClient,
  threadId: string,
  contactId: string | null,
): Promise<string> {
  // Only reuse a token that is still within its lifetime — otherwise "get or create" would
  // keep handing back an expired one forever.
  const nowIso = new Date().toISOString();
  const { data: existing } = await db
    .from('inbox_thread_tokens')
    .select('token')
    .eq('thread_id', threadId)
    .is('claimed_by_user_id', null)
    .gt('expires_at', nowIso)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  let token = (existing as { token?: string } | null)?.token;
  if (!token) {
    // SECURITY: `expires_at` was NEVER written by any code path.
    // The column is nullable, so `t.expires_at` was always NULL and resolveToken's expiry
    // guard — and the "This link has expired" copy — were unreachable decoration. One
    // forwarded /i/:token URL was a permanent, unauthenticated read+write handle on a
    // tenant's customer conversation.
    const expiresAt = new Date(Date.now() + SHARE_LINK_TTL_DAYS * 86_400_000).toISOString();
    const { data: ins, error } = await db
      .from('inbox_thread_tokens')
      .insert({ thread_id: threadId, contact_id: contactId, expires_at: expiresAt })
      .select('token')
      .single();
    if (error) throw new HttpError(500, `Failed to create share link: ${error.message}`);
    token = (ins as { token: string }).token;
  }
  return `${PUBLIC_APP_URL}/i/${token}`;
}

/**
 * Directional add-rule. May `userId` (acting in `thread`) add `target`?
 * `callerRole` is the caller's role in thread.workspace_id (null if not a member).
 */
export async function assertCanAddParticipant(
  db: DbClient,
  opts: {
    operator: boolean;
    callerRole: string | null;
    thread: Record<string, unknown>;
    target: { type: string; user_id?: string; contact_id?: string; agent_id?: string };
  },
): Promise<void> {
  const { operator, callerRole, thread, target } = opts;
  if (operator) return; // operator ↔ everyone

  const wsId = String(thread.workspace_id);
  const threadType = String(thread.thread_type);

  if (!callerRole) throw new HttpError(403, 'You are not a member of this thread\'s workspace');

  // Agents are attached/detached via the `set_agent` action (which manages the agent participant
  // + agent_state), not through add_participant.
  if (target.type === 'agent') {
    throw new HttpError(400, 'Use set_agent to hand a thread to (or take it back from) the assistant.');
  }

  // A client (converted/end-user customer) may only add their dealer/sales team — never
  // other customers, never upstream.
  if (callerRole === 'client') {
    if (target.type !== 'member' || !target.user_id) {
      throw new HttpError(403, 'Customers can only message their dealer/sales team');
    }
    const role = await callerRoleInWorkspace(db, target.user_id, wsId);
    if (!role || role === 'client') {
      throw new HttpError(403, 'Customers can only message members of their own dealer workspace');
    }
    return;
  }

  // Business member (owner/admin/member/staff/sales).
  if (!BUSINESS_ROLES.has(callerRole)) {
    throw new HttpError(403, 'Insufficient role to add participants');
  }

  if (target.type === 'member') {
    if (!target.user_id) throw new HttpError(400, 'member participant requires user_id');
    // Own-workspace member …
    const inWs = await callerRoleInWorkspace(db, target.user_id, wsId);
    if (inWs) return;
    // … or, on an upstream thread, a member of the parent (operator/parent) workspace.
    if (threadType === 'upstream') {
      const parent = await parentWorkspaceId(db, wsId);
      if (parent) {
        const inParent = await callerRoleInWorkspace(db, target.user_id, parent);
        if (inParent) return;
      }
    }
    throw new HttpError(403, 'Target user is not reachable from this thread');
  }

  if (target.type === 'customer') {
    if (threadType !== 'customer') {
      throw new HttpError(400, 'customer participants are only allowed on customer threads');
    }
    if (!target.contact_id) throw new HttpError(400, 'customer participant requires contact_id');
    const { data: contact } = await db
      .from('crm_contacts')
      .select('workspace_id')
      .eq('id', target.contact_id)
      .maybeSingle();
    const ownerWs = (contact as { workspace_id?: string } | null)?.workspace_id;
    // "A dealer with their customers, not their customers with other dealers."
    if (!ownerWs || ownerWs !== wsId) {
      throw new HttpError(403, 'That customer belongs to a different workspace');
    }
    return;
  }

  throw new HttpError(400, `Unknown participant type: ${target.type}`);
}

export async function displayName(db: DbClient, userId: string): Promise<string> {
  const { data } = await db.from('user_profiles').select('full_name, email').eq('user_id', userId).maybeSingle();
  const p = data as { full_name?: string | null; email?: string | null } | null;
  return p?.full_name || p?.email || 'A teammate';
}

/** A timeline event: never relayed, never moves the thread (the state trigger skips system rows). */
export async function recordThreadEvent(db: DbClient, threadId: string, body: string, event: Record<string, unknown>): Promise<void> {
  const { error } = await db.from('inbox_messages').insert({ thread_id: threadId, message_type: 'system', body, metadata: { event } });
  if (error) console.error('[inbox-api] thread event not recorded (non-fatal):', error.message);
}

export const UNASSIGNABLE_ROLES = new Set(['client']);

const RECENT_CONVERSATION_LIMIT = 6;

export const AUTOCOMPLETE_PER_MINUTE = 20;

/** The same customer's other conversations in this workspace, newest first. */
export async function recentConversations(
  db: DbClient,
  thread: Record<string, unknown>,
  contactId: string | null,
  userId: string,
  operator: boolean,
): Promise<Array<Record<string, unknown>>> {
  const workspaceId = String(thread.workspace_id);
  const ids = new Set<string>();
  if (contactId) {
    const { data } = await db.from('inbox_participants').select('thread_id, inbox_threads!inner(workspace_id)')
      .eq('contact_id', contactId).eq('participant_type', 'customer').eq('inbox_threads.workspace_id', workspaceId)
      .order('joined_at', { ascending: false }).limit(50);
    for (const r of (data || []) as Array<{ thread_id: string }>) ids.add(r.thread_id);
  }
  const email = String((thread.metadata as Record<string, unknown> | null)?.email_from ?? '').trim();
  const ors: string[] = [];
  if (ids.size) ors.push(`id.in.(${[...ids].join(',')})`);
  if (email) ors.push(`metadata->>email_from.eq.${pgrstQuote(email)}`);
  if (!ors.length) return [];
  const { data, error } = await db.from('inbox_threads')
    .select('id, subject, channel, status, last_message_at, last_message_preview')
    .eq('workspace_id', workspaceId).neq('id', String(thread.id)).is('archived_at', null)
    .in('thread_type', ['customer', 'upstream'])
    .or(ors.join(','))
    .order('last_message_at', { ascending: false }).limit(RECENT_CONVERSATION_LIMIT);
  if (error) { console.warn('[inbox-api] recent conversations unavailable:', error.message); return []; }
  const rows = (data || []) as Array<Record<string, unknown>>;
  if (operator || !rows.length) return rows;
  const role = await callerRoleInWorkspace(db, userId, workspaceId);
  if (role && BUSINESS_ROLES.has(role)) return rows;
  const { data: mine } = await db.from('inbox_participants').select('thread_id')
    .eq('user_id', userId).eq('status', 'active').in('thread_id', rows.map((r) => String(r.id)));
  const visible = new Set(((mine || []) as Array<{ thread_id: string }>).map((r) => r.thread_id));
  return rows.filter((r) => visible.has(String(r.id)));
}

export const INBOX_CHANNELS = new Set(['internal', 'whatsapp', 'email', 'social']);

export function parseMessageCursor(raw: unknown): { at: string; id: string } | null {
  return parseThreadCursor(raw);
}

export function parseThreadCursor(raw: unknown): { at: string; id: string } | null {
  if (typeof raw !== 'string') return null;
  const [at, id] = raw.split('|');
  if (!at || Number.isNaN(Date.parse(at)) || !/^[0-9a-f-]{36}$/i.test(id ?? '')) return null;
  return { at, id };
}

/** The same rule as SQL `phone_digits_match`: the last 10 digits agree, whatever the formatting. */
function phoneDigitsMatch(stored: unknown, digits: string): boolean {
  const d = String(stored ?? '').replace(/[^0-9]/g, '');
  return d.length >= 10 && digits.length >= 10 && d.slice(-10) === digits.slice(-10);
}

/** A workspace contact whose phone, mobile or `crm_phones` row is this number; throws on a failed read. */
export async function findContactByPhoneDigits(db: DbClient, workspaceId: string, digits: string): Promise<string | null> {
  if (digits.length < 10) return null;
  const last10 = digits.slice(-10);
  const spread = `%${last10.split('').join('%')}%`;
  const [phones, contacts] = await Promise.all([
    db.from('crm_phones').select('contact_id, phone_normalized')
      .eq('workspace_id', workspaceId).not('contact_id', 'is', null)
      .like('phone_normalized', `%${last10}`).limit(20),
    db.from('crm_contacts').select('id, phone, mobile').eq('workspace_id', workspaceId)
      .or(`phone.ilike.${pgrstQuote(spread)},mobile.ilike.${pgrstQuote(spread)}`).limit(20),
  ]);
  if (phones.error) throw new HttpError(500, `Could not check the CRM for this number: ${phones.error.message}`);
  if (contacts.error) throw new HttpError(500, `Could not check the CRM for this number: ${contacts.error.message}`);
  const viaPhones = ((phones.data ?? []) as Array<{ contact_id: string | null; phone_normalized: string | null }>)
    .find((r) => r.contact_id && phoneDigitsMatch(r.phone_normalized, digits));
  if (viaPhones?.contact_id) return viaPhones.contact_id;
  const viaContact = ((contacts.data ?? []) as Array<{ id: string; phone: string | null; mobile: string | null }>)
    .find((c) => phoneDigitsMatch(c.phone, digits) || phoneDigitsMatch(c.mobile, digits));
  return viaContact?.id ?? null;
}

/** A value inside a PostgREST or() list: quoted, so commas and parentheses in it stay literal. */
export function pgrstQuote(value: string): string {
  return `"${value.replace(/["\\]/g, '\\$&')}"`;
}

/** Thread metadata a CLIENT may set (#359 CM-6). */
const CLIENT_SETTABLE_THREAD_METADATA = ['source', 'note', 'tags', 'external_ref'] as const;

/** Keys the RELAY reads. Named so the guard test can assert none of them is settable. */
export const ROUTING_THREAD_METADATA = [
  'email_from', 'email_to', 'contact_phone', 'zernio_conversation_id', 'zernio_account_id',
] as const;

export function pickClientThreadMetadata(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const src = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of CLIENT_SETTABLE_THREAD_METADATA) {
    if (src[key] !== undefined) out[key] = src[key];
  }
  return out;
}

export async function pendingOutreachByThread(db: DbClient, threadIds: string[]): Promise<Map<string, Array<Record<string, unknown>>>> {
  const byThread = new Map<string, Array<Record<string, unknown>>>();
  if (!threadIds.length) return byThread;
  const { data: oRows, error: oErr } = await db.from('mail_scheduled_sends')
    .select('id, inbox_thread_id, send_at, step, sequence_id, summary, payload')
    .in('inbox_thread_id', threadIds).eq('if_no_reply', true).eq('status', 'pending').order('send_at');
  if (oErr) console.error('[inbox-api] pending follow-ups unavailable:', oErr.message);
  for (const r of (oRows || []) as Array<Record<string, unknown>>) {
    const list = byThread.get(String(r.inbox_thread_id)) ?? [];
    const p = (r.payload ?? {}) as Json;
    list.push({ id: r.id, send_at: r.send_at, step: r.step, sequence_id: r.sequence_id, preview: String(p.body ?? r.summary ?? '').slice(0, 140), wa_template: !!p.wa_template });
    byThread.set(String(r.inbox_thread_id), list);
  }
  return byThread;
}
