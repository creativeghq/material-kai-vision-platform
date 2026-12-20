import type { MailCard } from '@/modules/messaging/mailCards';
import type { WhatsAppFormField, WhatsAppFormPurpose } from '@/modules/messaging/whatsappForms';
import { supabase } from '@/integrations/supabase/client';
import type { ClassifierOutcomeClassifier, InboxConversationIntent } from '@/modules/messaging/inboxConversationIntents';
import { parseEdgeError } from '@/utils/edgeError';
import type { InboxDocumentKind } from '@/modules/messaging/inboxDocumentKinds';
import type { InboxCardKind, InboxPriceBasis } from '@/modules/messaging/inboxCardKinds';
import type { MailOpens } from '@/pages/Inbox/components/OpenTracking';

/**
 * Multi-Tenant Inbox client. Thin wrapper over the single `inbox-api` edge function
 * (action-discriminated). JWT actions use the caller's session; token actions (the public
 * customer thread) send the anon key — the function's token branch is service-role and
 * short-circuits before JWT auth.
 *
 * Directional ACL lives server-side in inbox-api; this client just shapes calls. Reads for
 * realtime go directly against the inbox_* tables (RLS gates them to active participants).
 */

export type InboxThreadType = 'internal' | 'customer' | 'upstream';
/** `email` is inbound via Cloudflare Email Routing → `email-webhooks` (#342); outbound stays Resend. */
export type InboxChannel = 'internal' | 'whatsapp' | 'email' | 'social';
export type InboxThreadStatus = 'open' | 'snoozed' | 'closed';
export type InboxMessageType = 'text' | 'system' | 'agent' | 'note';
export type InboxParticipantType = 'member' | 'customer' | 'agent';

/** A workspace-scoped conversation label (colored chip). `color` is a palette key (see LABEL_COLORS). */
export interface InboxLabel {
  id: string;
  name: string;
  color: string;
  created_at?: string;
  auto_keywords?: string[];
  /** Empty = every channel. */
  auto_channels?: string[];
  ai_instruction?: string | null;
}

export type InboxLabelRules = Pick<InboxLabel, 'auto_keywords' | 'auto_channels' | 'ai_instruction'>;

export interface InboxMessageHit {
  message_id: string;
  thread_id: string;
  created_at: string;
  body: string | null;
  message_type: string;
  direction: 'in' | 'out';
  sender_name: string;
  attachment_count: number;
  thread_subject: string | null;
  thread_channel: InboxChannel;
  thread_status: InboxThreadStatus;
  contact_phone: string | null;
  email_from: string | null;
}

export interface InboxMessageSearch {
  workspace_id: string;
  q?: string;
  channels?: string[];
  direction?: 'in' | 'out' | null;
  from?: string | null;
  to?: string | null;
  label_ids?: string[];
  has_attachments?: boolean;
  before?: string | null;
  limit?: number;
}

export interface InboxThread {
  id: string;
  workspace_id: string;
  thread_type: InboxThreadType;
  channel: InboxChannel;
  subject: string | null;
  status: InboxThreadStatus;
  created_by: string | null;
  last_message_at: string;
  metadata: Record<string, unknown>;
  agent_id: string | null;
  agent_state: string;
  created_at: string;
  archived_at?: string | null;
  /** Denormalized snippet of the latest visible message (for mailbox list rows). */
  last_message_preview?: string | null;
  unread?: boolean;
  /**
   * Who owes a reply, DERIVED by `inbox_thread_reply_state` — never recomputed on the client.
   * `unread` answers "have I looked at this", which is a different question: a thread can be
   * read and still be waiting on us, which is exactly how 33 conversations went a week without
   * an answer while the mailbox showed nothing unusual.
   *
   * `null` means the derivation did not run (older deploy, or the RPC failed). Treat it as
   * UNKNOWN and say so — never render it as "no reply needed".
   */
  waiting_on?: 'us' | 'them' | 'nobody' | null;
  /** When the FIRST unanswered inbound arrived — not the latest one. */
  waiting_since?: string | null;
  /** Inbound messages since our last reply. */
  unanswered_count?: number;
  /**
   * A reply the assistant wrote while nobody was looking, for a member to edit and send.
   * Only present for members — the customer projection is an explicit column list.
   */
  agent_draft?: string | null;
  agent_draft_at?: string | null;
  agent_draft_error?: string | null;
  agent_draft_avoid_hits?: string[] | null;
  /**
   * Does the draft still answer the customer's LATEST message? Derived server-side against
   * `inbox_newest_inbound_message_id`, the same definition the draft cron claims on.
   *
   * A stale draft is a valid string that answers the previous question, so it must never be
   * loaded into the composer — the only safe thing to do with one is say why it is gone.
   */
  agent_draft_is_current?: boolean;
  needs_reply?: boolean | null;
  /** Labels assigned to this thread (returned by list_threads). */
  labels?: InboxLabel[];
  /** Teammates on the thread (active `member` participants): who can see it, not who owns it. */
  assignees?: InboxThreadAssignee[];
  /** The ONE teammate who owns the conversation. Set only through `setAssignee`. */
  assigned_user_id?: string | null;
  assigned_at?: string | null;
  /** Resolved by list_threads; absent from get_thread. */
  assignee_name?: string | null;
  /**
   * The active customer participant this thread is WITH, derived server-side by `list_threads` /
   * `get_thread`. It is the seed for that person's character avatar everywhere the inbox draws
   * their face — see `castSeedForThreadCounterparty`. NULL on an internal thread, which has no
   * counterparty.
   */
  counterparty_participant_id?: string | null;
  /**
   * Which of the 24 cast characters that person wears, derived server-side from their id AND
   * their name — see `counterpartyAvatarSlot` in inbox-api and the header of
   * `src/utils/characterAvatar.ts`. Null on an internal thread, or on a client talking to an
   * older deploy, in which case the client hashes the seed itself and gets the whole cast.
   */
  counterparty_avatar_slot?: number | null;
  counterparty_photo_url?: string | null;
  has_attachments?: boolean;
  /**
   * When this conversation comes back to Open by itself. NULL = no follow-up pending.
   *
   * This is what makes the Follow-up tab a queue rather than a shelf: the status alone had no
   * date and nothing ever brought a thread back, so nobody used it.
   */
  follow_up_at?: string | null;
  /** What to chase, in the operator's own words — shown on the reminder. */
  follow_up_note?: string | null;
  /** Sent automatically when `follow_up_at` arrives. NULL = remind me only, send nothing. */
  follow_up_message?: string | null;
  /**
   * Why the automatic message did not go out — almost always Meta's 24-hour window having
   * closed, which is not a bug and is the operator's to act on. Recorded rather than swallowed.
   */
  follow_up_error?: string | null;
  follow_up_fired_at?: string | null;
  /** Automatic outreach steps still waiting to send (a reply cancels them). */
  outreach?: InboxOutreachStep[];
}

