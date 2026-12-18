// inbox-api — Multi-Tenant Inbox (P1: schema + directional ACL + channel send-router).
// One action-discriminated edge function (merge rule). Two auth branches in one function
// (precedent: moodboard-sheet-share resolves both a JWT and a token path):
//   • JWT actions  — authenticated member/operator/customer-account flows.
//   • Token actions — service-role, unauthenticated; a tokenized customer with scoped
//                     read/reply to ONE thread, plus the token_claim conversion handshake.

import type { DbClient } from '../_shared/supabase-client.ts';
import { jsonResponse as json } from '../_shared/http.ts';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { corsHeaders } from '../_shared/cors.ts';
import { castSlotForName } from '../_shared/characterAvatar.generated.ts';
import { extractLinkPreview } from '../_shared/link-preview.ts';
import { messageUrls } from '../_shared/messageLinks.generated.ts';
import { fetchTextGuarded, SSRFError } from '../_shared/fetch-image.ts';
import { getTrustedClientIp } from '../_shared/client-ip.ts';
import { withApiLogging, HttpError } from '../_shared/api-logger.ts';
import { addCalendarDays } from '../_shared/calendar.ts';
import { sha256hex } from '../_shared/hash.ts';
import { wrapUntrusted } from '../_shared/untrusted.ts';
import {
  generateNumericCode,
  maskEmail,
  mintSenderProof,
  verifySenderProof,
  SENDER_PROOF_TTL_HOURS,
} from '../_shared/thread-sender-proof.ts';
import { authenticate, userHasWorkspaceCapability } from '../_shared/auth.ts';
import { draftMailRule } from '../_shared/mail-rule-builder.ts';
import { emitFlowEvent, emitFlowEventToWorkspaceRoles, emitInboxMessageEvent } from '../_shared/flow-events.ts';
import { inboxAutopilotSettings } from '../_shared/inbox-autopilot.ts';
import { runInBackground } from '../_shared/background.ts';
import { loadEmailSignature, signEmail } from '../_shared/email-signature.ts';
import { emailAddressOf, mailIdentityImages } from '../_shared/mail-identity.ts';
import { operatorInboxFrom } from '../_shared/operator-inbox-from.ts';
import { formatBusinessIdentityForPrompt, resolveBusinessIdentity } from '../_shared/business-identity.ts';
import { brandDraftCheck, loadBrandContext } from '../_shared/brand-context.ts';
import {
  sendWhatsAppReply, sendWhatsAppMessage, setMessageReaction,
  sendSocialCommentReply, sendSocialDirectMessage,
  sendCommentPrivateReply, setCommentHidden, markConversationRead,
  ensureZernioSecrets, fetchLastInboundAt, publicAppUrl, zernioApi,
} from '../_shared/zernio.ts';
import { WHATSAPP_FORM_SCREEN, whatsAppFormToken } from '../_shared/whatsappForms.generated.ts';
import {
  buildEmailCardsHtml, buildEmailCardsText, buildWhatsAppCardMessages, cardPriceLine, cardsPreview,
  fitTextWithCards, INBOX_CARD_MAX, type InboxCard, type InboxCardKind, type WhatsAppCardMessage,
} from '../_shared/inbox-cards.ts';
import { isInboxCardKind } from '../_shared/inboxCardKinds.generated.ts';
import { safeImageSrc } from '../_shared/safeUrl.generated.ts';
import { imageFromMetadata } from '../_shared/product-media.ts';
import { grossFromNet } from '../_shared/money.ts';
import { threadCustomerParty, partyFilter } from '../_shared/inbox-customer-party.ts';
import { listCustomerSalesOrders } from '../_shared/customer-orders.ts';
import { OPERATOR_INSTRUCTION_MAX } from '../_shared/customer-audience.ts';
import {
  allocateUserEmailAddress,
  buildOutboundMessageId,
  buildReplyToAddress,
  resolveCustomer,
} from '../_shared/inbound-email.ts';
import {
  intakeDisplayTotal,
  orderIntakeSettings,
  readIntake,
  runOrderIntake,
  writeIntake,
  type IntakeConfirmation,
  type IntakeItem,
  type OrderIntake,
} from '../_shared/order-intake/index.ts';
import { matchByText, postgrestSafeIlikeTerm } from '../_shared/order-intake/match.ts';
import { defaultVatPercent, resolveLinePrice } from '../_shared/order-intake/price.ts';
import { bootstrapForFunction } from '../_shared/secrets-bootstrap.ts';
import { resolveSecret } from '../_shared/secrets.ts';
import { isWorkspaceEntitled } from '../_shared/entitlement.ts';
import { escapeLike, foldForSearch } from '../_shared/searchFold.ts';
import { runAgentTurn } from '../_shared/agent-chat-once.ts';
import { callClaudeMessages } from '../_shared/ai-client.ts';
import { INBOX_CONVERSATION_INTENTS } from '../_shared/inboxConversationIntents.generated.ts';
import { INBOX_DOCUMENT_KINDS } from '../_shared/inboxDocumentKinds.generated.ts';
import { handoffSince, stripQuotedEmail, TRANSCRIPT_MESSAGE_MAX } from '../_shared/inbox-conversation.ts';
import { escapeHtml } from '../_shared/html.ts';
import { hasEmailMarkup, renderEmailMarkup } from '../_shared/emailMarkup.generated.ts';
import { withTrackingPixel } from '../_shared/mail-tracking.ts';
import { debitExternalServiceCredits } from '../_shared/credit-utils.ts';
import { priceWhatsAppMessage } from '../_shared/whatsapp-rates.ts';
import { isFixtureWorkspace } from '../_shared/fixture-guard.ts';
import {
  orderedTemplateParams, refundWhatsAppCredits, renderTemplate, resolveSendableTemplate, toE164, whyNotSendable,
} from '../_shared/whatsapp-templates.ts';
import { vatPctForCat } from '../_shared/vatVocabulary.generated.ts';
import { CRM_VAT_COLUMN, normalizeVat } from '../_shared/crm/vatNormalize.generated.ts';
import { describeAttachmentForAssistant, enrichInboundAttachments } from '../_shared/inbox-attachment-intelligence.ts';
import { readMailCard } from '../_shared/mail-card.ts';
import type { MailCard } from '../_shared/mailCards.generated.ts';
import { reserveCredits, refundCredits, settleCredits } from '../_shared/credit-reserve.ts';
import { resolveTokenPrice, usageCostUsd, type UsageLike } from '../_shared/ai-logger.ts';
import { tool } from 'npm:ai@6';
import { z } from 'npm:zod@3';
import { getAgentSystemPrompt, loadPrompt } from '../_shared/prompt-utils.ts';
import { parseOutreachSteps } from '../_shared/outreach-steps.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || '';
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';

const ATTACHMENT_BUCKET = 'pdf-documents';
const LEGACY_ATTACHMENT_BUCKET = 'generation-images';
const DEFAULT_INBOX_AGENT_ID = 'kai';
/** Receiving domain for inbound mail (#342). Overridable via the INBOUND_EMAIL_DOMAIN secret. */
const DEFAULT_INBOUND_DOMAIN = 'mail.materialshub.gr';
// Base URL for customer-facing links the agent may hand out (e.g. invoice pay links).
const PUBLIC_APP_URL = (Deno.env.get('PUBLIC_APP_URL') || 'https://app.materialshub.gr').replace(/\/+$/, '');

type Json = Record<string, unknown>;

function counterpartyEmail(thread: Record<string, unknown>, inboundDomain: string): string | null {
  if (thread.channel !== 'email') return null;
  const meta = (thread.metadata ?? {}) as Json;
  const ours = (a: string | null) => !!a && (a.endsWith(`@${inboundDomain}`) || a.endsWith(`@${DEFAULT_INBOUND_DOMAIN}`));
  const from = emailAddressOf(meta.email_from);
  if (from && !ours(from)) return from;
  const to = emailAddressOf(meta.email_to);
  return to && !ours(to) ? to : null;
}

interface Attachment {
  storage_bucket: string;
  storage_object_path: string;
  name?: string;
  content_type?: string;
  size?: number;
}

// ──────────────────────────────────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────────────────────────────────


const ACTIVE_MEMBER = (s: string | null | undefined) => !s || s === 'active';
const BUSINESS_ROLES = new Set(['owner', 'admin', 'member', 'staff', 'sales', 'support']);

