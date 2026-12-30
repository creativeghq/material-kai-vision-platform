import { countOf } from '../../_shared/countOf.generated.ts';
import type { DbClient } from '../../_shared/supabase-client.ts';
import { emitFlowEventToWorkspaceRoles } from '../../_shared/flow-events.ts';
import { inboxAutopilotSettings } from '../../_shared/inbox-autopilot.ts';
import { brandDraftCheck, loadBrandContext } from '../../_shared/brand-context.ts';
import { INBOX_CARD_MAX } from '../../_shared/inbox-cards.ts';
import { threadCustomerParty } from '../../_shared/inbox-customer-party.ts';
import { orderIntakeSettings, runOrderIntake } from '../../_shared/order-intake/index.ts';
import { runAgentTurn } from '../../_shared/agent-chat-once.ts';
import { handoffSince, stripQuotedEmail, TRANSCRIPT_MESSAGE_MAX } from '../../_shared/inbox-conversation.ts';
import { describeAttachmentForAssistant } from '../../_shared/inbox-attachment-intelligence.ts';
import { DEFAULT_INBOX_AGENT_ID, type Json } from './config.ts';
import { whatsappWindow, getThreadOrThrow, workspaceOwner } from './access.ts';
import { insertMessageAndNotify } from './delivery.ts';
import { sentimentSettings, readConversationSentiment } from './sentiment.ts';

/** Rows a customer projection never returns: private notes AND team-only system events. */
export const CUSTOMER_HIDDEN_MESSAGE_TYPES = '(note,system)';

/** An inbound message older than this is history, not something the assistant should answer now. */
const AGENT_REPLY_MAX_AGE_MS = 60 * 60_000;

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
export async function inboxAgentSettings(db: DbClient, workspaceId: string): Promise<InboxAgentSettings> {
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
export async function maybeRunOrderIntake(db: DbClient, threadId: string): Promise<void> {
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
        body: `${countOf(result.intake?.items.length ?? 0, 'line')} read from a ${thread.channel} conversation — review and approve.`,
        action_url: `/inbox?thread=${threadId}`,
      }),
    ).catch(() => {});
  } catch (e) {
    console.warn('[inbox-api] order intake failed:', e instanceof Error ? e.message : String(e));
  }
}

export async function maybeRunAgentReply(db: DbClient, threadId: string): Promise<void> {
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

export async function buildTranscript(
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

/** What the composer was showing when the member started typing, next to what they sent. */
export function agentDraftStamp(draftText: unknown, sentBody: string | null, userId: string) {
  const text = typeof draftText === 'string' ? draftText.trim().slice(0, 8000) : '';
  if (!text || !sentBody?.trim()) return undefined;
  const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();
  return { text, edited: norm(text) !== norm(sentBody), sent_by: userId };
}

/**
 * The reply draft for a thread, for the auto-reply, the cron and "help me write". It does not post, bill or guard.
 * `billedTo` names who pays and which of those asked, so credits and the usage log agree.
 */
export async function buildAgentDraft(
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