export interface InboxOutreachStep { id: string; send_at: string; step: number | null; sequence_id: string | null; preview: string; wa_template?: boolean }
export interface BestSendTime { best_hour: number | null; best_dow: number | null; sample: number; basis: string }
export interface FollowUpStats { sent: number; replied_after: number; replied_before: number; pending: number; failed: number; cancelled: number }

export interface InboxThreadAssignee {
  user_id: string;
  name: string;
  thread_role: string;
}

export interface InboxParticipant {
  id: string;
  thread_id: string;
  participant_type: InboxParticipantType;
  user_id: string | null;
  contact_id: string | null;
  agent_id: string | null;
  workspace_id: string | null;
  thread_role: 'owner' | 'agent' | 'participant';
  status: 'active' | 'left' | 'removed';
  last_read_at: string | null;
  /**
   * The cast character this participant wears, for a customer whose photo we will never have.
   * Server-derived so the transcript, the header and the mailbox row cannot disagree — see
   * `InboxThread.counterparty_avatar_slot`. Absent for members and agents, who have their own.
   */
  avatar_slot?: number | null;
}

export interface InboxLinkPreview {
  url: string;
  final_url?: string | null;
  /** Why there is (or is not) a card. See `linkPreview`. */
  cache_status: 'ok' | 'no_metadata' | 'fetch_failed' | 'blocked';
  title?: string | null;
  description?: string | null;
  image_url?: string | null;
  site_name?: string | null;
  error?: string | null;
}

export type InboxAttachmentEnrichmentStatus = 'ok' | 'failed' | 'skipped';

/** A voice note's words, written on the attachment by the inbound reader (or the retry button). */
export interface InboxAttachmentTranscript {
  status: InboxAttachmentEnrichmentStatus;
  text?: string;
  model?: string;
  transcribed_at?: string;
  error?: string;
  reason?: string;
}

/** What kind of business document a PDF or photo is, with the header facts when printed. */
export interface InboxAttachmentDocument {
  status: InboxAttachmentEnrichmentStatus;
  kind?: InboxDocumentKind;
  confidence?: number;
  reason?: string;
  issuer?: string;
  document_number?: string;
  document_date?: string;
  total?: number;
  currency?: string;
  net?: number;
  vat?: number;
  issuer_vat?: string;
  issuer_country?: string;
  recipient?: string;
  recipient_vat?: string;
  due_date?: string;
  valid_until?: string;
  is_paid?: boolean;
  payment_method?: string;
  lines?: Array<{ description: string; quantity?: number; unit?: string; unit_price?: number; net_amount?: number; vat_percent?: number }>;
  /**
   * Where the document says to pay it — the ISSUER's own account, absent when none is printed.
   *
   * On the document's row, deliberately not on the counterparty: `crm_bank_accounts` is what the
   * payout path sends money to, and anyone can email us a PDF. Booking the attachment as an
   * expense files this as a SUGGESTION against the supplier the operator picks, reviewed on that
   * party's page. `checksum_ok` false = a misread character or a typo on the paper.
   */
  bank?: {
    iban: string | null;
    account_ref: string | null;
    bank_name: string | null;
    account_holder: string | null;
    checksum_ok: boolean;
  };
  model?: string;
  classified_at?: string;
  error?: string;
  skip_reason?: string;
}

export interface InboxAttachment {
  storage_bucket?: string;
  storage_object_path?: string;
  // Channel attachments (e.g. WhatsApp/Zernio) arrive as an external URL with no storage path.
  url?: string;
  name?: string;
  content_type?: string;
  size?: number;
  content_id?: string;
  /** Present once the reader has run on an audio attachment. Absent = never read. */
  transcript?: InboxAttachmentTranscript;
  /** Present once the reader has run on a PDF or image. Absent = never read. */
  document?: InboxAttachmentDocument;
}

export interface InboxEnrichmentResult {
  index: number;
  family: 'audio' | 'pdf' | 'image' | 'other';
  wrote: 'transcript' | 'document' | 'none';
  status: InboxAttachmentEnrichmentStatus | 'already' | 'none';
  transcript?: InboxAttachmentTranscript;
  document?: InboxAttachmentDocument;
}

export interface InboxMessage {
  id: string;
  thread_id: string;
  sender_participant_id: string | null;
  body: string | null;
  attachments: InboxAttachment[];
  message_type: InboxMessageType;
  metadata: Record<string, unknown>;
  /**
   * The customer projection (a client-role `get_thread`, `token_get_thread`) has no `metadata`
   * and carries the catalog cards here instead, projected from that one json key. Members read
   * them from `metadata.cards`. `readInboxCards` accepts both.
   */
  cards?: InboxCard[];
  created_at: string;
  edited_at: string | null;
  deleted_at: string | null;
}