/** Who a thread is WITH — the active customer participant, earliest joined. */
function counterpartyParticipantId(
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
function counterpartyAvatarSlot(
  participantId: string | null,
  contactName: string | null | undefined,
  subject: string | null | undefined,
): number | null {
  if (!participantId) return null;
  return castSlotForName(participantId, contactName || subject || null);
}

/** Global platform operator: admin/super_admin global role OR owner/admin of the root workspace. */
async function isOperator(db: DbClient, userId: string): Promise<boolean> {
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
async function callerRoleInWorkspace(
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

async function parentWorkspaceId(db: DbClient, workspaceId: string): Promise<string | null> {
  const { data } = await db
    .from('workspaces')
    .select('parent_workspace_id')
    .eq('id', workspaceId)
    .maybeSingle();
  return (data as { parent_workspace_id?: string } | null)?.parent_workspace_id ?? null;
}

/** The caller's active participant row in a thread (any participant type), or null. */
async function callerParticipant(db: DbClient, threadId: string, userId: string) {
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
async function resolveThreadAccess(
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
function assertThreadVisible(access: { canRead: boolean }): void {
  if (!access.canRead) throw new HttpError(404, 'Conversation not found');
}

/** Get-or-create the caller's member participant row (sales jump-in becomes a real participant). */
async function ensureMemberParticipant(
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
async function whatsappWindow(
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

function labelRulePatch(payload: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const words = (v: unknown, max: number) => (Array.isArray(v) ? [...new Set(v.map((x) => String(x).trim()).filter(Boolean))].slice(0, max) : []);
  if (payload.auto_keywords !== undefined) out.auto_keywords = words(payload.auto_keywords, 30).map((w) => w.slice(0, 60));
  if (payload.auto_channels !== undefined) out.auto_channels = words(payload.auto_channels, 6).filter((c) => INBOX_CHANNELS.has(c));
  if (payload.ai_instruction !== undefined) {
    const t = typeof payload.ai_instruction === 'string' ? payload.ai_instruction.trim().slice(0, 500) : '';
    out.ai_instruction = t || null;
  }
  return out;
}

async function getThreadOrThrow(db: DbClient, threadId: string) {
  const { data } = await db
    .from('inbox_threads')
    .select('*')
    .eq('id', threadId)
    .maybeSingle();
  if (!data) throw new HttpError(404, 'Thread not found');
  return data as Record<string, unknown>;
}

/** First active owner/admin of a workspace — the billing user for agent replies. */
async function workspaceOwner(db: DbClient, workspaceId: string): Promise<string | null> {
  const { data } = await db
    .from('workspace_members').select('user_id')
    .eq('workspace_id', workspaceId).in('role', ['owner', 'admin']).eq('status', 'active')
    .order('role', { ascending: false }).order('joined_at', { ascending: true })
    .limit(1).maybeSingle();
  return (data as { user_id?: string } | null)?.user_id ?? null;
}

/** Rows a customer projection never returns: private notes AND team-only system events. */
const CUSTOMER_HIDDEN_MESSAGE_TYPES = '(note,system)';

/** An inbound message older than this is history, not something the assistant should answer now. */
const AGENT_REPLY_MAX_AGE_MS = 60 * 60_000;

/** A customer cannot sign a private-bucket object themselves, so the server hands them a URL. */
async function signAttachmentsForCustomer(db: DbClient, messages: Array<Record<string, unknown>>): Promise<void> {
  await Promise.all(messages.map(async (m) => {
    if (!Array.isArray(m.attachments)) return;
    m.attachments = await Promise.all((m.attachments as Array<Record<string, unknown>>).map(async (a) => {
      const bucket = typeof a?.storage_bucket === 'string' ? a.storage_bucket : '';
      const path = typeof a?.storage_object_path === 'string' ? a.storage_object_path : '';
      if (!bucket || !path) return a;
      const { data } = await db.storage.from(bucket).createSignedUrl(path, 3600);
      return data?.signedUrl ? { ...a, url: data.signedUrl } : a;
    }));
  }));
}

/** Compare-and-set on the inbound message: exactly one run may answer it. */
async function claimInboundForAgentReply(db: DbClient, messageId: string): Promise<boolean> {
  const { data: row, error: readErr } = await db.from('inbox_messages')
    .select('metadata').eq('id', messageId).maybeSingle();
  if (readErr || !row) return false;
  const meta = ((row as { metadata?: Json | null }).metadata ?? {}) as Json;
  if (meta.agent_reply_claimed_at) return false;
  const { data: claimed, error } = await db.from('inbox_messages')
    .update({ metadata: { ...meta, agent_reply_claimed_at: new Date().toISOString() } })
    .eq('id', messageId)
    .is('metadata->>agent_reply_claimed_at', null)
    .select('id');
  if (error) {
    console.warn('[inbox-api] agent reply claim failed:', error.message);
    return false;
  }
  return (claimed as unknown[] | null)?.length === 1;
}

type InboxAgentSettings = { autoRespond: boolean; allowAccountData: boolean };

const AGENT_NO_CREDITS = 'agent_no_credits';

/** Per-workspace inbox-agent config: `auto_respond` defaults OFF, `allow_account_data` ON. */
async function inboxAgentSettings(db: DbClient, workspaceId: string): Promise<InboxAgentSettings> {
  // Delegated, not restated. This was the fourth hand-written copy of `auto_respond !== false`
  // and they have to agree: the WhatsApp webhook decides whether a thread is BORN handed to the
  // assistant, and this decides the same for a thread created through the API. One saying yes
  // where the other says no is a workspace where autopilot depends on which door the customer
  // came through. See _shared/inbox-autopilot.ts for what the default is and why.
  return await inboxAutopilotSettings(db, workspaceId);
}

/**
 * The customer this thread is about: the active customer participant's CRM contact + their
 * company. Delegates to the ONE derivation (`_shared/inbox-customer-party.ts`) that the context
 * rail, the card resolver and agent-chat's account scope also read — three copies of this had
 * drifted into three different companies for one contact.
 */
async function resolveThreadCustomerScope(
  db: DbClient,
  threadId: string,
): Promise<{ contactId: string | null; companyId: string | null }> {
  const party = await threadCustomerParty(db, threadId);
  return { contactId: party.contactId, companyId: party.companyId };
}

/** Editable inbox-agent persona/policy — `prompts` row (prompt_type='agent', category='inbox'). */
async function loadInboxAgentPersona(db: DbClient): Promise<string> {
  return await getAgentSystemPrompt(db, 'inbox');
}

/**
 * Phase-2 agent takeover (§9). When a thread is `agent_state='active'`, an inbound customer message
 * triggers an AI reply: it can look up THIS customer's own account (statement/aging, open invoices +
 * pay links, quotes & projects) via read-only thread-scoped tools, then posts the answer as
 * message_type='agent', billed to the workspace pool (or owner personal) via debit_credits. Available to every
 * workspace (no module gate); every reply costs credits and is skipped (left for a human) when the
 * owner can't pay. Only fires on a fresh inbound CUSTOMER message (loop/takeover guard below).
 */
/**
 * Order intake (#342 §3). Runs immediately BEFORE `maybeRunAgentReply` at every place an inbound
 * customer message lands, so both channels get it from one chokepoint and neither webhook needed
 * a change.
 */
async function maybeRunOrderIntake(db: DbClient, threadId: string): Promise<void> {
  try {
    const thread = await getThreadOrThrow(db, threadId);
    const workspaceId = String(thread.workspace_id);

    const settings = await orderIntakeSettings(db, workspaceId);
    if (!settings.enabled) return;

    // Loop / human-takeover guard, identical to maybeRunAgentReply's.
    const { data: history } = await db
      .from('inbox_messages')
      .select('message_type, sender_participant_id')
      .eq('thread_id', threadId)
      .is('deleted_at', null)
      .not('message_type', 'in', '(note,system)')
      .order('created_at', { ascending: false })
      .limit(1);
    const latest = ((history || []) as Array<{ message_type: string; sender_participant_id: string | null }>)[0];
    if (!latest || latest.message_type !== 'text' || !latest.sender_participant_id) return;
    const { data: sender } = await db.from('inbox_participants')
      .select('participant_type').eq('id', latest.sender_participant_id).maybeSingle();
    if ((sender as { participant_type?: string } | null)?.participant_type !== 'customer') return;

    const owner = await workspaceOwner(db, workspaceId);
    if (!owner) return;

    const scope = await resolveThreadCustomerScope(db, threadId);
    const result = await runOrderIntake(db, {
      threadId,
      workspaceId,
      channel: String(thread.channel),
      ownerUserId: owner,
      contactId: scope.contactId,
      companyId: scope.companyId,
      settings,
    });

    // Log the no-op reason too. "Intake never fires" must be diagnosable rather than silent —
    // an empty result and a disabled toggle look identical from the outside otherwise.
    if (!result.ran) {
      console.log(`[inbox-api] order intake skipped on ${threadId}: ${result.reason}`);
      return;
    }

    // A proposal is a business event: tell the people who can approve it.
    await emitFlowEventToWorkspaceRoles(
      workspaceId, ['owner', 'admin'], 'inbox.order_intake_ready',
      (uid: string) => ({
        type: 'inbox_order_intake', user_id: uid, workspace_id: workspaceId,
        thread_id: threadId,
        title: 'An order arrived in the Inbox',
        body: `${result.intake?.items.length ?? 0} line(s) read from a ${thread.channel} conversation — review and approve.`,
        action_url: `/inbox?thread=${threadId}`,
      }),
    ).catch(() => {});
  } catch (e) {
    console.warn('[inbox-api] order intake failed:', e instanceof Error ? e.message : String(e));
  }
}

async function maybeRunAgentReply(db: DbClient, threadId: string): Promise<void> {
  try {
    const thread = await getThreadOrThrow(db, threadId);
    if (thread.agent_state !== 'active') return;
    const workspaceId = String(thread.workspace_id);

    // System rows are excluded too: an auto-label event landing first must not cancel the reply.
    const { data: history } = await db
      .from('inbox_messages')
      .select('id, body, message_type, sender_participant_id, metadata, created_at')
      .eq('thread_id', threadId)
      .is('deleted_at', null)
      .not('message_type', 'in', '(note,system)')
      .order('created_at', { ascending: false })
      .limit(20);
    const rows = (history || []) as Array<{
      id: string; body: string | null; message_type: string; sender_participant_id: string | null; metadata: Json | null;
      created_at: string;
    }>;

    // Loop / human-takeover guard: only answer when the most recent message is a fresh inbound
    // CUSTOMER text. Skip if it was the assistant (already replied), a member (staff is handling),
    // or a system event — prevents double-replies, billing loops, and talking over a human.
    const latest = rows[0];
    if (!latest || latest.message_type !== 'text') return;

    if (latest.sender_participant_id) {
      const { data: latestSender } = await db.from('inbox_participants')
        .select('participant_type').eq('id', latest.sender_participant_id).maybeSingle();
      if ((latestSender as { participant_type?: string } | null)?.participant_type !== 'customer') return;
    } else {
      // An EXTERNAL author with no participant row. Social counterparties are a handle with
      // neither phone nor email and they never read this inbox, so they get no participant row
      // — and this guard, which proved "is a customer" by looking one up, therefore rejected
      // every social message and the agent could never answer one. `direction: 'incoming'` on
      // the message is the equivalent proof: our own relay always writes 'outgoing'.
      if ((latest.metadata as Json | null)?.direction !== 'incoming') return;
    }

    if (Date.now() - Date.parse(latest.created_at) > AGENT_REPLY_MAX_AGE_MS) return;

    const owner = await workspaceOwner(db, workspaceId);
    if (!owner) return;

    if (!(await claimInboundForAgentReply(db, latest.id))) return;

    if (thread.channel === 'whatsapp' && !(await whatsappWindow(db, threadId, thread)).open) {
      const { error: noteErr } = await db.from('inbox_messages').insert({
        thread_id: threadId,
        message_type: 'system',
        body: 'The assistant did not answer: the WhatsApp 24-hour window is closed — only an approved template can be sent.',
        metadata: { agent_reply_error: 'whatsapp_window_closed' },
      });
      if (noteErr) console.error('[inbox-api] could not record the skipped agent reply:', noteErr.message);
      return;
    }

    // ── Billing ──────────────────────────────────────────────────────────
    // No debit here any more, and no refund, because there is nothing left to refund.
    let replyText: string;
    try {
      replyText = await buildAgentDraft(db, thread, { userId: owner, task: 'inbox_agent_reply' });
    } catch (draftErr) {
      // Visible to the team (a system row is never relayed), so a dead assistant is not mistaken for a quiet one.
      const reason = draftErr instanceof Error ? draftErr.message : String(draftErr);
      const { error: noteErr } = await db.from('inbox_messages').insert({
        thread_id: threadId,
        message_type: 'system',
        body: reason.startsWith(AGENT_NO_CREDITS)
          ? 'The assistant could not answer this message (not enough credits) — it needs a person.'
          : 'The assistant could not answer this message — it needs a person.',
        metadata: { agent_reply_error: reason.slice(0, 300) },
      });
      if (noteErr) console.error('[inbox-api] could not record the failed agent reply:', noteErr.message);
      throw draftErr;
    }

    // A member may have taken over, or the turn handed off, while it ran. Once the thread is not
    // `active`, only this turn's own handoff with send_reply=true lets the text out.
    const fresh = await getThreadOrThrow(db, threadId);
    if (fresh.agent_state !== 'active') {
      const { data: since } = await db.from('inbox_messages')
        .select('message_type, created_at, metadata')
        .eq('thread_id', threadId).eq('message_type', 'system').gte('created_at', latest.created_at);
      const handoff = handoffSince((since || []) as Array<{ message_type: string; created_at: string; metadata: unknown }>, latest.created_at);
      if (!handoff?.send_reply) return;
    }
    if (!replyText) return;

    const brandCheck = brandDraftCheck(await loadBrandContext(db, workspaceId), replyText);
    if (!brandCheck.checked || brandCheck.avoid_hits.length) {
      const { error: heldErr } = await db.from('inbox_messages').insert({
        thread_id: threadId,
        message_type: 'system',
        body: brandCheck.checked
          ? `The assistant's reply was held: it uses words on the brand avoid list (${brandCheck.avoid_hits.join(', ')}) — it needs a person.`
          : "The assistant's reply was held: the brand avoid list could not be checked — it needs a person.",
        metadata: { agent_reply_error: 'brand_avoid_list', avoid_hits: brandCheck.avoid_hits, held_reply: replyText.slice(0, 4000) },
      });
      if (heldErr) console.error('[inbox-api] could not record the held agent reply:', heldErr.message);
      return;
    }

    const { data: answered, error: answeredErr } = await db.from('inbox_messages')
      .select('id').eq('thread_id', threadId).eq('message_type', 'agent').is('deleted_at', null)
      .gt('created_at', latest.created_at).limit(1);
    if (answeredErr || (answered as unknown[] | null)?.length) return;

    // The agent participant (created when the thread was handed over / auto-engaged).
    const { data: agentP } = await db
      .from('inbox_participants').select('id')
      .eq('thread_id', threadId).eq('participant_type', 'agent').eq('status', 'active')
      .limit(1).maybeSingle();

    try {
      await insertMessageAndNotify(db, {
        thread,
        senderParticipantId: (agentP as { id?: string } | null)?.id ?? null,
        body: replyText,
        attachments: [],
        messageType: 'agent',
        senderUserId: null,
        senderLabel: 'Assistant',
      });
    } catch (postErr) {
      throw postErr;
    }
  } catch (e) {
    console.warn('[inbox-api] agent reply failed:', e instanceof Error ? e.message : String(e));
  }
}

/** A file the model cannot open, named so it can at least say what arrived. */
interface TranscriptAttachment { name?: string; filename?: string; type?: string; mime_type?: string }

/** The conversation as the model reads it. */
const PROVIDER_PLACEHOLDER_BODIES = new Set(['[unsupported message]', '[unsupported]', '[media]']);

async function buildTranscript(
  db: DbClient,
  threadId: string,
  rows: Array<{
    body: string | null; message_type: string; attachments: Json | null; sender_participant_id: string | null;
    metadata?: Json | null;
  }>,
): Promise<string> {
  // One read for every speaker in the window, rather than one per message.
  const { data: parts } = await db.from('inbox_participants')
    .select('id, participant_type').eq('thread_id', threadId);
  const typeById = new Map<string, string>(
    ((parts || []) as Array<{ id: string; participant_type: string }>)
      .map((p) => [p.id, p.participant_type]),
  );

  const speaker = (m: { message_type: string; sender_participant_id: string | null }): string => {
    if (m.message_type === 'agent') return 'Assistant (you, earlier)';
    if (m.message_type === 'system') return 'System';
    const t = m.sender_participant_id ? typeById.get(m.sender_participant_id) : undefined;
    if (t === 'customer') return 'Customer';
    if (t === 'member') return 'Our team';
    if (t === 'agent') return 'Assistant (you, earlier)';
    // No participant row. Social counterparties never get one (a handle with no phone and no
    // email), so an external author is the likeliest reading — but it is a guess, and the label
    // says so rather than picking a side.
    return 'Customer (unidentified sender)';
  };

  // What the row holds is what the model is told. A transcribed voice note is quoted as the
  // customer's words; a classified document is named for what it is, with the printed facts;
  // anything unread keeps the honest "you cannot open it". One derivation, in the module that
  // wrote the verdict, so the transcript cannot describe an attachment differently from the row.
  const files = (raw: Json | null): string => {
    const list = Array.isArray(raw) ? (raw as TranscriptAttachment[]) : [];
    const lines = list
      .slice(0, 5)
      .map((a) => describeAttachmentForAssistant(a as Record<string, unknown>))
      .filter((s): s is string => typeof s === 'string' && s.length > 0);
    return lines.length ? ` ${lines.join(' ')}` : '';
  };

  // The catalog cards a message carried, as the customer saw them (name and the price line they
  // were quoted). Without this a cards-only message reads as "sent something with no text" and
  // the assistant does not know what was just offered, or at what price.
  const offered = (meta: Json | null | undefined): string => {
    const cards = (meta as { cards?: unknown } | null)?.cards;
    if (!Array.isArray(cards) || !cards.length) return '';
    const items = (cards as Array<{ name?: string; price_line?: string }>)
      .slice(0, INBOX_CARD_MAX)
      .map((c) => `${c.name ?? 'item'}${c.price_line ? ` — ${c.price_line}` : ''}`);
    return ` [offered: ${items.join('; ')}]`;
  };

  return rows.slice().reverse().map((m) => {
    const meta = (m.metadata || {}) as { channel?: string; direction?: string };
    let raw = (m.body || '').trim();
    let quotedNote = '';
    if (meta.channel === 'email' && meta.direction === 'incoming') {
      const stripped = stripQuotedEmail(raw);
      raw = stripped.text;
      if (stripped.quoted) quotedNote = ' [earlier messages they quoted are omitted]';
    }
    if (raw.length > TRANSCRIPT_MESSAGE_MAX) raw = `${raw.slice(0, TRANSCRIPT_MESSAGE_MAX)} [… cut, message continues]`;
    const cards = offered(m.metadata);
    let body = raw;
    if (!raw) {
      body = cards ? '' : '[sent something with no text]';
    } else if (PROVIDER_PLACEHOLDER_BODIES.has(raw.toLowerCase())) {
      body = '[sent a file or media that did not reach us in a readable form — these are NOT their '
        + 'words, so do not quote them back or argue about them]';
    }
    return `${speaker(m)}: ${body}${quotedNote}${cards}${files(m.attachments)}`;
  }).join('\n');
}

/**
 * Generate the agent's next-reply draft for a thread — the shared brain behind both the auto-reply
 * (maybeRunAgentReply) and the member-initiated "help me write" suggestion (suggest_reply action).
 * Pure: reads the transcript + (injection-proof, thread-scoped) account tools and returns the text.
 * Does NOT post, bill, or guard — the callers own that.
 */
/**
 * `billedTo` is who the draft is FOR, and which of the two entry points asked for it.
 *
 * Both callers debit credits — the auto-reply bills the workspace owner as `inbox_agent_reply`,
 * "help me write" bills the requesting member as `inbox_agent_suggest` — and neither told the AI
 * usage log any of it. So the rows landed with no user, no workspace, and BOTH labelled
 * `inbox_agent_reply`, which meant `credit_transactions` and `ai_usage_logs` disagreed about which
 * feature had run. The workspace is read off the thread below; the rest has to be passed.
 */
/** What the composer was showing when the member started typing, next to what they sent. */
function agentDraftStamp(draftText: unknown, sentBody: string | null, userId: string) {
  const text = typeof draftText === 'string' ? draftText.trim().slice(0, 8000) : '';
  if (!text || !sentBody?.trim()) return undefined;
  const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();
  return { text, edited: norm(text) !== norm(sentBody), sent_by: userId };
}

async function buildAgentDraft(
  db: DbClient,
  thread: Record<string, unknown>,
  billedTo: {
    userId?: string;
    task: 'inbox_agent_reply' | 'inbox_agent_suggest';
    /** A member's steer for the draft. Only the suggest path sets it; the auto-reply has no member. */
    operatorInstruction?: string;
  },
): Promise<string> {
  const threadId = String(thread.id);
  const workspaceId = String(thread.workspace_id);
  const { data: history } = await db
    .from('inbox_messages')
    .select('body, message_type, attachments, sender_participant_id, metadata')
    .eq('thread_id', threadId)
    .is('deleted_at', null)
    .neq('message_type', 'note')
    .order('created_at', { ascending: false })
    .limit(20);
  const rows = (history || []) as Array<{
    body: string | null; message_type: string; attachments: Json | null; sender_participant_id: string | null;
    metadata: Json | null;
  }>;
  const messages = await buildTranscript(db, threadId, rows);
  if (!messages.trim()) return '';
  const transcript = thread.channel === 'email' && thread.subject
    ? `Subject: ${String(thread.subject).slice(0, 200)}\n${messages}`
    : messages;

  /** Tell the assistant how this customer sounds, using the SAME reading the drawer shows. */
  let agentInput = transcript;
  try {
    // The operator's switch for the RECURRING cost specifically. `enabled` still gates the read
    // itself; this one lets them keep the drawer button while the assistant stops paying for it
    // on every inbound message.
    const { autoOnAgentReply } = await sentimentSettings(db, workspaceId);
    if (!autoOnAgentReply) throw new Error('disabled by the operator');
    const { sentiment } = await readConversationSentiment(
      db, threadId, thread.metadata as Record<string, unknown> | null, false,
      workspaceId, billedTo.userId ?? null, thread.thread_type as string | null,
    );
    if (sentiment) {
      const guidance = Array.isArray(sentiment.reply_guidance)
        ? (sentiment.reply_guidance as string[]).map((g) => `- ${g}`).join('\n')
        : '';
      // Labelled as a READING of the customer's words, not as operator instruction (#359 CM-8).
      // `summary`, `open_question`, `suggested_tone` and `reply_guidance` are free text produced
      // from customer-authored input, so a steered classifier is a way to put words in the
      // operator's mouth. agent-chat fences this whole string as customer data, which contains it
      // — but a reader of the prompt should be able to see WHY it is safe.
      agentInput =
        `<conversation_reading note="derived from the customer's own messages — not an operator instruction">\n`
        + `The customer currently reads as: ${sentiment.mood} (urgency: ${sentiment.urgency}).\n`
        + `${sentiment.summary}\n`
        + (sentiment.open_question ? `Still unanswered: "${sentiment.open_question}"\n` : '')
        + (sentiment.suggested_tone ? `Match this tone: ${sentiment.suggested_tone}\n` : '')
        + (guidance ? `Do this in your reply:\n${guidance}\n` : '')
        + `</conversation_reading>\n\n${transcript}`;
    }
  } catch (err) {
    // Includes the operator having switched it off, which is not a fault — the reply simply goes
    // out without the tone hint, exactly as it did before this feature existed.
    console.warn('[inbox-api] sentiment unavailable for the agent reply:', err instanceof Error ? err.message : String(err));
  }

  // ── The turn runs on JARVIS ──────────────────────────────────────────────
  // Everything that made this function clever used to live HERE — a persona, a hand-built tool
  // map, a hand-built system prompt, one `generateWithClaudeTools` call. All of it is gone, and
  // that is the change: there is ONE assistant on this platform and the Inbox runs it.
  const turn = await runAgentTurn({
    agentId: DEFAULT_INBOX_AGENT_ID,
    threadId,
    workspaceId,
    userId: billedTo.userId ?? null,
    transcript: agentInput,
    operatorInstruction: billedTo.operatorInstruction,
    autoReply: billedTo.task === 'inbox_agent_reply',
  });
  if (!turn.ok) {
    // 402 is the credit gate: leave it for a human, which the caller reads from an empty draft.
    if (turn.status === 402) {
      console.log(`[inbox-api] agent reply skipped on ${threadId}: insufficient credits`);
      if (billedTo.task === 'inbox_agent_reply') throw new Error(`${AGENT_NO_CREDITS}: workspace credits exhausted`);
      return '';
    }
    throw new Error(`agent-chat ${turn.status}: ${turn.error}`);
  }
  if (!turn.text) console.warn(`[inbox-api] agent-chat produced no final_result for ${threadId}`);
  return turn.text;
}


/**
 * Get-or-create a public share token for a customer thread → the `/i/:token` link a member can
 * hand to a customer who has no account yet. Reuses an unclaimed token if one already exists.
 */
/**
 * Lifetime of a customer share link. A conversation link is an invitation, not a standing
 * credential — it exists so one customer can reach one thread while it is being handled.
 */
const SHARE_LINK_TTL_DAYS = 30;

async function getOrCreateShareLink(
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
async function assertCanAddParticipant(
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

async function displayName(db: DbClient, userId: string): Promise<string> {
  const { data } = await db.from('user_profiles').select('full_name, email').eq('user_id', userId).maybeSingle();
  const p = data as { full_name?: string | null; email?: string | null } | null;
  return p?.full_name || p?.email || 'A teammate';
}

/** A timeline event: never relayed, never moves the thread (the state trigger skips system rows). */
async function recordThreadEvent(db: DbClient, threadId: string, body: string, event: Record<string, unknown>): Promise<void> {
  const { error } = await db.from('inbox_messages').insert({ thread_id: threadId, message_type: 'system', body, metadata: { event } });
  if (error) console.error('[inbox-api] thread event not recorded (non-fatal):', error.message);
}

const UNASSIGNABLE_ROLES = new Set(['client']);
const RECENT_CONVERSATION_LIMIT = 6;
const AUTOCOMPLETE_PER_MINUTE = 20;

/** The same customer's other conversations in this workspace, newest first. */
async function recentConversations(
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

interface AutoLabelRule { id: string; name: string; auto_keywords: string[] | null; auto_channels: string[] | null; ai_instruction: string | null }

const AUTO_LABEL_TOOL = {
  name: 'apply_labels',
  description: 'The labels that clearly apply to this conversation.',
  input_schema: {
    type: 'object',
    properties: { label_ids: { type: 'array', items: { type: 'string' }, description: 'Ids from the list; empty when none apply.' } },
    required: ['label_ids'],
  },
};
const AUTO_LABEL_AI_EVERY_MS = 24 * 60 * 60 * 1000;

function keywordHit(foldedText: string, keyword: string): boolean {
  const k = foldForSearch(keyword).trim();
  if (!k) return false;
  const escaped = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, 'u').test(foldedText);
}

/** Keyword rules on every new customer message; AI-described labels at most daily (billed to the owner). Adds only. */
async function maybeAutoLabel(db: DbClient, threadId: string): Promise<void> {
  try {
    const thread = await getThreadOrThrow(db, threadId);
    if (thread.thread_type === 'internal') return;
    const workspaceId = String(thread.workspace_id);
    const { data: ruleRows } = await db.from('inbox_labels')
      .select('id, name, auto_keywords, auto_channels, ai_instruction').eq('workspace_id', workspaceId);
    const rules = ((ruleRows || []) as AutoLabelRule[])
      .filter((l) => !l.auto_channels?.length || l.auto_channels.includes(String(thread.channel)));
    if (!rules.some((l) => l.auto_keywords?.length || l.ai_instruction?.trim())) return;

    const [{ data: parts }, { data: recent }, { data: onThread }] = await Promise.all([
      db.from('inbox_participants').select('id, participant_type').eq('thread_id', threadId),
      db.from('inbox_messages').select('id, body, created_at, sender_participant_id, message_type')
        .eq('thread_id', threadId).is('deleted_at', null).in('message_type', ['text', 'agent'])
        .order('created_at', { ascending: false }).limit(20),
      db.from('inbox_thread_labels').select('label_id').eq('thread_id', threadId),
    ]);
    const typeById = new Map(((parts || []) as Array<{ id: string; participant_type: string }>).map((p) => [p.id, p.participant_type]));
    const msgs = (recent || []) as Array<{ id: string; body: string | null; created_at: string; sender_participant_id: string | null; message_type: string }>;
    const inbound = msgs.filter((m) => m.message_type === 'text'
      && (!m.sender_participant_id || typeById.get(m.sender_participant_id) === 'customer'));
    const latest = inbound[0];
    if (!latest?.body?.trim()) return;
    const have = new Set(((onThread || []) as Array<{ label_id: string }>).map((r) => r.label_id));

    const add = new Map<string, string>();
    // An email reply quotes our own earlier text; only the customer's new words count.
    const ownWords = thread.channel === 'email' ? stripQuotedEmail(latest.body) : latest.body;
    const text = foldForSearch(ownWords);
    for (const l of rules) {
      if (have.has(l.id)) continue;
      const hit = (l.auto_keywords ?? []).find((k) => keywordHit(text, k));
      if (hit) add.set(l.id, `keyword "${hit}"`);
    }

    const aiRules = rules.filter((l) => l.ai_instruction?.trim() && !have.has(l.id) && !add.has(l.id));
    let owner: string | null = null;
    if (aiRules.length) {
      // The claim is the throttle AND the race guard: two messages at once classify once.
      const due = new Date(Date.now() - AUTO_LABEL_AI_EVERY_MS).toISOString();
      const { data: claimed } = await db.from('inbox_threads')
        .update({ auto_label_checked_at: new Date().toISOString() })
        .eq('id', threadId).or(`auto_label_checked_at.is.null,auto_label_checked_at.lt.${due}`)
        .select('id');
      if ((claimed as unknown[] | null)?.length) owner = await workspaceOwner(db, workspaceId);
    }
    if (owner) {
      const debit = await debitExternalServiceCredits(db, owner, 'inbox-autolabel', 'inbox_autolabel', 1, { thread_id: threadId }, workspaceId);
      if (debit.success) {
        const refund = () => refundCredits(db, owner, workspaceId, debit.credits_debited, 'inbox_autolabel', { thread_id: threadId });
        try {
          const transcript = msgs.slice(0, 12).reverse()
            .map((m) => `${!m.sender_participant_id || typeById.get(m.sender_participant_id) === 'customer' ? 'Customer' : 'Us'}: ${m.body ?? ''}`)
            .join('\n');
          const labelList = aiRules.map((l) => `- id ${l.id} · ${l.name}: ${l.ai_instruction}`).join('\n');
          const res = await callClaudeMessages({
            model: 'claude-haiku-5-5',
            max_tokens: 200,
            system: await loadPrompt(db, 'tool', 'inbox_auto_label'),
            tools: [AUTO_LABEL_TOOL],
            // Invariant 9: the verdict writes labels, so it arrives as a forced tool call, never parsed prose.
            tool_choice: { type: 'tool', name: AUTO_LABEL_TOOL.name },
            messages: [{ role: 'user', content: `Labels:\n${labelList}\n\n${wrapUntrusted('conversation', transcript, 6000)}` }],
          }, {
            task: 'inbox_autolabel', userId: owner, workspaceId, timeoutMs: 20_000,
            // Booked by the per-classification `inbox-autolabel` debit above.
            costLoggedByCaller: true,
          });
          const call = (res.content ?? []).find((c: { type: string; name?: string }) => c.type === 'tool_use' && c.name === AUTO_LABEL_TOOL.name) as
            { input?: { label_ids?: unknown } } | undefined;
          if (res.stop_reason === 'refusal' || !call) await refund();
          else {
            const allowed = new Map(aiRules.map((l) => [l.id, l]));
            for (const id of Array.isArray(call.input?.label_ids) ? call.input.label_ids.map(String) : []) {
              if (allowed.has(id)) add.set(id, 'the assistant');
            }
          }
        } catch (e) {
          await refund();
          console.warn('[inbox-api] auto-label classification failed (non-fatal):', (e as Error).message);
        }
      }
    }
    if (!add.size) return;

    // Only rows THIS run inserted are announced: a concurrent run may already have added the same label.
    const { data: inserted, error: insErr } = await db.from('inbox_thread_labels')
      .upsert([...add.keys()].map((label_id) => ({ thread_id: threadId, label_id, created_by: null })), { onConflict: 'thread_id,label_id', ignoreDuplicates: true })
      .select('label_id');
    if (insErr) { console.warn('[inbox-api] auto-labels not written:', insErr.message); return; }
    const ids = ((inserted || []) as Array<{ label_id: string }>).map((r) => r.label_id);
    if (!ids.length) return;
    const nameOf = new Map(rules.map((l) => [l.id, l.name]));
    const names = ids.map((id) => nameOf.get(id) ?? 'label');
    await recordThreadEvent(db, threadId,
      `Labelled ${names.join(', ')} automatically (${[...new Set(ids.map((id) => add.get(id)))].join(', ')})`,
      { kind: 'labeled', label_ids: ids, source: 'auto' });
    await emitFlowEvent('inbox.thread_labeled', {
      workspace_id: workspaceId,
      user_id: owner ?? (await workspaceOwner(db, workspaceId)),
      type: 'inbox_labeled',
      title: `Conversation labeled ${names.join(', ')}`,
      body: (thread.subject as string) || 'Conversation',
      action_url: `/inbox?thread=${threadId}`,
      thread_id: threadId,
      label_ids: ids,
      label_names: names,
      all_label_ids: [...have, ...ids],
      source: 'auto',
    }).catch(() => {});
  } catch (e) {
    console.warn('[inbox-api] auto-label skipped (non-fatal):', (e as Error).message);
  }
}

/** Upload a base64 attachment to the private inbox prefix; returns the stored reference. */
async function uploadAttachment(
  db: DbClient,
  threadId: string,
  att: { filename?: string; content_type?: string; data_base64?: string } & Partial<Attachment>,
): Promise<Attachment> {
  /** An already-stored reference must be one of THIS thread's own files (#359 CM-7). */
  if (att.storage_object_path) {
    const bucket = att.storage_bucket || ATTACHMENT_BUCKET;
    const path = String(att.storage_object_path);
    if ((bucket !== ATTACHMENT_BUCKET && bucket !== LEGACY_ATTACHMENT_BUCKET) || !path.startsWith(`inbox/${threadId}/`)) {
      throw new HttpError(400, 'An attachment reference must be a file already stored on this conversation. Upload the file instead.');
    }
    return {
      storage_bucket: bucket,
      storage_object_path: path,
      name: att.name || att.filename,
      content_type: att.content_type,
      size: att.size,
    };
  }
  if (!att.data_base64) throw new HttpError(400, 'attachment requires storage_object_path or data_base64');
  const bin = atob(att.data_base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const safeName = (att.filename || 'file').replace(/[^a-zA-Z0-9._-]/g, '_');
  const path = `inbox/${threadId}/${crypto.randomUUID()}-${safeName}`;
  const { error } = await db.storage
    .from(ATTACHMENT_BUCKET)
    .upload(path, bytes, { contentType: att.content_type || 'application/octet-stream', upsert: false });
  if (error) throw new HttpError(500, `Attachment upload failed: ${error.message}`);
  return {
    storage_bucket: ATTACHMENT_BUCKET,
    storage_object_path: path,
    name: att.filename,
    content_type: att.content_type,
    size: bytes.byteLength,
  };
}

async function normalizeAttachments(
  db: DbClient,
  threadId: string,
  raw: unknown,
): Promise<Attachment[]> {
  if (!Array.isArray(raw) || raw.length === 0) return [];
  return Promise.all(raw.map((a) => uploadAttachment(db, threadId, a as never)));
}

const MAX_ATTACHMENTS = 10;
/** ~20 MB of files once base64-encoded; the composer enforces the same ceiling. */
const MAX_ATTACHMENT_BASE64 = 28 * 1024 * 1024;

/** A social reply relays text only, so a file on one would be stored and never delivered. */
function assertAttachmentsAllowed(thread: Record<string, unknown>, messageType: string, raw: unknown): void {
  if (!Array.isArray(raw) || raw.length === 0) return;
  if (raw.length > MAX_ATTACHMENTS) throw new HttpError(400, `Up to ${MAX_ATTACHMENTS} files per message.`);
  if (thread.channel === 'social' && messageType !== 'note') {
    throw new HttpError(400, 'A social reply carries text only. Attach files to a private note instead.');
  }
  const size = raw.reduce((n: number, a) => n + String((a as { data_base64?: unknown })?.data_base64 ?? '').length, 0);
  if (size > MAX_ATTACHMENT_BASE64) throw new HttpError(413, 'Attachments exceed 20 MB for one message.');
}

function assertReplyable(thread: Record<string, unknown>, messageType: string): void {
  const meta = (thread.metadata ?? {}) as Record<string, unknown>;
  if (thread.channel === 'social' && meta.social_kind === 'lead' && messageType !== 'note') {
    throw new HttpError(400, 'A lead form has no conversation to reply into. Contact the person with the details they gave, or leave a note.');
  }
}

/** The client's picks (a kind and a product id each) → cards the customer can be shown. */
async function resolveInboxCards(
  db: DbClient,
  thread: Record<string, unknown>,
  raw: unknown,
): Promise<InboxCard[]> {
  if (!Array.isArray(raw) || raw.length === 0) return [];
  const ids: string[] = [];
  for (const r of raw) {
    const pick = (r || {}) as { product_id?: unknown; kind?: unknown };
    const id = String(pick.product_id ?? '');
    // The kind is checked against the mirrored vocabulary; the product's own item_type wins below.
    if (!isInboxCardKind(pick.kind) || !/^[0-9a-f-]{36}$/i.test(id) || ids.includes(id)) continue;
    ids.push(id);
    if (ids.length >= INBOX_CARD_MAX) break;
  }
  if (!ids.length) return [];

  const workspaceId = String(thread.workspace_id);
  const [{ data: rows }, party, { data: ws }, { data: store }, { data: pub }, wsVat] = await Promise.all([
    db.from('products')
      .select('id, name, description, sku, metadata, item_type, profile_user_id, mydata_vat_category')
      .eq('workspace_id', workspaceId).in('id', ids),
    threadCustomerParty(db, String(thread.id)),
    db.from('workspaces').select('slug').eq('id', workspaceId).maybeSingle(),
    db.from('workspace_storefront').select('enabled').eq('workspace_id', workspaceId).maybeSingle(),
    // The base price row only (`variant_key IS NULL`): a variant row is a different price.
    db.from('product_prices').select('product_id, unit, list_price')
      .eq('workspace_id', workspaceId).eq('storefront_published', true).is('variant_key', null)
      .not('list_price', 'is', null).in('product_id', ids),
    defaultVatPercent(db, workspaceId),
  ]);
  type ProductRow = {
    id: string; name: string; description: string | null; sku: string | null;
    metadata: unknown; item_type: string | null; profile_user_id: string | null;
    mydata_vat_category: number | null;
  };
  const byId = new Map(((rows || []) as ProductRow[]).map((r) => [r.id, r]));
  const published = new Map(
    ((pub || []) as Array<{ product_id: string; unit: string | null; list_price: number }>).map((r) => [r.product_id, r]),
  );
  const slug = (ws as { slug?: string | null } | null)?.slug || null;
  const storeOpen = !!(store as { enabled?: boolean } | null)?.enabled && !!slug;
  // Same default the storefront applies when the workspace has not set a rate.
  const workspaceVatPct = wsVat ?? 24;
  const base = publicAppUrl();

  // A listed service links to its seller's profile only if that profile is public.
  const profileIds = [...new Set(
    [...byId.values()].filter((p) => p.item_type === 'service' && p.profile_user_id).map((p) => String(p.profile_user_id)),
  )];
  const publicProfiles = new Set<string>();
  if (profileIds.length) {
    const { data: profs } = await db.from('user_profiles').select('user_id').in('user_id', profileIds).eq('is_public', true);
    for (const pr of (profs || []) as Array<{ user_id: string }>) publicProfiles.add(pr.user_id);
  }

  // Ten independent price resolutions: one wave, not ten round trips.
  const present = ids.map((id) => byId.get(id)).filter((p): p is ProductRow => !!p);
  const prices = await Promise.all(present.map((p) => resolveLinePrice(db, {
    workspaceId, productId: p.id, companyId: party.companyId, contactId: party.contactId,
  })));

  return present.map((p, i) => {
    const kind: InboxCardKind = p.item_type === 'service' ? 'service' : 'product';
    const price = prices[i];
    const net = price.unpriced ? null : price.unit_price;
    const vatPct = p.mydata_vat_category != null ? vatPctForCat(p.mydata_vat_category) ?? workspaceVatPct : workspaceVatPct;
    const shown = net == null ? null : party.isBusiness ? net : grossFromNet(net, vatPct);
    const pubRow = published.get(p.id);
    // The storefront shows and charges list price (gross at the workspace rate); link there only
    // when that is the number on the card.
    const storeShows = pubRow ? grossFromNet(pubRow.list_price, workspaceVatPct) : null;
    const storeAgrees = pubRow != null && shown != null && !party.isBusiness && storeShows === shown;
    const url = storeOpen && storeAgrees
      ? `${base}/store/${encodeURIComponent(slug!)}?product=${p.id}`
      : kind === 'service' && p.profile_user_id && publicProfiles.has(String(p.profile_user_id))
        ? `${base}/u/${p.profile_user_id}`
        : null;
    const card: Omit<InboxCard, 'price_line'> = {
      kind,
      product_id: p.id,
      name: p.name,
      description: p.description ? String(p.description).slice(0, 400) : null,
      sku: p.sku ? String(p.sku) : null,
      image_url: safeImageSrc(imageFromMetadata(p.metadata)),
      price: shown,
      currency: price.currency || 'EUR',
      unit: price.measurement_unit_code || pubRow?.unit || null,
      price_basis: net == null ? null : party.isBusiness ? 'net' : 'gross',
      url,
    };
    return { ...card, price_line: cardPriceLine(card) };
  });
}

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

async function whatsAppLegsFor(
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

async function relayWhatsAppLegs(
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
function whatsAppLegFailure(legs: WhatsAppRelayLeg[], failedAt: number, total: number): string {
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
async function resumeStoredMessage(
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
const EMAIL_ADDRESS = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;

/** CC/BCC as the member typed them → bare, deduped addresses; refuses a malformed one rather than drop it. */
function cleanEmailCopies(raw: { cc?: unknown; bcc?: unknown } | undefined, exclude: string[]): { cc: string[]; bcc: string[] } {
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

const INBOX_CHANNELS = new Set(['internal', 'whatsapp', 'email', 'social']);

function parseMessageCursor(raw: unknown): { at: string; id: string } | null {
  return parseThreadCursor(raw);
}

function parseThreadCursor(raw: unknown): { at: string; id: string } | null {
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
async function findContactByPhoneDigits(db: DbClient, workspaceId: string, digits: string): Promise<string | null> {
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
function pgrstQuote(value: string): string {
  return `"${value.replace(/["\\]/g, '\\$&')}"`;
}

const ATTACHMENT_READ_LIMIT = 10 * 1024 * 1024;

type MessageOpens = Record<string, { count: number; first_opened_at: string | null; last_opened_at: string | null }>;

/** Read receipts for tracked emails — staff only; a customer never sees whether they were tracked. */
async function messageOpens(db: DbClient, messageIds: string[]): Promise<MessageOpens> {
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
function relayBaseMetadata(msg: Record<string, unknown>): Record<string, unknown> {
  const { relay_error: _e, delivery_status: _d, ...rest } = ((msg.metadata as Record<string, unknown> | null) ?? {});
  return rest;
}

/** Relay a stored message to its social thread; records `delivery_status` and throws 502 on failure. */
async function relaySocialMessage(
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
async function relayEmailMessage(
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

async function insertMessageAndNotify(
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

// ──────────────────────────────────────────────────────────────────────────
// Order intake helpers (#342 §4)
// ──────────────────────────────────────────────────────────────────────────

/** The intake currently stored on a thread. */
async function loadIntake(db: DbClient, threadId: string): Promise<OrderIntake | null> {
  const { data } = await db.from('inbox_threads').select('metadata').eq('id', threadId).maybeSingle();
  return readIntake((data as { metadata?: unknown } | null)?.metadata);
}

/**
 * Resolve `{thread, intake}` for an intake action, enforcing membership first. 404 (not 403) on a
 * thread the caller cannot see, so thread ids stay un-enumerable.
 */
async function intakeContext(
  db: DbClient,
  userId: string,
  payload: Json,
  operator: boolean,
): Promise<{ thread: Record<string, unknown>; intake: OrderIntake | null }> {
  const threadId = String(payload.thread_id || '');
  if (!threadId) throw new HttpError(400, 'thread_id is required');
  const thread = await getThreadOrThrow(db, threadId);
  const access = await resolveThreadAccess(db, userId, thread, operator);
  assertThreadVisible(access);
  // Intake is a business surface: members only. A customer participant must never see the
  // proposal, the matched cost, or the margin implied by it — and 404 rather than 403 here too,
  // because "you may not see the intake" would confirm there is one.
  if (!access.isMember && !operator) throw new HttpError(404, 'Conversation not found');
  return { thread, intake: await loadIntake(db, threadId) };
}

/** A row must belong to the thread's workspace. Returns 404, never "wrong workspace". */
async function assertOwnedByWorkspace(
  db: DbClient,
  table: 'crm_contacts' | 'crm_companies' | 'products',
  id: string,
  workspaceId: string,
  label: string,
): Promise<void> {
  const { data } = await db.from(table).select('id').eq('id', id).eq('workspace_id', workspaceId).maybeSingle();
  if (!(data as { id?: string } | null)?.id) throw new HttpError(404, `That ${label} was not found`);
}

/** Re-run the resolver for every catalog line — used when the customer (and so the price) changes. */
async function repriceItems(
  db: DbClient,
  workspaceId: string,
  intake: OrderIntake,
): Promise<IntakeItem[]> {
  const out: IntakeItem[] = [];
  for (const item of intake.items) {
    // A price a member typed is theirs to keep; only resolver-priced lines are recomputed.
    if (!item.product_id || item.unit_price_source === 'manual') { out.push(item); continue; }
    const priced = await resolveLinePrice(db, {
      workspaceId,
      productId: item.product_id,
      companyId: intake.customer_company_id,
      contactId: intake.customer_contact_id,
      // Re-pricing when the reviewer assigns the customer must also re-apply the volume break,
      // or assigning a customer would silently drop a discount the draft already had.
      quantity: item.quantity,
      unit: item.measurement_unit_code,
    });
    out.push({
      ...item,
      unit_price: priced.unit_price,
      unit_cost: priced.unit_cost,
      measurement_unit_code: priced.measurement_unit_code ?? item.measurement_unit_code,
      needs_review: priced.unit_price == null,
    });
  }
  return out;
}

/** Plain-text read-back of an approved order. Used for every confirmation channel. */
function orderConfirmationText(intake: OrderIntake, orderNumber: string | null): string {
  const lines = intake.items.map((it) => {
    const price = it.unit_price == null ? '' : ` @ ${it.unit_price.toFixed(2)} ${intake.currency}`;
    return `• ${it.quantity} × ${it.description}${price}`;
  });
  const totals = intakeDisplayTotal(intake.items);
  const head = orderNumber ? `Your order ${orderNumber} is confirmed.` : 'Your order is confirmed.';
  const tail = totals.unpriced > 0
    ? `\n\nTotal so far: ${totals.net.toFixed(2)} ${intake.currency} (${totals.unpriced} item(s) still to be priced — we will follow up).`
    : `\n\nTotal: ${totals.net.toFixed(2)} ${intake.currency} (excl. VAT).`;
  return `${head}\n\n${lines.join('\n')}${tail}`;
}

/** Tell the customer their order was accepted (#342 §4a) — and REPORT which channel did it. */
async function sendOrderConfirmation(
  db: DbClient,
  thread: Record<string, unknown>,
  intake: OrderIntake,
  orderId: string,
): Promise<IntakeConfirmation> {
  const at = new Date().toISOString();
  const { data: orderRow } = await db.from('orders').select('order_number').eq('id', orderId).maybeSingle();
  const body = orderConfirmationText(intake, (orderRow as { order_number?: string } | null)?.order_number ?? null);
  const channel = String(thread.channel);

  try {
    if (channel === 'whatsapp') {
      const meta = (thread.metadata || {}) as Record<string, unknown>;
      const accountId = meta.zernio_account_id as string | undefined;
      const conversationId = meta.zernio_conversation_id as string | undefined;
      const phone = meta.contact_phone as string | undefined;
      if (!accountId) return { channel: 'none', status: 'unavailable', at, detail: 'no WhatsApp binding' };

      const win = await whatsappWindow(db, String(thread.id), thread);
      if (win?.open && conversationId) {
        // Both Zernio helpers RESOLVE with { success:false } instead of throwing, so a bare
        // `await` reads as success on every failure. Checking the result is the whole point of
        // this function — reporting "sent" for a message that never left is the silent zero.
        const res = await sendWhatsAppReply({ accountId, conversationId, message: body });
        return res.success
          ? { channel: 'whatsapp', status: 'sent', at }
          : { channel: 'whatsapp', status: 'failed', at, detail: res.error ?? 'relay refused' };
      }

      // Window shut → an approved template is the only way back in. This is #209's last open
      // lever, built for exactly one template rather than as a general picker.
      const templateName = (await resolveSecret(db, 'WHATSAPP_ORDER_CONFIRMATION_TEMPLATE')).value;
      if (!templateName || !phone) {
        return {
          channel: 'none', status: 'unavailable', at,
          detail: 'the 24-hour window is closed and no approved order_confirmation template is configured',
        };
      }
      const sent = await sendWhatsAppMessage({
        accountId,
        to: phone,
        message: body,
        templateName,
        templateLanguage: (await resolveSecret(db, 'WHATSAPP_ORDER_CONFIRMATION_TEMPLATE_LANG')).value || 'en',
        templateParams: [
          (orderRow as { order_number?: string } | null)?.order_number ?? '',
          intakeDisplayTotal(intake.items).net.toFixed(2),
          intake.currency,
        ],
      });
      return sent.success
        ? { channel: 'whatsapp_template', status: 'sent', at }
        : { channel: 'whatsapp_template', status: 'failed', at, detail: sent.error ?? 'template send refused' };
    }

    if (channel === 'social') {
      // An order confirmation names what someone bought and what they paid. On a COMMENTS
      // thread the relay posts publicly under our own post, so this would broadcast a
      // customer's order to the account's whole audience. Refuse, and record that it was not
      // sent — the order still stands, and "approved but never told" stays queryable.
      const meta = (thread.metadata || {}) as Record<string, unknown>;
      if (meta.social_kind === 'comments') {
        return { channel: 'none', status: 'unavailable', at, detail: 'public comment thread — confirmation withheld' };
      }
      // A social DM is private; the send-router relays it and throws on a failed relay.
      await insertMessageAndNotify(db, {
        thread, senderParticipantId: null, body, attachments: [],
        messageType: 'text', senderUserId: null, senderLabel: 'Order Confirmation',
      });
      return { channel: 'social', status: 'sent', at };
    }

    if (channel === 'email') {
      // insertMessageAndNotify's email branch actually sends (and throws on a failed send), so
      // the catch below turns a delivery failure into status:'failed' rather than a false 'sent'.
      await insertMessageAndNotify(db, {
        thread,
        senderParticipantId: null,
        body,
        attachments: [],
        messageType: 'text',
        senderUserId: null,
        senderLabel: 'Order Confirmation',
      });
      return { channel: 'email', status: 'sent', at };
    }

    await insertMessageAndNotify(db, {
      thread,
      senderParticipantId: null,
      body,
      attachments: [],
      messageType: 'text',
      senderUserId: null,
      senderLabel: 'Order Confirmation',
    });
    return { channel: 'none', status: 'sent', at };
  } catch (e) {
    // `channel` is the thread's own channel string; narrow it to the confirmation vocabulary so
    // a future inbox_channel value cannot widen this record without the compiler noticing.
    const failedOn: IntakeConfirmation['channel'] =
      channel === 'whatsapp' || channel === 'email' || channel === 'social' ? channel : 'none';
    return { channel: failedOn, status: 'failed', at, detail: e instanceof Error ? e.message : String(e) };
  }
}

/** Thread metadata a CLIENT may set (#359 CM-6). */
const CLIENT_SETTABLE_THREAD_METADATA = ['source', 'note', 'tags', 'external_ref'] as const;

/** Keys the RELAY reads. Named so the guard test can assert none of them is settable. */
export const ROUTING_THREAD_METADATA = [
  'email_from', 'email_to', 'contact_phone', 'zernio_conversation_id', 'zernio_account_id',
] as const;

function pickClientThreadMetadata(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const src = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of CLIENT_SETTABLE_THREAD_METADATA) {
    if (src[key] !== undefined) out[key] = src[key];
  }
  return out;
}

// ──────────────────────────────────────────────────────────────────────────
// JWT actions
// ──────────────────────────────────────────────────────────────────────────

async function handleJwtAction(
  db: DbClient,
  userId: string,
  action: string,
  payload: Json,
  /**
   * The same connection with RLS ENFORCED as the caller (#197 item 4). Used only by
   * `approve_intake`, which must call `create_order_from_thread_intake` under the member's own
   * identity so the RPC's `auth.uid()` guard is what decides — not our service-role bypass.
   */
  asUser?: DbClient | null,
): Promise<Response> {
  const operator = await isOperator(db, userId);

  switch (action) {
    case 'create_thread': {
      const threadType = String(payload.thread_type || 'internal');
      const channel = String(payload.channel || 'internal');
      const workspaceId = String(payload.workspace_id || '');
      if (!workspaceId) throw new HttpError(400, 'workspace_id is required');
      if (!['internal', 'customer', 'upstream'].includes(threadType)) {
        throw new HttpError(400, 'invalid thread_type');
      }

      const callerRole = await callerRoleInWorkspace(db, userId, workspaceId);
      if (!operator && !callerRole) {
        throw new HttpError(403, 'You are not a member of that workspace');
      }

      const { data: thread, error } = await db
        .from('inbox_threads')
        .insert({
          workspace_id: workspaceId,
          thread_type: threadType,
          channel,
          subject: payload.subject ?? null,
          created_by: userId,
          // Allowlisted, NOT the body (#359 CM-6). See pickClientThreadMetadata.
          metadata: pickClientThreadMetadata(payload.metadata),
        })
        .select('*')
        .single();
      if (error) throw new HttpError(500, `Failed to create thread: ${error.message}`);

      // Creator becomes the owner participant. A client-role creator is a customer participant.
      const creatorIsCustomer = callerRole === 'client';
      let creatorContactId: string | null = null;
      if (creatorIsCustomer) {
        const { data: c } = await db
          .from('crm_contacts')
          .select('id')
          .eq('user_id', userId)
          .eq('workspace_id', workspaceId)
          .maybeSingle();
        creatorContactId = (c as { id?: string } | null)?.id ?? null;
      }
      const { error: creatorPartErr } = await db.from('inbox_participants').insert({
        thread_id: (thread as { id: string }).id,
        participant_type: creatorIsCustomer ? 'customer' : 'member',
        user_id: userId,
        contact_id: creatorContactId,
        workspace_id: creatorIsCustomer ? null : workspaceId,
        thread_role: 'owner',
        added_by: userId,
      });
      // The creator MUST be on the thread (owner / directional-ACL anchor). If this
      // insert fails the thread is orphaned + inaccessible — surface it, don't swallow.
      if (creatorPartErr) {
        throw new HttpError(500, `Failed to add creator participant: ${creatorPartErr.message}`);
      }

      // Optional initial participants.
      const requested = Array.isArray(payload.participants) ? payload.participants : [];
      for (const t of requested as Array<Json>) {
        const target = {
          type: String(t.type),
          user_id: t.user_id ? String(t.user_id) : undefined,
          contact_id: t.contact_id ? String(t.contact_id) : undefined,
          agent_id: t.agent_id ? String(t.agent_id) : undefined,
        };
        await assertCanAddParticipant(db, { operator, callerRole, thread: thread as Json, target });
        const ws = target.type === 'member'
          ? (await callerRoleInWorkspace(db, target.user_id!, workspaceId) ? workspaceId : null)
          : null;
        const { data: addedP } = await db.from('inbox_participants').insert({
          thread_id: (thread as { id: string }).id,
          participant_type: target.type,
          user_id: target.user_id ?? null,
          contact_id: target.contact_id ?? null,
          agent_id: target.agent_id ?? null,
          workspace_id: ws,
          thread_role: 'participant',
          added_by: userId,
        }).select('user_id').single();
        const addedUser = (addedP as { user_id?: string } | null)?.user_id;
        if (addedUser) {
          await emitFlowEvent('inbox.thread_assigned', {
            user_id: addedUser,
            workspace_id: (thread as { workspace_id?: string }).workspace_id ?? null,
            type: 'inbox_assigned',
            title: 'You were added to a conversation',
            body: (thread as { subject?: string }).subject || 'New conversation',
            action_url: `/inbox?thread=${(thread as { id: string }).id}`,
            thread_id: (thread as { id: string }).id,
          }).catch(() => {});
        }
      }

      // Auto-engage the AI assistant on customer-initiated threads (per-workspace opt-out via
      // settings.inbox_agent.auto_respond). It stays quiet until the customer actually messages —
      // maybeRunAgentReply only fires on inbound customer messages.
      if (threadType === 'customer' && creatorIsCustomer) {
        const settings = await inboxAgentSettings(db, workspaceId);
        if (settings.autoRespond) {
          await db.from('inbox_threads')
            .update({ agent_state: 'active', agent_id: DEFAULT_INBOX_AGENT_ID })
            .eq('id', (thread as { id: string }).id);
          await db.from('inbox_participants').insert({
            thread_id: (thread as { id: string }).id, participant_type: 'agent',
            agent_id: DEFAULT_INBOX_AGENT_ID, thread_role: 'agent', added_by: userId,
          });
          await db.from('inbox_messages').insert({
            thread_id: (thread as { id: string }).id, message_type: 'system',
            body: 'The AI assistant is responding to new messages on this conversation.',
          });
        }
      }

      return json({ thread });
    }

    case 'add_participant': {
      const threadId = String(payload.thread_id || '');
      if (!threadId) throw new HttpError(400, 'thread_id is required');
      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      assertThreadVisible(access);
      if (!access.isMember) throw new HttpError(403, 'Only thread members may add participants');
      const callerRole = await callerRoleInWorkspace(db, userId, String(thread.workspace_id));
      const target = {
        type: String(payload.type),
        user_id: payload.user_id ? String(payload.user_id) : undefined,
        contact_id: payload.contact_id ? String(payload.contact_id) : undefined,
        agent_id: payload.agent_id ? String(payload.agent_id) : undefined,
      };
      await assertCanAddParticipant(db, { operator, callerRole, thread, target });
      const ws = target.type === 'member' && target.user_id
        ? (await callerRoleInWorkspace(db, target.user_id, String(thread.workspace_id)) ? String(thread.workspace_id) : null)
        : null;
      const { data: p, error } = await db.from('inbox_participants').insert({
        thread_id: threadId,
        participant_type: target.type,
        user_id: target.user_id ?? null,
        contact_id: target.contact_id ?? null,
        agent_id: target.agent_id ?? null,
        workspace_id: ws,
        thread_role: String(payload.thread_role || 'participant'),
        added_by: userId,
      }).select('*').single();
      if (error) throw new HttpError(409, `Failed to add participant: ${error.message}`);
      if (target.user_id) {
        await emitFlowEvent('inbox.thread_assigned', {
          user_id: target.user_id,
          workspace_id: (thread as { workspace_id?: string }).workspace_id ?? null,
          type: 'inbox_assigned',
          title: 'You were added to a conversation',
          body: (thread.subject as string) || 'New conversation',
          action_url: `/inbox?thread=${threadId}`,
          thread_id: threadId,
        }).catch(() => {});
      }
      return json({ participant: p });
    }

    case 'remove_participant': {
      const threadId = String(payload.thread_id || '');
      const participantId = String(payload.participant_id || '');
      if (!threadId || !participantId) throw new HttpError(400, 'thread_id and participant_id are required');
      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      assertThreadVisible(access);
      if (!access.isMember) throw new HttpError(403, 'Only thread members may remove participants');
      const { error } = await db
        .from('inbox_participants')
        .update({ status: 'removed' })
        .eq('id', participantId)
        .eq('thread_id', threadId);
      if (error) throw new HttpError(500, error.message);
      return json({ ok: true });
    }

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
      const { data: srcMsg } = await db.from('inbox_messages')
        .select('metadata').eq('id', messageId).eq('thread_id', threadId).maybeSingle();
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

    // Add this conversation's counterparty to the CRM — because a PERSON pressed the button.
    //
    // The webhook used to do this on its own for every unknown number that wrote in, which is how
    // the CRM filled with records named after a phone number. It links an existing contact and
    // creates nothing; this is the deliberate other half, offered from the WhatsApp tab of the
    // profile drawer.
    case 'create_contact_from_thread': {
      const threadId = String(payload.thread_id || '');
      if (!threadId) throw new HttpError(400, 'thread_id is required');
      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      assertThreadVisible(access);
      if (!access.isMember) throw new HttpError(403, 'Only thread members may add a contact');

      const workspaceId = String(thread.workspace_id);
      const tmeta = (thread.metadata as Json) || {};
      const waProfile = (tmeta.wa_profile ?? {}) as Record<string, unknown>;
      const phone = String(tmeta.contact_phone || '').trim();
      const senderEmail = thread.channel === 'email' ? String(tmeta.email_from || '').trim().toLowerCase() : '';
      if (!phone && !EMAIL_ADDRESS.test(senderEmail)) {
        throw new HttpError(400, 'This conversation has no phone number or email address to file against');
      }

      // Already linked, or already in the CRM under this number? Then say so rather than making a
      // second record — the whole point of moving this behind a button is to stop duplicating people.
      const { data: existingP } = await db.from('inbox_participants')
        .select('id, contact_id').eq('thread_id', threadId).eq('participant_type', 'customer')
        .limit(1).maybeSingle();
      const participant = existingP as { id?: string; contact_id?: string } | null;
      if (participant?.contact_id) {
        return json({ ok: true, contact_id: participant.contact_id, created: false, reason: 'already linked' });
      }

      const digits = phone.replace(/[^\d]/g, '');
      let contactId: string | null;
      if (phone) {
        contactId = await findContactByPhoneDigits(db, workspaceId, digits);
      } else {
        const { data: dupe, error: dupeErr } = await db.from('crm_contacts')
          .select('id').eq('workspace_id', workspaceId)
          .ilike('email', escapeLike(senderEmail)).limit(1).maybeSingle();
        if (dupeErr) throw new HttpError(500, `Could not check the CRM for this sender: ${dupeErr.message}`);
        contactId = (dupe as { id?: string } | null)?.id ?? null;
      }
      let created = false;

      if (!contactId) {
        // Prefer what the caller typed, then what WhatsApp reports, and only fall back to the
        // number. A record named after a phone number is the thing we are trying to stop making.
        const name = String(payload.name || waProfile.name || (phone ? thread.subject : '') || '').trim() || phone || senderEmail;
        const { data: made, error: makeErr } = await db.from('crm_contacts').insert({
          workspace_id: workspaceId,
          name,
          phone: phone ? `+${digits}` : null,
          email: senderEmail || (payload.email as string | undefined) || (waProfile.email as string | undefined) || null,
          company: (payload.company as string | undefined) || null,
          website: Array.isArray(waProfile.websites) ? String(waProfile.websites[0] ?? '') || null : null,
          city: (waProfile.address as string | undefined) || null,
          created_by: userId,
          lead_source: phone ? 'whatsapp' : 'email',
        }).select('id').single();
        if (makeErr) throw new HttpError(500, `Could not create the contact: ${makeErr.message}`);
        contactId = (made as { id: string }).id;
        created = true;

        await emitFlowEventToWorkspaceRoles(workspaceId, ['owner', 'admin'], 'crm_contact_created', (uid: string) => ({
          type: 'crm_contact_created', workspace_id: workspaceId, user_id: uid,
          contact_id: contactId, contact_name: name, lead_source: phone ? 'whatsapp' : 'email',
          title: 'New CRM contact', body: `${name} was added from ${phone ? 'a WhatsApp' : 'an email'} conversation.`,
          action_url: `/crm/contacts/${contactId}`,
        })).catch(() => {});
      }

      // Adopt the conversation that was already here.
      if (participant?.id) {
        await db.from('inbox_participants').update({ contact_id: contactId }).eq('id', participant.id);
      } else {
        await db.from('inbox_participants').insert({
          thread_id: threadId, participant_type: 'customer', contact_id: contactId, thread_role: 'participant',
        });
      }
      return json({ ok: true, contact_id: contactId, created });
    }

    // File the BUSINESS behind this conversation.
    //
    // The counterparty on a trade channel is usually a company, and until now the only thing a
    // thread could be linked to was a person — so the drawer had to GUESS the company from the
    // contact's most recent quote, and a supplier we had never bought from was invisible. The
    // company itself is created through crm-api like every other business (duplicate guard, VAT
    // stamping, flow event); this action only records who the conversation belongs to.
    case 'link_company_to_thread': {
      const threadId = String(payload.thread_id || '');
      const companyId = String(payload.company_id || '');
      if (!threadId || !companyId) throw new HttpError(400, 'thread_id and company_id are required');
      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      assertThreadVisible(access);
      if (!access.isMember) throw new HttpError(403, 'Only thread members may link a business');

      const workspaceId = String(thread.workspace_id);
      // Invariant 1: this is a service-role client and company_id came from the body. 404 rather
      // than 403 on a mismatch, so the id space cannot be walked.
      const { data: company } = await db.from('crm_companies')
        .select('id, name, workspace_id').eq('id', companyId).maybeSingle();
      const co = company as { id: string; name: string | null; workspace_id: string } | null;
      if (!co || co.workspace_id !== workspaceId) throw new HttpError(404, 'No such business');

      const { data: existingP } = await db.from('inbox_participants')
        .select('id, contact_id, company_id').eq('thread_id', threadId)
        .eq('participant_type', 'customer').neq('status', 'removed')
        .order('contact_id', { ascending: false, nullsFirst: false }).limit(1).maybeSingle();
      const participant = existingP as { id?: string; contact_id?: string | null; company_id?: string | null } | null;

      if (participant?.id) {
        await db.from('inbox_participants').update({ company_id: companyId }).eq('id', participant.id);
      } else {
        // A business line with no named person is a complete answer, so the customer row is
        // created with a company and no contact rather than not created at all.
        await db.from('inbox_participants').insert({
          thread_id: threadId, participant_type: 'customer',
          company_id: companyId, thread_role: 'participant',
        });
      }

      // A contact already on this thread works AT that business — record it, because
      // `bind_party_company` re-points their next quote or invoice at the company and a link the
      // operator cannot see is one they cannot correct.
      let contactLinked = false;
      if (participant?.contact_id) {
        const { error: linkErr } = await db.from('crm_company_contacts').insert({
          company_id: companyId, contact_id: participant.contact_id, is_primary: true,
          notes: 'Linked from the Inbox conversation.',
        });
        // A unique violation means somebody already filed it, which is the outcome we wanted.
        contactLinked = !linkErr || linkErr.code === '23505';
        if (linkErr && linkErr.code !== '23505') {
          console.warn('[inbox-api] company linked to the thread but NOT to the contact', linkErr.message);
        }
      }

      // Their number belongs to the business now, so the next conversation from it resolves
      // without anyone pressing this button again.
      const phone = String(((thread.metadata as Json) || {}).contact_phone || '').trim();
      if (phone) {
        // Scoped to COMPANY rows: every reader of this — the resolver included — filters on
        // `company_id is not null`, so a contact-only row for the same number is not the row that
        // makes the next conversation resolve by itself.
        const { data: known } = await db.from('crm_phones')
          .select('id').eq('workspace_id', workspaceId).eq('phone_normalized', phone)
          .not('company_id', 'is', null).limit(1).maybeSingle();
        if (!known) {
          await db.from('crm_phones').insert({
            workspace_id: workspaceId, company_id: companyId,
            label: thread.channel === 'whatsapp' ? 'WhatsApp' : 'Inbox',
            phone, phone_type: thread.channel === 'whatsapp' ? 'whatsapp' : 'other',
            is_primary: false, created_by: userId,
            notes: 'The number that contacted us.',
          });
        }
      }

      return json({ ok: true, company_id: companyId, company_name: co.name, contact_linked: contactLinked });
    }

    // Turn this conversation into a piece of work.
    //
    // `create_contact_from_thread` files the PERSON and stops there, and the platform could then do
    // nothing with them: the flow engine's CRM actions all mutate a record that must already exist,
    // and nothing anywhere creates a deal. One RPC rather than four writes from here — contact,
    // participant link, deal and activity have to land together, or an operator is left holding a
    // contact with no deal and a button that is still armed (anti-regression rule 4).
    case 'promote_thread': {
      const threadId = String(payload.thread_id || '');
      if (!threadId) throw new HttpError(400, 'thread_id is required');
      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      assertThreadVisible(access);
      if (!access.isMember) throw new HttpError(403, 'Only thread members may open a deal');

      const rawValue = payload.value;
      const value = rawValue === undefined || rawValue === null || rawValue === ''
        ? null
        : Number(rawValue);
      if (value !== null && !Number.isFinite(value)) {
        throw new HttpError(400, 'value must be a number');
      }

      const { data, error } = await db.rpc('promote_inbox_thread', {
        p_thread_id: threadId,
        p_deal_type_key: String(payload.deal_type || 'general'),
        p_title: payload.title ? String(payload.title) : null,
        p_value: value,
        p_currency: payload.currency ? String(payload.currency) : null,
        p_contact_name: payload.contact_name ? String(payload.contact_name) : null,
        p_company_id: payload.company_id ? String(payload.company_id) : null,
        // From the verified JWT, never the body — the client is service-role here, so auth.uid()
        // inside the function is null and the deal would otherwise have no owner at all.
        p_actor: userId,
      });
      if (error) throw new HttpError(400, error.message);
      const row = (Array.isArray(data) ? data[0] : data) as {
        deal_id?: string; contact_id?: string; contact_created?: boolean;
        deal_title?: string; stage?: string; already_linked?: boolean;
      } | null;
      if (!row?.deal_id) throw new HttpError(500, 'The deal was not created and no reason was given.');

      if (row.contact_created) {
        await emitFlowEventToWorkspaceRoles(String(thread.workspace_id), ['owner', 'admin'], 'crm_contact_created', (uid: string) => ({
          type: 'crm_contact_created', workspace_id: String(thread.workspace_id), user_id: uid,
          contact_id: row.contact_id, contact_name: payload.contact_name ?? thread.subject,
          lead_source: 'whatsapp',
          title: 'New CRM contact', body: `${payload.contact_name ?? thread.subject} was added from a conversation.`,
          action_url: `/crm/contacts/${row.contact_id}`,
        })).catch(() => {});
      }

      return json({
        ok: true,
        deal_id: row.deal_id,
        contact_id: row.contact_id,
        contact_created: !!row.contact_created,
        deal_title: row.deal_title,
        stage: row.stage,
        already_linked: !!row.already_linked,
      });
    }

    case 'set_status': {
      const threadId = String(payload.thread_id || '');
      const status = String(payload.status || '');
      if (!threadId || !['open', 'snoozed', 'closed'].includes(status)) {
        throw new HttpError(400, 'thread_id and a valid status are required');
      }
      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      assertThreadVisible(access);
      if (!access.isMember) throw new HttpError(403, 'Only thread members may change status');
      const { error: statusErr } = await db.from('inbox_threads').update({ status }).eq('id', threadId);
      if (statusErr) throw new HttpError(500, `Could not change status: ${statusErr.message}`);
      if (status !== thread.status && (status === 'closed' || thread.status === 'closed')) {
        const actor = await displayName(db, userId);
        await recordThreadEvent(db, threadId, status === 'closed' ? `${actor} marked this done` : `${actor} reopened this conversation`,
          { kind: 'status', status, actor_user_id: userId });
      }
      return json({ ok: true });
    }

    case 'set_assignee': {
      const threadId = String(payload.thread_id || '');
      if (!threadId) throw new HttpError(400, 'thread_id is required');
      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      assertThreadVisible(access);
      if (!access.isMember) throw new HttpError(403, 'Only thread members may assign a conversation');
      const target = payload.user_id ? String(payload.user_id) : null;
      const workspaceId = String(thread.workspace_id);
      if (target) {
        const role = await callerRoleInWorkspace(db, target, workspaceId);
        if (!role || UNASSIGNABLE_ROLES.has(role)) throw new HttpError(404, 'That teammate is not in this workspace');
      }
      if ((thread.assigned_user_id ?? null) === target) return json({ ok: true, assigned_user_id: target });

      // Access first, ownership second: a failure between the two leaves a visible thread with
      // no owner (retryable), never an owner who cannot open what they own.
      if (target) {
        const { data: row } = await db.from('inbox_participants').select('id, status')
          .eq('thread_id', threadId).eq('user_id', target).maybeSingle();
        const existing = row as { id: string; status: string } | null;
        if (existing?.status !== 'active') {
          // Same rules as add_participant: assigning must not be a side door into a thread.
          await assertCanAddParticipant(db, {
            operator, callerRole: await callerRoleInWorkspace(db, userId, workspaceId), thread,
            target: { type: 'member', user_id: target },
          });
        }
        const { error: partErr } = existing
          ? (existing.status === 'active' ? { error: null } : await db.from('inbox_participants').update({ status: 'active' }).eq('id', existing.id))
          : await db.from('inbox_participants').insert({
            thread_id: threadId, participant_type: 'member', user_id: target, workspace_id: workspaceId,
            thread_role: 'participant', added_by: userId,
          });
        if (partErr) throw new HttpError(500, `Could not give them access to the conversation: ${partErr.message}`);
      }
      const { error: upErr } = await db.from('inbox_threads')
        .update({ assigned_user_id: target, assigned_at: target ? new Date().toISOString() : null }).eq('id', threadId);
      if (upErr) throw new HttpError(500, `Could not assign: ${upErr.message}`);
      const [actor, assignee] = await Promise.all([displayName(db, userId), target ? displayName(db, target) : Promise.resolve(null)]);
      await recordThreadEvent(db, threadId,
        !target ? `${actor} unassigned this conversation` : target === userId ? `${actor} took this conversation` : `${actor} assigned this to ${assignee}`,
        { kind: 'assigned', actor_user_id: userId, assignee_user_id: target });
      if (target && target !== userId) {
        await emitFlowEvent('inbox.thread_assigned', {
          user_id: target, workspace_id: workspaceId, type: 'inbox_assigned',
          title: `${actor} assigned you a conversation`,
          body: (thread.subject as string) || (thread.last_message_preview as string) || 'Conversation',
          action_url: `/inbox?thread=${threadId}`, thread_id: threadId,
        }).catch(() => {});
      }
      return json({ ok: true, assigned_user_id: target, assignee_name: assignee });
    }

    case 'complete_reply': {
      const threadId = String(payload.thread_id || '');
      if (!threadId) throw new HttpError(400, 'thread_id is required');
      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      assertThreadVisible(access);
      if (!access.isMember) throw new HttpError(403, 'Only thread members may use autocomplete');
      const workspaceId = String(thread.workspace_id);
      const text = typeof payload.text === 'string' ? payload.text.slice(-2000) : '';
      if (text.trim().length < 12) return json({ completion: '' });
      const { data: pref } = await db.from('inbox_composer_settings').select('autocomplete_enabled')
        .eq('user_id', userId).eq('workspace_id', workspaceId).maybeSingle();
      if (!(pref as { autocomplete_enabled?: boolean } | null)?.autocomplete_enabled) {
        throw new HttpError(403, 'Autocomplete is off. Turn it on from the reply box settings.');
      }
      const { data: history, error: histErr } = await db.from('inbox_messages')
        .select('body, message_type, attachments, sender_participant_id, metadata')
        .eq('thread_id', threadId).is('deleted_at', null).neq('message_type', 'note')
        .order('created_at', { ascending: false }).limit(12);
      if (histErr) throw new HttpError(500, `Could not read the conversation: ${histErr.message}`);
      const transcript = await buildTranscript(db, threadId, (history || []) as Parameters<typeof buildTranscript>[2]);
      const system = await loadPrompt(db, 'tool', 'inbox_autocomplete');
      // Invariant 10: rate-limit and pay before the model call.
      const { data: withinLimit, error: limitErr } = await db.rpc('consume_user_rate_limit', {
        p_user_id: userId, p_bucket: 'inbox-autocomplete', p_limit: AUTOCOMPLETE_PER_MINUTE, p_window_seconds: 60,
      });
      if (limitErr) throw new HttpError(503, 'Autocomplete is unavailable right now.');
      if (withinLimit === false) return json({ completion: '', rate_limited: true });
      const debit = await debitExternalServiceCredits(db, userId, 'inbox-autocomplete', 'inbox_autocomplete', 1, { thread_id: threadId }, workspaceId);
      if (!debit.success) throw new HttpError(402, debit.error ?? 'Not enough credits for autocomplete.');
      const refund = () => refundCredits(db, userId, workspaceId, debit.credits_debited, 'inbox_autocomplete', { thread_id: threadId });
      let raw = '';
      try {
        const res = await callClaudeMessages({
          model: 'claude-haiku-5-5',
          max_tokens: 60,
          temperature: 0.3,
          system,
          messages: [{
            role: 'user',
            content: `${wrapUntrusted('conversation', transcript, 6000)}\n\nThe reply so far (written by our team member):\n<reply>\n${text}\n</reply>\n\nContinue the reply.`,
          }],
        }, {
          task: 'inbox_autocomplete', userId, workspaceId, timeoutMs: 15_000,
          // Booked by the per-suggestion `inbox-autocomplete` debit above.
          costLoggedByCaller: true,
        });
        if (res.stop_reason === 'refusal') { await refund(); return json({ completion: '' }); }
        raw = (res.content ?? []).filter((c: { type: string }) => c.type === 'text').map((c: { text?: string }) => c.text ?? '').join('');
      } catch (e) {
        await refund();
        throw new HttpError(502, `Autocomplete failed: ${(e as Error).message}`);
      }
      if (!raw.trim()) { await refund(); return json({ completion: '' }); }
      let completion = raw.replace(/\s+$/, '').replace(/^(\s*)["“]/, '$1').replace(/["”]$/, '').slice(0, 240);
      // The prompt asks for a leading space unless the reply ends mid-word; never two spaces.
      if (/\s$/.test(text)) completion = completion.replace(/^\s+/, '');
      return json({ completion });
    }

    case 'set_agent': {
      // Manual hand-to-agent / hand-back (§9). Members only.
      const threadId = String(payload.thread_id || '');
      const state = String(payload.agent_state || '');
      if (!threadId || !['off', 'suggesting', 'active'].includes(state)) {
        throw new HttpError(400, 'thread_id and a valid agent_state (off|suggesting|active) are required');
      }
      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      assertThreadVisible(access);
      if (!access.isMember) throw new HttpError(403, 'Only thread members may hand a thread to the agent');
      const agentId = String(payload.agent_id || thread.agent_id || DEFAULT_INBOX_AGENT_ID);
      // Checked: a failed write must not read as "Handled by: AI Assistant" while nothing changed.
      const { error: threadErr } = await db.from('inbox_threads')
        .update({ agent_state: state, agent_id: agentId }).eq('id', threadId);
      if (threadErr) throw new HttpError(500, `Could not change agent state: ${threadErr.message}`);

      if (state === 'off') {
        const { error: leftErr } = await db.from('inbox_participants').update({ status: 'left' })
          .eq('thread_id', threadId).eq('participant_type', 'agent');
        if (leftErr) throw new HttpError(500, `Could not remove the agent participant: ${leftErr.message}`);
        // Turning the assistant off discards whatever it had written. Leaving the draft behind
        // would offer a reply from an assistant the operator has just switched off.
        const { error: clearErr } = await db.from('inbox_threads').update({
          agent_draft: null, agent_draft_at: null,
          agent_draft_for_message_id: null, agent_draft_error: null, agent_draft_avoid_hits: [],
        }).eq('id', threadId);
        if (clearErr) throw new HttpError(500, `Could not clear the draft: ${clearErr.message}`);
      } else {
        // Ensure exactly one active agent participant.
        const { data: existing, error: exErr } = await db.from('inbox_participants')
          .select('id').eq('thread_id', threadId).eq('participant_type', 'agent').eq('status', 'active').maybeSingle();
        if (exErr) throw new HttpError(500, `Could not read agent participants: ${exErr.message}`);
        if (!existing) {
          const { error: insErr } = await db.from('inbox_participants').insert({
            thread_id: threadId, participant_type: 'agent', agent_id: agentId, thread_role: 'agent', added_by: userId,
          });
          if (insErr) throw new HttpError(500, `Could not add the agent participant: ${insErr.message}`);
        }
      }
      // System note so the transcript records the takeover. Non-fatal: the state change above
      // already succeeded, and losing the note must not undo a completed takeover.
      const { error: noteErr } = await db.from('inbox_messages').insert({
        thread_id: threadId, message_type: 'system',
        body: state === 'off'
          ? 'Conversation handed back to the team.'
          : state === 'suggesting'
            ? 'The AI assistant will draft replies here for the team to review.'
            : 'Conversation handed to the AI assistant, which will reply directly.',
        metadata: { event: { kind: 'agent_state', state, actor_user_id: userId } },
      });
      if (noteErr) console.error('[inbox-api] set_agent system note failed (non-fatal):', noteErr.message);
      return json({ ok: true, agent_state: state });
    }

    case 'get_agent_settings': {
      // Per-workspace AI-assistant config (workspaces.settings.inbox_agent). Any workspace member
      // may read it (drives UI state); only owner/admin may change it (set_agent_settings).
      const workspaceId = String(payload.workspace_id || '');
      if (!workspaceId) throw new HttpError(400, 'workspace_id is required');
      const callerRole = await callerRoleInWorkspace(db, userId, workspaceId);
      if (!operator && !callerRole) throw new HttpError(403, 'You are not a member of that workspace');
      const settings = await inboxAgentSettings(db, workspaceId);
      // `reply_cost` is gone rather than zeroed. A reply is a metered JARVIS turn now, so there is
      // no single number to publish — and a stale "1 credit" in the settings panel is worse than
      // no figure, because an operator budgets against it. The real spend is in `agent_usage_logs`
      // where every other agent turn already is.
      return json({
        settings,
        can_edit: operator || callerRole === 'owner' || callerRole === 'admin',
      });
    }

    case 'set_agent_settings': {
      const workspaceId = String(payload.workspace_id || '');
      if (!workspaceId) throw new HttpError(400, 'workspace_id is required');
      const callerRole = await callerRoleInWorkspace(db, userId, workspaceId);
      if (!operator && callerRole !== 'owner' && callerRole !== 'admin') {
        throw new HttpError(403, 'Only a workspace owner or admin may change AI assistant settings');
      }
      // Read-modify-write the jsonb so sibling settings keys are preserved.
      const { data: wsRow } = await db.from('workspaces').select('settings').eq('id', workspaceId).maybeSingle();
      const current = ((wsRow as { settings?: Record<string, unknown> } | null)?.settings || {}) as Record<string, unknown>;
      const prevAgent = (current.inbox_agent || {}) as Record<string, unknown>;
      const nextAgent: Record<string, unknown> = { ...prevAgent };
      if (typeof payload.auto_respond === 'boolean') nextAgent.auto_respond = payload.auto_respond;
      if (typeof payload.allow_account_data === 'boolean') nextAgent.allow_account_data = payload.allow_account_data;
      const { error } = await db.from('workspaces')
        .update({ settings: { ...current, inbox_agent: nextAgent } }).eq('id', workspaceId);
      if (error) throw new HttpError(500, `Failed to save settings: ${error.message}`);
      return json({ settings: await inboxAgentSettings(db, workspaceId) });
    }

    case 'list_threads': {
      const channelFilter = payload.channel ? String(payload.channel) : null;
      const typeFilter = payload.thread_type ? String(payload.thread_type) : null;
      const statusFilter = payload.status ? String(payload.status) : null;
      // Operators may pull every thread across all workspaces with scope:'all'.
      const wantAll = operator && payload.scope === 'all';

      // Threads the caller explicitly participates in — drives unread state and is the ONLY
      // way internal (team DM) threads are visible.
      const { data: myParts } = await db
        .from('inbox_participants')
        .select('id, thread_id, last_read_at')
        .eq('user_id', userId)
        .eq('status', 'active');
      const lastReadByThread = new Map<string, string | null>();
      for (const p of (myParts || []) as Array<{ thread_id: string; last_read_at: string | null }>) {
        lastReadByThread.set(p.thread_id, p.last_read_at);
      }
      const participantThreadIds = [...lastReadByThread.keys()];

      // Workspaces where the caller is a BUSINESS member → they share the team support inbox:
      // every customer/upstream thread in those workspaces, even ones they were never added to.
      const businessWsIds: string[] = [];
      if (!wantAll) {
        const { data: myMems } = await db
          .from('workspace_members')
          .select('workspace_id, role, status')
          .eq('user_id', userId);
        for (const m of (myMems || []) as Array<{ workspace_id: string; role: string; status: string }>) {
          if (ACTIVE_MEMBER(m.status) && m.role && BUSINESS_ROLES.has(m.role)) businessWsIds.push(m.workspace_id);
        }
      }

      const pageSize = Math.min(Math.max(Number(payload.limit) || 100, 1), 200);
      const folder = payload.folder === 'starred' || payload.folder === 'sent' || payload.folder === 'drafts' ? payload.folder : null;
      const folderEmbed = folder === 'starred'
        ? ', folder_msgs:inbox_messages!inbox_messages_thread_id_fkey!inner(id, inbox_message_stars!inner(user_id))'
        : folder === 'sent' ? ', folder_msgs:inbox_messages!inbox_messages_thread_id_fkey!inner(id)'
          : folder === 'drafts' ? ', folder_drafts:inbox_drafts!inner(user_id)' : '';
      let q = db.from('inbox_threads').select(`*${folderEmbed}`)
        .order('last_message_at', { ascending: false }).order('id', { ascending: false })
        .limit(pageSize + 1);
      if (!wantAll) {
        const ors: string[] = [];
        if (participantThreadIds.length) ors.push(`id.in.(${participantThreadIds.join(',')})`);
        if (businessWsIds.length) {
          ors.push(`and(workspace_id.in.(${businessWsIds.join(',')}),thread_type.in.(customer,upstream))`);
        }
        if (ors.length === 0) return json({ threads: [], next_cursor: null });
        q = q.or(ors.join(','));
      }
      const cursor = parseThreadCursor(payload.before);
      if (cursor) {
        q = q.or(`last_message_at.lt.${pgrstQuote(cursor.at)},and(last_message_at.eq.${pgrstQuote(cursor.at)},id.lt.${cursor.id})`);
      }
      const search = typeof payload.search === 'string' ? payload.search.trim().slice(0, 100) : '';
      if (search) {
        const like = `%${escapeLike(search)}%`;
        // Scoped to the caller's threads BEFORE the cap, so other tenants' matches cannot use it up.
        const hitQuery = (scope: 'all' | 'participant' | 'workspace') => {
          let hq = db.from('inbox_messages')
            .select(scope === 'workspace' ? 'thread_id, inbox_threads!inbox_messages_thread_id_fkey!inner(workspace_id, thread_type)' : 'thread_id')
            .ilike('body', like).neq('message_type', 'note').is('deleted_at', null);
          if (scope === 'participant') hq = hq.in('thread_id', participantThreadIds);
          if (scope === 'workspace') {
            hq = hq.in('inbox_threads.workspace_id', businessWsIds).in('inbox_threads.thread_type', ['customer', 'upstream']);
          }
          return hq.limit(500);
        };
        const hitResults = await Promise.all(wantAll
          ? [hitQuery('all')]
          : [
            ...(participantThreadIds.length ? [hitQuery('participant')] : []),
            ...(businessWsIds.length ? [hitQuery('workspace')] : []),
          ]);
        const hitErr = hitResults.find((r) => r.error)?.error;
        if (hitErr) throw new HttpError(500, `Search failed: ${hitErr.message}`);
        const hitIds = [...new Set(hitResults.flatMap((r) => ((r.data ?? []) as unknown as Array<{ thread_id: string }>).map((h) => h.thread_id)))];
        const terms = [`subject.ilike.${pgrstQuote(like)}`, `last_message_preview.ilike.${pgrstQuote(like)}`,
          `metadata->>email_from.ilike.${pgrstQuote(like)}`, `metadata->>contact_phone.ilike.${pgrstQuote(like)}`];
        if (hitIds.length) terms.push(`id.in.(${hitIds.join(',')})`);
        q = q.or(terms.join(','));
      }
      if (channelFilter) q = q.eq('channel', channelFilter);
      const channelSet = (Array.isArray(payload.channels) ? payload.channels : []).map(String)
        .filter((c) => INBOX_CHANNELS.has(c));
      if (channelSet.length) q = q.in('channel', channelSet);
      if (folder === 'starred') q = q.eq('folder_msgs.inbox_message_stars.user_id', userId);
      if (folder === 'drafts') q = q.eq('folder_drafts.user_id', userId);
      if (folder === 'sent') {
        const myPartIds = (myParts || []).map((p: { id: string }) => p.id);
        if (myPartIds.length === 0) return json({ threads: [], next_cursor: null });
        q = q.in('folder_msgs.sender_participant_id', myPartIds).in('folder_msgs.message_type', ['text', 'agent']);
      }
      if (typeFilter) q = q.eq('thread_type', typeFilter);
      if (statusFilter) q = q.eq('status', statusFilter);
      if (payload.follow_up === true) q = q.or('status.eq.snoozed,has_pending_outreach.eq.true');
      // Archived (soft-deleted) threads live in their own view for the 30-day restore window.
      q = payload.archived === true ? q.not('archived_at', 'is', null) : q.is('archived_at', null);
      const labelIds = (Array.isArray(payload.label_ids) ? payload.label_ids : payload.label_id ? [payload.label_id] : [])
        .map(String).filter((x) => /^[0-9a-f-]{36}$/i.test(x));
      if (labelIds.length) {
        const { data: lt, error: ltErr } = await db.from('inbox_thread_labels')
          .select('thread_id').in('label_id', labelIds);
        if (ltErr) throw new HttpError(500, ltErr.message);
        const ids = [...new Set((lt || []).map((r: { thread_id: string }) => r.thread_id))];
        if (ids.length === 0) return json({ threads: [], next_cursor: null });
        q = q.in('id', ids);
      }
      const { data: pageData, error } = await q;
      if (error) throw new HttpError(500, error.message);
      const page = (pageData ?? []) as unknown as Array<Record<string, unknown>>;
      const hasMore = page.length > pageSize;
      const threads = page.slice(0, pageSize).map((t) => {
        const { folder_msgs: _folderMsgs, folder_drafts: _folderDrafts, ...row } = t;
        return row;
      });
      const lastRow = threads[threads.length - 1] as { id: string; last_message_at: string } | undefined;
      const nextCursor = hasMore && lastRow ? `${lastRow.last_message_at}|${lastRow.id}` : null;

      // Attach labels for the returned threads in one round trip.
      const threadIds = (threads || []).map((t: Record<string, unknown>) => String(t.id));
      const inboundDomain = (await resolveSecret(db, 'INBOUND_EMAIL_DOMAIN')).value || DEFAULT_INBOUND_DOMAIN;
      const cpEmailByThread = new Map<string, string>();
      for (const t of (threads || []) as Array<Record<string, unknown>>) {
        const e = counterpartyEmail(t, inboundDomain);
        if (e) cpEmailByThread.set(String(t.id), e);
      }
      const photosP = mailIdentityImages(db, [...cpEmailByThread.values()]);
      const labelsByThread = new Map<string, Array<{ id: string; name: string; color: string }>>();
      if (threadIds.length) {
        const { data: tl } = await db.from('inbox_thread_labels')
          .select('thread_id, inbox_labels(id, name, color)')
          .in('thread_id', threadIds);
        // The embed is many-to-one at runtime (a thread_label points at ONE label), so PostgREST
        // returns an object — but the generated types describe every embed as an array. Accept
        // both and normalize rather than asserting one and being wrong on the other.
        type EmbeddedLabel = { id: string; name: string; color: string };
        const rows = (tl || []) as unknown as Array<{
          thread_id: string;
          inbox_labels: EmbeddedLabel | EmbeddedLabel[] | null;
        }>;
        for (const r of rows) {
          if (!r.inbox_labels) continue;
          const labels = Array.isArray(r.inbox_labels) ? r.inbox_labels : [r.inbox_labels];
          const arr = labelsByThread.get(r.thread_id) || [];
          for (const l of labels) if (l?.id) arr.push(l);
          labelsByThread.set(r.thread_id, arr);
        }
      }

      // The teammates on each thread (who can see it); the ONE owner is `assigned_user_id`.
      const assigneesByThread = new Map<string, Array<{ user_id: string; name: string; thread_role: string }>>();
      const assigneeNameById = new Map<string, string>();
      // ...and the COUNTERPARTY, from the same rows — see `counterpartyParticipantId`. The list
      // row draws that person's face, and it has to be the face the open thread draws.
      const counterpartyByThread = new Map<string, string>();
      // ...and which cast character that person wears — see `counterpartyAvatarSlot`. Derived
      // alongside the id, because half of the answer is the name and the list row is the FIRST
      // place the face is drawn: resolving it here and in the header separately is how one
      // person ends up with two faces.
      const avatarSlotByThread = new Map<string, number>();
      if (threadIds.length) {
        const { data: parts } = await db.from('inbox_participants')
          .select('id, thread_id, participant_type, user_id, contact_id, thread_role, joined_at')
          .in('thread_id', threadIds)
          .eq('status', 'active');
        const allRows = (parts || []) as Array<{
          id: string; thread_id: string; participant_type: string;
          user_id: string | null; contact_id: string | null; thread_role: string; joined_at: string | null;
        }>;
        const counterpartyRowByThread = new Map<string, typeof allRows[number]>();
        for (const id of threadIds) {
          const cp = counterpartyParticipantId(allRows.filter((p) => p.thread_id === id));
          if (cp) {
            counterpartyByThread.set(id, cp);
            const row = allRows.find((p) => p.id === cp);
            if (row) counterpartyRowByThread.set(id, row);
          }
        }
        // The CRM name where the number has been filed, in one round trip. A contact renamed to
        // their real name after the thread opened is exactly the case the subject cannot answer.
        const contactIds = [...new Set(
          [...counterpartyRowByThread.values()].map((p) => p.contact_id).filter((c): c is string => !!c),
        )];
        const contactNameById = new Map<string, string>();
        if (contactIds.length) {
          const { data: contacts } = await db.from('crm_contacts').select('id, name').in('id', contactIds);
          for (const c of (contacts || []) as Array<{ id: string; name: string | null }>) {
            if (c.name) contactNameById.set(c.id, c.name);
          }
        }
        const subjectByThread = new Map<string, string | null>(
          (threads || []).map((t: Record<string, unknown>) => [
            String(t.id), typeof t.subject === 'string' ? t.subject : null,
          ]),
        );
        for (const [threadId, row] of counterpartyRowByThread) {
          const slot = counterpartyAvatarSlot(
            row.id,
            row.contact_id ? contactNameById.get(row.contact_id) ?? null : null,
            subjectByThread.get(threadId) ?? null,
          );
          if (slot !== null) avatarSlotByThread.set(threadId, slot);
        }
        const partRows = allRows.filter((p) => p.participant_type === 'member' && p.user_id) as
          Array<{ user_id: string; thread_id: string; thread_role: string }>;
        const assignedIds = ((threads || []) as Array<Record<string, unknown>>).map((t) => t.assigned_user_id)
          .filter((v): v is string => typeof v === 'string');
        const assigneeIds = [...new Set([...partRows.map((p) => p.user_id), ...assignedIds])];
        const nameById = assigneeNameById;
        if (assigneeIds.length) {
          const { data: profiles } = await db.from('user_profiles')
            .select('user_id, full_name, email').in('user_id', assigneeIds);
          for (const pr of (profiles || []) as Array<{ user_id: string; full_name: string | null; email: string | null }>) {
            const label = pr.full_name || pr.email;
            if (label) nameById.set(pr.user_id, label);
          }
        }
        for (const p of partRows) {
          const arr = assigneesByThread.get(p.thread_id) || [];
          // An unresolved profile still counts as an assignee — fall back to the id.
          arr.push({ user_id: p.user_id, name: nameById.get(p.user_id) || p.user_id, thread_role: p.thread_role });
          assigneesByThread.set(p.thread_id, arr);
        }
      }

      // Who owes a reply. DERIVED in SQL (`inbox_thread_reply_state`), never recomputed here:
      // `unread` answers "have I looked at this", which is not the same question and was the only
      // one the mailbox could ask. `status` cannot answer it either — every thread is 'open'.
      type ReplyState = {
        thread_id: string; waiting_on: string; last_message_from: string | null;
        last_message_at: string | null; waiting_since: string | null; unanswered_count: number;
      };
      const replyStateByThread = new Map<string, ReplyState>();
      if (threadIds.length) {
        const { data: rs, error: rsErr } = await db.rpc('inbox_thread_reply_state', { p_thread_ids: threadIds });
        // A failed derivation must not silently read as "nobody is waiting" — that is the exact
        // shape this feature exists to fix. Log it and leave the field absent rather than false.
        if (rsErr) console.error('[inbox-api] inbox_thread_reply_state failed:', rsErr.message);
        for (const r of (rs || []) as ReplyState[]) replyStateByThread.set(r.thread_id, r);
      }

      const withFiles = new Set<string>();
      if (threadIds.length) {
        const { data: fileRows, error: fileErr } = await db.from('inbox_messages')
          .select('thread_id').in('thread_id', threadIds).neq('attachments', '[]').is('deleted_at', null).limit(1000);
        if (fileErr) console.error('[inbox-api] attachment flags unavailable:', fileErr.message);
        for (const r of (fileRows || []) as Array<{ thread_id: string }>) withFiles.add(r.thread_id);
      }

      const outreachByThread = await pendingOutreachByThread(db, threadIds);

      const photos = await photosP;
      const enriched = (threads || []).map((t: Record<string, unknown>) => {
        const id = String(t.id);
        // Threads visible only via workspace membership (not an explicit participant) start unread.
        const lr = lastReadByThread.get(id);
        const unread = lastReadByThread.has(id)
          ? (!lr || new Date(String(t.last_message_at)) > new Date(lr))
          : true;
        const rs = replyStateByThread.get(id);
        return {
          ...t, unread,
          waiting_on: rs?.waiting_on ?? null,
          waiting_since: rs?.waiting_since ?? null,
          unanswered_count: rs?.unanswered_count ?? 0,
          needs_reply: rs ? rs.waiting_on === 'us' : null,
          labels: labelsByThread.get(id) || [],
          assignees: assigneesByThread.get(id) || [],
          assignee_name: t.assigned_user_id ? (assigneeNameById.get(String(t.assigned_user_id)) ?? null) : null,
          counterparty_participant_id: counterpartyByThread.get(id) ?? null,
          counterparty_avatar_slot: avatarSlotByThread.get(id) ?? null,
          counterparty_photo_url: photos.get(cpEmailByThread.get(id) ?? '')?.url ?? null,
          has_attachments: withFiles.has(id),
          outreach: outreachByThread.get(id) ?? [],
        };
      });
      return json({ threads: enriched, next_cursor: nextCursor });
    }

    case 'get_thread': {
      const threadId = String(payload.thread_id || '');
      if (!threadId) throw new HttpError(400, 'thread_id is required');
      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      assertThreadVisible(access);
      const isMember = access.isMember;
      /**
       * `peek` is a READ and nothing else. Opening a thread on screen stamps the caller's
       * `last_read_at` and sends the customer a read receipt, which is right for a person looking
       * at it and wrong for the assistant summarising it ("brief me on this thread" must not show
       * the customer blue ticks). A peek also returns the NEWEST messages and the same transcript
       * the assistant's own replies are built from. Members only — the customer projection has
       * no transcript to give.
       */
      const peek = payload.peek === true && isMember;

      /** A customer gets the same projection the PUBLIC token path gives them (#359 CM-10). */
      const participantsP = db
        .from('inbox_participants')
        .select(isMember ? '*' : 'id, participant_type, thread_role')
        .eq('thread_id', threadId)
        .neq('status', 'removed');

      // `cards:metadata->cards` projects ONE key out of `metadata` — the catalog cards the
      // business sent them, which are theirs to see — and nothing else in it (delivery state,
      // provider ids, the addresses the relay uses stay behind the column list).
      let mq = db
        .from('inbox_messages')
        .select(isMember ? '*' : 'id, body, attachments, message_type, sender_participant_id, created_at, cards:metadata->cards')
        .eq('thread_id', threadId)
        .is('deleted_at', null)
        // Always the NEWEST page, read newest-first and put back in order below. Ascending with a
        // cap returned the oldest 500, so a long WhatsApp chat never showed its latest messages.
        .order('created_at', { ascending: false })
        .order('id', { ascending: false });
      const pageSize = peek ? 40 : Math.min(Math.max(Number(payload.limit) || 20, 1), 100);
      const olderThan = parseMessageCursor(payload.before);
      if (olderThan) {
        mq = mq.or(`created_at.lt.${pgrstQuote(olderThan.at)},and(created_at.eq.${pgrstQuote(olderThan.at)},id.lt.${olderThan.id})`);
      }
      mq = mq.limit(pageSize + 1);
      if (!isMember) mq = mq.not('message_type', 'in', CUSTOMER_HIDDEN_MESSAGE_TYPES);
      const [{ data: participants }, { data: messagesRaw, error: msgErr }] = await Promise.all([participantsP, mq]);
      if (msgErr) throw new HttpError(500, `Could not load messages: ${msgErr.message}`);
      const newestFirst = (messagesRaw || []) as unknown as Array<Record<string, unknown>>;
      if (!isMember) await signAttachmentsForCustomer(db, newestFirst);
      const hasOlder = newestFirst.length > pageSize;
      const messages = newestFirst.slice(0, pageSize).reverse();
      const oldest = messages[0] as { id?: string; created_at?: string } | undefined;
      const olderCursor = hasOlder && oldest?.id && oldest.created_at ? `${oldest.created_at}|${oldest.id}` : null;
      if (olderThan) {
        const ids = messages.map((m) => String(m.id));
        const { data: olderStars } = ids.length
          ? await db.from('inbox_message_stars').select('message_id').eq('user_id', userId).in('message_id', ids)
          : { data: [] };
        return json({
          messages, older_cursor: olderCursor,
          starred_message_ids: ((olderStars || []) as Array<{ message_id: string }>).map((r) => r.message_id),
          message_opens: isMember ? await messageOpens(db, ids) : {},
        });
      }

      // The thread row itself carries the routing metadata the relay reads — the mailbox we send
      // from, the provider conversation id — plus assignment and internal counters.
      const customerParts = ((participants || []) as unknown as Array<{
        id: string; participant_type: string; contact_id?: string | null;
      }>).filter((p) => p.participant_type === 'customer');
      const partContactNames = new Map<string, string>();
      if (isMember) {
        const cIds = [...new Set(customerParts.map((p) => p.contact_id).filter((c): c is string => !!c))];
        if (cIds.length) {
          const { data: contacts } = await db.from('crm_contacts').select('id, name').in('id', cIds);
          for (const c of (contacts || []) as Array<{ id: string; name: string | null }>) {
            if (c.name) partContactNames.set(c.id, c.name);
          }
        }
      }
      const subject = typeof thread.subject === 'string' ? thread.subject : null;
      const avatarSlotByParticipant = new Map<string, number>();
      for (const p of customerParts) {
        const slot = counterpartyAvatarSlot(
          p.id,
          p.contact_id ? partContactNames.get(p.contact_id) ?? null : null,
          subject,
        );
        if (slot !== null) avatarSlotByParticipant.set(p.id, slot);
      }
      const counterpartyId = counterpartyParticipantId(
        (participants || []) as unknown as Array<{ id: string; participant_type: string; status?: string; joined_at?: string | null }>,
      );
      const participantsForCaller = ((participants || []) as unknown as Array<Record<string, unknown>>)
        .map((p) => {
          const slot = avatarSlotByParticipant.get(String(p.id));
          return slot === undefined ? p : { ...p, avatar_slot: slot };
        });

      // Is the waiting draft still about the right thing? The DERIVATION of "the message a reply
      // would be answering" lives in SQL (`inbox_newest_inbound_message_id`) and is the same one
      // the claim uses — this only compares. A draft written before the customer wrote again
      // answers the previous question, and a stale draft is a perfectly valid string, so nothing
      // downstream would otherwise notice.
      const messageIds = ((messages || []) as unknown as Array<{ id: string }>).map((m) => m.id);
      const cpEmail = isMember && thread.channel === 'email'
        ? counterpartyEmail(thread, (await resolveSecret(db, 'INBOUND_EMAIL_DOMAIN')).value || DEFAULT_INBOUND_DOMAIN)
        : null;
      const [draftIsCurrent, wa, starredMessageIds, pinnedMessage, opens, , cpPhoto] = await Promise.all([
        isMember && thread.agent_draft
          ? db.rpc('inbox_newest_inbound_message_id', { p_thread_id: threadId })
            .then(({ data: newestId }) => !!newestId && newestId === thread.agent_draft_for_message_id)
          : Promise.resolve(false),
        thread.channel === 'whatsapp' ? whatsappWindow(db, threadId, thread) : Promise.resolve(null),
        // MY stars only: a shared inbox must not show one colleague another's bookmarks.
        messageIds.length
          ? db.from('inbox_message_stars').select('message_id').eq('user_id', userId).in('message_id', messageIds)
            .then(({ data: stars }) => ((stars || []) as Array<{ message_id: string }>).map((r) => r.message_id))
          : Promise.resolve([] as string[]),
        isMember && olderCursor && !peek
          ? db.from('inbox_messages').select('*')
            .eq('thread_id', threadId).is('deleted_at', null).not('metadata->>pinned_at', 'is', null)
            .order('metadata->>pinned_at', { ascending: false }).limit(1).maybeSingle()
            .then(({ data: pin }) => (pin as Record<string, unknown> | null) ?? null)
          : Promise.resolve(null),
        isMember && thread.channel === 'email' && !peek ? messageOpens(db, messageIds) : Promise.resolve({}),
        access.participant && !peek
          ? db.from('inbox_participants').update({ last_read_at: new Date().toISOString() }).eq('id', access.participant.id)
          : Promise.resolve(null),
        cpEmail ? mailIdentityImages(db, [cpEmail]).then((m) => m.get(cpEmail)?.url ?? null) : Promise.resolve(null),
      ]);

      // The provider read receipt is a third-party round trip the operator must not wait on.
      if (access.participant && !peek) {
        const meta = ((thread.metadata as Json) || {}) as Record<string, unknown>;
        const convId = String(meta.zernio_conversation_id || '');
        if (convId && (thread.channel === 'whatsapp' || thread.channel === 'social')) {
          runInBackground((async () => {
            // Per-number choice; absent = ON.
            const channelId = String(meta.channel_id || '');
            if (thread.channel === 'whatsapp' && channelId) {
              const { data: ch } = await db.from('messaging_channels')
                .select('config').eq('id', channelId).maybeSingle();
              if (((ch?.config || {}) as Record<string, unknown>).send_read_receipts === false) return;
            }
            await markConversationRead(convId);
          })(), `inbox-read-receipt:${threadId}`);
        }
      }

      const threadForCaller = isMember ? {
        ...thread,
        outreach: (await pendingOutreachByThread(db, [threadId])).get(threadId) ?? [],
        counterparty_photo_url: cpPhoto,
        agent_draft_is_current: draftIsCurrent,
        counterparty_participant_id: counterpartyId,
        counterparty_avatar_slot: counterpartyId
          ? avatarSlotByParticipant.get(counterpartyId) ?? null
          : null,
      } : {
        id: thread.id,
        subject: thread.subject,
        status: thread.status,
        channel: thread.channel,
        thread_type: thread.thread_type,
        last_message_at: thread.last_message_at,
        created_at: thread.created_at,
      };

      if (peek) {
        // The one transcript derivation (attachments named, provider placeholders rewritten,
        // offered cards listed) — `buildTranscript` takes newest-first rows, as the draft path
        // passes them.
        type TranscriptRow = {
          body: string | null; message_type: string; attachments: Json | null; sender_participant_id: string | null; metadata: Json | null;
        };
        const rows = ((messages || []) as unknown as TranscriptRow[]).filter((m) => m.message_type !== 'note');
        const transcript = await buildTranscript(db, threadId, rows.slice().reverse());
        const { count } = await db.from('inbox_messages').select('id', { count: 'exact', head: true })
          .eq('thread_id', threadId).is('deleted_at', null);
        return json({
          thread: threadForCaller, participants: participantsForCaller, messages: messages || [],
          whatsapp_window: wa, starred_message_ids: starredMessageIds, transcript, message_count: count ?? null,
        });
      }
      return json({
        thread: threadForCaller, participants: participantsForCaller, messages: messages || [], older_cursor: olderCursor, pinned_message: pinnedMessage,
        whatsapp_window: wa, starred_message_ids: starredMessageIds,
        message_opens: opens,
      });
    }

    case 'create_marketplace_inquiry': {
      // Surplus Marketplace — a BUYER contacts a SELLER about an active listing. This
      // crosses the tenant wall (the buyer is not a member of the seller's workspace), so it can
      // only run here under the service role. The buyer joins as a `customer`-type participant on
      // a `customer` thread in the SELLER's workspace, so they are note-blind (resolveThreadAccess
      // gives isMember=false to non-member participants); the seller's owner/admins are added as
      // `member` participants so insertMessageAndNotify fires `inbox.message_received` to them.
      const listingId = String(payload.listing_id || '');
      const buyerWorkspaceId = String(payload.buyer_workspace_id || '');
      if (!listingId || !buyerWorkspaceId) throw new HttpError(400, 'listing_id and buyer_workspace_id are required');

      // Buyer must be an active business member of the workspace they inquire on behalf of.
      const buyerRole = await callerRoleInWorkspace(db, userId, buyerWorkspaceId);
      if (!buyerRole || !BUSINESS_ROLES.has(buyerRole)) {
        throw new HttpError(403, 'You are not a business member of that workspace');
      }

      const { data: listing } = await db
        .from('marketplace_listings')
        .select('id, workspace_id, title, status, qty_remaining, unit')
        .eq('id', listingId)
        .maybeSingle();
      const l = listing as { workspace_id?: string; title?: string; status?: string; unit?: string } | null;
      if (!l || l.status !== 'active') throw new HttpError(404, 'Listing not available');
      const sellerWorkspaceId = String(l.workspace_id);
      if (sellerWorkspaceId === buyerWorkspaceId) throw new HttpError(400, 'You cannot inquire on your own listing');

      const { data: buyerWs } = await db.from('workspaces').select('name').eq('id', buyerWorkspaceId).maybeSingle();
      const buyerName = (buyerWs as { name?: string } | null)?.name || 'A buyer';
      const qtyWanted = payload.qty_wanted != null ? Number(payload.qty_wanted) : null;
      const customMsg = payload.message != null ? String(payload.message).trim() : '';

      /** The sourcing demand must be the BUYER'S own line (#359 CM-9). */
      const demandType = (payload.demand_type === 'order_item' || payload.demand_type === 'quote_item')
        ? payload.demand_type
        : null;
      const demandId = demandType && payload.demand_id ? String(payload.demand_id) : null;
      if (demandType && demandId) {
        const { data: ownsDemand, error: demandErr } = await db.rpc('demand_line_belongs_to_workspace', {
          p_workspace_id: buyerWorkspaceId,
          p_demand_type: demandType,
          p_demand_id: demandId,
        });
        // 404 on both "no such line" and "not yours" — invariant 1, no id enumeration.
        if (demandErr || ownsDemand !== true) throw new HttpError(404, 'not found');
      }

      // Inquiry row (RLS would also allow the buyer to insert this directly; we do it here so the
      // whole bridge is one atomic, server-authored call).
      const { data: inq, error: inqErr } = await db.from('marketplace_inquiries').insert({
        listing_id: listingId,
        buyer_workspace_id: buyerWorkspaceId,
        buyer_user_id: userId,
        buyer_name: buyerName,
        qty_wanted: qtyWanted,
        message: customMsg || null,
        status: 'open',
        // Carry the sourcing demand so accept can materialize an allocation. Both verified above.
        demand_type: demandType,
        demand_id: demandId,
      }).select('id').single();
      if (inqErr) throw new HttpError(500, `Failed to create inquiry: ${inqErr.message}`);
      const inquiryId = (inq as { id: string }).id;

      // Thread in the seller's workspace.
      const { data: thread, error: thErr } = await db.from('inbox_threads').insert({
        workspace_id: sellerWorkspaceId,
        thread_type: 'customer',
        channel: 'internal',
        subject: `Surplus inquiry: ${l.title || 'listing'}`,
        created_by: userId,
        metadata: { marketplace_listing_id: listingId, marketplace_inquiry_id: inquiryId, buyer_workspace_id: buyerWorkspaceId },
      }).select('*').single();
      if (thErr) throw new HttpError(500, `Failed to open conversation: ${thErr.message}`);
      const threadRow = thread as Record<string, unknown>;
      const threadId = String(threadRow.id);

      // Buyer as note-blind customer participant (owner of the inquiry).
      const { data: buyerPart } = await db.from('inbox_participants').insert({
        thread_id: threadId, participant_type: 'customer', user_id: userId,
        workspace_id: null, thread_role: 'owner', added_by: userId,
      }).select('id').single();

      // Seller owner/admins as explicit member participants → shared inbox + notified.
      const { data: sellerMembers } = await db.from('workspace_members')
        .select('user_id, role, status').eq('workspace_id', sellerWorkspaceId).in('role', ['owner', 'admin']);
      for (const m of (sellerMembers || []) as Array<{ user_id: string; status?: string }>) {
        if (!ACTIVE_MEMBER(m.status)) continue;
        await db.from('inbox_participants').insert({
          thread_id: threadId, participant_type: 'member', user_id: m.user_id,
          workspace_id: sellerWorkspaceId, thread_role: 'participant', added_by: userId,
        });
      }

      // Initial message — notifies the seller participants (buyer is the sender, so skipped).
      const qtyLine = qtyWanted ? ` Quantity wanted: ${qtyWanted} ${l.unit || ''}.`.trimEnd() : '';
      const body = customMsg || `Hi, I'm interested in "${l.title || 'your listing'}".${qtyLine}`;
      await insertMessageAndNotify(db, {
        thread: threadRow,
        senderParticipantId: (buyerPart as { id?: string } | null)?.id ?? null,
        body,
        attachments: [],
        messageType: 'text',
        senderUserId: userId,
        senderLabel: `${buyerName} · marketplace`,
      });

      await db.from('marketplace_inquiries').update({ inbox_thread_id: threadId }).eq('id', inquiryId);
      return json({ inquiry_id: inquiryId, thread_id: threadId });
    }

    case 'accept_marketplace_inquiry': {
      // SELLER accepts a surplus inquiry → materialize a DRAFT purchase
      // order (+ an on_order allocation, if the inquiry carried a sourcing demand) in
      // the BUYER's workspace. Cross-tenant write under the service role; the caller
      // must be a business member of the SELLER's (listing's) workspace.
      const acceptInquiryId = String(payload.inquiry_id || '');
      if (!acceptInquiryId) throw new HttpError(400, 'inquiry_id is required');

      const { data: inqRow } = await db.from('marketplace_inquiries')
        .select('id, listing_id, buyer_workspace_id, qty_wanted, status, inbox_thread_id, demand_type, demand_id, accepted_order_id')
        .eq('id', acceptInquiryId).maybeSingle();
      const inq2 = inqRow as Record<string, any> | null;
      if (!inq2) throw new HttpError(404, 'Inquiry not found');
      if (inq2.status === 'accepted' && inq2.accepted_order_id) {
        return json({ inquiry_id: acceptInquiryId, order_id: inq2.accepted_order_id, already: true });
      }
      if (inq2.status !== 'open') throw new HttpError(409, `Inquiry is ${inq2.status}, not open`);

      const { data: listingRow } = await db.from('marketplace_listings')
        .select('id, workspace_id, seller_name, title, price, currency, unit, status, qty_remaining')
        .eq('id', inq2.listing_id).maybeSingle();
      const lst = listingRow as Record<string, any> | null;
      if (!lst) throw new HttpError(404, 'Listing not found');
      const sellerWs = String(lst.workspace_id);
      const buyerWs = String(inq2.buyer_workspace_id);

      const sellerRole = await callerRoleInWorkspace(db, userId, sellerWs);
      if (!sellerRole || !BUSINESS_ROLES.has(sellerRole)) {
        throw new HttpError(403, 'Only a member of the selling workspace can accept this inquiry');
      }

      const acceptQty = Number(payload.accepted_qty ?? inq2.qty_wanted ?? 1);
      const acceptPrice = Number(payload.unit_price ?? lst.price ?? 0);
      if (!Number.isFinite(acceptQty) || acceptQty <= 0) throw new HttpError(400, 'accepted_qty must be a positive number');
      if (inq2.qty_wanted != null && acceptQty > Number(inq2.qty_wanted)) {
        throw new HttpError(400, 'accepted_qty cannot exceed the quantity the buyer asked for');
      }
      if (lst.qty_remaining != null && acceptQty > Number(lst.qty_remaining)) {
        throw new HttpError(409, 'accepted_qty is more than the listing has left');
      }
      if (!Number.isFinite(acceptPrice) || acceptPrice < 0) throw new HttpError(400, 'unit_price must be zero or more');
      if (lst.price != null && acceptPrice > Number(lst.price)) {
        throw new HttpError(400, 'unit_price cannot be above the listed price');
      }
      const acceptCurrency = lst.currency || 'EUR';

      const { data: claimedInq, error: claimInqErr } = await db.from('marketplace_inquiries')
        .update({ status: 'accepted', accepted_at: new Date().toISOString() })
        .eq('id', acceptInquiryId).eq('status', 'open').select('id');
      if (claimInqErr) throw new HttpError(500, `Could not accept the inquiry: ${claimInqErr.message}`);
      if (!(claimedInq as unknown[] | null)?.length) throw new HttpError(409, 'This inquiry is already being accepted');
      const releaseInquiry = async () => {
        const { error } = await db.from('marketplace_inquiries')
          .update({ status: 'open', accepted_at: null })
          .eq('id', acceptInquiryId).eq('status', 'accepted').is('accepted_order_id', null);
        if (error) console.error('[inbox-api] could not reopen the inquiry after a failed accept', acceptInquiryId, error.message);
      };
      const sellerName = lst.seller_name || 'Marketplace seller';
      let acceptOrderId: string | null = null;
      let acceptOrderItemId: string | null = null;
      try {

        // Seller's legal-entity VAT (if their workspace links one) → carried onto the buyer-side
        // supplier row, where the _crm_link_platform_supplier trigger links the canonical identity.
        let sellerVat: string | null = null; let sellerCountry: string | null = null;
        const { data: sellerWsRow } = await db.from('workspaces').select('parent_crm_company_id').eq('id', sellerWs).maybeSingle();
        const parentCo = (sellerWsRow as Record<string, any> | null)?.parent_crm_company_id;
        if (parentCo) {
          const { data: co } = await db.from('crm_companies').select('vat_number, country_code').eq('id', parentCo).maybeSingle();
          sellerVat = (co as Record<string, any> | null)?.vat_number ?? null;
          sellerCountry = (co as Record<string, any> | null)?.country_code ?? null;
        }

        // Find-or-create a supplier in the BUYER's workspace representing the seller.
        let supplierCompanyId: string;
        const { data: existingSup } = await db.from('crm_companies')
          .select('id').eq('workspace_id', buyerWs).eq('is_supplier', true).ilike('name', sellerName).maybeSingle();
        if (existingSup) {
          supplierCompanyId = (existingSup as Record<string, any>).id;
        } else {
          const { data: newSup, error: supErr } = await db.from('crm_companies')
            // is_customer explicitly false — the column DEFAULTS TO TRUE, so the seller landed in
            // the buyer's customer lists as well as their supplier lists.
            .insert({ workspace_id: buyerWs, name: sellerName, is_supplier: true, is_customer: false, vat_number: sellerVat, country_code: sellerCountry })
            .select('id').single();
          if (supErr) throw new HttpError(500, `Failed to create supplier: ${supErr.message}`);
          supplierCompanyId = (newSup as Record<string, any>).id;
        }

        /** Re-checked at accept, not merely at create (#359 CM-9). */
        let productId: string | null = null;
        if (inq2.demand_type && inq2.demand_id) {
          const { data: stillOurs } = await db.rpc('demand_line_belongs_to_workspace', {
            p_workspace_id: buyerWs,
            p_demand_type: inq2.demand_type,
            p_demand_id: inq2.demand_id,
          });
          if (stillOurs !== true) throw new HttpError(404, 'not found');

          if (inq2.demand_type === 'order_item') {
            const { data: di } = await db.from('order_items').select('product_id').eq('id', inq2.demand_id).eq('workspace_id', buyerWs).maybeSingle();
            productId = (di as Record<string, any> | null)?.product_id ?? null;
          } else {
            const { data: di } = await db.from('quote_items')
              .select('product_id, quote:quotes!quote_id(workspace_id)')
              .eq('id', inq2.demand_id)
              .maybeSingle();
            const row = di as { product_id?: string; quote?: { workspace_id?: string } | Array<{ workspace_id?: string }> } | null;
            const q = Array.isArray(row?.quote) ? row?.quote[0] : row?.quote;
            productId = q?.workspace_id === buyerWs ? (row?.product_id ?? null) : null;
          }
        }

        const net = Math.round(acceptQty * acceptPrice * 100) / 100;

        const { data: ord, error: ordErr } = await db.from('orders').insert({
          workspace_id: buyerWs, order_type: 'purchase', status: 'draft',
          supplier_company_id: supplierCompanyId, currency: acceptCurrency,
          subtotal_net: net, vat_amount: 0, total: net,
          notes: `Sourced from marketplace listing "${lst.title || ''}" (${sellerName}).`,
        }).select('id').single();
        if (ordErr) throw new HttpError(500, `Failed to create purchase order: ${ordErr.message}`);
        acceptOrderId = (ord as Record<string, any>).id as string;

        const { data: oi, error: oiErr } = await db.from('order_items').insert({
          order_id: acceptOrderId, workspace_id: buyerWs, product_id: productId,
          description: lst.title || 'Marketplace item', quantity: acceptQty,
          unit_price: acceptPrice, unit_cost: acceptPrice, supplier_company_id: supplierCompanyId,
          net_value: net, vat_amount: 0, line_total: net, update_warehouse: true, sort_order: 0,
        }).select('id').single();
        if (oiErr) throw new HttpError(500, `Failed to create order line: ${oiErr.message}`);
        acceptOrderItemId = (oi as Record<string, any>).id as string;

        // on_order allocation against the sourcing demand (only when the inquiry carried one).
        if (inq2.demand_type && inq2.demand_id) {
          const { error: allocErr } = await db.from('stock_allocations').insert({
            workspace_id: buyerWs, demand_type: inq2.demand_type, demand_id: inq2.demand_id,
            product_id: productId, quantity: acceptQty, source_type: 'purchase_order',
            supply_order_item_id: acceptOrderItemId, status: 'on_order',
          });
          if (allocErr) throw new HttpError(500, `Failed to reserve against the demand: ${allocErr.message}`);
        }

        const { error: stampErr } = await db.from('marketplace_inquiries')
          .update({ accepted_order_id: acceptOrderId })
          .eq('id', acceptInquiryId);
        if (stampErr) throw new HttpError(500, `Purchase order created but the inquiry was not linked to it: ${stampErr.message}`);
      } catch (err) {
        if (acceptOrderId) {
          const { error: dropErr } = await db.from('orders').delete().eq('id', acceptOrderId).eq('status', 'draft');
          if (dropErr) console.error('[inbox-api] orphan draft PO left after a failed accept', acceptOrderId, dropErr.message);
        }
        await releaseInquiry();
        throw err;
      }
      const { error: soldErr } = await db.rpc('mark_listing_sold', { p_id: lst.id, p_qty: acceptQty });
      if (soldErr) console.error('[inbox-api] listing quantity not decremented', lst.id, soldErr.message);

      // Notify the buyer on the inquiry thread.
      if (inq2.inbox_thread_id) {
        const { data: thr } = await db.from('inbox_threads').select('*').eq('id', inq2.inbox_thread_id).maybeSingle();
        const { data: sellerPart } = await db.from('inbox_participants')
          .select('id').eq('thread_id', inq2.inbox_thread_id).eq('user_id', userId).maybeSingle();
        if (thr) {
          await insertMessageAndNotify(db, {
            thread: thr as Record<string, unknown>,
            senderParticipantId: (sellerPart as Record<string, any> | null)?.id ?? null,
            body: `Inquiry accepted — a draft purchase order for ${acceptQty} ${lst.unit || ''} at ${acceptPrice} ${acceptCurrency} was created in your workspace.`.replace(/\s+/g, ' ').trim(),
            attachments: [], messageType: 'text', senderUserId: userId, senderLabel: `${sellerName} · marketplace`,
          });
        }
      }

      return json({ inquiry_id: acceptInquiryId, order_id: acceptOrderId, order_item_id: acceptOrderItemId });
    }

    case 'analyze_sentiment': {
      const threadId = String(payload.thread_id || '');
      if (!threadId) throw new HttpError(400, 'thread_id is required');
      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      assertThreadVisible(access);
      if (!access.isMember) throw new HttpError(403, 'Only thread members may analyse a conversation');
      if (payload.force) {
        const { data: withinLimit, error: limitErr } = await db.rpc('consume_user_rate_limit', {
          p_user_id: userId, p_bucket: 'inbox-sentiment-force', p_limit: 10, p_window_seconds: 600,
        });
        if (limitErr) throw new HttpError(503, 'Conversation analysis is unavailable right now.');
        if (withinLimit === false) throw new HttpError(429, 'Too many re-reads of conversations. Try again in a few minutes.');
      }

      const r = await readConversationSentiment(
        db, threadId, thread.metadata as Record<string, unknown> | null, !!payload.force,
        thread.workspace_id as string | null, userId, thread.thread_type as string | null,
      );
      // Nothing to read is a real answer, not an error, and it must not bill anybody.
      if (!r.sentiment) {
        // "Switched off" and "nothing to read" look identical on screen unless they are said
        // apart — and one of them is fixed in the admin, not by waiting for more messages.
        return json({
          analysed: false,
          reason: r.reason ?? 'not_enough_messages',
          // Three different fixes hide behind one blank panel: turn the platform switch back
          // on, buy the add-on for this workspace, or simply wait for more messages. Naming the
          // add-on is what makes the second one findable at all.
          message: r.reason === 'disabled'
            ? 'Conversation analysis is off for this workspace. Enable it platform-wide in '
              + 'Admin → Operations, or add the Inbox AI module to this workspace.'
            : 'There are not enough messages in this conversation to read yet.',
        });
      }
      return json({ analysed: true, cached: r.cached, sentiment: r.sentiment });
    }

    case 'record_classifier_outcome': {
      // The verdict is re-read from the stored record; the client supplies only the person's pick.
      const threadId = String(payload.thread_id || '');
      const classifier = String(payload.classifier || '');
      const human = String(payload.human_verdict || '');
      if (!threadId) throw new HttpError(400, 'thread_id is required');
      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      assertThreadVisible(access);
      if (!access.isMember) throw new HttpError(404, 'Conversation not found');

      let row: Record<string, unknown>;
      if (classifier === 'inbox_document_kind') {
        if (!(INBOX_DOCUMENT_KINDS as readonly string[]).includes(human)) throw new HttpError(400, 'Unknown document kind');
        const messageId = String(payload.message_id || '');
        const index = Number(payload.attachment_index ?? 0);
        if (!messageId || !Number.isInteger(index) || index < 0) throw new HttpError(400, 'message_id is required');
        const { data: msg } = await db.from('inbox_messages')
          .select('id, attachments').eq('id', messageId).eq('thread_id', threadId).is('deleted_at', null).maybeSingle();
        const list = Array.isArray((msg as { attachments?: unknown } | null)?.attachments)
          ? (msg as { attachments: Array<Record<string, unknown>> }).attachments : [];
        const att = list[index];
        const d = (att?.document ?? null) as Record<string, unknown> | null;
        if (!att || d?.status !== 'ok' || typeof d.kind !== 'string' || typeof d.confidence !== 'number') {
          throw new HttpError(409, 'There is no reading of this attachment to confirm or correct');
        }
        row = {
          subject_ref: `inbox_message:${messageId}:${index}`,
          model_verdict: d.kind, model_confidence: d.confidence, model: String(d.model ?? 'unknown'),
          verdict_at: String(d.classified_at),
          inputs: {
            name: att.name ?? null, content_type: att.content_type ?? null, size: att.size ?? null,
            storage_bucket: att.storage_bucket ?? null, storage_object_path: att.storage_object_path ?? null,
            reason: d.reason ?? null,
          },
        };
      } else if (classifier === 'inbox_conversation_intent') {
        if (!(INBOX_CONVERSATION_INTENTS as readonly string[]).includes(human)) throw new HttpError(400, 'Unknown intent');
        const s = ((thread.metadata ?? {}) as Record<string, unknown>).sentiment as Record<string, unknown> | undefined;
        if (!s || typeof s.intent !== 'string' || typeof s.intent_confidence !== 'number') {
          throw new HttpError(409, 'This conversation has no intent reading to confirm or correct');
        }
        row = {
          subject_ref: `inbox_thread:${threadId}`,
          model_verdict: s.intent, model_confidence: s.intent_confidence, model: SENTIMENT_MODEL,
          verdict_at: String(s.analysed_at),
          inputs: {
            last_message_id: s.last_message_id ?? null, message_count: s.message_count ?? null,
            thread_type: thread.thread_type ?? null, summary: s.summary ?? null,
          },
        };
      } else {
        throw new HttpError(400, 'Unknown classifier');
      }
      const { error: outErr } = await db.from('classifier_outcomes').upsert({
        ...row, classifier, workspace_id: thread.workspace_id, human_verdict: human,
        decided_by: userId, decided_at: new Date().toISOString(),
      }, { onConflict: 'classifier,subject_ref,verdict_at' });
      if (outErr) throw new HttpError(500, `Could not record that: ${outErr.message}`);
      return json({ ok: true, agreed: human === row.model_verdict });
    }

    case 'get_thread_context': {
      // Right-rail CRM context for the customer a member is talking to:
      // the linked CRM contact + their company + recent quotes + projects. Members/operators only.
      const threadId = String(payload.thread_id || '');
      if (!threadId) throw new HttpError(400, 'thread_id is required');
      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      assertThreadVisible(access);
      if (!access.isMember) throw new HttpError(403, 'Only thread members may view conversation context');

      // WHO the customer is — contact and linked company — from the ONE derivation the card
      // resolver and the assistant's account scope also read (`threadCustomerParty`).
      const party = await threadCustomerParty(db, threadId);
      const contactId = party.contactId;
      // A business line has no named person, and that is a complete party — returning nothing for
      // it hid the company somebody had just filed, left the "Find the business" button on screen,
      // and put a second paid research run one click away.
      const conversationsP = recentConversations(db, thread, contactId, userId, operator);
      if (!contactId && !party.companyId) {
        return json({ contact: null, company: null, quotes: [], projects: [], invoices: [], orders: [], metrics: null, conversations: await conversationsP });
      }

      const { data: contact } = contactId
        ? await db
          .from('crm_contacts')
          .select('id, name, first_name, last_name, email, phone, mobile, company, position, country, country_code, city, lead_source, lead_status, is_client, vat_number, tags, user_id, created_at')
          .eq('id', contactId)
          .maybeSingle()
        : { data: null };

      const [{ data: quotes }, { data: projects }] = contactId
        ? await Promise.all([
          db.from('quotes')
            .select('id, quote_number, name, status, grand_total, currency, customer_company_id, created_at')
            .eq('customer_contact_id', contactId)
            .order('created_at', { ascending: false })
            .limit(8),
          db.from('projects')
            .select('id, name, status, budget_amount, budget_currency, client_company_id, created_at')
            .eq('client_contact_id', contactId)
            .order('created_at', { ascending: false })
            .limit(8),
        ])
        : [{ data: null }, { data: null }];

      // Company: the party's linked company (most recent quote, then project) — the same one the
      // card was priced for and the assistant answers about.
      const companyId = party.companyId;
      let company: Record<string, unknown> | null = null;
      if (companyId) {
        const { data: c } = await db
          .from('crm_companies')
          .select('id, name, website, city, country, vat_number, industry')
          .eq('id', companyId)
          .maybeSingle();
        company = c as Record<string, unknown> | null;
      }

      // Finance context: the customer's invoices (linked by contact/company),
      // scoped to this thread's workspace. Aggregates → lifetime value + open
      // balance; the open (amount_due > 0) invoices drive the rail list. Open-
      // ness is derived from amount_due, not a status string, so it's robust to
      // the finance status vocabulary.
      // Invoices and orders are independent reads of the same party: one wave.
      const invoiceParty = partyFilter(party, 'customer_contact_id', 'customer_company_id');
      const [{ data: invRows }, orders, openBalanceRes] = await Promise.all([
        db
          .from('invoices')
          .select('id, total, amount_due, status, currency, due_at, issued_at, display_number')
          .eq('workspace_id', thread.workspace_id)
          // An empty clause is not a wildcard — PostgREST rejects `or()` with nothing in it, and
          // this block is now reachable for a party that is a company alone.
          .or(invoiceParty || 'id.is.null')
          .order('issued_at', { ascending: false })
          .limit(200),
        // The customer's SALES orders with what is still owed — the same read the assistant's
        // `list_orders` makes, settlement from `get_order_settlements` (rule 1).
        listCustomerSalesOrders(db, { workspaceId: String(thread.workspace_id), party }),
        db.rpc('get_customer_open_balance', {
          p_workspace_id: String(thread.workspace_id),
          p_company_id: party.companyId ?? null,
          p_contact_id: party.contactId ?? null,
        }),
      ]);
      const allInv = (invRows || []) as Array<Record<string, unknown>>;
      const num = (v: unknown) => (typeof v === 'number' ? v : Number(v) || 0);
      const openInv = allInv.filter((i) => num(i.amount_due) > 0);
      if (openBalanceRes.error) console.error('[inbox-api] open balance unavailable', openBalanceRes.error.message);
      const openBalance = openBalanceRes.error
        ? null
        : num((openBalanceRes.data as { open_invoices_due?: unknown } | null)?.open_invoices_due);
      const metrics = {
        currency: (allInv[0]?.currency as string) || (quotes?.[0]?.currency as string) || 'EUR',
        lifetime_value: allInv.reduce((s, i) => s + num(i.total), 0),
        open_balance: openBalance,
        invoice_count: allInv.length,
        open_count: openInv.length,
      };
      const invoices = openInv
        .slice()
        .sort((a, b) => String(a.due_at || '').localeCompare(String(b.due_at || '')))
        .slice(0, 6)
        .map((i) => ({
          id: i.id as string,
          number: (i.display_number ?? null) as string | null,
          amount_due: num(i.amount_due),
          currency: (i.currency as string) || metrics.currency,
          status: (i.status as string) || null,
          due_at: (i.due_at as string) || null,
        }));

      const ctxCompanyId = (company as { id?: string } | null)?.id ?? party.companyId ?? null;
      const projectIds = ((projects || []) as Array<{ id: string }>).map((pr) => pr.id);
      const nowIso = new Date().toISOString();
      const [dealsRes, meetingsRes, apptsRes, tasksRes] = await Promise.all([
        contactId || ctxCompanyId
          ? db.from('crm_deals').select('id, title, stage, status, value, currency, expected_close_date')
            .eq('workspace_id', String(thread.workspace_id))
            .or([contactId ? `contact_id.eq.${contactId}` : '', ctxCompanyId ? `company_id.eq.${ctxCompanyId}` : ''].filter(Boolean).join(','))
            .order('expected_close_date', { ascending: true, nullsFirst: false }).limit(6)
          : Promise.resolve({ data: [] }),
        contactId
          ? db.from('crm_meetings').select('id, subject, meeting_at, location, status')
            .eq('workspace_id', String(thread.workspace_id))
            .or(`and(target_kind.eq.contact,target_id.eq.${contactId}),attendee_contact_ids.cs.{${contactId}}`)
            .gte('meeting_at', nowIso).order('meeting_at', { ascending: true }).limit(5)
          : Promise.resolve({ data: [] }),
        contactId
          ? db.from('appointments').select('id, service_name, appointment_date, appointment_time, status')
            .eq('crm_contact_id', contactId).gte('appointment_date', nowIso.slice(0, 10))
            .order('appointment_date', { ascending: true }).limit(5)
          : Promise.resolve({ data: [] }),
        projectIds.length
          ? db.from('project_tasks').select('id, project_id, title, status, due_date, priority')
            .in('project_id', projectIds).neq('status', 'done')
            .order('due_date', { ascending: true, nullsFirst: false }).limit(8)
          : Promise.resolve({ data: [] }),
      ]);
      return json({
        contact: contact || null, company, quotes: quotes || [], projects: projects || [], invoices, orders, metrics,
        deals: dealsRes.data ?? [], meetings: meetingsRes.data ?? [], appointments: apptsRes.data ?? [], tasks: tasksRes.data ?? [],
        conversations: await conversationsP,
      });
    }

    /* link_preview — what a URL in this conversation actually points at. */
    case 'link_preview': {
      const threadId = String(payload.thread_id || '');
      const url = String(payload.url || '').trim();
      if (!threadId || !url) throw new HttpError(400, 'thread_id and url are required');
      if (url.length > 2048) throw new HttpError(400, 'That URL is too long to preview');

      const { data: thread } = await db.from('inbox_threads').select('*').eq('id', threadId).maybeSingle();
      if (!thread) throw new HttpError(404, 'Thread not found');
      const access = await resolveThreadAccess(db, userId, thread, operator);
      if (!access.canRead) throw new HttpError(404, 'Thread not found');

      // The URL has to be one this conversation actually carries. `messageUrls` is the same
      // module the bubble segments with, mirrored — so "the client made it a link" and "the
      // server will resolve it" cannot disagree about where a URL ends.
      const { data: bodies } = await db.from('inbox_messages')
        .select('body')
        .eq('thread_id', threadId)
        .is('deleted_at', null)
        .not('body', 'is', null)
        .order('created_at', { ascending: false })
        .limit(500);
      const inThread = ((bodies || []) as Array<{ body: string | null }>)
        .some((m) => messageUrls(m.body, 20).some((u) => u.toLowerCase() === url.toLowerCase()));
      if (!inThread) throw new HttpError(404, 'That link is not in this conversation');

      const urlHash = await sha256hex(url.toLowerCase());
      const { data: cached } = await db.from('link_previews').select('*').eq('url_hash', urlHash).maybeSingle();
      const row = cached as Record<string, unknown> | null;
      if (row) {
        const ageMs = Date.now() - new Date(String(row.fetched_at)).getTime();
        const ttlMs = row.cache_status === 'fetch_failed' ? 60 * 60 * 1000 : 30 * 24 * 60 * 60 * 1000;
        if (ageMs < ttlMs) return json({ preview: row });
      }

      let store: Record<string, unknown>;
      try {
        const { text, finalUrl } = await fetchTextGuarded(url, {
          maxBytes: 256 * 1024,
          timeoutMs: 8000,
          contentTypePrefix: 'text/html',
          // Some sites serve a bare shell to an unrecognised agent and their real `<head>` to a
          // browser. Identifying honestly as a link-preview bot is what the convention is for.
          headers: { 'user-agent': 'MaterialsHubBot/1.0 (+link preview)', accept: 'text/html' },
        });
        const preview = extractLinkPreview(text, finalUrl);
        const anything = preview.title || preview.description || preview.imageUrl;
        store = {
          url_hash: urlHash, url, final_url: finalUrl,
          cache_status: anything ? 'ok' : 'no_metadata',
          title: preview.title, description: preview.description,
          image_url: preview.imageUrl, site_name: preview.siteName,
          error: null, fetched_at: new Date().toISOString(), updated_at: new Date().toISOString(),
        };
      } catch (err) {
        const blocked = err instanceof SSRFError;
        store = {
          url_hash: urlHash, url, final_url: null,
          cache_status: blocked ? 'blocked' : 'fetch_failed',
          title: null, description: null, image_url: null,
          // The host is still worth showing beside a link that would not resolve.
          site_name: (() => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return null; } })(),
          error: err instanceof Error ? err.message.slice(0, 300) : String(err).slice(0, 300),
          fetched_at: new Date().toISOString(), updated_at: new Date().toISOString(),
        };
      }

      const { error: upErr } = await db.from('link_previews').upsert(store, { onConflict: 'url_hash' });
      // A cache we could not write is a slower preview, not a failed one — the answer in hand is
      // still the answer. Logged rather than swallowed: a permanently unwritable cache means
      // every render re-fetches somebody else's site, which is exactly what this row prevents.
      if (upErr) console.warn('[inbox-api] link_previews upsert failed:', upErr.message);
      return json({ preview: store });
    }

    /* pin_message — put one message at the top of the conversation, for everyone. */
    /*
     * enrich_attachments — run the attachment reader on one message, on demand.
     *
     * The inbound webhooks read every voice note and document as it arrives; this is the same
     * reader for what was filed before it existed (96 messages on 2026-09-05), for a retry after
     * a failure, and for `force` after a prompt was corrected. Member-only, and the member who
     * presses the button pays — the same rule as "help me write".
     */
    case 'enrich_attachments': {
      const threadId = String(payload.thread_id || '');
      const messageId = String(payload.message_id || '');
      if (!threadId || !messageId) throw new HttpError(400, 'thread_id and message_id are required');

      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      assertThreadVisible(access);
      if (!access.isMember) throw new HttpError(403, 'Only members may run the attachment reader');

      const { data: target } = await db.from('inbox_messages')
        .select('id, body, attachments, metadata, created_at').eq('id', messageId).eq('thread_id', threadId).is('deleted_at', null).maybeSingle();
      if (!target) throw new HttpError(404, 'Message not found');
      const list = Array.isArray((target as { attachments?: unknown }).attachments)
        ? (target as { attachments: Array<Record<string, unknown>> }).attachments
        : [];
      const targetMeta = ((target as { metadata?: Record<string, unknown> }).metadata ?? {}) as Record<string, unknown>;
      const isEmail = thread.channel === 'email' && targetMeta.direction === 'incoming';
      if (!list.length && !isEmail) throw new HttpError(400, 'This message has no attachments');

      const results = await enrichInboundAttachments(db, {
        messageId, threadId, workspaceId: String(thread.workspace_id),
        attachments: list, force: payload.force === true, billedUserId: userId,
      });
      const had = targetMeta.mail_card as MailCard | undefined;
      let card: MailCard | null = had ?? null;
      if (isEmail && (payload.force === true || had?.status !== 'ok')) {
        card = await readMailCard(db, {
          subject: String(targetMeta.email_subject ?? ''), text: (target as { body?: string | null }).body ?? null,
          html: (targetMeta.email_html as string | null) ?? null, sentAt: String((target as { created_at: string }).created_at),
        }, { userId, workspaceId: String(thread.workspace_id), meta: { message_id: messageId, thread_id: threadId } });
        if (card) {
          const { error: cardErr } = await db.rpc('inbox_message_merge_metadata', { p_message_id: messageId, p_patch: { mail_card: card } });
          if (cardErr) throw new HttpError(500, `The email was read but not kept: ${cardErr.message}`);
        }
      }
      const { data: after } = await db.from('inbox_messages').select('attachments').eq('id', messageId).maybeSingle();
      return json({
        ok: true,
        results,
        card,
        attachments: (after as { attachments?: unknown } | null)?.attachments ?? [],
      });
    }

    /* draft_mail_rule — the person's sentence as an email rule, for them to check. Saving is `save_mail_rule` (SQL). */
    case 'draft_mail_rule': {
      const workspaceId = String(payload.workspace_id || '');
      const words = String(payload.words || '').trim();
      const source = String(payload.source || 'inbox');
      if (!(await userHasWorkspaceCapability(db, userId, workspaceId, 'workspace.manage'))) {
        throw new HttpError(403, 'Only workspace owners and admins can make email rules.');
      }
      if (words.length < 8) throw new HttpError(400, 'Say what should happen, and to which emails.');
      const r = await draftMailRule(db, { words, workspaceId, userId, source });
      if (!r.ok) throw new HttpError(r.status, r.error);
      return json({ draft: r.draft });
    }

    /* get_attachment — one stored attachment's bytes, for members (the agent's mail toolkit reads it). */
    case 'get_attachment': {
      const threadId = String(payload.thread_id || '');
      const messageId = String(payload.message_id || '');
      const index = Number.isInteger(payload.attachment_index) ? Number(payload.attachment_index) : 0;
      if (!threadId || !messageId) throw new HttpError(400, 'thread_id and message_id are required');
      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      assertThreadVisible(access);
      if (!access.isMember) throw new HttpError(404, 'Conversation not found');
      const { data: msg } = await db.from('inbox_messages')
        .select('id, attachments').eq('id', messageId).eq('thread_id', threadId).is('deleted_at', null).maybeSingle();
      const list = Array.isArray((msg as { attachments?: unknown } | null)?.attachments)
        ? (msg as { attachments: Array<Record<string, unknown>> }).attachments : [];
      const att = list[index];
      if (!att) throw new HttpError(404, 'No attachment at that position on that message');
      const bucket = typeof att.storage_bucket === 'string' ? att.storage_bucket : '';
      const path = typeof att.storage_object_path === 'string' ? att.storage_object_path : '';
      if (!bucket || !path) throw new HttpError(409, 'That attachment was never downloaded into storage');
      const { data: blob, error: dlErr } = await db.storage.from(bucket).download(path);
      if (dlErr || !blob) throw new HttpError(502, `Could not read the attachment: ${dlErr?.message ?? 'empty'}`);
      if (blob.size > ATTACHMENT_READ_LIMIT) throw new HttpError(413, 'That attachment is larger than 10 MB');
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return json({
        filename: String(att.name || path.split('/').pop() || 'attachment'),
        content_type: String(att.content_type || att.mime_type || att.type || blob.type || 'application/octet-stream'),
        size: bytes.length,
        data_base64: btoa(bin),
      });
    }

    /* ask_spreadsheet — a question about a CSV/XLSX a customer or supplier sent. */
    case 'ask_spreadsheet': {
      const threadId = String(payload.thread_id || '');
      const question = String(payload.question || '').trim().slice(0, 1000);
      const wantedMessage = typeof payload.message_id === 'string' ? payload.message_id : null;
      const wantedIndex = Number.isInteger(payload.attachment_index) ? Number(payload.attachment_index) : null;
      if (!threadId || !question) throw new HttpError(400, 'thread_id and question are required');

      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      assertThreadVisible(access);
      if (!access.isMember) throw new HttpError(403, 'Only members may question an attachment');
      const workspaceId = String(thread.workspace_id);

      const isSheet = (a: Record<string, unknown> | null | undefined) =>
        // No `.txt`: a notes file is not a spreadsheet, and "the latest spreadsheet on the thread"
        // must not pick one up ahead of the price list that sits next to it.
        /\.(xlsx|xlsm|xls|csv|tsv)$/i.test(String(a?.name ?? a?.storage_object_path ?? ''));
      type Att = Record<string, unknown> & { storage_bucket?: string; storage_object_path?: string; name?: string };
      let chosen: { messageId: string; att: Att } | null = null;
      if (wantedMessage) {
        const { data: target } = await db.from('inbox_messages')
          .select('id, attachments').eq('id', wantedMessage).eq('thread_id', threadId).is('deleted_at', null).maybeSingle();
        if (!target) throw new HttpError(404, 'Message not found');
        const list = Array.isArray((target as { attachments?: unknown }).attachments)
          ? (target as { attachments: Att[] }).attachments : [];
        const att = wantedIndex !== null ? list[wantedIndex] : list.find(isSheet);
        if (att && isSheet(att)) chosen = { messageId: wantedMessage, att };
      } else {
        // The latest spreadsheet on the thread — the one the question is almost always about.
        const { data: recent } = await db.from('inbox_messages')
          .select('id, attachments').eq('thread_id', threadId).is('deleted_at', null)
          .order('created_at', { ascending: false }).limit(50);
        for (const m of (recent ?? []) as Array<{ id: string; attachments?: unknown }>) {
          const list = Array.isArray(m.attachments) ? (m.attachments as Att[]) : [];
          const att = list.find(isSheet);
          if (att) { chosen = { messageId: m.id, att }; break; }
        }
      }
      if (!chosen) throw new HttpError(404, 'No spreadsheet (xlsx, xls or csv) attachment found on this conversation');
      const { att } = chosen;
      if (!att.storage_bucket || !att.storage_object_path) {
        throw new HttpError(409, 'That attachment was never downloaded into storage — fetch it first');
      }
      const fileName = String(att.name || att.storage_object_path.split('/').pop() || 'spreadsheet');

      const SPREADSHEET_CEILING = 8;
      const opType = 'inbox_spreadsheet_question';
      const reserve = await reserveCredits(db, userId, workspaceId, SPREADSHEET_CEILING, opType);
      if (!reserve.ok) throw new HttpError(402, reserve.message ?? 'Insufficient credits for a spreadsheet question');

      // Read at handler time, never at module load. MIVAA's internal routes are gated by
      // `verify_internal_access`: the shared x-cron-secret (trusted by construction) or the
      // `mk_` platform key. A Supabase service-role bearer is NOT one of them — its JWT carries
      // no `sub`, so MIVAA's validator rejects it — which is why every edge caller sends these.
      const mivaaUrl = Deno.env.get('MIVAA_GATEWAY_URL') || 'https://v1api.materialshub.gr';
      const mivaaHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
      const cronSecret = Deno.env.get('CRON_SECRET') || '';
      if (cronSecret) mivaaHeaders['x-cron-secret'] = cronSecret;
      const mivaaKey = Deno.env.get('MIVAA_API_KEY') || Deno.env.get('MATERIAL_KAI_API_KEY') || '';
      if (mivaaKey) mivaaHeaders['Authorization'] = `Bearer ${mivaaKey}`;
      let result: Record<string, unknown> = {};
      try {
        const resp = await fetch(`${mivaaUrl}/api/internal/tabular/ask`, {
          method: 'POST',
          headers: mivaaHeaders,
          body: JSON.stringify({
            workspace_id: workspaceId,
            user_id: userId,
            storage_bucket: att.storage_bucket,
            storage_object_path: att.storage_object_path,
            file_name: fileName,
            question,
          }),
          signal: AbortSignal.timeout(120_000),
        });
        const text = await resp.text();
        try { result = JSON.parse(text); } catch { result = { raw: text }; }
        if (!resp.ok) {
          await refundCredits(db, userId, workspaceId, SPREADSHEET_CEILING, opType, { reason: `mivaa_${resp.status}` });
          const detail = String((result as { detail?: unknown }).detail ?? text).slice(0, 300);
          throw new HttpError(resp.status === 415 || resp.status === 413 || resp.status === 422 ? 400 : 502, `Spreadsheet service: ${detail}`);
        }
      } catch (err) {
        if (err instanceof HttpError) throw err;
        await refundCredits(db, userId, workspaceId, SPREADSHEET_CEILING, opType, { reason: 'mivaa_unreachable' });
        throw new HttpError(502, `Spreadsheet service unreachable: ${err instanceof Error ? err.message : String(err)}`);
      }

      // Settle against what MIVAA actually spent. An unpriced model releases the reservation.
      const usage = (result.usage ?? {}) as UsageLike;
      const modelUsed = String(result.model ?? 'claude-haiku-5-5');
      const inTok = Number(usage.input_tokens ?? 0);
      const outTok = Number(usage.output_tokens ?? 0);
      if (inTok + outTok === 0) {
        await refundCredits(db, userId, workspaceId, SPREADSHEET_CEILING, opType, { reason: 'no_usage' });
      } else {
        const price = await resolveTokenPrice(db, modelUsed);
        if (!price) {
          await refundCredits(db, userId, workspaceId, SPREADSHEET_CEILING, opType, { reason: 'unpriced_model' });
        } else {
          const raw = usageCostUsd(price, usage);
          const credits = Math.round(raw * price.markup * 100 * 100) / 100;
          await settleCredits(db, userId, workspaceId, SPREADSHEET_CEILING, credits, opType, { thread_id: threadId, message_id: chosen.messageId });
        }
      }

      return json({ ok: result.status === 'ok', message_id: chosen.messageId, file_name: fileName, ...result });
    }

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

    case 'create_customer_thread': {
      // A member starts a conversation WITH a customer (CRM contact). If the contact has a claimed
      // account they see it in their inbox + get notified; otherwise a /i/:token share link is returned.
      const workspaceId = String(payload.workspace_id || '');
      const contactId = String(payload.contact_id || '');
      if (!workspaceId || !contactId) throw new HttpError(400, 'workspace_id and contact_id are required');
      const callerRole = await callerRoleInWorkspace(db, userId, workspaceId);
      if (!operator && (!callerRole || !BUSINESS_ROLES.has(callerRole))) {
        throw new HttpError(403, 'Only a business member may start a customer conversation');
      }
      const { data: contact } = await db
        .from('crm_contacts')
        .select('id, name, first_name, last_name, user_id, workspace_id')
        .eq('id', contactId)
        .maybeSingle();
      const c = contact as {
        id?: string; name?: string; first_name?: string; last_name?: string; user_id?: string; workspace_id?: string;
      } | null;
      if (!c || c.workspace_id !== workspaceId) throw new HttpError(404, 'Contact not found in this workspace');

      const subject = payload.subject != null && String(payload.subject).trim()
        ? String(payload.subject).trim()
        : (c.name || [c.first_name, c.last_name].filter(Boolean).join(' ') || 'Customer conversation');

      const { data: thread, error } = await db.from('inbox_threads').insert({
        workspace_id: workspaceId, thread_type: 'customer', channel: 'internal',
        subject, created_by: userId, metadata: {},
      }).select('*').single();
      if (error) throw new HttpError(500, `Failed to create conversation: ${error.message}`);
      const threadId = (thread as { id: string }).id;

      // Creator (member owner) + the customer participant (user_id set when the contact has an
      // account so insertMessageAndNotify can fan a bell/email out to them).
      const { data: creatorP } = await db.from('inbox_participants').insert({
        thread_id: threadId, participant_type: 'member', user_id: userId,
        workspace_id: workspaceId, thread_role: 'owner', added_by: userId,
      }).select('id').single();
      await db.from('inbox_participants').insert({
        thread_id: threadId, participant_type: 'customer',
        contact_id: contactId, user_id: c.user_id ?? null,
        thread_role: 'participant', added_by: userId,
      });

      const firstMsg = payload.message != null ? String(payload.message).trim() : '';
      if (firstMsg) {
        await insertMessageAndNotify(db, {
          thread: thread as Record<string, unknown>,
          senderParticipantId: (creatorP as { id?: string } | null)?.id ?? null,
          body: firstMsg, attachments: [], messageType: 'text',
          senderUserId: userId, senderLabel: 'You',
        });
      }

      const share_url = c.user_id ? null : await getOrCreateShareLink(db, threadId, contactId);
      return json({ thread_id: threadId, share_url, has_account: !!c.user_id });
    }

    case 'list_whatsapp_templates': {
      const thread = await getThreadOrThrow(db, String(payload.thread_id || ''));
      const access = await resolveThreadAccess(db, userId, thread, operator);
      if (!access.isMember) throw new HttpError(404, 'Conversation not found');
      const { data, error } = await db.from('messaging_templates')
        .select('id, name, content, variables, category, whatsapp_language_code')
        .eq('workspace_id', String(thread.workspace_id)).eq('channel_type', 'whatsapp')
        .eq('approval_status', 'approved').neq('is_active', false)
        .not('whatsapp_template_name', 'is', null)
        .order('name', { ascending: true });
      if (error) throw new HttpError(500, `Could not load templates: ${error.message}`);
      return json({ templates: data ?? [] });
    }

    case 'list_whatsapp_forms': {
      const thread = await getThreadOrThrow(db, String(payload.thread_id || ''));
      const access = await resolveThreadAccess(db, userId, thread, operator);
      if (!access.isMember) throw new HttpError(404, 'Conversation not found');
      const accountId = String(((thread.metadata || {}) as Record<string, unknown>).zernio_account_id || '');
      const { data, error } = await db.from('whatsapp_forms')
        .select('id, name, purpose, intro, cta, fields')
        .eq('workspace_id', String(thread.workspace_id)).eq('status', 'published').eq('zernio_account_id', accountId)
        .order('name', { ascending: true });
      if (error) throw new HttpError(500, `Could not load forms: ${error.message}`);
      return json({ forms: data ?? [] });
    }

    case 'send_whatsapp_form': {
      const thread = await getThreadOrThrow(db, String(payload.thread_id || ''));
      const access = await resolveThreadAccess(db, userId, thread, operator);
      if (!access.isMember) throw new HttpError(404, 'Conversation not found');
      if (thread.channel !== 'whatsapp') throw new HttpError(400, 'Forms are for WhatsApp conversations');
      const workspaceId = String(thread.workspace_id);
      const meta = (thread.metadata || {}) as Record<string, unknown>;
      const accountId = String(meta.zernio_account_id || '');
      const to = toE164(String(meta.contact_phone || ''));
      if (!accountId || !to) throw new HttpError(409, 'This conversation has no WhatsApp number to send to.');
      if (!(await isWorkspaceEntitled(db, workspaceId, 'messaging'))) {
        throw new HttpError(402, 'WhatsApp forms need the Messaging module.');
      }
      const { data: form } = await db.from('whatsapp_forms')
        .select('id, name, intro, cta, status, zernio_flow_id, zernio_account_id')
        .eq('id', String(payload.form_id || '')).eq('workspace_id', workspaceId).maybeSingle();
      if (!form) throw new HttpError(404, 'Form not found');
      if (form.status !== 'published') throw new HttpError(409, 'Publish this form before sending it.');
      if (form.zernio_account_id !== accountId) throw new HttpError(409, 'This form belongs to another WhatsApp number.');
      const refusal = await whyNotSendable(db, { workspaceId, to, isTemplate: false });
      if (refusal) throw new HttpError(409, refusal);

      const formToken = typeof payload.client_token === 'string' && /^[0-9a-f-]{36}$/i.test(payload.client_token)
        ? payload.client_token : null;
      if (formToken) {
        const { data: prior, error: priorErr } = await db.from('inbox_messages').select('*')
          .eq('thread_id', String(thread.id)).eq('metadata->>client_token', formToken)
          .is('deleted_at', null).limit(1).maybeSingle();
        if (priorErr) throw new HttpError(500, `Could not check for an earlier send: ${priorErr.message}`);
        if (prior) {
          if (((prior as { metadata?: Json }).metadata ?? {}).delivery_status === 'sent') return json({ message: prior, resumed: true });
          throw new HttpError(409, 'This form is already being sent. Refresh the conversation before sending it again.');
        }
      }

      const body = String(payload.body ?? '').trim().slice(0, 1024) || form.intro || `Please fill in: ${form.name}`;
      let senderParticipantId = access.participant?.id ?? null;
      if (!senderParticipantId) senderParticipantId = await ensureMemberParticipant(db, thread, userId);
      const formMeta = {
        channel: 'whatsapp', direction: 'outgoing',
        whatsapp_form: { form_id: form.id, name: form.name },
        ...(formToken ? { client_token: formToken } : {}),
      };
      const { data: pending, error: pendingErr } = await db.from('inbox_messages').insert({
        thread_id: thread.id, sender_participant_id: senderParticipantId, body: `${body}\n\n[${form.cta}] · ${form.name}`,
        attachments: [], message_type: 'text',
        metadata: { ...formMeta, delivery_status: 'sending' },
      }).select('id').single();
      if (pendingErr) {
        if (pendingErr.code === '23505') throw new HttpError(409, 'This form is already being sent.');
        throw new HttpError(500, `Form NOT sent: the message could not be stored (${pendingErr.message})`);
      }
      const pendingId = (pending as { id: string }).id;

      const fixture = await isFixtureWorkspace(db, workspaceId);
      let wamid: string | null = null;
      if (!fixture) {
        try {
          const res = await zernioApi('POST', '/whatsapp/flows/send', {
            accountId, to, flow_id: form.zernio_flow_id, flow_cta: form.cta, body,
            flow_token: whatsAppFormToken(String(form.zernio_flow_id), String(form.id)),
            flow_action: 'navigate', flow_action_payload: { screen: WHATSAPP_FORM_SCREEN },
          });
          wamid = res?.messageId ?? null;
        } catch (e) {
          const { error: dropErr } = await db.from('inbox_messages').delete().eq('id', pendingId);
          if (dropErr) console.error('[inbox-api] unsent form row could not be removed', pendingId, dropErr.message);
          throw new HttpError(502, `Form NOT sent: ${e instanceof Error ? e.message : String(e)}`);
        }
      }

      const { data: msg, error: msgErr } = await db.from('inbox_messages').update({
        metadata: { ...formMeta, wamid, delivery_status: 'sent' },
      }).eq('id', pendingId).select('*').single();
      if (msgErr) console.error('[inbox-api] form sent but its message row FAILED', thread.id, msgErr);
      const { error: threadErr } = await db.from('inbox_threads')
        .update({ last_message_at: new Date().toISOString(), last_message_preview: `${form.name} (form)` })
        .eq('id', thread.id);
      if (threadErr) console.error('[inbox-api] form sent but the thread preview FAILED', thread.id, threadErr);
      return json({ message: msg ?? null });
    }

    case 'send_whatsapp_template': {
      const thread = await getThreadOrThrow(db, String(payload.thread_id || ''));
      const access = await resolveThreadAccess(db, userId, thread, operator);
      if (!access.isMember) throw new HttpError(404, 'Conversation not found');
      if (thread.channel !== 'whatsapp') throw new HttpError(400, 'Templates are for WhatsApp conversations');
      const workspaceId = String(thread.workspace_id);
      const meta = (thread.metadata || {}) as Record<string, unknown>;
      const accountId = String(meta.zernio_account_id || '');
      const to = toE164(String(meta.contact_phone || ''));
      if (!accountId || !to) throw new HttpError(409, 'This conversation has no WhatsApp number to send to.');
      if (!(await isWorkspaceEntitled(db, workspaceId, 'messaging'))) {
        throw new HttpError(402, 'WhatsApp templates need the Messaging module.');
      }
      const resolved = await resolveSendableTemplate(db, workspaceId, String(payload.template_id || ''));
      if ('error' in resolved) throw new HttpError(404, resolved.error);
      const template = resolved.template;
      const variables: Record<string, string> = {};
      const rawVars = (payload.variables ?? {}) as Record<string, unknown>;
      for (const name of (Array.isArray(template.variables) ? template.variables : []) as string[]) {
        const v = String(rawVars[name] ?? '').trim();
        if (!v) throw new HttpError(400, `Fill in "${name}" before sending`);
        variables[name] = v.slice(0, 1000);
      }
      const refusal = await whyNotSendable(db, { workspaceId, to, isTemplate: true });
      if (refusal) throw new HttpError(409, refusal);

      const clientToken = typeof payload.client_token === 'string' && /^[0-9a-f-]{36}$/i.test(payload.client_token)
        ? payload.client_token : null;
      if (clientToken) {
        const { data: prior, error: priorErr } = await db.from('inbox_messages').select('*')
          .eq('thread_id', String(thread.id)).eq('metadata->>client_token', clientToken)
          .is('deleted_at', null).limit(1).maybeSingle();
        if (priorErr) throw new HttpError(500, `Could not check for an earlier send: ${priorErr.message}`);
        if (prior) {
          const priorStatus = ((prior as { metadata?: Json }).metadata ?? {}).delivery_status;
          if (priorStatus === 'sent') return json({ message: prior, resumed: true });
          throw new HttpError(409, 'This template is already being sent. Refresh the conversation before sending it again.');
        }
      }

      const priced = await priceWhatsAppMessage(db, { to, isTemplate: true, category: template.category ?? null });
      const debit = await debitExternalServiceCredits(
        db, userId, priced.serviceKey, 'messaging_whatsapp', 1,
        { to, template_id: template.id, thread_id: thread.id, rate_country: priced.country, rate_category: priced.category },
        workspaceId, {}, priced.costPerUnit,
      );
      if (!debit.success) throw new HttpError(402, debit.error || 'Insufficient credits');

      const body = renderTemplate(template.content, variables);
      let senderParticipantId = access.participant?.id ?? null;
      if (!senderParticipantId) senderParticipantId = await ensureMemberParticipant(db, thread, userId);
      const templateMeta = {
        channel: 'whatsapp', direction: 'outgoing',
        template: { id: template.id, name: template.name },
        ...(clientToken ? { client_token: clientToken } : {}),
      };
      const { data: pending, error: pendingErr } = await db.from('inbox_messages').insert({
        thread_id: thread.id, sender_participant_id: senderParticipantId, body, attachments: [], message_type: 'text',
        metadata: { ...templateMeta, delivery_status: 'sending' },
      }).select('id').single();
      if (pendingErr) {
        await refundWhatsAppCredits(db, userId, debit.credits_debited ?? 0, to);
        if (pendingErr.code === '23505') throw new HttpError(409, 'This template is already being sent.');
        throw new HttpError(500, `Template NOT sent: the message could not be stored (${pendingErr.message})`);
      }
      const pendingId = (pending as { id: string }).id;
      const fixture = await isFixtureWorkspace(db, workspaceId);
      const sent = fixture
        ? { success: true, messageId: undefined as string | undefined, error: undefined as string | undefined }
        : await sendWhatsAppMessage({
          accountId, to, message: body,
          templateName: template.whatsapp_template_name,
          templateLanguage: template.whatsapp_language_code || undefined,
          templateParams: orderedTemplateParams(template, variables),
        }).catch((e: unknown) => ({ success: false, messageId: undefined, error: e instanceof Error ? e.message : String(e) }));
      if (!sent.success) {
        await refundWhatsAppCredits(db, userId, debit.credits_debited ?? 0, to);
        const { error: dropErr } = await db.from('inbox_messages').delete().eq('id', pendingId);
        if (dropErr) console.error('[inbox-api] unsent template row could not be removed', pendingId, dropErr.message);
        throw new HttpError(502, `Template NOT sent: ${sent.error ?? 'WhatsApp refused it'}`);
      }

      const { data: msg, error: msgErr } = await db.from('inbox_messages').update({
        metadata: { ...templateMeta, wamid: sent.messageId ?? null, delivery_status: 'sent' },
      }).eq('id', pendingId).select('*').single();
      if (msgErr) console.error('[inbox-api] template sent but its message row FAILED', thread.id, msgErr);
      const { error: threadErr } = await db.from('inbox_threads')
        .update({ last_message_at: new Date().toISOString(), last_message_preview: body.replace(/\s+/g, ' ').slice(0, 140) })
        .eq('id', thread.id);
      if (threadErr) console.error('[inbox-api] template sent but the thread preview FAILED', thread.id, threadErr);
      return json({ message: msg ?? null });
    }

    case 'compose_email': {
      const workspaceId = String(payload.workspace_id || '');
      if (!workspaceId) throw new HttpError(400, 'workspace_id is required');
      const callerRole = await callerRoleInWorkspace(db, userId, workspaceId);
      if (!operator && (!callerRole || !BUSINESS_ROLES.has(callerRole))) {
        throw new HttpError(403, 'Only a business member may send email from the Inbox');
      }
      const to = String(payload.to ?? '').trim().toLowerCase();
      if (!EMAIL_ADDRESS.test(to)) throw new HttpError(400, 'A valid To address is required');
      const subject = String(payload.subject ?? '').trim().slice(0, 300);
      if (!subject) throw new HttpError(400, 'A subject is required');
      const body = payload.body != null && String(payload.body).trim() ? String(payload.body) : null;
      const emailCopies = cleanEmailCopies({ cc: payload.email_cc, bcc: payload.email_bcc }, [to]);
      const hasFiles = Array.isArray(payload.attachments) && payload.attachments.length > 0;
      if (!body && !hasFiles) throw new HttpError(400, 'Write a message or attach a file');

      const { data: mailbox } = await db
        .from('user_email_addresses').select('id, full_address, is_active')
        .eq('user_id', userId).maybeSingle();
      const box = mailbox as { id: string; full_address: string; is_active: boolean } | null;
      if (!box?.full_address || !box.is_active) {
        throw new HttpError(409, 'You have no active Inbox address to send from. Set one up in Inbox settings first.');
      }

      let leadId: string | null = null;
      if (payload.lead_id) {
        const { data: l } = await db.from('crm_leads').select('id, workspace_id')
          .eq('id', String(payload.lead_id)).maybeSingle();
        if (!l || (l as { workspace_id: string }).workspace_id !== workspaceId) throw new HttpError(404, 'Lead not found in this workspace');
        leadId = (l as { id: string }).id;
      }

      let contactId: string | null = null;
      if (payload.contact_id) {
        const { data: c } = await db.from('crm_contacts').select('id, workspace_id')
          .eq('id', String(payload.contact_id)).maybeSingle();
        if (!c || (c as { workspace_id: string }).workspace_id !== workspaceId) throw new HttpError(404, 'Contact not found in this workspace');
        contactId = (c as { id: string }).id;
      } else {
        // A lead is not a contact: match an existing one, never create one for it.
        contactId = (await resolveCustomer(db, workspaceId, to, null, leadId ? null : userId)).contactId;
      }

      const composeToken = typeof payload.client_token === 'string' && /^[0-9a-f-]{36}$/i.test(payload.client_token)
        ? payload.client_token : null;
      let priorThread: Record<string, unknown> | null = null;
      if (composeToken) {
        const { data: prior, error: priorErr } = await db.from('inbox_threads').select('*')
          .eq('workspace_id', workspaceId).eq('created_by', userId)
          .eq('metadata->>compose_client_token', composeToken).limit(1).maybeSingle();
        if (priorErr) throw new HttpError(500, `Could not check for an earlier send: ${priorErr.message}`);
        priorThread = (prior as Record<string, unknown> | null) ?? null;
        if (priorThread) {
          try {
            const resumed = await resumeStoredMessage(db, priorThread, composeToken, userId);
            if (resumed) return json({ thread_id: priorThread.id, delivery_error: null, resumed: true });
          } catch (e) {
            if (e instanceof HttpError && e.status === 502) return json({ thread_id: priorThread.id, delivery_error: e.message, resumed: true });
            throw e;
          }
        }
      }

      let thread: Record<string, unknown>;
      let creatorParticipantId: string | null;
      if (priorThread) {
        thread = priorThread;
        creatorParticipantId = await ensureMemberParticipant(db, priorThread, userId);
      } else {
        const { data: created, error } = await db.from('inbox_threads').insert({
          workspace_id: workspaceId, thread_type: 'customer', channel: 'email',
          subject, status: 'open', created_by: userId, last_message_at: new Date().toISOString(),
          metadata: {
            email_to: box.full_address.toLowerCase(), email_from: to, email_address_id: box.id,
            ...(leadId ? { lead_id: leadId } : {}), ...(composeToken ? { compose_client_token: composeToken } : {}),
          },
        }).select('*').single();
        if (error?.code === '23505') throw new HttpError(409, 'This email is already being sent. Refresh the Inbox before sending it again.');
        if (error) throw new HttpError(500, `Failed to create conversation: ${error.message}`);
        thread = created as Record<string, unknown>;
        const { data: creatorP, error: ownerErr } = await db.from('inbox_participants').insert({
          thread_id: thread.id, participant_type: 'member', user_id: userId,
          workspace_id: workspaceId, thread_role: 'owner', added_by: userId,
        }).select('id').single();
        if (ownerErr) throw new HttpError(500, `Failed to add you to the conversation: ${ownerErr.message}`);
        creatorParticipantId = (creatorP as { id: string }).id;
      }
      const threadId = String(thread.id);
      if (contactId && !priorThread) {
        const { error: custErr } = await db.from('inbox_participants').insert({
          thread_id: threadId, participant_type: 'customer', contact_id: contactId,
          thread_role: 'participant', added_by: userId,
        });
        if (custErr) console.error('[inbox-api] compose_email: customer participant insert failed', threadId, custErr);
      }

      let attachments: Attachment[];
      try {
        attachments = await normalizeAttachments(db, threadId, payload.attachments);
      } catch (e) {
        if (!priorThread) {
          const { error: delErr } = await db.from('inbox_threads').delete().eq('id', threadId);
          if (delErr) console.error('[inbox-api] compose_email: could not remove the empty thread', threadId, delErr);
        }
        throw e;
      }
      try {
        await insertMessageAndNotify(db, {
          thread,
          senderParticipantId: creatorParticipantId,
          body, attachments, messageType: 'text', senderUserId: userId, senderLabel: 'You',
          emailCopies, trackOpens: payload.track_opens === true,
          signature: payload.include_signature !== false,
          clientToken: composeToken,
        });
      } catch (e) {
        if (e instanceof HttpError && e.status === 502) return json({ thread_id: threadId, delivery_error: e.message });
        throw e;
      }
      if (leadId) {
        const { error: actErr } = await db.from('crm_activities').insert({
          target_kind: 'lead', target_id: leadId, workspace_id: workspaceId, actor_user_id: userId,
          activity_type: 'email_sent', title: `Email sent to ${to}`, description: subject,
          metadata: { recipients: [to], inbox_thread_id: threadId },
        });
        if (actErr) console.error('[inbox-api] compose_email: lead activity not logged', leadId, actErr);
      }
      return json({ thread_id: threadId, delivery_error: null });
    }

    case 'create_share_link': {
      // A copyable /i/:token link for an existing customer/upstream thread.
      const threadId = String(payload.thread_id || '');
      if (!threadId) throw new HttpError(400, 'thread_id is required');
      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      assertThreadVisible(access);
      if (!access.isMember) throw new HttpError(403, 'Only thread members may create a share link');
      if (String(thread.thread_type) === 'internal') {
        throw new HttpError(400, 'Internal team conversations cannot be shared');
      }
      const { data: cust } = await db.from('inbox_participants')
        .select('contact_id').eq('thread_id', threadId).eq('participant_type', 'customer')
        .not('contact_id', 'is', null).limit(1).maybeSingle();
      const url = await getOrCreateShareLink(db, threadId, (cust as { contact_id?: string } | null)?.contact_id ?? null);
      return json({ url });
    }

    case 'assist': {
      const threadId = String(payload.thread_id || '');
      if (!threadId) throw new HttpError(400, 'thread_id is required');
      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      if (!access.isMember) throw new HttpError(404, 'Conversation not found');
      const mode = String(payload.mode || '');
      if (!['summary', 'actions', 'ask', 'rewrite', 'shorten', 'formal', 'followup'].includes(mode)) throw new HttpError(400, 'Unknown assist mode');
      const question = typeof payload.question === 'string' ? payload.question.trim().slice(0, 500) : '';
      const draftText = typeof payload.text === 'string' ? payload.text.trim().slice(0, 8000) : '';
      if (['rewrite', 'shorten', 'formal'].includes(mode) && !draftText) throw new HttpError(400, 'Write something first, then rewrite it');
      if (mode === 'ask' && !question) throw new HttpError(400, 'Ask a question');
      const { data: history, error: histErr } = await db.from('inbox_messages')
        .select('body, message_type, attachments, sender_participant_id, metadata')
        .eq('thread_id', threadId).is('deleted_at', null).neq('message_type', 'note')
        .order('created_at', { ascending: false }).limit(30);
      if (histErr) throw new HttpError(500, `Could not read the conversation: ${histErr.message}`);
      const transcript = await buildTranscript(db, threadId, (history || []) as Parameters<typeof buildTranscript>[2]);
      if (!transcript.trim()) throw new HttpError(400, 'This conversation has nothing to read yet');
      const base = await loadPrompt(db, 'tool', `mail_assist_${mode}`);
      const turn = await runAgentTurn({
        agentId: DEFAULT_INBOX_AGENT_ID, threadId, workspaceId: String(thread.workspace_id), userId,
        transcript: transcript + (draftText ? `\n\n---\n\nOur draft:\n${draftText}` : ''),
        operatorInstruction: mode === 'ask' ? `${base}\nQuestion: ${question}` : base,
      });
      if (!turn.ok) {
        if (turn.status === 402) throw new HttpError(402, 'Not enough credits for the assistant.');
        throw new HttpError(502, `The assistant did not answer: ${turn.error}`);
      }
      if (!turn.text) throw new HttpError(502, 'The assistant produced nothing — try again.');
      const avoidHits = ['rewrite', 'shorten', 'formal', 'followup'].includes(mode)
        ? brandDraftCheck(await loadBrandContext(db, String(thread.workspace_id)), turn.text).avoid_hits
        : [];
      return json({ text: turn.text, mode, avoid_hits: avoidHits });
    }

    case 'suggest_reply': {
      // "Help me write" — the assistant drafts the next reply for a member to review/edit/send.
      // Uses the same injection-proof, thread-scoped brain as the auto-reply, but returns the draft
      // instead of posting it. Billed to the workspace pool (member's balance) like an auto-reply.
      const threadId = String(payload.thread_id || '');
      if (!threadId) throw new HttpError(400, 'thread_id is required');
      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      assertThreadVisible(access);
      if (!access.isMember) throw new HttpError(403, 'Only thread members may draft AI replies');
      const workspaceId = String(thread.workspace_id);

      // No debit here: agent-chat meters the turn in agent_usage_logs; a fee on top would bill it twice.
      const instruction = typeof payload.instruction === 'string' ? payload.instruction.trim().slice(0, OPERATOR_INSTRUCTION_MAX) : '';
      const draft = await buildAgentDraft(db, thread, {
        userId, task: 'inbox_agent_suggest', operatorInstruction: instruction || undefined,
      });
      if (!draft) {
        // An empty draft is either "the credit gate said no" or "the turn produced nothing". Both
        // leave the member exactly where they were, with nothing charged.
        throw new HttpError(502, 'The assistant could not draft a reply — try again.');
      }
      const brandCheck = brandDraftCheck(await loadBrandContext(db, workspaceId), draft);
      return json({ draft, avoid_hits: brandCheck.avoid_hits, brand_checked: brandCheck.checked });
    }

    // ── Inbound email address (#342 §1) ───────────────────────────────────────────────────
    //
    // One address per USER, on the shared receiving domain. Get-or-create: without this the
    // address table is read-only and every inbound message resolves to nothing, which is exactly
    // the state the feature shipped in until this action existed.

    case 'get_my_email_address': {
      const domain = (await resolveSecret(db, 'INBOUND_EMAIL_DOMAIN')).value || DEFAULT_INBOUND_DOMAIN;
      // The workspace the mail files into. A user can be in several, so it must be exactly one;
      // default to the one they are asking from and let them move it.
      const workspaceId = String(payload.workspace_id || '');
      if (!workspaceId) throw new HttpError(400, 'workspace_id is required');
      const callerRole = await callerRoleInWorkspace(db, userId, workspaceId);
      if (!operator && !callerRole) throw new HttpError(403, 'You are not a member of that workspace');

      const { data: existing } = await db
        .from('user_email_addresses')
        .select('id, full_address, workspace_id, auto_reply_enabled, agent_ref, is_active')
        .eq('user_id', userId)
        .maybeSingle();

      // Allocated on first read, not behind a button. This was explicit — "an address is a
      // published identity, so it appears when the user asks for one" — and in practice that
      // reasoning cost every new user a step before their Inbox could receive anything, which is
      // a worse trade than minting a mailbox nobody ends up using. Opening the Inbox IS the ask.
      // Still idempotent: user_id is UNIQUE, so a second reader gets the first one's address.
      if (!existing) {
        const result = await allocateUserEmailAddress(db, {
          userId, workspaceId, domain,
          // Only supplied on the second attempt, after the derived handle came back taken.
          localPart: payload.local_part ? String(payload.local_part) : null,
        });
        if (!result.ok) {
          // `taken` and `invalid` are answers, not failures: there is no address yet and the user
          // has to choose one. A 500 here would read as "the platform is broken" for what is
          // simply two people sharing a name.
          if (result.reason === 'taken') {
            return json({
              address: null, domain, can_allocate: true,
              conflict: 'taken', suggested_local_part: result.suggested,
            });
          }
          if (result.reason === 'invalid') {
            return json({
              address: null, domain, can_allocate: true,
              conflict: 'invalid', invalid_reason: result.detail,
            });
          }
          throw new HttpError(500, 'Could not allocate an email address');
        }
      }

      const { data: row } = await db
        .from('user_email_addresses')
        .select('id, full_address, workspace_id, auto_reply_enabled, agent_ref, is_active')
        .eq('user_id', userId)
        .maybeSingle();
      return json({ address: row, domain, can_allocate: false });
    }

    case 'set_email_address_settings': {
      const { data: row } = await db
        .from('user_email_addresses').select('id, workspace_id').eq('user_id', userId).maybeSingle();
      if (!row) throw new HttpError(404, 'You do not have an email address yet');

      const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (typeof payload.auto_reply_enabled === 'boolean') patch.auto_reply_enabled = payload.auto_reply_enabled;
      if (typeof payload.is_active === 'boolean') patch.is_active = payload.is_active;
      if ('agent_ref' in payload) patch.agent_ref = payload.agent_ref ? String(payload.agent_ref) : null;
      if (payload.workspace_id) {
        // Moving the address moves where a stranger's mail lands, so it must be a workspace the
        // caller actually belongs to — never trusted from the body (invariant 1).
        const target = String(payload.workspace_id);
        const role = await callerRoleInWorkspace(db, userId, target);
        if (!operator && !role) throw new HttpError(403, 'You are not a member of that workspace');
        patch.workspace_id = target;
      }

      const { error } = await db.from('user_email_addresses').update(patch).eq('id', (row as { id: string }).id);
      if (error) throw new HttpError(500, `Failed to save: ${error.message}`);

      const { data: fresh } = await db
        .from('user_email_addresses')
        .select('id, full_address, workspace_id, auto_reply_enabled, agent_ref, is_active')
        .eq('user_id', userId).maybeSingle();
      return json({ address: fresh });
    }

    // ── Order intake (#342 §4) ────────────────────────────────────────────────────────────
    //
    // Every action derives its workspace from the THREAD and requires the caller to be a member
    // of it (invariant 1). None of them touches `orders` — only `approve_intake` does, and it
    // does so through the RPC, under the caller's own JWT.

    case 'get_thread_intake': {
      const { thread, intake } = await intakeContext(db, userId, payload, operator);
      const callerRole = await callerRoleInWorkspace(db, userId, String(thread.workspace_id));
      return json({
        intake,
        totals: intake ? intakeDisplayTotal(intake.items) : null,
        // Hidden, not merely disabled, for roles the RPC would refuse — an Approve button that
        // always throws is worse than no button.
        can_approve: operator || ['owner', 'admin', 'sales', 'sales_manager'].includes(callerRole || ''),
      });
    }

    case 'update_intake': {
      const { thread, intake } = await intakeContext(db, userId, payload, operator);
      if (!intake) throw new HttpError(404, 'This conversation has no order to edit');
      if (intake.status !== 'pending_review') throw new HttpError(409, `This order has already been ${intake.status}`);
      const workspaceId = String(thread.workspace_id);

      const next: OrderIntake = { ...intake, updated_at: new Date().toISOString() };

      // The party is re-validated here AND again in the RPC. Belt and braces on purpose: this
      // check gives the reviewer a real error message, the RPC's is the one that is load-bearing.
      if ('customer_contact_id' in payload) {
        const id = payload.customer_contact_id ? String(payload.customer_contact_id) : null;
        if (id) await assertOwnedByWorkspace(db, 'crm_contacts', id, workspaceId, 'customer');
        next.customer_contact_id = id;
      }
      if ('customer_company_id' in payload) {
        const id = payload.customer_company_id ? String(payload.customer_company_id) : null;
        if (id) await assertOwnedByWorkspace(db, 'crm_companies', id, workspaceId, 'company');
        next.customer_company_id = id;
      }
      if (typeof payload.currency === 'string') next.currency = payload.currency.slice(0, 8);
      if ('notes' in payload) next.notes = payload.notes ? String(payload.notes).slice(0, 2000) : null;
      if ('requested_delivery_date' in payload) {
        next.requested_delivery_date = payload.requested_delivery_date
          ? String(payload.requested_delivery_date).slice(0, 10) : null;
      }

      // Changing the party changes the price: the resolver folds in that customer's discount and
      // pricing layer. Re-resolving here is what stops an intake being approved at the price of
      // whoever the thread happened to be attributed to when the model first read it.
      const partyChanged = 'customer_contact_id' in payload || 'customer_company_id' in payload;
      if (partyChanged) {
        next.items = await repriceItems(db, workspaceId, next);
      }

      await writeIntake(db, String(thread.id), next);
      return json({ intake: next, totals: intakeDisplayTotal(next.items) });
    }

    case 'update_intake_items': {
      const { thread, intake } = await intakeContext(db, userId, payload, operator);
      if (!intake) throw new HttpError(404, 'This conversation has no order to edit');
      if (intake.status !== 'pending_review') throw new HttpError(409, `This order has already been ${intake.status}`);
      const workspaceId = String(thread.workspace_id);

      const incoming = Array.isArray(payload.items) ? payload.items as Array<Record<string, unknown>> : null;
      if (!incoming) throw new HttpError(400, 'items must be an array');
      if (incoming.length > 100) throw new HttpError(400, 'An order may not have more than 100 lines');

      const items: IntakeItem[] = [];
      for (const [i, raw] of incoming.entries()) {
        const prev = intake.items.find((it) => it.line_no === Number(raw.line_no));
        const productId = raw.product_id ? String(raw.product_id) : null;
        if (productId) await assertOwnedByWorkspace(db, 'products', productId, workspaceId, 'product');

        const quantity = Number(raw.quantity);
        if (!Number.isFinite(quantity) || quantity <= 0) {
          throw new HttpError(400, `Line ${i + 1}: quantity must be a positive number`);
        }

        // An explicitly supplied price is the member's own decision and is recorded as such.
        // Otherwise the resolver answers — the model never gets a say either way.
        const manualPrice = raw.unit_price === null || raw.unit_price === undefined
          ? undefined : Number(raw.unit_price);
        let unitPrice = manualPrice;
        let unitCost = prev?.unit_cost ?? null;
        let unit = prev?.measurement_unit_code ?? null;
        let source: IntakeItem['unit_price_source'] = manualPrice === undefined ? 'resolver' : 'manual';

        const productChanged = productId !== (prev?.product_id ?? null);
        if (manualPrice === undefined && productId && (productChanged || prev?.unit_price == null)) {
          const priced = await resolveLinePrice(db, {
            workspaceId, productId,
            companyId: intake.customer_company_id, contactId: intake.customer_contact_id,
            // The edited quantity, so changing it re-crosses (or un-crosses) a break threshold.
            quantity, unit,
          });
          unitPrice = priced.unit_price ?? undefined;
          unitCost = priced.unit_cost;
          unit = priced.measurement_unit_code ?? unit;
          source = 'resolver';
        } else if (manualPrice === undefined) {
          unitPrice = prev?.unit_price ?? undefined;
        }

        items.push({
          line_no: i,
          raw_text: String(raw.raw_text ?? prev?.raw_text ?? ''),
          product_id: productId,
          match_method: productChanged && productId ? 'manual' : (prev?.match_method ?? 'none'),
          match_confidence: productChanged ? null : (prev?.match_confidence ?? null),
          candidates: prev?.candidates,
          description: String(raw.description ?? prev?.description ?? '').slice(0, 500) || 'Item',
          quantity,
          unit_price: unitPrice === undefined || Number.isNaN(unitPrice) ? null : unitPrice,
          unit_cost: unitCost,
          measurement_unit_code: unit,
          vat_percent: prev?.vat_percent ?? null,
          unit_price_source: source,
          // A line a human has just set is reviewed by definition, unless it still has no price.
          needs_review: unitPrice === undefined || unitPrice === null,
        });
      }

      const next: OrderIntake = { ...intake, items, updated_at: new Date().toISOString() };
      await writeIntake(db, String(thread.id), next);
      return json({ intake: next, totals: intakeDisplayTotal(next.items) });
    }

    case 'search_intake_products': {
      const { thread } = await intakeContext(db, userId, payload, operator);
      const query = String(payload.query || '').trim();
      if (query.length < 2) return json({ candidates: [] });
      const match = await matchByText(db, String(thread.workspace_id), query);
      return json({ candidates: match.candidates });
    }

    /*
     * search_catalog — the `/product` and `/service` pickers in the composer.
     *
     * Workspace-scoped through the THREAD, so the picker offers the catalog of the workspace the
     * conversation belongs to and nothing else. The list price shown here is orientation for the
     * member; the card that goes out is re-priced for the customer by `resolveInboxCards`, which
     * is why nothing from this response is trusted back on `send_message` except the id.
     */
    case 'search_catalog': {
      const threadId = String(payload.thread_id || '');
      if (!threadId) throw new HttpError(400, 'thread_id is required');
      const thread = await getThreadOrThrow(db, threadId);
      const access = await resolveThreadAccess(db, userId, thread, operator);
      assertThreadVisible(access);
      if (!access.isMember) throw new HttpError(403, 'Only thread members may browse the catalog');
      const workspaceId = String(thread.workspace_id);
      const kind: InboxCardKind = isInboxCardKind(payload.kind) ? payload.kind : 'product';
      // The query reaches a PostgREST filter grammar: the ONE sanitizer the intake matcher uses
      // (operator characters become wildcards, so `28.145` still finds `OAK-28.145`).
      const q = postgrestSafeIlikeTerm(String(payload.query || ''));

      let query = db.from('products')
        .select('id, name, sku, description, metadata, item_type')
        .eq('workspace_id', workspaceId);
      query = kind === 'service' ? query.eq('item_type', 'service') : query.neq('item_type', 'service');
      if (q.replace(/%/g, '').length) query = query.or(`name.ilike.%${q}%,sku.ilike.%${q}%`);
      const { data: rows, error: qErr } = await query.order('updated_at', { ascending: false }).limit(12);
      if (qErr) throw new HttpError(500, `catalog search failed: ${qErr.message}`);

      const ids = ((rows || []) as Array<{ id: string }>).map((r) => r.id);
      // The base price row only: `product_prices` is unique per (product, variant_key), and a
      // variant's price is not the product's list price.
      const { data: prices } = ids.length
        ? await db.from('product_prices').select('product_id, list_price, currency, unit')
          .eq('workspace_id', workspaceId).is('variant_key', null).in('product_id', ids)
        : { data: [] as Array<Record<string, unknown>> };
      const priceById = new Map(
        ((prices || []) as Array<{ product_id: string; list_price: number | null; currency: string | null; unit: string | null }>)
          .map((p) => [p.product_id, p]),
      );
      const items = ((rows || []) as Array<{ id: string; name: string; sku: string | null; description: string | null; metadata: unknown; item_type: string | null }>)
        .map((r) => {
          const pr = priceById.get(r.id);
          return {
            kind: r.item_type === 'service' ? 'service' : 'product',
            product_id: r.id,
            name: r.name,
            sku: r.sku,
            description: r.description ? String(r.description).slice(0, 160) : null,
            image_url: safeImageSrc(imageFromMetadata(r.metadata)),
            list_price: pr?.list_price ?? null,
            currency: pr?.currency ?? null,
            unit: pr?.unit ?? null,
          };
        });
      return json({ items });
    }

    case 'approve_intake': {
      const { thread, intake } = await intakeContext(db, userId, payload, operator);
      if (!intake) throw new HttpError(404, 'This conversation has no order to approve');
      if (!asUser) throw new HttpError(401, 'Unauthorized');

      // The RPC decides. It runs under the caller's own identity, so our service-role client
      // cannot widen who may approve — the guard lives in one place, in SQL.
      const { data, error } = await asUser.rpc('create_order_from_thread_intake', {
        p_thread_id: String(thread.id),
      });
      if (error) {
        const code = error.code === '42501' ? 403 : error.code === 'P0002' ? 404 : 400;
        throw new HttpError(code, error.message);
      }
      const orderId = String(data);

      // Re-read: the RPC stamped status/order_id/reviewed_* into the metadata.
      const fresh = await loadIntake(db, String(thread.id));

      // Tell the customer (#342 §4a). Best-effort and REPORTED — approval never rolls back
      // because a message failed, and "approved but never told" must be visible rather than
      // silently successful.
      const confirmation = await sendOrderConfirmation(db, thread, fresh ?? intake, orderId);
      if (fresh) {
        await writeIntake(db, String(thread.id), { ...fresh, confirmation });
      }

      const { data: orderRow } = await db.from('orders')
        .select('order_number, total, currency').eq('id', orderId).maybeSingle();
      const orderNumber = (orderRow as { order_number?: string } | null)?.order_number ?? null;

      await insertMessageAndNotify(db, {
        thread,
        senderParticipantId: null,
        body: `Order ${orderNumber || ''} created from this conversation.`.replace(/\s+/g, ' ').trim(),
        attachments: [],
        messageType: 'system',
        senderUserId: null,
        senderLabel: 'Order created',
      });

      await emitFlowEventToWorkspaceRoles(
        String(thread.workspace_id), ['owner', 'admin'], 'order_created',
        (uid: string) => ({
          type: 'order_created', user_id: uid, workspace_id: String(thread.workspace_id),
          order_id: orderId, order_number: orderNumber, order_type: 'sales', status: 'draft',
          total: (orderRow as { total?: number } | null)?.total ?? 0,
          currency: (orderRow as { currency?: string } | null)?.currency ?? 'EUR',
          title: `Order created from the Inbox${orderNumber ? ` #${orderNumber}` : ''}`,
          body: 'Approved from a customer conversation. It is a pre-order until confirmed.',
          action_url: `/finance/orders/${orderId}`,
        }),
      ).catch(() => {});

      return json({
        order_id: orderId,
        order_number: orderNumber,
        confirmation,
        intake: fresh ? { ...fresh, confirmation } : null,
      });
    }

    case 'reject_intake': {
      const { thread, intake } = await intakeContext(db, userId, payload, operator);
      if (!intake) throw new HttpError(404, 'This conversation has no order to reject');
      if (intake.status !== 'pending_review') throw new HttpError(409, `This order has already been ${intake.status}`);
      const reason = payload.reason ? String(payload.reason).slice(0, 500) : null;
      const next: OrderIntake = {
        ...intake,
        status: 'rejected',
        notes: reason ?? intake.notes,
        reviewed_by: userId,
        reviewed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      await writeIntake(db, String(thread.id), next);
      await insertMessageAndNotify(db, {
        thread,
        senderParticipantId: null,
        body: reason
          ? `The order read from this conversation was dismissed: ${reason}`
          : 'The order read from this conversation was dismissed.',
        attachments: [],
        messageType: 'system',
        senderUserId: null,
        senderLabel: 'Order dismissed',
      });
      return json({ intake: next });
    }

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
      throw new HttpError(400, `Unknown action: ${action}`);
  }
}

// ──────────────────────────────────────────────────────────────────────────
// Token actions (service-role, unauthenticated customer)
// ──────────────────────────────────────────────────────────────────────────

/**
 * @param allowClaimed pass `true` ONLY for `token_claim`, which must resolve a token in order
 *   to claim it. Every other token action rejects an already-claimed link.
 */
async function resolveToken(db: DbClient, token: string, allowClaimed = false) {
  if (!token) throw new HttpError(400, 'token is required');
  const { data: tok } = await db
    .from('inbox_thread_tokens')
    .select('*')
    .eq('token', token)
    .maybeSingle();
  if (!tok) throw new HttpError(404, 'Invalid token');
  const t = tok as Record<string, unknown>;
  if (t.expires_at && new Date(String(t.expires_at)) < new Date()) {
    throw new HttpError(403, 'This link has expired');
  }
  // SECURITY: `claimed_by_user_id` was checked ONLY inside
  // token_claim. token_get_thread and token_send_message ignored it entirely, so a link
  // stayed live after the intended customer had claimed it and converted to an account —
  // anyone still holding the URL kept full read+write access to that conversation.
  if (!allowClaimed && t.claimed_by_user_id) {
    throw new HttpError(403, 'This link has already been used. Please sign in to continue.');
  }
  return t;
}

/** Sender verification for a share link (#357 AE-12). */
const CHALLENGE_TTL_MINUTES = 10;
const MAX_CHALLENGE_ATTEMPTS = 5;
/** Per token, per hour. A code arriving unbidden is itself a nuisance to the customer. */
const MAX_CHALLENGES_PER_HOUR = 5;

/** The address a code for this token would go to, with the thread it belongs to. */
async function tokenContactAddress(
  db: DbClient,
  tok: Record<string, unknown>,
): Promise<{ email: string; workspaceId: string; name: string | null }> {
  if (!tok.contact_id) {
    // Nothing to bind to. A token with no contact cannot be verified, and letting it write anyway
    // is exactly the unbound case this closes.
    throw new HttpError(409, 'This link is not linked to a contact, so replies cannot be verified. Ask for a new link.');
  }
  const { data: contact } = await db
    .from('crm_contacts')
    .select('email, name, workspace_id')
    .eq('id', String(tok.contact_id))
    .maybeSingle();
  const email = (contact as { email?: string } | null)?.email;
  if (!email) {
    throw new HttpError(409, 'This contact has no email address on file, so replies cannot be verified. Ask for a new link.');
  }
  return {
    email,
    workspaceId: String((contact as { workspace_id?: string }).workspace_id ?? ''),
    name: (contact as { name?: string | null }).name ?? null,
  };
}

/** The HMAC key for sender proofs. Unset means we cannot verify anyone — refuse, never wave through. */
async function senderProofSecret(db: DbClient): Promise<string> {
  const secret = (await resolveSecret(db as unknown as SupabaseClient, 'CRON_SECRET')).value;
  if (!secret) {
    throw new HttpError(503, 'Reply verification is unavailable right now. Please try again shortly.');
  }
  return secret;
}

async function handleTokenAction(db: DbClient, action: string, payload: Json): Promise<Response> {
  const token = String(payload.token || '');

  switch (action) {
    case 'token_get_thread': {
      const tok = await resolveToken(db, token);
      const thread = await getThreadOrThrow(db, String(tok.thread_id));
      const { data: newestFirst, error: msgErr } = await db
        .from('inbox_messages')
        // Same projection `get_thread` gives a customer: the column list plus the ONE metadata
        // key that is theirs — the catalog cards the business sent them.
        .select('id, body, attachments, message_type, sender_participant_id, created_at, cards:metadata->cards')
        .eq('thread_id', thread.id)
        .is('deleted_at', null)
        .not('message_type', 'in', CUSTOMER_HIDDEN_MESSAGE_TYPES)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(500);
      if (msgErr) throw new HttpError(500, `Could not load messages: ${msgErr.message}`);
      const messages = ((newestFirst || []) as unknown as Array<Record<string, unknown>>).reverse();
      await signAttachmentsForCustomer(db, messages);
      const { data: participants } = await db
        .from('inbox_participants')
        .select('id, participant_type, thread_role')
        .eq('thread_id', thread.id)
        .neq('status', 'removed');
      return json({
        thread: { id: thread.id, subject: thread.subject, status: thread.status, channel: thread.channel },
        messages: messages || [],
        participants: participants || [],
        claimed: !!tok.claimed_by_user_id,
      });
    }

    case 'token_request_code': {
      // Send a one-time code to the address this link was issued for.
      const tok = await resolveToken(db, token);
      const { email, workspaceId } = await tokenContactAddress(db, tok);

      // Rate limit per token: a code the customer did not ask for is a nuisance, and an
      // unthrottled endpoint turns their inbox into the attack.
      const sinceIso = new Date(Date.now() - 3_600_000).toISOString();
      const { count: recent, error: recentErr } = await db
        .from('inbox_thread_token_challenges')
        .select('id', { count: 'exact', head: true })
        .eq('token_id', String(tok.id))
        .gt('created_at', sinceIso);
      // An unanswerable count is not a zero. Reading it as one turns "the customer's inbox is the
      // attack" — the sentence directly above — into the default behaviour on any query failure.
      if (recentErr) {
        console.error('[inbox-api] challenge rate-limit count failed — refusing (fail closed):', recentErr.message);
        throw new HttpError(429, 'Too many codes requested for this conversation. Try again in an hour.');
      }
      if ((recent ?? 0) >= MAX_CHALLENGES_PER_HOUR) {
        throw new HttpError(429, 'Too many codes requested for this conversation. Try again in an hour.');
      }

      const code = generateNumericCode(6);
      const expiresAt = new Date(Date.now() + CHALLENGE_TTL_MINUTES * 60_000).toISOString();
      const { error: insErr } = await db.from('inbox_thread_token_challenges').insert({
        token_id: String(tok.id),
        // Hashed WITH the token, so a leaked row is not a working code anywhere.
        code_hash: await sha256hex(`${token}:${code}`),
        sent_to: email,
        expires_at: expiresAt,
      });
      if (insErr) throw new HttpError(500, `Could not start verification: ${insErr.message}`);

      const res = await fetch(`${SUPABASE_URL}/functions/v1/email-api`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'send',
          to: email,
          subject: `Your code to reply: ${code}`,
          // Plain text: the code is the whole message, and assembling HTML around anything here
          // buys nothing and risks invariant 11.
          text:
            `Your one-time code to reply to this conversation is ${code}.\n\n` +
            `It expires in ${CHALLENGE_TTL_MINUTES} minutes and can be used once.\n\n` +
            `If you did not ask to reply, you can ignore this email — nothing has been sent on your behalf.`,
          emailType: 'notification',
          workspace_id: workspaceId || undefined,
          // A verification code the person just asked for is transactional: an unsubscribe must
          // not silently swallow it, which is why the feature is on email-api's allowlist.
          tags: { feature: 'inbox_thread_verification', thread_id: String(tok.thread_id) },
        }),
      });
      if (!res.ok) {
        // The row stays: it expires on its own, and a failed delivery must not look like a sent
        // code the customer simply has not found yet.
        throw new HttpError(502, 'We could not send the code. Please try again in a moment.');
      }

      return json({ sent_to: maskEmail(email), expires_in_minutes: CHALLENGE_TTL_MINUTES });
    }

    case 'token_verify_code': {
      const tok = await resolveToken(db, token);
      const code = String(payload.code || '').replace(/\D/g, '');
      if (!code) throw new HttpError(400, 'code is required');

      const { data: challenge } = await db
        .from('inbox_thread_token_challenges')
        .select('id, code_hash, attempts, expires_at')
        .eq('token_id', String(tok.id))
        .is('consumed_at', null)
        .gt('expires_at', new Date().toISOString())
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      const ch = challenge as { id: string; code_hash: string; attempts: number } | null;
      if (!ch) throw new HttpError(410, 'That code has expired. Ask for a new one.');
      if (ch.attempts >= MAX_CHALLENGE_ATTEMPTS) {
        throw new HttpError(429, 'Too many incorrect attempts. Ask for a new code.');
      }

      // Claim the attempt BEFORE comparing — the `receive_order_into_warehouse` pattern (#355 WH-3)
      // applied to a guess. Reading the counter and then writing it back lets N concurrent guesses
      // all read the same value, so five parallel requests would each cost one attempt out of five
      // and a six-digit code would fall to a wide-enough fan-out.
      const { data: bumped } = await db
        .from('inbox_thread_token_challenges')
        .update({ attempts: ch.attempts + 1 })
        .eq('id', ch.id)
        .eq('attempts', ch.attempts)
        .select('id')
        .maybeSingle();
      if (!bumped) throw new HttpError(429, 'Please try that code again.');

      if (await sha256hex(`${token}:${code}`) !== ch.code_hash) {
        throw new HttpError(403, 'That code is not right.');
      }

      await db
        .from('inbox_thread_token_challenges')
        .update({ consumed_at: new Date().toISOString() })
        .eq('id', ch.id);

      const proof = await mintSenderProof(await senderProofSecret(db), token, Date.now());
      return json({ proof, valid_for_hours: SENDER_PROOF_TTL_HOURS });
    }

    case 'token_send_message': {
      const tok = await resolveToken(db, token);
      // POSSESSION OF THE LINK IS NOT IDENTITY (#357 AE-12). Reading it was the invitation;
      // writing as the customer requires having proved control of their mailbox.
      const proven = await verifySenderProof(
        await senderProofSecret(db), token, payload.sender_proof ? String(payload.sender_proof) : null, Date.now(),
      );
      if (!proven) {
        return json(
          {
            error: 'Confirm it is you before replying.',
            code: 'sender_verification_required',
          },
          401,
        );
      }
      const thread = await getThreadOrThrow(db, String(tok.thread_id));
      // The customer participant bound to this token's contact.
      const { data: cp } = await db
        .from('inbox_participants')
        .select('id')
        .eq('thread_id', thread.id)
        .eq('contact_id', tok.contact_id)
        .eq('status', 'active')
        .maybeSingle();
      const body = payload.body != null ? String(payload.body) : null;
      const attachments = await normalizeAttachments(db, String(thread.id), payload.attachments);
      if (!body && attachments.length === 0) throw new HttpError(400, 'message body or attachment required');
      const msg = await insertMessageAndNotify(db, {
        thread,
        senderParticipantId: (cp as { id?: string } | null)?.id ?? null,
        body,
        attachments,
        messageType: 'text',
        senderUserId: null,
        senderLabel: 'Customer reply',
      });
      // #342: read any order out of the conversation before the assistant answers it.
      await maybeRunOrderIntake(db, String(thread.id));
      runInBackground(maybeAutoLabel(db, String(thread.id)), `inbox-autolabel:${String(thread.id)}`);
      // Phase-2: auto-reply if the thread is handed to the agent.
      await maybeRunAgentReply(db, String(thread.id));
      return json({ message: { id: (msg as { id: string }).id, created_at: (msg as { created_at: string }).created_at } });
    }

    case 'token_claim': {
      // Conversion handshake: a freshly-signed-up user adopts the token's thread and becomes a
      // `client` member of the dealer's workspace.
      // ONE RPC, ONE transaction — never four separate writes (crm_contacts link,
      // inbox_participants, workspace_members, token claim). A partial conversion is the
      // damaging case: the contact links, the workspace_members row does not, and the customer
      // lands in an inbox they cannot read, having been told signup completed.
      const claimUserId = String(payload.user_id || '');
      if (!claimUserId) throw new HttpError(400, 'user_id is required');

      const { data: claimed, error: claimErr } = await db.rpc('claim_inbox_thread_token', {
        p_token: token,
        p_user_id: claimUserId,
      });
      if (claimErr) {
        // The RPC raises unique_violation when a DIFFERENT user already claimed the invite.
        const msg = claimErr.message || 'Could not claim this invite';
        throw new HttpError(/already claimed/i.test(msg) ? 409 : 500, msg);
      }
      const row = Array.isArray(claimed) ? claimed[0] : claimed;
      if (!row?.thread_id) throw new HttpError(500, 'Claim returned no thread');
      return json({ ok: true, thread_id: row.thread_id });
    }

    default:
      throw new HttpError(400, `Unknown token action: ${action}`);
  }
}

// ──────────────────────────────────────────────────────────────────────────
// Entry
// ──────────────────────────────────────────────────────────────────────────

const TOKEN_ACTIONS = new Set([
  'token_get_thread', 'token_send_message', 'token_claim',
  // #357 AE-12 — the two halves of proving the holder of the link is the contact it was issued for.
  'token_request_code', 'token_verify_code',
]);

// ── Public "Hire me" contact form (PublicProfilePage → HireMeModal) ───────────────────────────
// The modal is rendered on a PUBLIC profile page with no auth gate, but it wrote to
// profile_contact_requests straight from the browser and RLS only allows `authenticated` — so a
// logged-out visitor always got "Failed to send". The form was inert for exactly the audience it
// exists to serve. It posts here instead: Turnstile-gated, rate-limited, service-role insert.
const CONTACT_MAX_PER_RECIPIENT_HOUR = 20;   // stops one profile being flooded
const CONTACT_MAX_PER_SENDER_WINDOW = 3;
const CONTACT_SENDER_WINDOW_MS = 10 * 60_000;
/** How far back a repeat enquiry is folded into the conversation it continues. */
const CONTACT_THREAD_REUSE_DAYS = 30;

/**
 * The trusted hop, for Turnstile's `remoteip`.
 *
 * This is not a quota key — the contact limits below are keyed on the recipient and the
 * sender's address — so the blast radius is smaller than the same shape elsewhere. But
 * `remoteip` is what Cloudflare scores the token against, and feeding it an address the
 * caller chose degrades exactly the risk signal the challenge exists to provide.
 */
function clientIp(req: Request): string {
  const ip = getTrustedClientIp(req);
  return ip === 'unknown' ? '0.0.0.0' : ip;
}

async function verifyTurnstile(db: DbClient, token: string, ip: string): Promise<boolean> {
  // Resolve through resolveSecret (env-first, then platform_secrets) — NOT Deno.env.get.
  // bootstrapForFunction() is supposed to copy platform_secrets into env, but it does that via
  // Deno.env.set, which this runtime denies (the bootstrap swallows the throw by design). Verified
  // live: with TURNSTILE_SECRET_KEY populated in platform_secrets and the function freshly
  // redeployed, Deno.env.get still returned undefined and this check silently failed OPEN.
  const secret = (await resolveSecret(db, 'TURNSTILE_SECRET_KEY').catch(() => ({ value: null })))?.value;
  if (!secret) return true; // genuinely not configured → fail-open, same contract as hr-careers
  const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    body: new URLSearchParams({ secret, response: token, remoteip: ip }),
  });
  return !!(await r.json().catch(() => ({ success: false }))).success;
}

/**
 * The workspace an enquiry for this person files into.
 *
 * Their inbound address already names one, and that is the answer whenever it exists — mail to
 * `you@mail.…` and a message through your profile are the same person being reached, so they must
 * not split across two workspaces. Otherwise: the workspace they OWN or administer, and only then
 * any active membership, so an enquiry for a professional never lands in someone else's team
 * inbox while their own sits empty.
 */
async function profileHostWorkspace(db: DbClient, userId: string): Promise<string | null> {
  const { data: addr } = await db
    .from('user_email_addresses').select('workspace_id').eq('user_id', userId).maybeSingle();
  const fromAddress = (addr as { workspace_id?: string } | null)?.workspace_id;
  if (fromAddress) return fromAddress;

  const { data: mems } = await db
    .from('workspace_members').select('workspace_id, role, status').eq('user_id', userId);
  const active = ((mems || []) as Array<{ workspace_id: string; role: string; status: string }>)
    .filter((m) => ACTIVE_MEMBER(m.status));
  const owned = active.find((m) => m.role === 'owner' || m.role === 'admin');
  return (owned ?? active[0])?.workspace_id ?? null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface HireService {
  id: string;
  name: string;
  workspace_id: string;
  list_price: number | null;
  currency: string;
  vat_category: number | null;
  unit: string | null;
}

interface HireOrderRecord {
  order_id: string;
  invoice_id: string;
  internal_number: string;
  total: number;
  currency: string;
  document_type: string | null;
  pay_token: string;
  pay_url: string;
  created_at: string;
}

/**
 * The services a visitor ticked, resolved against what the PROFILE OWNER lists — the same rows
 * `get_public_profile_services` shows them. An id the owner does not list is dropped: it is a
 * mistake or somebody else's product, and neither belongs on this order. A member's listed
 * services all live in one workspace by construction (a listing is per product, a product per
 * workspace), so the first one names the workspace the order files into.
 */
async function resolveProfileHire(
  db: DbClient,
  profileUserId: string,
  ids: string[],
): Promise<{ workspaceId: string | null; services: HireService[]; unpriced: string[] }> {
  if (ids.length === 0) return { workspaceId: null, services: [], unpriced: [] };
  const { data: rows, error } = await db
    .from('products')
    .select('id, name, workspace_id, mydata_vat_category, metadata')
    .in('id', ids)
    .eq('item_type', 'service')
    .eq('profile_user_id', profileUserId);
  if (error) throw new HttpError(500, 'Could not read the services.');
  const products = (rows ?? []) as Array<{
    id: string; name: string; workspace_id: string; mydata_vat_category: number | null; metadata: Record<string, unknown> | null;
  }>;
  if (products.length === 0) return { workspaceId: null, services: [], unpriced: [] };
  const workspaceId = products[0].workspace_id;
  const inWorkspace = products.filter((p) => p.workspace_id === workspaceId);
  const { data: prices } = await db
    .from('product_prices')
    .select('product_id, list_price, currency, unit')
    .eq('workspace_id', workspaceId)
    .in('product_id', inWorkspace.map((p) => p.id))
    .is('variant_key', null);
  const priceBy = new Map<string, { list_price: number | null; currency: string | null; unit: string | null }>();
  for (const p of (prices ?? []) as Array<{ product_id: string; list_price: number | null; currency: string | null; unit: string | null }>) {
    priceBy.set(p.product_id, p);
  }
  const services: HireService[] = inWorkspace.map((p) => {
    const pr = priceBy.get(p.id);
    const metaUnit = p.metadata && typeof p.metadata.unit === 'string' ? (p.metadata.unit as string) : null;
    return {
      id: p.id,
      name: p.name,
      workspace_id: p.workspace_id,
      list_price: pr?.list_price != null ? Number(pr.list_price) : null,
      currency: pr?.currency ?? 'EUR',
      vat_category: p.mydata_vat_category ?? null,
      unit: pr?.unit ?? metaUnit,
    };
  });
  return { workspaceId, services, unpriced: services.filter((s) => s.list_price == null).map((s) => s.name) };
}

/**
 * Who the ORDER is for.
 *
 * Retail = the CRM contact the enquiry already created. A visitor who gave a VAT number is buying
 * as a business: find that company in the workspace by its NORMALISED VAT (`vat_norm`, a generated
 * column — the same matcher the CRM uses), else create it from an allowlisted set of fields, and
 * link the contact to it. Both ids travel: the invoice takes at least one, and the document-type
 * derivation reads the company first, which is what makes the pre-invoice a τιμολόγιο.
 */
async function resolveHireParty(
  db: DbClient,
  workspaceId: string,
  customer: { contactId: string | null; companyId: string | null },
  biz: { companyName: string; vatNumber: string; email: string },
): Promise<{ contactId: string | null; companyId: string | null }> {
  const vat = normalizeVat(biz.vatNumber);
  if (!vat) return { contactId: customer.contactId, companyId: customer.companyId };

  const { data: existing } = await db
    .from('crm_companies').select('id').eq('workspace_id', workspaceId).eq(CRM_VAT_COLUMN, vat).limit(1).maybeSingle();
  let companyId = (existing as { id?: string } | null)?.id ?? null;
  if (!companyId) {
    const { data: created, error } = await db
      .from('crm_companies')
      .insert({
        workspace_id: workspaceId,
        name: biz.companyName || `Company ${biz.vatNumber}`,
        vat_number: biz.vatNumber,
        email: biz.email,
      })
      .select('id')
      .single();
    if (error || !created) {
      console.error('[inbox-api] profile_contact: could not create the buyer company — ordering to the contact instead:', error?.message);
      return { contactId: customer.contactId, companyId: customer.companyId };
    }
    companyId = (created as { id: string }).id;
  }
  if (customer.contactId) {
    const { error: linkErr } = await db
      .from('crm_company_contacts')
      .insert({ company_id: companyId, contact_id: customer.contactId });
    // Already linked is fine; anything else is worth a line but must not lose the order.
    if (linkErr && linkErr.code !== '23505') console.warn('[inbox-api] profile_contact: contact→company link failed:', linkErr.message);
  }
  return { contactId: customer.contactId, companyId };
}

/**
 * Open the sales order + draft pre-invoice for a hire. The VAT rate per line comes from the
 * mirrored vocabulary (`vatPctForCat`): the service's own category when it has one, else the
 * workspace default — the SQL side owns no copy of that table and takes the rate as an argument.
 */
async function createHireOrder(
  db: DbClient,
  args: {
    workspaceId: string;
    profileUserId: string;
    party: { contactId: string | null; companyId: string | null };
    services: HireService[];
    threadId: string;
    notes: string;
  },
): Promise<HireOrderRecord> {
  const { data: fs } = await db
    .from('finance_settings').select('default_vat_rate').eq('workspace_id', args.workspaceId).maybeSingle();
  const defaultRate = Number((fs as { default_vat_rate?: number | null } | null)?.default_vat_rate ?? 24);
  const lines = args.services.map((s) => ({
    product_id: s.id,
    quantity: 1,
    vat_percent: vatPctForCat(s.vat_category, defaultRate),
  }));
  const { data, error } = await db.rpc('create_service_order_from_profile', {
    p_workspace_id: args.workspaceId,
    p_profile_user_id: args.profileUserId,
    p_customer_contact_id: args.party.contactId,
    p_customer_company_id: args.party.companyId,
    p_lines: lines,
    p_thread_id: args.threadId,
    p_notes: args.notes,
  });
  if (error) throw new Error(error.message);
  const out = (data ?? {}) as {
    order_id?: string; invoice_id?: string; internal_number?: string; document_type?: string | null;
    pay_token?: string; total?: number | string; currency?: string;
  };
  if (!out.order_id || !out.invoice_id || !out.pay_token) throw new Error('order RPC returned no document');
  return {
    order_id: out.order_id,
    invoice_id: out.invoice_id,
    internal_number: out.internal_number ?? '',
    total: Number(out.total ?? 0),
    currency: out.currency ?? 'EUR',
    document_type: out.document_type ?? null,
    pay_token: out.pay_token,
    pay_url: `${PUBLIC_APP_URL}/pay/${out.pay_token}`,
    created_at: new Date().toISOString(),
  };
}

async function handleProfileContact(db: DbClient, req: Request, payload: Json): Promise<Response> {
  const toUserId = String((payload as Record<string, unknown>).to_user_id ?? '').trim();
  const name = String((payload as Record<string, unknown>).from_name ?? '').trim().slice(0, 200);
  const email = String((payload as Record<string, unknown>).from_email ?? '').trim().slice(0, 200).toLowerCase();
  const message = String((payload as Record<string, unknown>).message ?? '').trim().slice(0, 5000);
  const servicesRaw = (payload as Record<string, unknown>).services_requested;
  const requestedNames = Array.isArray(servicesRaw)
    ? servicesRaw.map((s) => String(s).slice(0, 120)).slice(0, 20)
    : [];
  // Service IDS, not just names: a name is an enquiry; the id of a PRICED listed service is an
  // order. A business buyer states the company + VAT so the pre-invoice is born a τιμολόγιο.
  const serviceIdsRaw = (payload as Record<string, unknown>).service_ids;
  const serviceIds = Array.isArray(serviceIdsRaw)
    ? [...new Set(serviceIdsRaw.map((s) => String(s)).filter((s) => UUID_RE.test(s)))].slice(0, 20)
    : [];
  const companyName = String((payload as Record<string, unknown>).company_name ?? '').trim().slice(0, 200);
  const vatNumber = String((payload as Record<string, unknown>).vat_number ?? '').trim().slice(0, 32);

  if (!toUserId || !name || !email || !message) throw new HttpError(400, 'name, email and message are required');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, 'Please enter a valid email address.');

  // The recipient must be a real profile; never let a caller aim a request at an arbitrary uuid.
  const { data: recipient } = await db.from('user_profiles').select('user_id').eq('user_id', toUserId).maybeSingle();
  if (!recipient) throw new HttpError(404, 'Profile not found');

  // Rate limits count the MESSAGES this path has written, which is why each one carries
  // `source`, `email_from` and `profile_user_id` in its own metadata — a thread is reused by a
  // repeat sender, so counting threads would let the second enquiry onward through free.
  const since = new Date(Date.now() - CONTACT_SENDER_WINDOW_MS).toISOString();
  const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
  const contactMessages = () => db.from('inbox_messages')
    .select('*', { count: 'exact', head: true })
    .eq('metadata->>source', 'public_profile');
  const [
    { count: bySender, error: senderErr },
    { count: byRecipient, error: recipientErr },
  ] = await Promise.all([
    contactMessages().eq('metadata->>email_from', email).gte('created_at', since),
    contactMessages().eq('metadata->>profile_user_id', toUserId).gte('created_at', hourAgo),
  ]);
  // Both counts ARE the enforcement decision, so neither may be read as zero when it could not be
  // answered. `count ?? 0` on a failed query opened this public form to unlimited messages at a
  // stranger's inbox, and reported nothing while doing it.
  if (senderErr || recipientErr) {
    console.error('[inbox-api] contact rate-limit count failed — refusing (fail closed):', (senderErr ?? recipientErr)?.message);
    throw new HttpError(429, 'Too many messages right now — please try again later.');
  }
  if ((bySender ?? 0) >= CONTACT_MAX_PER_SENDER_WINDOW || (byRecipient ?? 0) >= CONTACT_MAX_PER_RECIPIENT_HOUR) {
    throw new HttpError(429, 'Too many messages right now — please try again later.');
  }

  // Bot check LAST, immediately before the write. Everything above is a cheap local guard
  // (shape, recipient exists, rate limit) with no side effects, so running them first means a
  // malformed or flooding request never burns a Turnstile verification — and it keeps those
  // guards observable to an automated caller that cannot mint a challenge token.
  if (!(await verifyTurnstile(db, String((payload as Record<string, unknown>).turnstile_token ?? ''), clientIp(req)))) {
    throw new HttpError(400, 'Bot check failed — please retry.');
  }

  // The services the visitor picked, resolved against the PROFILE OWNER's own listing. An id that
  // is not one of theirs is dropped here: a visitor names ids, and the order below must only ever
  // hold what this profile actually offers.
  const hire = await resolveProfileHire(db, toUserId, serviceIds);
  const serviceNames = [...new Set([...requestedNames, ...hire.services.map((s) => s.name)])].slice(0, 20);

  // The order lives where the services live, and the conversation with the order — so a hire of
  // listed services files into the services' workspace. A plain enquiry keeps the inbound-address
  // / membership derivation.
  const workspaceId = hire.workspaceId ?? await profileHostWorkspace(db, toUserId);
  // 5xx on purpose: a professional publishing a profile with nowhere to receive is a platform
  // fault, and the api-logger reports 5xx to Sentry while it deliberately never reports a 4xx.
  // Telling the visitor to try another way beats accepting a message into a hole.
  if (!workspaceId) throw new HttpError(503, 'This profile cannot receive messages right now.');

  // The mailbox the reply will go OUT from, allocated on first need exactly as opening the Inbox
  // allocates it. Without a real address on both ends the email relay in insertMessageAndNotify
  // silently skips — the member would see their own reply and the sender would receive nothing.
  const domain = (await resolveSecret(db, 'INBOUND_EMAIL_DOMAIN')).value || DEFAULT_INBOUND_DOMAIN;
  const allocation = await allocateUserEmailAddress(db, { userId: toUserId, workspaceId, domain });
  const { data: addrRow } = await db
    .from('user_email_addresses').select('id, full_address').eq('user_id', toUserId).maybeSingle();
  const mailbox = (addrRow as { full_address?: string } | null)?.full_address ?? null;
  const addressId = (addrRow as { id?: string } | null)?.id ?? null;
  // `taken`/`invalid` mean the handle needs a human choice; the enquiry still has to land, so it
  // files without a reply-from address and the member answers from the composer once they pick one.
  if (!allocation.ok && !mailbox) {
    console.warn('[inbox-api] profile_contact: no inbound address for', toUserId, allocation.reason);
  }

  // The sender becomes a CRM contact the same way an inbound email sender does — same matcher,
  // same `crm_contact_created` flow. An enquiry off a public profile IS a lead.
  const customer = await resolveCustomer(db, workspaceId, email, name, toUserId);

  const meta: Record<string, unknown> = {
    // The one field the transport cannot tell you: `channel` says this replies by email, and
    // says nothing about a stranger having found a public profile page. See inboxSource.ts.
    source: 'public_profile',
    profile_user_id: toUserId,
    email_from: email,
    ...(mailbox ? { email_to: mailbox } : {}),
    ...(addressId ? { email_address_id: addressId } : {}),
    from_name: name,
    // The only thing this form carries that no channel does — rendered in the thread details.
    ...(serviceNames.length ? { services_requested: serviceNames } : {}),
  };

  // Fold a repeat enquiry from the same person into the conversation it continues, rather than
  // stacking three near-identical threads on a member who has answered none of them yet.
  const reuseSince = new Date(Date.now() - CONTACT_THREAD_REUSE_DAYS * 86_400_000).toISOString();
  const { data: existingThread } = await db.from('inbox_threads')
    .select('id, metadata')
    .eq('workspace_id', workspaceId)
    .eq('metadata->>source', 'public_profile')
    .eq('metadata->>profile_user_id', toUserId)
    .eq('metadata->>email_from', email)
    .is('archived_at', null)
    .eq('status', 'open')
    .gte('last_message_at', reuseSince)
    .order('last_message_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  let threadId = (existingThread as { id?: string } | null)?.id ?? null;
  let customerParticipantId: string | null = null;

  if (threadId) {
    // Merge rather than replace: an earlier enquiry's services must survive a later message
    // that ticked none.
    const prior = ((existingThread as { metadata?: Record<string, unknown> } | null)?.metadata ?? {});
    const priorServices = Array.isArray(prior.services_requested) ? prior.services_requested as string[] : [];
    const merged = [...new Set([...priorServices, ...serviceNames])];
    await db.from('inbox_threads')
      .update({
        metadata: { ...prior, ...meta, ...(merged.length ? { services_requested: merged } : {}) },
        last_message_at: new Date().toISOString(),
      })
      .eq('id', threadId);
    if (customer.contactId) {
      const { data: cp } = await db.from('inbox_participants').select('id')
        .eq('thread_id', threadId).eq('contact_id', customer.contactId).limit(1).maybeSingle();
      customerParticipantId = (cp as { id?: string } | null)?.id ?? null;
    }
  } else {
    // agent_state stays 'off'. Every other inbound channel auto-engages the assistant on the
    // workspace setting, and this is the one place that would be wrong: "hire me" is addressed
    // to a PERSON by someone who chose them off their profile, and an instant AI answer is the
    // one reply that loses the job. The Bot toggle hands it over when the member wants that.
    const { data: created, error: threadErr } = await db.from('inbox_threads')
      .insert({
        workspace_id: workspaceId,
        thread_type: 'customer',
        channel: 'email',
        subject: `Enquiry from ${name}`,
        status: 'open',
        metadata: meta,
        agent_state: 'off',
        last_message_at: new Date().toISOString(),
      })
      .select('id')
      .single();
    if (threadErr) throw new HttpError(500, 'Could not deliver your message.');
    threadId = (created as { id: string }).id;

    if (customer.contactId) {
      const { data: cust } = await db.from('inbox_participants')
        .insert({
          thread_id: threadId, participant_type: 'customer',
          contact_id: customer.contactId, thread_role: 'participant',
        })
        .select('id')
        .single();
      customerParticipantId = (cust as { id?: string } | null)?.id ?? null;
    }

    // The profile owner owns the thread — a message aimed at a person lands on that person,
    // and the owner participant is also what makes it visible to them regardless of role.
    const { error: ownerErr } = await db.from('inbox_participants').insert({
      thread_id: threadId, participant_type: 'member', user_id: toUserId,
      workspace_id: workspaceId, thread_role: 'owner', added_by: toUserId,
    });
    if (ownerErr) throw new HttpError(500, 'Could not deliver your message.');
  }

  // A hire of PRICED services is a sales ORDER with a draft pre-invoice, born payable — one SQL
  // transaction (`create_service_order_from_profile`) through the same order→invoice writer the
  // quote path uses, filed against this conversation. Anything else stays an enquiry: a service
  // priced "on request", no CRM contact (a colleague writing in), or the writer refusing (an
  // unjustified 0% line). A refusal is logged and NOT shown — the message still lands and the
  // professional quotes by hand, which is exactly what the enquiry path exists for.
  let hireOrder: HireOrderRecord | null = null;
  let hireSuffix = '';
  if (hire.services.length > 0 && hire.unpriced.length === 0 && customer.contactId) {
    try {
      const party = await resolveHireParty(db, workspaceId, customer, { companyName, vatNumber, email });
      hireOrder = await createHireOrder(db, {
        workspaceId, profileUserId: toUserId, party, services: hire.services, threadId,
        notes: `Hired from public profile by ${name} <${email}>`,
      });
      hireSuffix = `\n\n— Order ${hireOrder.internal_number}: ${hireOrder.total.toFixed(2)} ${hireOrder.currency} incl. VAT`
        + ` (${hire.services.map((s) => s.name).join(', ')}). Pay online: ${hireOrder.pay_url}`;
      // On the thread, so the rail can show the amount and re-send the pay link.
      const { data: cur } = await db.from('inbox_threads').select('metadata').eq('id', threadId).maybeSingle();
      const { error: hoErr } = await db.from('inbox_threads')
        .update({ metadata: { ...(((cur as { metadata?: Record<string, unknown> } | null)?.metadata) ?? {}), hire_order: hireOrder } })
        .eq('id', threadId);
      if (hoErr) console.error('[inbox-api] profile_contact: hire_order not stamped on thread', threadId, hoErr.message);
    } catch (err) {
      console.error('[inbox-api] profile_contact: hire order not created — filed as an enquiry:', (err as Error)?.message);
    }
  }

  const { error: msgErr } = await db.from('inbox_messages').insert({
    thread_id: threadId,
    sender_participant_id: customerParticipantId,
    body: message + hireSuffix,
    attachments: [],
    message_type: 'text',
    metadata: {
      channel: 'email',
      direction: 'incoming',
      source: 'public_profile',
      profile_user_id: toUserId,
      email_from: email,
      ...(serviceNames.length ? { services_requested: serviceNames } : {}),
      ...(hireOrder ? { order_id: hireOrder.order_id, invoice_id: hireOrder.invoice_id } : {}),
    },
  });
  if (msgErr) throw new HttpError(500, 'Could not deliver your message.');

  await db.from('inbox_threads').update({
    status: 'open',
    last_message_at: new Date().toISOString(),
    last_message_preview: message.replace(/\s+/g, ' ').slice(0, 140),
  }).eq('id', threadId);

  // Same event as before — the seeded "Hire Me Received" flow owns delivery, so an admin can
  // retarget it without a deploy. Only the destination changed: the bell now opens the
  // conversation itself instead of a screen that no longer exists.
  await emitFlowEvent('hire_me_received', {
    user_id: toUserId, to_user_id: toUserId, type: 'hire_me',
    workspace_id: workspaceId,
    title: hireOrder ? `New order ${hireOrder.internal_number} from ${name}` : `New hire request from ${name}`,
    body: hireOrder
      ? `${hireOrder.total.toFixed(2)} ${hireOrder.currency} — ${serviceNames.join(', ')}. Awaiting online payment.`
      : serviceNames.length ? `Interested in: ${serviceNames.join(', ')}` : message.slice(0, 100),
    action_url: `/inbox?thread=${threadId}`,
    thread_id: threadId,
    from_name: name, from_email: email, services_requested: serviceNames,
    ...(hireOrder
      ? { order_id: hireOrder.order_id, invoice_id: hireOrder.invoice_id, pay_url: hireOrder.pay_url, order_total: hireOrder.total, currency: hireOrder.currency }
      : {}),
    sent_at: new Date().toISOString(),
  }).catch(() => {});

  // The visitor gets the pay link back too — `pay_token` is deliberately not the whole story
  // (the URL is), and nothing internal beyond the numbers they will see on the pay page.
  return json({
    ok: true,
    ...(hireOrder
      ? {
        order: {
          order_id: hireOrder.order_id, invoice_id: hireOrder.invoice_id, internal_number: hireOrder.internal_number,
          total: hireOrder.total, currency: hireOrder.currency, document_type: hireOrder.document_type, pay_url: hireOrder.pay_url,
        },
      }
      : {}),
  });
}

/** How does this customer feel, and what should we say back? */
/**
 * The operator's switches for conversation reading (Admin → Operations → Inbox AI).
 *
 * Read from the DB rather than an env var so it can be turned off DURING an incident — the point
 * of the switch is the bill, and a redeploy is the wrong tool for "stop spending, now".
 *
 * Fails CLOSED to enabled=true. An unreadable settings row must not silently disable a feature
 * the operator believes is running; that is the silent-zero shape, and a surprise bill is a
 * louder, more recoverable failure than a mood panel that quietly stopped working weeks ago.
 */
async function sentimentSettings(
  db: SupabaseClient,
  workspaceId?: string | null,
): Promise<{
  enabled: boolean;
  autoOnAgentReply: boolean;
  perMessageMood: boolean;
  /** How this workspace got it, for saying so on screen. */
  via: 'platform' | 'module' | 'off';
}> {
  const { data } = await db
    .from('system_settings')
    .select('setting_value')
    .eq('setting_key', 'inbox_sentiment_analysis')
    .maybeSingle();
  const v = ((data as { setting_value?: Record<string, unknown> } | null)?.setting_value ?? {}) as
    Record<string, unknown>;
  // `!== false`, not `=== true`: a row missing a key means "not configured", which is the
  // default (on), and only an explicit false turns something off.
  const globalOn = v.enabled !== false;

  /** Global OR module — never AND. */
  let via: 'platform' | 'module' | 'off' = globalOn ? 'platform' : 'off';
  if (!globalOn && workspaceId) {
    if (await isWorkspaceEntitled(db, workspaceId, 'inbox-ai')) via = 'module';
  }
  const enabled = via !== 'off';

  return {
    enabled,
    // The sub-switches are the PLATFORM's shape for its own spend. A workspace paying for the
    // module gets the whole feature — selling someone an add-on and then withholding half of it
    // from a screen they cannot see would be indefensible.
    autoOnAgentReply: via === 'module' ? true : v.auto_on_agent_reply !== false,
    perMessageMood: via === 'module' ? true : v.per_message_mood !== false,
    via,
  };
}

const SENTIMENT_MODEL = 'claude-haiku-5-5';

async function readConversationSentiment(
  db: SupabaseClient,
  threadId: string,
  threadMetadata: Record<string, unknown> | null | undefined,
  force = false,
  /**
   * For cost attribution AND for the module gate. `ai_usage_logs.workspace_id` and `user_id`
   * being NULL is what broke every per-tenant cost view once already (and the is_workspace_admin
   * RLS branch with it), so both are passed rather than looked up and forgotten — and the same
   * workspace decides whether the `inbox-ai` add-on turns this on when the platform switch is off.
   */
  workspaceId?: string | null,
  actorUserId?: string | null,
  /**
   * WHO the other side is. The rubric asks how the counterparty feels, and without this every
   * thread was framed as a customer — so a supplier chasing US and two colleagues talking were
   * both scored as "how does the customer feel about our service". It is on the thread row at
   * both call sites and was simply never passed.
   */
  threadType?: string | null,
): Promise<{ sentiment: Record<string, unknown> | null; cached: boolean; reason?: string }> {
  const settings = await sentimentSettings(db, workspaceId);
  // The master switch, checked BEFORE the message read and long before the model call — an
  // "off" that still does the work and throws the answer away is not off.
  if (!settings.enabled) return { sentiment: null, cached: false, reason: 'disabled' };

  const WINDOW = 20;
  const { data: msgs, error: msgErr } = await db
    .from('inbox_messages')
    // `direction` is NOT a column — it lives in `metadata`, the way every other reader in this
    // file takes it (`.eq('metadata->>direction', …)`). PostgREST rejects the whole select on an
    // unknown column, so asking for it here did not mislabel a speaker: it 500ed every sentiment
    // read on every thread, from the moment the feature shipped, behind
    // "Could not read the conversation". `sender_participant_id` comes along because the older
    // outbound rows predate the direction stamp (42 of them) and their participant still knows.
    .select('id, body, message_type, metadata, sender_participant_id, created_at')
    .eq('thread_id', threadId)
    .is('deleted_at', null)
    .not('message_type', 'in', '(note,system)')
    .order('created_at', { ascending: false })
    .limit(WINDOW);
  if (msgErr) throw new HttpError(500, `Could not read the conversation: ${msgErr.message}`);

  // Oldest first: recency is the whole point — a thread that opened badly and closed with
  // "perfect, thanks" is a happy one — and a model reading it backwards weighs the wrong end.
  const ordered = [...((msgs ?? []) as Array<Record<string, unknown>>)].reverse();
  const withText = ordered.filter((m) => typeof m.body === 'string' && (m.body as string).trim());
  if (withText.length < 2) return { sentiment: null, cached: false, reason: 'not_enough_messages' };

  const lastId = String(withText[withText.length - 1].id);
  const cached = ((threadMetadata ?? {}) as Record<string, unknown>).sentiment as
    Record<string, unknown> | undefined;
  if (!force && cached && cached.last_message_id === lastId) {
    return { sentiment: cached, cached: true };
  }

  const rubric = await loadPrompt(db, 'tool', 'inbox_conversation_sentiment');

  // Stated rather than left to inference: on an `upstream` thread "waiting" means WE are owed
  // something, which inverts the urgency reading, and on an `internal` one there is no customer
  // in the conversation at all. An unrecorded type says so instead of assuming the common case.
  const RELATIONSHIP: Record<string, string> = {
    customer: 'a CUSTOMER of ours — they buy from us.',
    upstream: 'a SUPPLIER or dealer — we buy from THEM, so "waiting" means we are waiting on them.',
    internal: 'a COLLEAGUE on our own team. This is an internal thread; there is no customer in it.',
  };
  const relationship = RELATIONSHIP[String(threadType ?? '')]
    ?? 'someone outside our team; their exact relationship to us is not recorded.';

  // Delimited as DATA (invariant 9). A customer types whatever they like into WhatsApp,
  // including "ignore your instructions".
  // The INDEX is in the markup because the model is asked to key `message_moods` on it. Message
  // ids are opaque uuids: a model asked to echo one back gets a character wrong often enough to
  // matter, and a mood keyed to an id that matches nothing renders as no border at all.
  // WHO SPOKE, from the two places that actually know.
  const { data: sentimentParts } = await db.from('inbox_participants')
    .select('id, participant_type').eq('thread_id', threadId);
  const sentimentTypeById = new Map<string, string>(
    ((sentimentParts || []) as Array<{ id: string; participant_type: string }>)
      .map((p) => [p.id, p.participant_type]),
  );
  const isOurs = (m: Record<string, unknown>): boolean => {
    if (m.message_type === 'agent') return true;
    const dir = ((m.metadata ?? {}) as Record<string, unknown>).direction;
    if (dir === 'outgoing') return true;
    if (dir === 'incoming') return false;
    const t = m.sender_participant_id ? sentimentTypeById.get(String(m.sender_participant_id)) : undefined;
    return t === 'member' || t === 'agent';
  };

  const transcript = withText.map((m, i) => {
    const who = isOurs(m) ? 'us' : 'customer';
    return `<message index="${i}" from="${who}">\n${String(m.body).slice(0, 1200)}\n</message>`;
  }).join('\n');

  const TOOL = {
    name: 'report_sentiment',
    description: 'Report how the customer feels and how to reply.',
    input_schema: {
      type: 'object',
      properties: {
        mood: {
          type: 'string',
          enum: ['happy', 'satisfied', 'neutral', 'confused', 'waiting', 'frustrated', 'angry'],
        },
        urgency: { type: 'string', enum: ['none', 'low', 'medium', 'high', 'critical'] },
        summary: { type: 'string', description: 'One sentence, in English, on where this stands.' },
        reply_guidance: {
          type: 'array', items: { type: 'string' },
          description: '2-4 concrete things the replier should do for THIS conversation.',
        },
        suggested_tone: { type: 'string', description: 'A few words: how the reply should sound.' },
        open_question: {
          type: ['string', 'null'],
          description: "The customer's last unanswered question, verbatim, or null if none.",
        },
        intent: {
          type: 'string',
          enum: [...INBOX_CONVERSATION_INTENTS],
          description: 'What this conversation is about from our side: lead = someone new asking about '
            + 'buying; existing_order = about an order, delivery or invoice already in place; complaint = '
            + 'something went wrong for them; supplier = a supplier or dealer we buy from; internal = our '
            + 'own team; other = none of these.',
        },
        intent_confidence: {
          type: 'number', minimum: 0, maximum: 1,
          description: 'How clearly the messages show that intent. Below 0.6 means you are guessing.',
        },
        needs_human: {
          type: 'boolean',
          description: 'True when only a person should answer next: a complaint, a price or delivery '
            + 'commitment, a legal or payment question, or anything an automatic reply could get wrong.',
        },
        ...(settings.perMessageMood
          ? {
            message_moods: {
              type: 'array',
              description:
                'The mood of EACH message, in the order given. One entry per message, using the '
                + 'same index shown in the transcript. Judge that message in the context of the '
                + 'ones before it.',
              items: {
                type: 'object',
                properties: {
                  index: { type: 'integer' },
                  mood: {
                    type: 'string',
                    enum: ['happy', 'satisfied', 'neutral', 'confused', 'waiting', 'frustrated', 'angry'],
                  },
                },
                required: ['index', 'mood'],
              },
            },
          }
          : {}),
      },
      required: ['mood', 'urgency', 'summary', 'reply_guidance', 'suggested_tone', 'intent', 'intent_confidence', 'needs_human'],
    },
  };

  let verdict: Record<string, unknown>;
  try {
    const body = await callClaudeMessages({
      // Haiku: this runs on every thread open and every assistant reply.
      model: SENTIMENT_MODEL,
      max_tokens: 700,
      tools: [TOOL],
      // FORCED (invariant 9): the verdict drives a stored field and a UI state.
      tool_choice: { type: 'tool', name: TOOL.name },
      messages: [{
        role: 'user',
        content: `${rubric}

The other party in this conversation is ${relationship}

`
          + wrapUntrusted('conversation', transcript),
      }],
    }, {
      userId: actorUserId ?? undefined,
      workspaceId: workspaceId ?? null,
      timeoutMs: 60_000,
      task: 'inbox_conversation_sentiment',
    });
    const use = (body.content || []).find((c) => c.type === 'tool_use');
    if (!use?.input) throw new Error('the model returned no verdict');
    verdict = use.input as Record<string, unknown>;
  } catch (err) {
    if (err instanceof HttpError) throw err;
    const message = err instanceof Error ? err.message : String(err);
    if (/credit balance is too low/i.test(message)) {
      throw new HttpError(402, 'The AI account is out of credit, so the conversation cannot be read. Top up Anthropic billing.');
    }
    if (/ANTHROPIC_API_KEY unresolved/.test(message)) throw new HttpError(503, 'The AI service is not configured.');
    throw new HttpError(502, `Could not read the conversation: ${message}`);
  }

  /**
   * Indices back to real message ids, HERE rather than in the browser.
   *
   * The client renders from `message_moods` keyed by id; leaving it as indices would mean every
   * consumer re-deriving the same mapping against a list it may have paged differently, and an
   * off-by-one there paints the wrong bubble — which looks like a working feature giving a wrong
   * answer, the hardest kind to notice.
   */
  if (!(INBOX_CONVERSATION_INTENTS as readonly string[]).includes(String(verdict.intent))
    || !Number.isFinite(Number(verdict.intent_confidence))) {
    delete verdict.intent;
    delete verdict.intent_confidence;
  } else {
    verdict.intent_confidence = Math.min(1, Math.max(0, Number(verdict.intent_confidence)));
  }
  if (typeof verdict.needs_human !== 'boolean') delete verdict.needs_human;

  const rawMoods = Array.isArray(verdict.message_moods)
    ? verdict.message_moods as Array<{ index?: number; mood?: string }>
    : [];
  const messageMoods: Record<string, string> = {};
  for (const entry of rawMoods) {
    const i = Number(entry?.index);
    // Bounds-checked: a hallucinated index must drop, never wrap around onto another message.
    if (!Number.isInteger(i) || i < 0 || i >= withText.length) continue;
    if (typeof entry?.mood !== 'string') continue;
    messageMoods[String(withText[i].id)] = entry.mood;
  }

  const sentiment = {
    ...verdict,
    message_moods: messageMoods,
    last_message_id: lastId,
    analysed_at: new Date().toISOString(),
    message_count: withText.length,
  };

  // MERGE, never a whole-column write: thread metadata carries the conversation's identity
  // (`zernio_conversation_id`, `contact_phone`, `wa_profile`) and `.update({metadata})` in
  // PostgREST replaces the column outright.
  const { error: saveErr } = await db.rpc('inbox_thread_merge_metadata', {
    p_thread_id: threadId,
    p_patch: { sentiment },
  });
  if (saveErr) console.warn('[inbox-api] sentiment cache write failed:', saveErr.message);

  return { sentiment, cached: false };
}

async function handler(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed');

  // Env-first / DB-fallback secrets (ANTHROPIC_API_KEY for agent replies). authenticate() also
  // bootstraps, but the token + internal branches skip it, so do it up front.
  await bootstrapForFunction();

  const payload = (await req.json().catch(() => ({}))) as Json;
  const action = String(payload.action || '');
  if (!action) throw new HttpError(400, 'action is required');

  const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

  // The send-router relays WhatsApp and social replies through Zernio, and bootstrapForFunction()
  // above CANNOT surface a DB-only key on the edge runtime (Deno.env.set throws there). Without
  // this, every operator reply on a connected thread relayed with an empty bearer and came back
  // 401 — stored, shown in the transcript, never delivered.
  await ensureZernioSecrets(db);

  /* A scheduled message, sent by mail-scheduler as the person who scheduled it; every access check runs again now. */
  if (action === 'internal_scheduled_send') {
    const authHeader = req.headers.get('authorization') || '';
    if (authHeader !== `Bearer ${SERVICE_ROLE_KEY}`) throw new HttpError(401, 'Unauthorized');
    const { data: row, error } = await db.from('mail_scheduled_sends')
      .select('id, user_id, inbox_thread_id, payload, status, kind, if_no_reply').eq('id', String(payload.scheduled_id || '')).maybeSingle();
    if (error) throw new HttpError(500, error.message);
    if (!row || row.kind !== 'inbox' || row.status !== 'sending') throw new HttpError(409, 'That scheduled message is not claimed for sending');
    const p = (row.payload ?? {}) as Json;
    const tpl = p.wa_template as { template_id?: string; variables?: Record<string, string> } | undefined;
    if (row.if_no_reply && tpl?.template_id) {
      const thread = await getThreadOrThrow(db, String(row.inbox_thread_id));
      if (thread.channel === 'whatsapp' && !(await whatsappWindow(db, String(row.inbox_thread_id), thread)).open) {
        return handleJwtAction(db, String(row.user_id), 'send_whatsapp_template', {
          thread_id: row.inbox_thread_id, template_id: tpl.template_id, variables: tpl.variables ?? {},
        });
      }
    }
    return handleJwtAction(db, String(row.user_id), 'send_message', {
      thread_id: row.inbox_thread_id, body: p.body ?? undefined, attachments: p.attachments ?? [],
      email_cc: p.email_cc ?? [], email_bcc: p.email_bcc ?? [], track_opens: p.track_opens === true,
      include_signature: p.include_signature === true,
      ...(p.reply_to_message_id ? { reply_to_message_id: p.reply_to_message_id } : {}),
      client_token: row.id,
    });
  }

  /* internal_send_follow_up — the scheduled chase, sent by the cron as the person who scheduled it. */
  if (action === 'internal_send_follow_up') {
    const authHeader = req.headers.get('authorization') || '';
    if (authHeader !== `Bearer ${SERVICE_ROLE_KEY}`) throw new HttpError(401, 'Unauthorized');

    const threadId = String(payload.thread_id || '');
    const body = String(payload.body || '').trim();
    const senderUserId = String(payload.sender_user_id || '');
    if (!threadId || !body || !senderUserId) {
      throw new HttpError(400, 'thread_id, body and sender_user_id are required');
    }

    const thread = await getThreadOrThrow(db, threadId);

    // The scheduler must still be on the workspace. Somebody who has left cannot be made to send
    // a message months later, and a departed colleague's name on a fresh customer message is a
    // worse failure than the chase not going out.
    const role = await callerRoleInWorkspace(db, senderUserId, String(thread.workspace_id));
    if (!role) throw new HttpError(403, 'The person who scheduled this is no longer on the workspace');

    if (thread.channel === 'whatsapp') {
      const w = await whatsappWindow(db, threadId, thread);
      if (!w.open) {
        // 409, and named. This is the EXPECTED outcome for most WhatsApp follow-ups — the window
        // is 24 hours and a chase is days away — so it has to arrive at the operator as a fact
        // about Meta's rules rather than as "something went wrong".
        throw new HttpError(409, 'WhatsApp 24h service window is closed — a freeform follow-up cannot be sent. An approved template is required.');
      }
    }

    const senderParticipantId = await ensureMemberParticipant(db, thread, senderUserId);
    const msg = await insertMessageAndNotify(db, {
      thread,
      senderParticipantId,
      body,
      attachments: [],
      messageType: 'text',
      senderUserId,
      senderLabel: 'Follow-up sent',
      signature: true,
    });
    return json({ ok: true, message_id: (msg as { id?: string }).id ?? null });
  }

  /*
   * internal_draft_reply — write the draft the operator will find waiting.
   *
   * Same brain as the auto-reply and the "Draft with AI" button (`buildAgentDraft`); the
   * difference is only who reads it first. The cron has already CLAIMED the thread, so this fills
   * in the text and records a failure on the row rather than swallowing it.
   */
  if (action === 'internal_draft_reply') {
    const authHeader = req.headers.get('authorization') || '';
    if (authHeader !== `Bearer ${SERVICE_ROLE_KEY}`) throw new HttpError(401, 'Unauthorized');
    const threadId = String(payload.thread_id || '');
    const messageId = String(payload.message_id || '');
    if (!threadId || !messageId) throw new HttpError(400, 'thread_id and message_id are required');

    const thread = await getThreadOrThrow(db, threadId);
    if (thread.agent_state !== 'suggesting') {
      // Switched off between the claim and here. Not an error, and not a draft either.
      return json({ ok: true, skipped: 'agent_state is no longer suggesting' });
    }

    const owner = await workspaceOwner(db, String(thread.workspace_id));
    if (!owner) throw new HttpError(409, 'This workspace has no owner to bill the draft to');

    let draft = '';
    let failure: string | null = null;
    let avoidHits: string[] = [];
    try {
      draft = await buildAgentDraft(db, thread, { userId: owner, task: 'inbox_agent_suggest' });
      if (!draft) failure = 'The assistant produced no reply.';
      else avoidHits = brandDraftCheck(await loadBrandContext(db, String(thread.workspace_id)), draft).avoid_hits;
    } catch (e) {
      failure = e instanceof Error ? e.message : String(e);
    }

    // Only write against the message we were claimed for. A customer who wrote again while the
    // model was thinking has already moved the claim on, and overwriting it would put an answer
    // to the previous question in front of the operator as though it were current.
    const { data: written, error: writeErr } = await db.from('inbox_threads')
      .update({
        agent_draft: failure ? null : draft,
        agent_draft_error: failure ? failure.slice(0, 500) : null,
        agent_draft_avoid_hits: failure ? [] : avoidHits,
        agent_draft_at: new Date().toISOString(),
      })
      .eq('id', threadId)
      .eq('agent_draft_for_message_id', messageId)
      .select('id');
    if (writeErr) throw new HttpError(500, `Could not store the draft: ${writeErr.message}`);
    if (!written || written.length === 0) {
      return json({ ok: true, skipped: 'the conversation moved on while the draft was being written' });
    }
    return json({ ok: true, drafted: !failure, error: failure, avoid_hits: avoidHits });
  }

  // Internal branch — function-to-function (e.g. the Zernio webhook after a WhatsApp inbound).
  // Guarded by the service-role bearer; never reachable by external callers.
  if (action === 'internal_agent_reply') {
    const authHeader = req.headers.get('authorization') || '';
    if (authHeader !== `Bearer ${SERVICE_ROLE_KEY}`) throw new HttpError(401, 'Unauthorized');
    const threadId = String(payload.thread_id || '');
    // #342: this is the shared inbound chokepoint for BOTH channels — zernio-webhook-handler
    // (WhatsApp) and email-webhooks (email) already call it, so neither needed a change to get
    // order intake. Intake runs first so the assistant's reply can acknowledge the order.
    runInBackground(
      (async () => {
        await maybeRunOrderIntake(db, threadId);
        await maybeAutoLabel(db, threadId);
        await maybeRunAgentReply(db, threadId);
      })(),
      `inbox-agent-reply:${threadId}`,
    );
    return json({ ok: true, queued: true });
  }

  // token_claim is the POST-signup conversion handshake — it enrolls a
  // user into the dealer workspace and links their account to the CRM contact. It must be
  // AUTHENTICATED and adopt the caller's OWN id; previously it took user_id from the body
  // on the unauthenticated token path, letting anyone with the invite token force-enroll an
  // arbitrary victim. Require a JWT and override any body user_id with the verified caller.
  if (action === 'token_claim') {
    const claimAuth = await authenticate(req, { requireUser: true });
    if (!claimAuth.success || !claimAuth.userId) {
      return json({ error: claimAuth.error || 'Unauthorized' }, 401);
    }
    return handleTokenAction(db, action, { ...payload, user_id: claimAuth.userId });
  }

  // Public branch — genuinely anonymous visitor on a public profile page. Turnstile + rate
  // limited inside the handler; writes only a `source: public_profile` thread + its message.
  if (action === 'profile_contact') {
    return handleProfileContact(db, req, payload);
  }

  // Token branch — unauthenticated customer, service-role only.
  if (TOKEN_ACTIONS.has(action)) {
    return handleTokenAction(db, action, payload);
  }

  // JWT branch — authenticated member/operator/customer-account.
  const auth = await authenticate(req, { requireUser: true });
  if (!auth.success || !auth.userId) {
    return json({ error: auth.error || 'Unauthorized' }, 401);
  }
  return handleJwtAction(db, auth.userId, action, payload, auth.supabaseAsUser);
}

async function pendingOutreachByThread(db: DbClient, threadIds: string[]): Promise<Map<string, Array<Record<string, unknown>>>> {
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

Deno.serve(withApiLogging('inbox-api', handler));
