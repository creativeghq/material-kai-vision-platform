import type { DbClient } from '../../_shared/supabase-client.ts';
import { castSlotForName } from '../../_shared/characterAvatar.generated.ts';
import { HttpError } from '../../_shared/api-logger.ts';
import { emailAddressOf } from '../../_shared/mail-identity.ts';
import { fetchLastInboundAt } from '../../_shared/zernio.ts';
import { DEFAULT_INBOUND_DOMAIN, type Json } from './config.ts';

export function counterpartyEmail(thread: Record<string, unknown>, inboundDomain: string): string | null {
  if (thread.channel !== 'email') return null;
  const meta = (thread.metadata ?? {}) as Json;
  const ours = (a: string | null) => !!a && (a.endsWith(`@${inboundDomain}`) || a.endsWith(`@${DEFAULT_INBOUND_DOMAIN}`));
  const from = emailAddressOf(meta.email_from);
  if (from && !ours(from)) return from;
  const to = emailAddressOf(meta.email_to);
  return to && !ours(to) ? to : null;
}

// ──────────────────────────────────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────────────────────────────────


export const ACTIVE_MEMBER = (s: string | null | undefined) => !s || s === 'active';

export const BUSINESS_ROLES = new Set(['owner', 'admin', 'member', 'staff', 'sales', 'support']);

/** Who a thread is WITH — the active customer participant, earliest joined. */
export function counterpartyParticipantId(
  rows: Array<{ id: string; participant_type: string; status?: string; joined_at?: string | null }>,
): string | null {
  const customers = rows
    .filter((p) => p.participant_type === 'customer' && (!p.status || p.status === 'active'))
    .sort((a, b) => (a.joined_at || '').localeCompare(b.joined_at || '') || a.id.localeCompare(b.id));
  return customers[0]?.id ?? null;
}

/**
 * Which of the 24 cast characters a customer participant wears — derived HERE, for the same
 * reason `counterpartyParticipantId` is.
 */
export function counterpartyAvatarSlot(
  participantId: string | null,
  contactName: string | null | undefined,
  subject: string | null | undefined,
): number | null {
  if (!participantId) return null;
  return castSlotForName(participantId, contactName || subject || null);
}

/** Global platform operator: admin/super_admin global role OR owner/admin of the root workspace. */
export async function isOperator(db: DbClient, userId: string): Promise<boolean> {
  const { data: prof } = await db
    .from('user_profiles')
    .select('roles!user_profiles_role_id_fkey(name)')
    .eq('user_id', userId)
    .maybeSingle();
  const globalRole = (prof as { roles?: { name?: string } } | null)?.roles?.name;
  if (globalRole && ['admin', 'super_admin'].includes(globalRole)) return true;

  const { data: rootMem } = await db
    .from('workspace_members')
    .select('role, workspaces!inner(is_root)')
    .eq('user_id', userId)
    .eq('workspaces.is_root', true)
    .maybeSingle();
  const r = rootMem as { role?: string } | null;
  return !!r && (r.role === 'owner' || r.role === 'admin');
}

/** The caller's role string in a workspace, or null when not an active member. */
export async function callerRoleInWorkspace(
  db: DbClient,
  userId: string,
  workspaceId: string,
): Promise<string | null> {
  const { data } = await db
    .from('workspace_members')
    .select('role, status')
    .eq('user_id', userId)
    .eq('workspace_id', workspaceId)
    .maybeSingle();
  const m = data as { role?: string; status?: string } | null;
  if (!m || !ACTIVE_MEMBER(m.status)) return null;
  return m.role ?? null;
}

export async function parentWorkspaceId(db: DbClient, workspaceId: string): Promise<string | null> {
  const { data } = await db
    .from('workspaces')
    .select('parent_workspace_id')
    .eq('id', workspaceId)
    .maybeSingle();
  return (data as { parent_workspace_id?: string } | null)?.parent_workspace_id ?? null;
}

/** The caller's active participant row in a thread (any participant type), or null. */
export async function callerParticipant(db: DbClient, threadId: string, userId: string) {
  const { data } = await db
    .from('inbox_participants')
    .select('id, participant_type, thread_role, status')
    .eq('thread_id', threadId)
    .eq('user_id', userId)
    .eq('status', 'active')
    .maybeSingle();
  return data as
    | { id: string; participant_type: string; thread_role: string; status: string }
    | null;
}

/**
 * Shared-inbox access resolution — a team inbox, not a single-owner inbox.
 * A thread is reachable when the caller is the platform operator, an explicit active
 * participant, OR a business member of the thread's workspace on a shared customer/upstream
 * thread (sales jump-in). `internal` threads stay strictly participant-scoped — they are
 * private team DMs. `isMember` controls private-note visibility + member-only controls.
 */