export interface WhatsAppWindow {
  open: boolean;
  last_inbound_at: string | null;
  expires_at: string | null;
  /**
   * How the verdict was reached. `local` read our own inbound messages; `provider` asked Zernio
   * because we hold none; `unknown` means neither could answer. All three can report a closed
   * window and they are not the same statement, so the banner says which one it is rather than
   * asserting a customer went quiet when what actually happened is that we could not look.
   */
  source?: 'local' | 'provider' | 'unknown';
}

export interface InboxContactContext {
  id: string;
  name: string | null;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  mobile: string | null;
  company: string | null;
  position: string | null;
  country: string | null;
  country_code: string | null;
  city: string | null;
  lead_source: string | null;
  lead_status: string | null;
  is_client: boolean | null;
  vat_number: string | null;
  tags: string[] | null;
  user_id: string | null;
  created_at: string;
}

export interface InboxCompanyContext {
  id: string;
  name: string | null;
  website: string | null;
  city: string | null;
  country: string | null;
  vat_number: string | null;
  industry: string | null;
}

export interface InboxQuoteRef {
  id: string;
  quote_number: string | null;
  name: string | null;
  status: string | null;
  grand_total: number | null;
  currency: string | null;
  created_at: string;
}

export interface InboxProjectRef {
  id: string;
  name: string | null;
  status: string | null;
  budget_amount: number | null;
  budget_currency: string | null;
  created_at: string;
}

export interface InboxInvoiceRef {
  id: string;
  number: string | null;
  amount_due: number;
  currency: string | null;
  status: string | null;
  due_at: string | null;
}

/** A sales order of the customer on the thread. Settlement figures come from `get_order_settlements`. */
export interface InboxOrderRef {
  id: string;
  order_number: string | null;
  status: string | null;
  /** The ledger-derived payment status, never the cached column. */
  payment_status: string | null;
  total: number;
  outstanding: number | null;
  currency: string | null;
  created_at: string;
}

/**
 * A catalog card on a message (`metadata.cards`) — a product or a service suggested to the
 * customer. Resolved SERVER-side for the customer on the thread: the client only ever sends
 * `{ kind, product_id }` picks, and the price here is the one the customer was shown.
 */
export interface InboxCard {
  kind: InboxCardKind;
  product_id: string;
  name: string;
  description: string | null;
  sku: string | null;
  image_url: string | null;
  price: number | null;
  currency: string;
  unit: string | null;
  price_basis: InboxPriceBasis | null;
  /** The price as printed everywhere ("€45.00 / m² incl. VAT"), derived once server-side. */
  price_line: string;
  url: string | null;
}

/** A pick to send: ids only. Everything else on the card is derived by inbox-api. */
export interface InboxCardPick {
  kind: InboxCardKind;
  product_id: string;
}

/** A row of the `/product` / `/service` picker. The list price is orientation, not the card's price. */
export interface InboxCatalogItem {
  kind: InboxCardKind;
  product_id: string;
  name: string;
  sku: string | null;
  description: string | null;
  image_url: string | null;
  list_price: number | null;
  currency: string | null;
  unit: string | null;
}

/** Rolled-up finance figures for the customer on the thread (from `invoices`). */
export interface InboxCustomerMetrics {
  currency: string;
  lifetime_value: number;
  /** From `get_customer_open_balance`; null when that read failed. */
  open_balance: number | null;
  invoice_count: number;
  open_count: number;
}

export interface InboxThreadContext {
  contact: InboxContactContext | null;
  company: InboxCompanyContext | null;
  quotes: InboxQuoteRef[];
  projects: InboxProjectRef[];
  /** Open invoices for the customer (amount_due > 0). Absent on older API responses. */
  invoices?: InboxInvoiceRef[];
  /** The customer's recent sales orders, newest first. Absent on older API responses. */
  orders?: InboxOrderRef[];
  /** Lifetime value + open balance. Absent on older API responses / internal threads. */
  metrics?: InboxCustomerMetrics | null;
  deals?: Array<{ id: string; title: string | null; stage: string | null; status: string | null; value: number | null; currency: string | null; expected_close_date: string | null }>;
  meetings?: Array<{ id: string; subject: string; meeting_at: string; location: string | null; status: string }>;
  appointments?: Array<{ id: string; service_name: string | null; appointment_date: string; appointment_time: string | null; status: string }>;
  tasks?: Array<{ id: string; project_id: string; title: string; status: string; due_date: string | null; priority: string | null }>;
  /** The same customer's other conversations in this workspace, newest first. */
  conversations?: InboxRecentConversation[];
}

export interface InboxRecentConversation {
  id: string;
  subject: string | null;
  channel: InboxChannel;
  status: InboxThreadStatus;
  last_message_at: string;
  last_message_preview: string | null;
}

/**
 * Per-workspace AI-assistant config (`workspaces.settings.inbox_agent`).
 *
 * `auto_respond` defaults to **false** server-side — unset means off. It used to default true
 * (`!== false`), which is how a workspace that had never been asked ended up with an assistant
 * answering 26 real customers on 2026-08-24. `allow_account_data` still defaults true: it only
 * narrows what an assistant that is ALREADY running may read, so it cannot start a conversation
 * with anybody. See supabase/functions/_shared/inbox-autopilot.ts.
 */
export interface InboxAgentSettings {
  /** Auto-engage the assistant so it first-responds on new customer threads. Default OFF. */
  auto_respond: boolean;
  /** Allow the assistant to answer the customer's own account/billing questions (statement, invoices). */
  allow_account_data: boolean;
}

/**
 * A user's inbound email address (#342). One per user on the shared receiving domain — mail sent
 * to it lands in `workspace_id`'s Inbox as a `channel='email'` thread.
 */
