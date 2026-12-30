import { SupabaseClient } from '@supabase/supabase-js';
import { HttpError } from '../../_shared/api-logger.ts';
import { wrapUntrusted } from '../../_shared/untrusted.ts';
import { isWorkspaceEntitled } from '../../_shared/entitlement.ts';
import { callClaudeMessages } from '../../_shared/ai-client.ts';
import { INBOX_CONVERSATION_INTENTS } from '../../_shared/inboxConversationIntents.generated.ts';
import { conversationIntentVerdict, recordClassifierVerdict } from '../../_shared/classifier-outcomes.ts';
import { JUDGE_TASK, judgeVerdict } from '../../_shared/classifier-judge.ts';
import { loadPrompt } from '../../_shared/prompt-utils.ts';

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
export async function sentimentSettings(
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

export const SENTIMENT_MODEL = 'claude-haiku-5-5';

export async function readConversationSentiment(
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

  const request = {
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
  };
  let verdict: Record<string, unknown>;
  try {
    const body = await callClaudeMessages({ ...request, model: SENTIMENT_MODEL }, {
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
  const intentVerdict = workspaceId ? conversationIntentVerdict(workspaceId, threadId, threadType, SENTIMENT_MODEL, sentiment) : null;
  await recordClassifierVerdict(db, intentVerdict);
  judgeVerdict(db, intentVerdict, async (model) => {
    const res = await callClaudeMessages({ ...request, model, max_tokens: 2000 }, {
      task: JUDGE_TASK, workspaceId, timeoutMs: 60_000, unbilledReason: 'system_initiated',
    });
    const input = (res.content || []).find((c) => c.type === 'tool_use')?.input as Record<string, unknown> | undefined;
    if (!input) throw new Error('the judge returned no verdict');
    return { verdict: String(input.intent ?? ''), confidence: Number(input.intent_confidence) };
  });

  return { sentiment, cached: false };
}