export async function resolveThreadAccess(
  db: DbClient,
  userId: string,
  thread: Record<string, unknown>,
  operator: boolean,
): Promise<{
  canRead: boolean;
  isMember: boolean;
  participant: { id: string; participant_type: string; thread_role: string; status: string } | null;
}> {
  const participant = await callerParticipant(db, String(thread.id), userId);
  if (participant) {
    return { canRead: true, isMember: operator || participant.participant_type === 'member', participant };
  }
  if (operator) return { canRead: true, isMember: true, participant: null };
  const threadType = String(thread.thread_type);
  if (threadType === 'customer' || threadType === 'upstream') {
    const role = await callerRoleInWorkspace(db, userId, String(thread.workspace_id));
    if (role && BUSINESS_ROLES.has(role)) return { canRead: true, isMember: true, participant: null };
  }
  return { canRead: false, isMember: false, participant: null };
}

/** A thread you cannot read does not exist, as far as you are concerned (#359 CM-11). */
export function assertThreadVisible(access: { canRead: boolean }): void {
  if (!access.canRead) throw new HttpError(404, 'Conversation not found');
}

/** Get-or-create the caller's member participant row (sales jump-in becomes a real participant). */
export async function ensureMemberParticipant(
  db: DbClient,
  thread: Record<string, unknown>,
  userId: string,
): Promise<string | null> {
  const existing = await callerParticipant(db, String(thread.id), userId);
  if (existing) return existing.id;
  const { data } = await db
    .from('inbox_participants')
    .insert({
      thread_id: thread.id,
      participant_type: 'member',
      user_id: userId,
      workspace_id: thread.workspace_id,
      thread_role: 'participant',
      added_by: userId,
    })
    .select('id')
    .single();
  return (data as { id?: string } | null)?.id ?? null;
}

/**
 * Meta's 24h service window: outside 24h since the customer's last inbound WhatsApp message,
 * only an approved template may be sent. Inbound messages carry metadata.direction='incoming'.
 */
export async function whatsappWindow(
  db: DbClient,
  threadId: string,
  thread?: Record<string, unknown>,
): Promise<{
  open: boolean;
  last_inbound_at: string | null;
  expires_at: string | null;
  source: 'local' | 'provider' | 'unknown';
}> {
  // ONE derivation of "when did the customer last write" (#359 CM-2). This read used to be a
  // private copy: `messaging-api`'s send path grew its own, and two definitions of one fact is how
  // a member's composer and a campaign send come to disagree about whether they may write to
  // somebody. The SQL function is the source for the LOCAL half; the provider fallback below is
  // this function's own enrichment, and stays here because only a thread knows its conversation id.
  const { data: lastLocal } = await db.rpc('whatsapp_thread_last_inbound_at', { p_thread_id: threadId });
  let last = (lastLocal as string | null) ?? null;
  let source: 'local' | 'provider' | 'unknown' = 'local';

  if (!last) {
    // Our mirror is silent. Ask the system that owns the conversation before calling it shut.
    const t = thread ?? await db.from('inbox_threads').select('metadata').eq('id', threadId)
      .maybeSingle().then((r) => (r.data as Record<string, unknown> | null) ?? undefined);
    const meta = ((t?.metadata as Record<string, unknown> | undefined) ?? {});
    const fromProvider = await fetchLastInboundAt({
      accountId: String(meta.zernio_account_id ?? ''),
      conversationId: String(meta.zernio_conversation_id ?? ''),
    });
    if (fromProvider === undefined) {
      // Could not find out. Say so rather than reporting a conversation that has never been
      // written to — the operator reads the difference, and the composer blocks either way.
      return { open: false, last_inbound_at: null, expires_at: null, source: 'unknown' };
    }
    last = fromProvider;
    source = 'provider';
  }

  if (!last) return { open: false, last_inbound_at: null, expires_at: null, source };
  const expires = new Date(new Date(last).getTime() + 24 * 3600 * 1000);
  return { open: expires > new Date(), last_inbound_at: last, expires_at: expires.toISOString(), source };
}

export async function getThreadOrThrow(db: DbClient, threadId: string) {
  const { data } = await db
    .from('inbox_threads')
    .select('*')
    .eq('id', threadId)
    .maybeSingle();
  if (!data) throw new HttpError(404, 'Thread not found');
  return data as Record<string, unknown>;
}

/** First active owner/admin of a workspace — the billing user for agent replies. */
export async function workspaceOwner(db: DbClient, workspaceId: string): Promise<string | null> {
  const { data } = await db
    .from('workspace_members').select('user_id')
    .eq('workspace_id', workspaceId).in('role', ['owner', 'admin']).eq('status', 'active')
    .order('role', { ascending: false }).order('joined_at', { ascending: true })
    .limit(1).maybeSingle();
  return (data as { user_id?: string } | null)?.user_id ?? null;
}