export interface UserEmailAddress {
  id: string;
  full_address: string;
  workspace_id: string;
  /** Let the assistant answer on this address without a member's involvement. */
  auto_reply_enabled: boolean;
  agent_ref: string | null;
  is_active: boolean;
}

// ── Order intake (#342) ──
// A PROPOSAL read out of a customer conversation. It lives on the thread's metadata and nothing
// exists in `orders` until a member approves it.

export type IntakeMatchMethod = 'mivaa' | 'ilike' | 'visual' | 'manual' | 'none';

export interface IntakeItem {
  line_no: number;
  /** The customer's own words, kept so a reviewer can check the reading against the source. */
  raw_text: string;
  product_id: string | null;
  match_method: IntakeMatchMethod;
  match_confidence: number | null;
  candidates?: Array<{ product_id: string; name: string; score: number | null }>;
  description: string;
  quantity: number;
  /** Ex-VAT. Null = nothing could price it; a flagged gap, never a guess. */
  unit_price: number | null;
  unit_cost: number | null;
  measurement_unit_code: string | null;
  vat_percent: number | null;
  unit_price_source: 'resolver' | 'manual';
  needs_review: boolean;
}

export interface IntakeConfirmation {
  channel: 'whatsapp' | 'whatsapp_template' | 'email' | 'none';
  status: 'sent' | 'failed' | 'unavailable';
  at: string;
  detail?: string | null;
}

export interface OrderIntake {
  status: 'pending_review' | 'approved' | 'rejected';
  channel: string;
  source_message_id: string | null;
  customer_contact_id: string | null;
  customer_company_id: string | null;
  currency: string;
  confidence: number | null;
  requested_delivery_date: string | null;
  notes: string | null;
  order_id: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  confirmation?: IntakeConfirmation | null;
  items: IntakeItem[];
  created_at: string;
  updated_at: string;
}

/** Sum of the lines, for DISPLAY only — `recompute_order_totals` is the authoritative total. */
export interface IntakeTotals { net: number; priced: number; unpriced: number }

export interface NewParticipantInput {
  type: InboxParticipantType;
  user_id?: string;
  contact_id?: string;
  agent_id?: string;
}

/** A base64 attachment to upload, or an already-stored reference to pass through. */
export interface InboxWhatsAppTemplate {
  id: string; name: string; content: string; variables: string[] | null; category: string | null; whatsapp_language_code: string | null;
}

export interface InboxWhatsAppForm {
  id: string; name: string; purpose: WhatsAppFormPurpose; intro: string; cta: string; fields: WhatsAppFormField[];
}

export type AttachmentInput =
  | { filename: string; content_type: string; data_base64: string }
  | InboxAttachment;

async function call<T = unknown>(action: string, payload: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('inbox-api', {
    body: { action, ...payload },
  });
  if (error) {
    // `error.context` is a Response, not a parsed body — reading `.error` off it was always
    // undefined, so every inbox failure surfaced as "Edge Function returned a non-2xx status
    // code". Unwrap it properly, and carry the machine code so a caller can BRANCH on it
    // (#357 AE-12 needs `sender_verification_required`, not a sentence).
    const parsed = await parseEdgeError(error, 'Inbox request failed');
    const err = new Error(parsed.message) as Error & { code?: string; status?: number };
    err.code = parsed.code;
    err.status = parsed.status;
    throw err;
  }
  if (data && (data as { error?: string }).error) throw new Error((data as { error: string }).error);
  return data as T;
}


/** The mood vocabulary. Mirrored by MOOD_PRESENTATION in the inbox and by the avatar expression map. */
export type ConversationMood =
  | 'happy' | 'satisfied' | 'neutral' | 'confused' | 'waiting' | 'frustrated' | 'angry';

export type ConversationUrgency = 'none' | 'low' | 'medium' | 'high' | 'critical';

export interface ConversationSentiment {
  mood: ConversationMood;
  urgency: ConversationUrgency;
  summary: string;
  reply_guidance: string[];
  suggested_tone: string;
  /** The customer's last unanswered question, verbatim. */
  open_question?: string | null;
  /** Absent on readings made before intent existed, or when the model returned an unknown one. */
  intent?: InboxConversationIntent;
  intent_confidence?: number;
  needs_human?: boolean;
  last_message_id: string;
  analysed_at: string;
  message_count: number;
}

export interface ConversationSentimentResult {
  analysed: boolean;
  cached?: boolean;
  sentiment?: ConversationSentiment;
  /** Set when `analysed` is false — e.g. `not_enough_messages`. */
  reason?: string;
  message?: string;
}

export const inboxApi = {
  // ── JWT actions ──
  createThread(input: {
    thread_type: InboxThreadType;
    workspace_id: string;
    channel?: InboxChannel;
    subject?: string;
    participants?: NewParticipantInput[];
    metadata?: Record<string, unknown>;
  }) {
    return call<{ thread: InboxThread }>('create_thread', input);
  },
  /** Start a conversation with a customer (CRM contact). Returns a share link when they have no account. */
  createCustomerThread(input: { workspace_id: string; contact_id: string; subject?: string; message?: string }) {
    return call<{ thread_id: string; share_url: string | null; has_account: boolean }>('create_customer_thread', input);
  },
  listWhatsAppTemplates(thread_id: string) {
    return call<{ templates: InboxWhatsAppTemplate[] }>('list_whatsapp_templates', { thread_id });
  },
  listWhatsAppForms(thread_id: string) {
    return call<{ forms: InboxWhatsAppForm[] }>('list_whatsapp_forms', { thread_id });
  },
  sendWhatsAppForm(input: { thread_id: string; form_id: string; body?: string; client_token?: string }) {
    return call<{ message: InboxMessage | null }>('send_whatsapp_form', input);
  },
  sendWhatsAppTemplate(input: { thread_id: string; template_id: string; variables: Record<string, string>; client_token?: string }) {
    return call<{ message: InboxMessage | null }>('send_whatsapp_template', input);
  },
  scheduleMessage(input: {
    thread_id: string; send_at: string; body?: string; attachments?: AttachmentInput[];
    email_cc?: string[]; email_bcc?: string[]; reply_to_message_id?: string; track_opens?: boolean; include_signature?: boolean;
  }) {
    return call<{ ok: boolean; scheduled: { id: string; send_at: string } }>('schedule_message', input);
  },
  assist(thread_id: string, mode: 'summary' | 'actions' | 'ask' | 'rewrite' | 'shorten' | 'formal' | 'followup', extra?: { text?: string; question?: string }) {
    return call<{ text: string; mode: string }>('assist', { thread_id, mode, ...(extra ?? {}) });
  },
  composeEmail(input: {
    workspace_id: string; to: string; subject: string; body?: string; contact_id?: string; lead_id?: string;
    email_cc?: string[]; email_bcc?: string[]; attachments?: AttachmentInput[]; track_opens?: boolean; include_signature?: boolean;
    client_token?: string;
  }) {
    return call<{ thread_id: string; delivery_error: string | null; resumed?: boolean }>('compose_email', input);
  },
  /** Get-or-create the public /i/:token link for an existing customer thread. */
  createShareLink(thread_id: string) {
    return call<{ url: string }>('create_share_link', { thread_id });
  },
  listThreads(filters: {
    channel?: InboxChannel; thread_type?: InboxThreadType; status?: InboxThreadStatus;
    scope?: 'all'; archived?: boolean; label_ids?: string[]; search?: string; before?: string; limit?: number;
    channels?: string[]; folder?: 'starred' | 'sent' | 'drafts'; follow_up?: boolean;
  } = {}) {
    return call<{ threads: InboxThread[]; next_cursor: string | null }>('list_threads', filters);
  },
  getThread(thread_id: string) {
    return call<{
      thread: InboxThread;
      participants: InboxParticipant[];
      messages: InboxMessage[];
      whatsapp_window: WhatsAppWindow | null;
      /**
       * The messages I have starred. Resolved for the CALLER rather than set on the message rows:
       * a star is personal, and a shared inbox must not show one colleague another's bookmarks.
       * Absent on an older API response, which reads as "none" and is correct.
       */
      starred_message_ids?: string[];
      /** Cursor for the page before this one; null when this is the start of the conversation. */
      older_cursor?: string | null;
      /** The latest pin when it is older than the page returned. */
      pinned_message?: InboxMessage | null;
      message_opens?: Record<string, MailOpens>;
    }>('get_thread', { thread_id });
  },
  /** Read a conversation without marking it read or sending a read receipt. */
  peekThread(thread_id: string) {
    return call<{ thread: InboxThread }>('get_thread', { thread_id, peek: true });
  },
  getOlderMessages(thread_id: string, before: string) {
    return call<{ messages: InboxMessage[]; older_cursor: string | null; starred_message_ids?: string[]; message_opens?: Record<string, MailOpens> }>(
      'get_thread', { thread_id, before, limit: 20 },
    );
  },
  sendMessage(input: {
    thread_id: string; body?: string; attachments?: AttachmentInput[]; message_type?: 'text' | 'note';
    /** Our id for the message being answered — resolved server-side to the platform id. */
    reply_to_message_id?: string;
    /** The AI draft the composer was showing, so a rewrite can teach the assistant. */
    agent_draft_text?: string;
    /** Catalog cards to send with the message — picks only; the card itself is resolved server-side. */
    cards?: InboxCardPick[];
    /**
     * Minted once per composer send and kept across a failure. A message with cards is several
     * WhatsApp sends; if one fails after others went, a retry with the same token RESUMES the
     * missing parts instead of storing a second message and delivering the first ones twice.
     */
    client_token?: string;
    email_cc?: string[];
    email_bcc?: string[];
    track_opens?: boolean;
    include_signature?: boolean;
  }) {
    return call<{ message: InboxMessage }>('send_message', input);
  },
  /** The `/product` and `/service` pickers: the thread's workspace catalog, filtered by name or SKU. */
  searchCatalog(thread_id: string, query: string, kind: InboxCardKind) {
    return call<{ items: InboxCatalogItem[] }>('search_catalog', { thread_id, query, kind });
  },
  /**
   * How the customer feels, and what to say back.
   *
   * ONE answer with three consumers — the mood panel, the contact's avatar expression, and the
   * assistant's tone when it drafts a reply. A second sentiment call for the agent would produce
   * a screen reading "frustrated" beside a reply written as though nothing were wrong.
   *
   * Cached server-side against the last message id, so opening a thread repeatedly is free and
   * only a NEW message re-reads it. `force` is for the refresh button.
   */
  analyzeSentiment(thread_id: string, force = false) {
    return call<ConversationSentimentResult>('analyze_sentiment', { thread_id, force });
  },
  getThreadContext(thread_id: string) {
    return call<InboxThreadContext>('get_thread_context', { thread_id });
  },
  /**
   * Run the attachment reader on one message: transcribe its voice notes, classify its PDFs and
   * photos. Member-only; the member who asks pays. `force` re-reads an attachment that already
   * carries a verdict.
   */
  /** A person confirming or correcting one classifier verdict; the server snapshots the verdict itself. */
  recordClassifierOutcome(input: {
    classifier: ClassifierOutcomeClassifier;
    thread_id: string;
    human_verdict: string;
    message_id?: string;
    attachment_index?: number;
  }) {
    return call<{ ok: boolean; agreed: boolean }>('record_classifier_outcome', input);
  },

  enrichAttachments(input: { thread_id: string; message_id: string; force?: boolean }) {
    return call<{ ok: boolean; results: InboxEnrichmentResult[]; attachments: InboxAttachment[]; card: MailCard | null }>('enrich_attachments', input);
  },
  addParticipant(input: { thread_id: string } & NewParticipantInput) {
    return call<{ participant: InboxParticipant }>('add_participant', input as unknown as Record<string, unknown>);
  },
  removeParticipant(thread_id: string, participant_id: string) {
    return call<{ ok: boolean }>('remove_participant', { thread_id, participant_id });
  },
  markRead(thread_id: string) {
    return call<{ ok: boolean }>('mark_read', { thread_id });
  },
  /**
   * Answer a public comment PRIVATELY, by DM. Instagram and Facebook allow exactly ONE per
   * comment, inside a limited window, so a failure is final and is surfaced rather than retried.
   */
  commentPrivateReply(thread_id: string, message_id: string, body: string) {
    return call<{ ok: boolean; message_id: string | null }>('comment_private_reply', { thread_id, message_id, body });
  },
  /** Hide or unhide a comment on one of our own posts. */
  setCommentHidden(thread_id: string, message_id: string, hidden: boolean) {
    return call<{ ok: boolean; hidden: boolean }>('set_comment_hidden', { thread_id, message_id, hidden });
  },
  setStatus(thread_id: string, status: InboxThreadStatus) {
    return call<{ ok: boolean }>('set_status', { thread_id, status });
  },
  /** Give the conversation one owner, or clear it (`user_id: null`). */
  setAssignee(thread_id: string, user_id: string | null) {
    return call<{ ok: boolean; assigned_user_id: string | null; assignee_name?: string | null }>('set_assignee', { thread_id, user_id });
  },
  /** Paid inline autocomplete; refused unless the caller turned it on in inbox_composer_settings. */
  completeReply(thread_id: string, text: string) {
    return call<{ completion: string }>('complete_reply', { thread_id, text });
  },
  /** React to a message, or clear our reaction (`emoji: null`). One per person per message. */
  reactMessage(thread_id: string, message_id: string, emoji: string | null) {
    return call<{ ok: boolean; reactions: string[] }>('react_message', { thread_id, message_id, emoji });
  },
  setAgent(thread_id: string, agent_state: 'off' | 'suggesting' | 'active', agent_id?: string) {
    return call<{ ok: boolean; agent_state: string }>('set_agent', { thread_id, agent_state, agent_id });
  },
  /**
   * File this conversation's counterparty in the CRM, on purpose.
   *
   * The webhook no longer does this by itself — it links a contact that already exists and creates
   * none, which is why the CRM stopped filling with records named after a phone number. This is
   * the deliberate half, from the WhatsApp tab of the profile drawer.
   */
  createContactFromThread(thread_id: string, fields?: { name?: string; email?: string; company?: string }) {
    return call<{ ok: boolean; contact_id: string; created: boolean; reason?: string }>(
      'create_contact_from_thread', { thread_id, ...(fields ?? {}) },
    );
  },
  /**
   * Record that this conversation belongs to a BUSINESS.
   *
   * The company is created through crm-api like every other business — this only files who the
   * conversation is with, links any contact already on the thread to that company, and puts their
   * number on the business so the next conversation from it resolves by itself.
   */
  linkCompanyToThread(thread_id: string, company_id: string) {
    return call<{ ok: boolean; company_id: string; company_name: string | null; contact_linked: boolean }>(
      'link_company_to_thread', { thread_id, company_id },
    );
  },
  /**
   * Turn this conversation into a piece of work: the contact, the link and a DEAL, in one call.
   *
   * Filing the person was all the platform could do with a thread — there is no create-deal action
   * anywhere else, in the flow engine or otherwise. One call because the writes have to land
   * together; a contact with no deal is the half-done state this exists to prevent.
   */
  promoteThread(thread_id: string, fields: {
    deal_type?: string; title?: string; value?: number | null; currency?: string;
    contact_name?: string; company_id?: string;
  }) {
    return call<{
      ok: boolean; deal_id: string; contact_id: string; contact_created: boolean;
      deal_title: string; stage: string; already_linked: boolean;
    }>('promote_thread', { thread_id, ...fields });
  },
  getAgentSettings(workspace_id: string) {
    return call<{ settings: InboxAgentSettings; can_edit: boolean }>(
      'get_agent_settings', { workspace_id },
    );
  },
  setAgentSettings(workspace_id: string, changes: Partial<InboxAgentSettings>) {
    return call<{ settings: InboxAgentSettings }>('set_agent_settings', { workspace_id, ...changes });
  },

  /**
   * What a URL pasted into a conversation actually points at — the page's own title, description
   * and picture, read server-side and cached per URL.
   */
  linkPreview(thread_id: string, url: string) {
    return call<{ preview: InboxLinkPreview }>('link_preview', { thread_id, url });
  },

  // ── Follow-up: bring this back, and optionally chase them ──

  /** "Remind me on Thursday", and optionally "send this if they have not replied by then". */
  setFollowUp(input: {
    thread_id: string;
    at?: string;
    days?: number;
    note?: string;
    message?: string;
  }) {
    return call<{ ok: boolean; follow_up_at: string; warning: string | null }>('set_follow_up', input);
  },
  /** Call it off. The thread returns to Open — Follow-up with no date is the state this removes. */
  /** A chain of up to 5 follow-ups that send unless they reply first; on WhatsApp an approved template covers a closed window. */
  outreachSchedule(input: { thread_id: string; steps: Array<{ body: string; send_at: string }>; wa_template?: { template_id: string; variables: Record<string, string> } }) {
    return call<{ ok: boolean; sequence_id: string; warning: string | null }>('outreach_schedule', input);
  },
  outreachCancel(input: { id?: string; sequence_id?: string }) {
    return call<{ ok: boolean; cancelled: number }>('outreach_cancel', input);
  },
  async bestSendTime(thread_id: string) {
    const { data, error } = await supabase.rpc('inbox_best_send_time' as never, { p_thread_id: thread_id, p_tz: Intl.DateTimeFormat().resolvedOptions().timeZone } as never);
    if (error) throw new Error(error.message);
    return ((data as unknown as BestSendTime[] | null) ?? [])[0] ?? null;
  },
  async followUpStats(days = 90) {
    const { data, error } = await supabase.rpc('follow_up_stats' as never, { p_days: days } as never);
    if (error) throw new Error(error.message);
    return ((data as unknown as FollowUpStats[] | null) ?? [])[0] ?? null;
  },
  clearFollowUp(thread_id: string) {
    return call<{ ok: boolean }>('clear_follow_up', { thread_id });
  },

  // ── Acting on one message ──

  /**
   * Put a message at the top of the conversation, for everyone reading it.
   *
   * Local to this inbox. WhatsApp's own pin lives on the customer's phone and Zernio exposes no
   * way to set it, so this does not claim to have pinned anything for them.
   */
  pinMessage(thread_id: string, message_id: string, pinned: boolean) {
    return call<{ ok: boolean; pinned: boolean }>('pin_message', { thread_id, message_id, pinned });
  },
  /** MY bookmark on a message — visible to nobody else. A pin is the conversation's; this is mine. */
  starMessage(thread_id: string, message_id: string, starred: boolean) {
    return call<{ ok: boolean; starred: boolean }>('star_message', { thread_id, message_id, starred });
  },
  /** Send what somebody said into another conversation — relayed, not just copied into our rows. */
  forwardMessage(thread_id: string, message_id: string, to_thread_id: string) {
    return call<{ message: InboxMessage }>('forward_message', { thread_id, message_id, to_thread_id });
  },
  /**
   * Remove a message from this inbox. NOT an unsend: a delivered WhatsApp message stays on the
   * customer's phone, because the provider gives us no way to retract it.
   */
  deleteMessage(thread_id: string, message_id: string) {
    return call<{ ok: boolean; already?: boolean }>('delete_message', { thread_id, message_id });
  },

  // ── Labels (owner/admin manage; any member assigns) ──
  listLabels(workspace_id: string) {
    return call<{ labels: InboxLabel[] }>('list_labels', { workspace_id });
  },
  createLabel(workspace_id: string, name: string, color: string, rules?: InboxLabelRules) {
    return call<{ label: InboxLabel }>('create_label', { workspace_id, name, color, ...rules });
  },
  updateLabel(label_id: string, changes: { name?: string; color?: string } & InboxLabelRules) {
    return call<{ label: InboxLabel }>('update_label', { label_id, ...changes });
  },
  /** Open (not done, not archived) conversations per label, as the caller can see them. */
  labelCounts(workspace_id: string) {
    return call<{ counts: Record<string, number> }>('label_counts', { workspace_id });
  },
  /** Message-level search: one row per matching message, newest first. */
  searchMessages(params: InboxMessageSearch) {
    return call<{ messages: InboxMessageHit[]; next_cursor: string | null }>('search_messages', { ...params });
  },
  deleteLabel(label_id: string) {
    return call<{ ok: boolean }>('delete_label', { label_id });
  },
  setThreadLabels(thread_id: string, label_ids: string[]) {
    return call<{ ok: boolean; label_ids: string[] }>('set_thread_labels', { thread_id, label_ids });
  },

  // ── Archive (soft-delete → 30-day restore window → purge) ──
  archiveThread(thread_id: string) {
    return call<{ ok: boolean }>('archive_thread', { thread_id });
  },
  restoreThread(thread_id: string) {
    return call<{ ok: boolean }>('restore_thread', { thread_id });
  },
  deleteThreadForever(thread_id: string) {
    return call<{ ok: boolean }>('delete_thread_forever', { thread_id });
  },

  // ── AI "help me write" — a draft reply for a member to review/edit/send ──
  /**
   * "Draft with AI". `instruction` is the member's optional steer ("offer the oak decking, and say
   * it ships Monday") — it reaches the assistant outside the customer-data fence, as the
   * operator's own words, and the member still reviews the draft before sending.
   */
  suggestReply(thread_id: string, instruction?: string) {
    return call<{ draft: string; avoid_hits?: string[] }>('suggest_reply', { thread_id, ...(instruction?.trim() ? { instruction: instruction.trim() } : {}) });
  },

  // ── Inbound email address (#342) — one per user, on the shared receiving domain ──

  /**
   * This user's inbound address, allocating one on first read. There is no "create it" step —
   * a member who opens the Inbox can receive mail immediately. `local_part` is only needed on the
   * rare second call, when the derived handle turned out to belong to someone else.
   */
  getMyEmailAddress(workspace_id: string, local_part?: string) {
    return call<{
      address: UserEmailAddress | null;
      domain: string;
      can_allocate: boolean;
      /** Set when nothing was allocated and the user has to choose — not an error. */
      conflict?: 'taken' | 'invalid';
      /** The handle we derived and could not have, so the UI can prefill something close to it. */
      suggested_local_part?: string;
      invalid_reason?: 'empty' | 'shape' | 'plus' | 'reserved';
    }>('get_my_email_address', { workspace_id, local_part });
  },
  setEmailAddressSettings(changes: {
    auto_reply_enabled?: boolean;
    is_active?: boolean;
    agent_ref?: string | null;
    workspace_id?: string;
  }) {
    return call<{ address: UserEmailAddress }>('set_email_address_settings', changes);
  },

  // ── Order intake (#342) — members only; the workspace comes from the thread, never the body ──

  /** The proposal on a thread, its display total, and whether this member may approve it. */
  getThreadIntake(thread_id: string) {
    return call<{ intake: OrderIntake | null; totals: IntakeTotals | null; can_approve: boolean }>(
      'get_thread_intake', { thread_id },
    );
  },
  /** Assign the customer / currency / notes. Changing the party re-resolves every line's price. */
  updateIntake(thread_id: string, changes: {
    customer_contact_id?: string | null;
    customer_company_id?: string | null;
    currency?: string;
    notes?: string | null;
    requested_delivery_date?: string | null;
  }) {
    return call<{ intake: OrderIntake; totals: IntakeTotals }>('update_intake', { thread_id, ...changes });
  },
  /** Replace the lines wholesale — fix one, drop one, add one. */
  updateIntakeItems(thread_id: string, items: Array<Partial<IntakeItem>>) {
    return call<{ intake: OrderIntake; totals: IntakeTotals }>('update_intake_items', { thread_id, items });
  },
  /** Catalog search for repointing a line (same MIVAA → ilike ladder the extraction uses). */
  searchIntakeProducts(thread_id: string, query: string) {
    return call<{ candidates: Array<{ product_id: string; name: string; score: number | null }> }>(
      'search_intake_products', { thread_id, query },
    );
  },
  /**
   * Approve → a DRAFT sales order ("Pre-order"). Idempotent: a second call returns the same order.
   * `confirmation` reports whether the customer was actually told (#342 §4a) — approval never
   * rolls back because a message failed, so the caller must surface this rather than assume.
   */
  approveIntake(thread_id: string) {
    return call<{
      order_id: string;
      order_number: string | null;
      confirmation: IntakeConfirmation;
      intake: OrderIntake | null;
    }>('approve_intake', { thread_id });
  },
  rejectIntake(thread_id: string, reason?: string) {
    return call<{ intake: OrderIntake }>('reject_intake', { thread_id, reason });
  },

  // ── Token actions (public customer thread) ──
  tokenGetThread(token: string) {
    return call<{
      thread: { id: string; subject: string | null; status: InboxThreadStatus; channel: InboxChannel };
      messages: InboxMessage[];
      participants: Pick<InboxParticipant, 'id' | 'participant_type' | 'thread_role'>[];
      claimed: boolean;
    }>('token_get_thread', { token });
  },
  /**
   * Post as the customer. Requires `sender_proof` — possession of the link is not identity
   * (#357 AE-12). Without one the server answers `sender_verification_required`.
   */
  tokenSendMessage(input: {
    token: string; body?: string; attachments?: AttachmentInput[]; sender_proof?: string;
  }) {
    return call<{ message: { id: string; created_at: string } }>('token_send_message', input);
  },
  /** Email a one-time code to the address this link was issued for. Returns it masked. */
  tokenRequestCode(token: string) {
    return call<{ sent_to: string; expires_in_minutes: number }>('token_request_code', { token });
  },
  /** Exchange the code for a short-lived proof this browser can keep. */
  tokenVerifyCode(token: string, code: string) {
    return call<{ proof: string; valid_for_hours: number }>('token_verify_code', { token, code });
  },
  tokenClaim(token: string, user_id: string) {
    return call<{ ok: boolean; thread_id: string }>('token_claim', { token, user_id });
  },
};

/**
 * Label color palette — the single source of truth shared by the chip renderer and the label
 * editor. `key` is what's stored in `inbox_labels.color`; `chip` is the Tailwind class set for a
 * pill (works in both themes); `dot` tints the small swatch in the picker.
 */
/** The label palette. Each chip is a light/dark PAIR and both halves are mandatory. */
export const LABEL_COLORS: Array<{ key: string; label: string; chip: string; dot: string }> = [
  { key: 'slate',   label: 'Slate',   chip: 'bg-slate-500/10 dark:bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/25 dark:border-slate-500/30',             dot: 'bg-slate-500 dark:bg-slate-400' },
  { key: 'rose',    label: 'Rose',    chip: 'bg-rose-500/10 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/25 dark:border-rose-500/30',                   dot: 'bg-rose-500 dark:bg-rose-400' },
  { key: 'amber',   label: 'Amber',   chip: 'bg-amber-500/10 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/25 dark:border-amber-500/30',             dot: 'bg-amber-500 dark:bg-amber-400' },
  { key: 'emerald', label: 'Emerald', chip: 'bg-emerald-500/10 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/25 dark:border-emerald-500/30', dot: 'bg-emerald-500 dark:bg-emerald-400' },
  { key: 'sky',     label: 'Sky',     chip: 'bg-sky-500/10 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/25 dark:border-sky-500/30',                         dot: 'bg-sky-500 dark:bg-sky-400' },
  { key: 'violet',  label: 'Violet',  chip: 'bg-violet-500/10 dark:bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/25 dark:border-violet-500/30',       dot: 'bg-violet-500 dark:bg-violet-400' },
  { key: 'cyan',    label: 'Cyan',    chip: 'bg-cyan-500/10 dark:bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border-cyan-500/25 dark:border-cyan-500/30',                   dot: 'bg-cyan-500 dark:bg-cyan-400' },
  { key: 'teal',    label: 'Teal',    chip: 'bg-teal-500/10 dark:bg-teal-500/15 text-teal-700 dark:text-teal-300 border-teal-500/25 dark:border-teal-500/30',                   dot: 'bg-teal-500 dark:bg-teal-400' },
];

export function labelChipClass(color: string | null | undefined): string {
  return (LABEL_COLORS.find((c) => c.key === color) || LABEL_COLORS[0]).chip;
}

/** Resolve a viewable URL for an attachment: signed private-storage URL, or external channel URL. */
export async function signInboxAttachment(att: InboxAttachment): Promise<string | null> {
  if (att.storage_bucket === 'generation-images' && att.storage_object_path) {
    return supabase.storage.from(att.storage_bucket).getPublicUrl(att.storage_object_path).data.publicUrl;
  }
  if (att.storage_bucket && att.storage_object_path) {
    const { data } = await supabase.storage
      .from(att.storage_bucket)
      .createSignedUrl(att.storage_object_path, 3600);
    if (data?.signedUrl) return data.signedUrl;
  }
  return att.url ?? null;
}
