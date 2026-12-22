# Inbox System (Multi-tenant unified inbox)


## Channels

`inbox_channel` is `internal | whatsapp | email | social`. The send-router in `inbox-api`
branches on it: `internal` stores only, the other three store AND relay.

**`social` covers two different things and they relay to different Zernio endpoints**, keyed on
`thread.metadata.social_kind`:

| `social_kind` | What it is | Relay | Agent |
|---|---|---|---|
| `dm` | 1:1 DM on Instagram / Facebook / X / Bluesky / Reddit / Telegram | `POST /v1/inbox/conversations` | follows the workspace `inbox_agent.auto_respond`, like WhatsApp |
| `comments` | Comments under one of **our own** posts | `POST /v1/inbox/comments/{postId}` with the `commentId` of the message being answered | **never auto-answers**; account tools are withheld entirely |

Sending one down the other's path either publishes a private answer under a public post or drops
a public reply into a DM nobody is in — both succeed at the API layer, so the routing is explicit.

A comment reply MUST carry `commentId`. Without it the reply is a new top-level comment, which
does not notify the person who asked: answered, and never read.

**Social counterparties have no participant row.** They are a handle with neither phone nor
email and they never read this inbox, so minting a `crm_contacts` row per commenter would fill
the CRM with people nobody can contact again. Their identity lives on
`inbox_messages.metadata.author_handle`, the thread is matched on `metadata.external_key`, and
the agent's "is this a customer?" guard falls back to `metadata.direction === 'incoming'` —
without that fallback it rejected every social message and the agent could never answer one.

A comment thread is public, which changes what is safe to say: order confirmations are withheld
there, account tools are not passed to the model at all (refusing in the prompt is not enough
while the tool is still callable), and the composer says so before the operator types.

> Issue **#209**. Backend: [`supabase/functions/inbox-api/index.ts`](../supabase/functions/inbox-api/index.ts) (single action-router edge function).
> Multi-tenant: **tenant = workspace**. Every thread is bound to a `workspace_id`; access is derived from workspace membership / participation, never trusted from the request body.

The Inbox is the platform's unified customer-service surface. It brings **team-internal conversations**, **customer chats**, and **WhatsApp** (via [Zernio](social-media-system.md)) into one thread list, adds a **CRM/finance context rail** for the customer a member is talking to, and layers an **AI assistant takeover** that answers a customer's own account questions and auto-responds on inbound messages. It doubles as the messaging bridge for the [Surplus Marketplace](surplus-marketplace.md) (buyer↔seller inquiry threads).

Related docs: [CRM](crm-system.md) · [Finance](finance-system.md) · [Social publishing / Zernio](social-media-system.md) · [Flows / notifications](flows-notification-system.md) · [Surplus Marketplace](surplus-marketplace.md).

---

## 1. What it covers

- **Team-internal threads** (`thread_type='internal'`, `channel='internal'`) — private team DMs. Strictly participant-scoped; customers can never see them.
- **Customer threads** (`thread_type='customer'`) — a dealer/business talking to one of their customers. Channel is `internal` (in-app / tokenized) or `whatsapp`.
- **Upstream threads** (`thread_type='upstream'`) — a workspace talking to its parent/operator workspace.
- **AI assistant takeover** — an editable-persona agent that reads the thread's customer's OWN statement, open invoices (with pay links), quotes and projects, and replies — auto-engaged on inbound customer messages, credit-metered to the workspace.
- **CRM/finance context rail** — for members, the right rail shows the linked CRM contact + company, recent quotes, projects, lifetime value, open balance and open invoices.
- **Public customer surface** — a tokenized thread page at `/i/:token` that a non-account customer can read and reply on, with a "create an account" conversion handshake.
- **Marketplace inquiry bridge** — cross-tenant buyer→seller threads for the Surplus Marketplace.

---

## 2. Data model

Four tables in `public` (all writes are performed by `inbox-api` under the service role; see [§6](#6-rls--tenancy)).

### `inbox_threads`
`id, workspace_id, thread_type, channel, subject, status, created_by, last_message_at, metadata, agent_id, agent_state, created_at, updated_at`

- `thread_type ∈ {internal, customer, upstream}`; `channel ∈ {internal, whatsapp, email}` (email added by #342).
- `status ∈ {open, snoozed, closed}` (bumped to `open` on every new message).
- `agent_state ∈ {off, suggesting, active, paused}` and `agent_id` drive how much the assistant does ([§4](#4-ai-assistant-takeover-9)). `off` = nothing. `suggesting` = it writes a draft onto the thread (`agent_draft`) for a member to edit and send; nothing reaches the customer. `active` = it replies directly. `paused` is server-internal — `send_message` sets it when a member types on an `active` thread so the assistant stops talking over them; `set_agent` accepts only `off|suggesting|active`.
- `agent_draft` / `agent_draft_at` / `agent_draft_for_message_id` / `agent_draft_error` hold a waiting reply. A draft is CURRENT only while `agent_draft_for_message_id` equals `inbox_newest_inbound_message_id(thread)` — the one definition of "the message a reply is answering", shared with `claim_due_inbox_drafts`. A stale draft answers the previous question and is never loaded into the composer.
- `metadata` carries channel binding for WhatsApp (`zernio_account_id`, `zernio_conversation_id`, `channel_id`, `contact_phone`) and, for marketplace threads, `marketplace_listing_id` / `marketplace_inquiry_id` / `buyer_workspace_id`.
- `metadata.order_intake` holds an **order proposal** read out of the conversation (#342, [§11](#11-order-intake-342)). It is deliberately not a table and never an `orders` row until a member approves it. Any writer must read-modify-write this column — clobbering it drops the WhatsApp relay binding above.

### `inbox_participants`
`id, thread_id, participant_type, user_id, contact_id, agent_id, workspace_id, thread_role, added_by, joined_at, last_read_at, status, created_at, updated_at`

- `participant_type ∈ {member, customer, agent}`.
  - `member` — a business teammate (`user_id` + `workspace_id` set). Sees private notes.
  - `customer` — the end customer; either a CRM `contact_id` only (channel customer / WhatsApp, `user_id` NULL, never an app account) or a converted account (`user_id` set after `token_claim`). Note-blind.
  - `agent` — the AI assistant (`agent_id`, no `user_id`).
- `thread_role ∈ {owner, participant, agent}`.
- `status ∈ {active, removed, left}`. `last_read_at` drives unread state.

### `inbox_messages`
`id, thread_id, sender_participant_id, body, attachments, message_type, metadata, created_at, edited_at, deleted_at`

- `message_type ∈ {text, note, system, agent}`.
  - `text` — a normal message from a member or customer.
  - `note` — a **private** member-only note (never relayed to a channel, never shown to customers).
  - `system` — transcript event (e.g. "handed to the AI assistant").
  - `agent` — an AI-authored reply.
- `attachments` is a JSONB array of `{storage_bucket, storage_object_path, name, content_type, size}`; files land in the private `generation-images` bucket under `inbox/{threadId}/…` and are read via signed URLs.
- Inbound WhatsApp messages carry `metadata.direction='incoming'` + `metadata.wamid` (used for the 24h-window check and delivery-status updates).

### `inbox_thread_tokens`
`id, token, thread_id, contact_id, expires_at, claimed_by_user_id, created_by, created_at`

The capability token behind the public `/i/:token` page and the signup conversion handshake.

### `inbox_thread_token_challenges`
`id, token_id, code_hash, sent_to, expires_at, attempts, consumed_at, created_at`

**Possession of a share link is not identity** (#357 AE-12). The link authorises by possession, and
`token_send_message` posts as the contact the token is bound to — so a forwarded mail, a quoted
reply chain, a shared mailbox or a leaked archive handed whoever held it the ability to write into
a customer's conversation *as that customer*.

- **Reading stays link-only, deliberately.** The link is an invitation, and challenging someone before they can see the conversation they were invited to would make the feature useless. That read is bounded by the 30-day TTL and by the token dying on claim.
- **Writing costs a one-time code** sent to the address the link was issued for (`token_request_code` → `token_verify_code`), after which the browser holds a short-lived HMAC proof (`_shared/thread-sender-proof.ts`, 12h). A forwarded link carries no `localStorage`, which is the whole mechanism.
- The code is stored **hashed with its token**, so a leaked row is not a working code anywhere, and the row cascades away with the token.
- **The attempt is claimed before the comparison** — compare-and-set on `attempts`, the same shape as the campaign recipient claim (#357 AE-4). Read-then-write would let five parallel guesses each cost one attempt out of five.
- Requests are **rate-limited per token** (5/hour): an unthrottled code endpoint turns the customer's own inbox into the attack.
- **Fail closed on both edges** — no HMAC secret, or a token with no contact/email to verify against, refuses the write rather than waving it through.
- Guarded by [tests/unit/threadSenderProof.test.ts](../tests/unit/threadSenderProof.test.ts).

---

## 3. `inbox-api` — the action router

One `POST`-only, action-discriminated function (merge rule; precedent `moodboard-sheet-share`). It always uses the **service-role client** and derives identity itself. There are three request classes, resolved in [`handler()`](../supabase/functions/inbox-api/index.ts):

1. **Internal branch** — `action='internal_agent_reply'`, guarded by the service-role bearer (`Authorization: Bearer <SERVICE_ROLE_KEY>`). Used by `zernio-webhook-handler` after a WhatsApp inbound to let the agent reply. Never reachable externally.
2. **`token_claim`** — the post-signup conversion handshake. **Requires a JWT** and overrides any body `user_id` with the verified caller (pentest #250 C17 — previously it took `user_id` from the body on the unauthenticated path, allowing force-enrollment of an arbitrary victim).
3. **Token branch** — `token_get_thread`, `token_request_code`, `token_verify_code`, `token_send_message` — unauthenticated customer, resolved by the capability token. Reading is resolved purely by the token; **writing additionally requires a `sender_proof`** earned by a one-time code (see `inbox_thread_token_challenges`).
4. **JWT branch** — every member/operator/customer-account action, authenticated via `authenticate(req, { requireUser: true })`.

### JWT actions

| Action | Who | Purpose |
|---|---|---|
| `create_thread` | member / operator (client → customer thread) | Create a thread; creator becomes `owner` participant; optional initial participants (directional-ACL checked); auto-engages the AI on customer-initiated customer threads |
| `add_participant` / `remove_participant` | thread members | Add/remove a teammate or customer (directional add-rule enforced) |
| `send_message` | participants (members + customers) | Post a `text` or member-only `note`; relays to WhatsApp when in the 24h window, or by email with attachments and optional `email_cc`/`email_bcc`; triggers agent reply / human-takeover pause |
| `compose_email` | business members | Send a NEW email from the caller's own Inbox address and open it as an email thread; returns `delivery_error` (not a 502) when the thread exists but the send failed |
| `list_whatsapp_templates` / `send_whatsapp_template` | members | Meta-approved templates of the thread's workspace; send one outside the 24h window (opt-out check → credit debit → send → refund on refusal) |
| `mark_read` / `set_status` | participants / members | Update `last_read_at`; set `open/snoozed/closed` |
| `set_agent` | members | Set how much the assistant does (`off/suggesting/active`); `off` also discards any waiting draft; writes a `system` transcript note |
| `get_agent_settings` / `set_agent_settings` | member reads / owner-admin writes | Per-workspace AI config (`workspaces.settings.inbox_agent`) |
| `list_threads` | member / operator | Thread list (see visibility rules below), a page at a time (`limit` ≤ 200, `before` = the previous `next_cursor`); `search` matches subject, preview, sender, phone and message bodies (never notes); `label_ids` is any-of; operator `scope:'all'` spans every workspace |
| `get_thread` | participants (note-filtered for non-members) | Thread + participants + messages + WhatsApp window |
| `get_thread_context` | members / operator | CRM contact + company + quotes + projects + invoices + finance metrics for the rail |
| `create_marketplace_inquiry` / `accept_marketplace_inquiry` | business members | Surplus Marketplace buyer↔seller bridge ([§7](#7-marketplace-inquiry-bridge)) |

### Token actions (unauthenticated customer)

| Action | Purpose |
|---|---|
| `token_get_thread` | Read one thread (notes filtered out) + participants, given a valid, unexpired token |
| `token_send_message` | Post a customer reply on that thread; then triggers `maybeRunAgentReply` |
| `token_claim` (JWT-required) | A freshly-signed-up user adopts the token's thread, links the CRM contact to their account, and becomes a `client` member of the dealer workspace |

---

## 4. AI assistant takeover (§9)

Implemented in [`maybeRunAgentReply()`](../supabase/functions/inbox-api/index.ts). When a thread is `agent_state='active'` and the **most recent message is a fresh inbound `text` from a `customer` participant** (loop / human-takeover guard), the agent generates and posts an `agent` reply.

- **Auto-engagement.** On a **customer-initiated customer thread** (`create_thread`) and on a **new inbound WhatsApp thread** (in `zernio-webhook-handler`), the thread is set `agent_state='active'` with `agent_id='kai'` and an `agent` participant is added — unless the workspace opted out (`settings.inbox_agent.auto_respond === false`). A `system` message records that the assistant is responding.
- **Human takeover.** When a member sends a `text` reply on an `agent_state='active'` thread, `send_message` flips it to `paused` so the assistant stops talking over the human; the member re-enables it with the Bot toggle (`set_agent → 'active'`). Private notes do not pause it.
- **Billing.** Each reply costs `INBOX_AGENT_REPLY_COST = 1` credit, debited from the **workspace owner** via the `debit_credits` RPC with `p_workspace_id` (draws the workspace pool when funded, else the owner's personal balance). The debit happens **only once the agent has committed to replying**; on debit failure the thread is left for a human. No module gate — it works platform-wide out of the box.
- **Data-grounded, injection-proof tools.** When `settings.inbox_agent.allow_account_data !== false` and the thread's customer resolves to a CRM contact, [`buildCustomerSupportTools()`](../supabase/functions/inbox-api/index.ts) exposes three **read-only** tools whose scope `(workspace_id, contact_id)` is captured from the **thread**, never from tool arguments or the customer's message. The tools take no scoping parameters, so the customer cannot widen scope by prompt injection:
  - `get_account_statement` → aging buckets from `vw_customer_aging_buckets` (total outstanding, not-due / 0–30 / 31–90 / 90+, open-doc count, max days overdue).
  - `list_open_invoices` → unpaid `invoices` (number, amount due, due date, status) with a secure pay link (`/pay/{pay_token}`) when a valid token exists.
  - `list_quotes_and_projects` → the customer's recent `quotes` + `projects`.
- **Persona.** Loaded from the editable `prompts` row (`prompt_type='agent'`, `category='inbox'`) — reply in the customer's language, never invent figures, and defer to a human for negotiation / discounts / refunds / account changes. There is **no fallback constant**: `getAgentSystemPrompt` THROWS `Agent prompt not found in database` when the row is missing or inactive, which is the platform-wide rule (prompts come from the database, never from code). A doc here previously named an inline `FALLBACK_INBOX_PERSONA`, which inverted the failure mode — a missing row is fatal, not silent.
- **The reply is relayed to the channel** (WhatsApp) exactly like a member reply — see [§5](#5-whatsapp-channel).

### Per-workspace settings

Stored at `workspaces.settings.inbox_agent = { auto_respond, allow_account_data }` — **both default ON** (a workspace opts out by setting either to `false`). Read via `get_agent_settings` (any member); written via `set_agent_settings` (owner/admin only). The frontend surfaces both toggles in **Inbox → Settings → Assistant** and in the `InboxAgentSettingsButton` popover on the conversation header (the same `InboxAssistantSettings` body).

---

## 5. WhatsApp channel

WhatsApp threads (`channel='whatsapp'`) store **and** relay through Zernio (Meta Cloud API). See [social-media-system.md](social-media-system.md) / [messaging-api.md](inbox-system.md) for the Zernio connection model.

- **Reply capture (inbound).** The shared [`zernio-webhook-handler`](../supabase/functions/zernio-webhook-handler/index.ts) handles `message.received`: it resolves the owning workspace from the receiving WABA account, LINKS an existing CRM contact by phone (it never creates one — that filled the CRM with records named after a phone number, and is now the operator-pressed `create_contact_from_thread` / `promote_thread` action instead), finds-or-creates the `whatsapp` customer thread, and **assigns it on first reply** to the campaign owner (or workspace owner) as the `owner` member participant. STOP/START opt-out keywords are applied to `messaging_optouts`. Then it fires `inbox.message_received` to members and calls `inbox-api` `internal_agent_reply` so the AI can respond. `message.delivered|read|failed` update `messaging_logs` / delivery status by `wamid`.
- **Outbound relay.** In [`insertMessageAndNotify()`](../supabase/functions/inbox-api/index.ts), a `text`/`agent` message on a `whatsapp` thread is relayed via `sendWhatsAppReply({ accountId, conversationId, message })` using the `zernio_account_id` / `zernio_conversation_id` in thread metadata; the relay result is stored on the message. **Notes never leave the inbox.**
- **Meta 24-hour service window.** [`whatsappWindow()`](../supabase/functions/inbox-api/index.ts) reads the last inbound (`metadata.direction='incoming'`) message; freeform replies are allowed only within 24h of it. `send_message` returns **409** ("an approved template is required") when the window is closed (notes are exempt). `get_thread` returns the current `whatsapp_window` so the composer can disable itself.

- **Templates outside the window.** The closed-window banner offers **Send a template**: the workspace's Meta-approved `messaging_templates`, variables filled and previewed, sent by `send_whatsapp_template` — opt-out check, credit debit, send, refund on refusal, in that order. The row stores the `wamid`, so the webhook echo of the same message matches it instead of filing a second bubble. The helpers are shared with `messaging-api` and the campaign processor in [`_shared/whatsapp-templates.ts`](../supabase/functions/_shared/whatsapp-templates.ts).
- **Starting a conversation.** New conversation → WhatsApp opens the thread by number (`messaging-api` `open-whatsapp-thread`) and sends nothing; the first message is a template.

---

## 6. RLS & tenancy

**All directional access walls are enforced in `inbox-api` at thread-create / participant-add time — never at read time.** Because the function runs under the service role, RLS on the tables exists only to gate **direct client reads / realtime**; every write goes through the function.

- Only **SELECT** policies exist on `inbox_threads` / `inbox_messages` / `inbox_participants`. A row is visible when the caller `is_inbox_thread_participant`, `is_inbox_operator`, or `is_inbox_shared_workspace_member`. Private notes add a second condition: notes are visible only to operators, thread members, or shared-workspace members. There are **no** client INSERT/UPDATE/DELETE policies.
- **Directional add-rule** ([`assertCanAddParticipant()`](../supabase/functions/inbox-api/index.ts)):
  - **Operator** ↔ everyone.
  - **`client`** (converted end-customer) may only add a member of their own dealer/sales team — never other customers, never upstream ("a dealer with their customers, not their customers with other dealers").
  - **Business member** (`owner/admin/member/staff/sales`) may add an own-workspace member, or — on an `upstream` thread — a member of the parent workspace; may add a `customer` participant only on a `customer` thread and only a contact owned by the same workspace.
  - `agent` participants are added only by the takeover flow.
- **Shared team inbox.** `list_threads` returns (a) threads the caller explicitly participates in **and** (b) every `customer`/`upstream` thread in workspaces where the caller is a business member — so a teammate can jump into a shared customer conversation they were never added to (they become a real participant on first reply). `internal` threads are visible **only** to explicit participants.
- **404, not 403**, on a missing thread (`getThreadOrThrow`); ownership checks return 403 only where already inside an authorized context.

---

## 7. Marketplace inquiry bridge

Two JWT actions let the [Surplus Marketplace](surplus-marketplace.md) cross the tenant wall under the service role:

- **`create_marketplace_inquiry`** — a buyer (business member of `buyer_workspace_id`) inquires on an active `marketplace_listings` row. It writes a `marketplace_inquiries` row and opens a `customer` thread **in the seller's workspace**: the buyer joins as a note-blind `customer` participant, the seller's owner/admins as `member` participants (so they're notified), and posts the opening message.
- **`accept_marketplace_inquiry`** — the seller accepts; it find-or-creates a supplier in the buyer's workspace, materializes a **draft purchase order** (+ an `on_order` `stock_allocations` row when the inquiry carried a sourcing demand), decrements the listing, closes the inquiry, and posts an acceptance message back on the thread.

---

## 7b. Status — Open / Follow-up / Done

`inbox_threads.status` is `open | snoozed | closed`; the UI calls them **Open / Follow-up / Done**
in both the setter and the tabs. (It used to say "Snoozed / Closed" in the dropdown and
"Follow-up / Done" in the tabs beside it — one enum, two vocabularies, on one screen.)

### What moves a conversation between them

One implementation: the `inbox_message_moves_thread_state` trigger on `inbox_messages`. It used to
be written out three times — inbox-api's `insertMessageAndNotify`, the Zernio social-thread
refresh and the inbound-email handler — and all three said the same wrong thing, that any message
forces `open`.

| The message | What happens |
|---|---|
| A private **note**, or a **system** event | Nothing. A note is internal; a system event is not somebody talking. |
| From the **customer** | → **Open**, from any status, and any pending follow-up is **cancelled**. They replied; there is nothing left to chase. |
| From **us** (member or agent) | → **Open** only from **Done**. "We are talking again, so it is not finished." From Follow-up it changes nothing — we are still waiting on them, and the automatic chase must not cancel the state that scheduled it. |

A sender with no participant row at all (a social commenter, a DM handle) counts as the customer:
they are the other side by definition.

### Follow-up is a moment, and optionally a message

`follow_up_at` is when the conversation comes back to Open by itself. `follow_up_message`, if set,
is sent then — which is how "chase them if they have not replied in X days" is expressed: there is
no separate concept, because *the customer replying is what cancels it*, and that cancellation is
in the trigger above, so it works whatever channel they answer on.

- Set it with `set_follow_up` (`at` or `days`, plus `note` and `message`); `clear_follow_up` calls
  it off and returns the thread to Open.
- `inbox-follow-up-cron` runs every 5 minutes. `claim_due_inbox_follow_ups` stamps
  `follow_up_fired_at` **in the same statement that selects the row** — the send half cannot be
  rolled back, so a retry must not chase the same customer twice.
- The chase goes through inbox-api `internal_send_follow_up` (service-role only), i.e. the
  ordinary send path: same 24h window check, same channel relay. A cron that inserted into
  `inbox_messages` itself would produce a message the operator can see and the customer never got.
- The thread returns to Open **whether or not the message went**. A chase Meta refused needs
  somebody more than one that worked, not less — and `follow_up_fired_at` is already stamped, so
  leaving it parked would strand it having fired, never to fire again.
- **Boomerang** is this slot with no message: out of the list, back on top on the day. When nothing
  was sent the cron also bumps `last_message_at`, which puts the thread back at the top and makes it
  unread — exactly as a new message would.
- **Automatic outreach** is a CHAIN of up to 5 replies in `mail_scheduled_sends` (`kind = 'inbox'`,
  `if_no_reply`, one `sequence_id`, `step` 1..n), delivered by `mail-scheduler` through
  `internal_scheduled_send`. `inbox_message_moves_thread_state` cancels every pending step
  (`cancel_reason = 'replied'`) the moment the other side writes, and stamps `replied_at` on steps
  sent in the last 30 days — that is the outcome the stats and the CRM card read. The older single
  `follow_up_message` slot still fires for rows that have one; the UI no longer writes it.
- **An automatic reply is not an answer.** Inbound email stamps `metadata.auto_reply` from
  `_shared/mail-auto-reply.ts` (Auto-Submitted, Precedence, X-Autoreply/-Autorespond, and "Out of
  office" / "Αυτόματη απάντηση" subjects), and the trigger skips those messages entirely.
- **On WhatsApp** a step may carry an approved template (`payload.wa_template`): when the 24-hour
  window is closed at send time it goes out as that template (billed like a manual one) instead of
  failing. Without one, `outreach_schedule` warns at scheduling time.
- **Timing** is decided in the browser (the only runtime that knows the operator's timezone):
  working days 09:00–18:00 (`followUpTiming.ts`), and "their best time" from
  `inbox_best_send_time(thread, tz)` — the hour and weekday the other side usually writes, from
  their own messages, falling back to the workspace's customers below 3. **Follow up while
  sending**: every composer has "if no reply" beside Send (Boomerang, or a chain), applied right
  after the send succeeds. **Bulk**: select conversations → Follow up.
- **Follow up** is a view, not a folder: Inbox → Follow up in the sidebar (and the Follow up tab /
  mobile chip) lists threads in `snoozed` OR with outreach pending (`list_threads` `follow_up`, 200
  a page), split into Boomerang / Automatic outreach, ordered by when each fires, under a line from
  `follow_up_stats(90)`: sent, got a reply, answered before the nudge. CRM contact (Activity) and
  deal pages show the same through `crm_follow_ups` (INVOKER: you see your own outreach).
- **Writing score** (`src/utils/emailScore.ts`, deterministic): length 50–125 words, 1–3
  questions (a Greek `;` counts), sentence length, paragraph walls, a 3–6 word subject. Shown
  beside Send in every email composer and on each outreach step.

**On WhatsApp the automatic send usually cannot happen.** Meta accepts a freeform message only
inside 24 hours of the customer's last one, and a follow-up is normally days away. That is said at
the moment of scheduling (`set_follow_up` returns a `warning`, and the composer repeats it beside
the checkbox), and a refusal is recorded in `follow_up_error` and shown in the conversation —
never swallowed.

Guarded by [tests/unit/inboxFollowUp.test.ts](../tests/unit/inboxFollowUp.test.ts).

---

## 8. Notifications

Delivery goes through the [Flows](flows-notification-system.md) engine, not hardcoded sends:

- `inbox.message_received` — bell (+ email, #224) to every **other** active participant with an account (members always; notes to members only; pure token customers get none). Carries `workspace_id` (#256) so tenant flows can scope to it, plus `action_url=/inbox?thread={id}`.
- `inbox.thread_assigned` — fired when a user is added to a thread or a WhatsApp thread is assigned to its owner.
- `inbox.follow_up_due` — a scheduled follow-up came due. Fires whether the chase went out or
  not; `message_sent` and `error` on the payload separate the two, so "only tell me about the ones
  that failed" is a condition rather than a second trigger.
- `inbox.thread_labeled` — a label was **added** to a conversation (removals do not fire, and the
  event names only the labels that went on). Carries `label_names` / `all_label_names` as well as
  the ids: a flow condition is written by a person looking at their own labels, and a uuid in a
  condition field is a value nobody can author or read. The trigger has no config for the same
  reason — a fixed label list on it would be a second copy of `inbox_labels` that goes stale the
  first time somebody renames one.

### What labels are, and what they are not

Labels are **ours**. They live in `inbox_labels` / `inbox_thread_labels`, are created per workspace
by an owner or admin, and are readable by the agent (`manage_inbox` actions `labels` / `list` /
`label`, all of them BY NAME) and by flows through the trigger above.

They are **not** WhatsApp's labels, and cannot be. Measured 2026-09-01 against Zernio's own
`openapi.json`: the only path containing "label" in their entire API is `/v1/ads/labels`, which is
Meta Ads. There is no inbox or WhatsApp label endpoint to read, and the labels an operator makes in
the WhatsApp Business app are on that device. `/v1/inbox/conversations/labels` answers 400 rather
than 404 — that is `labels` being parsed as a `{conversationId}`, not a route.

The same probe settled the other provider question this feature ran into: Zernio's `DELETE
/v1/inbox/conversations/{id}/messages/{id}` documents its own platform support, and **WhatsApp is
listed as not supported (returns 400)**. So `delete_message` removes a message from this inbox and
says so; there is no unsend to offer.

---

## 9. Frontend

- **Route** `/inbox` → [`InboxPage`](../src/pages/Inbox/InboxPage.tsx), a shell over [`useInboxPage`](../src/pages/Inbox/useInboxPage.ts) (all state and handlers) and the section components in [`src/pages/Inbox/components/`](../src/pages/Inbox/components/) — sidebar, thread list, conversation, composer, dialogs. Tests read the whole folder through `tests/helpers/inboxSource.ts`, so moving code between those files does not break a guard. Wrapped in `AuthGuard` + `CapabilityGuard capability="inbox.use"`. Three-pane desktop layout (Conversations · Conversation · Details rail); single-pane mobile drill-in with the rail in a bottom sheet.
  - **Members** get full controls (AI Bot toggle, agent settings, add teammate, status select, reply/private-note switch). **End-users** (`persona==='end_user'`) get a read/reply surface only.
  - **Channel filters** All / Internal / WhatsApp / Email, plus an **Order** filter (#342); operators get an "All workspaces" toggle (`scope:'all'`).
  - **Realtime**: members subscribe to `inbox_messages` inserts on the open thread + a `inbox_threads` list channel. The details rail is populated by `get_thread_context`.
  - **Received email** renders as the sender formatted it: `metadata.email_html` through `sanitizeEmailHtml` (DOMPurify; scripts, forms, frames and remote CSS removed; remote images load by default) inside a script-less sandboxed iframe, scaled to the frame width so a 700-800px newsletter is not cut off. `cid:` images (Outlook signatures) are loaded from the message itself — the Gmail attachment API, or the stored inbound attachment, which records its `content_id` — and swapped in as same-origin `blob:` URLs, raster formats only, never SVG — [`EmailHtmlView`](../src/pages/Inbox/components/EmailHtmlView.tsx). Plain text stays one click away.
  - **No Sources sidebar section** — it listed nine fixed keys whether or not the workspace had ever received one. The mode tabs split WhatsApp from the rest and labels are the segmentation tool; per-thread source chips stay, and the filter modal's Source option offers only sources the mailbox carries.
  - **Email composer on desktop** is a one-line bar; clicking it (or Reply all / Forward / Note / Suggest reply / a message's Reply) opens a modal with the answered message on top and the full composer below. Closing keeps the draft; a successful send closes it. Chat channels and mobile keep the inline composer. The same composer and message card serve Inbox email threads and the Gmail view.
  - **Email avatars**: known photo → Gravatar (`d=404`) → company logo → generated face. The logo is a BIMI mark only when it carries a certificate (`a=`), else Google's site icon when it answers 200 at ≥ 64px; personal mail domains never get one. Cached in `mail_identity_images` (service-role only, RLS on, no grants; `url` NULL = checked, none; rechecked after 30 days), resolved in the background 4 at a time. `list_threads` / `get_thread` return `counterparty_photo_url`.
  - **Mobile**: swipe left = Delete (archive), right = Done (Reopen in Done, Restore in Archived), with a toast Undo that restores the previous status; tap an avatar or long-press to select, and the app bar becomes a selection bar; pull to refresh. Swipe and bulk bar share one row-action table (`runRowAction`). A conversation opens full screen (`MobileFullScreen`, shared with the Gmail view).
  - **Compose deep link**: `/inbox?compose=email&to=…` (`src/pages/Inbox/composeLink.ts`) opens the email composer prefilled and linked to a lead or contact. Every record-page Email button uses it (lead, contact, company, deal, Projects Overview, Finance → Parties, Appointments). `compose_email` accepts `lead_id` (workspace-checked), never creates a contact for a lead, and logs `email_sent` on the lead.
  - **Source switcher** (`?src=`): All · Platform · WhatsApp · Gmail. Platform and WhatsApp narrow `list_threads` by `channels[]`; Gmail swaps the three panes for the Gmail mailbox ([§10b](#10b-gmail)). Folders: Inbox, Unread, Starred, Drafts, Sent, Archived (`folder` = starred | sent | drafts, filtered in SQL through an inner embed); Mine / Unassigned under Assignment. Counts read "N+" while more pages exist.
  - **Drafts** (`inbox_drafts`, own rows only): the composer saves the reply and its Cc/Bcc 0.8s after typing stops, flushes on a thread switch, restores on return on any device; `send_message` deletes it once the message is stored. The composer is cleared on every thread switch — it used to carry one customer's reply into the next thread.
  - **Delete**: the bin on a conversation archives it (restorable for 30 days; `purge_archived_inbox_threads` removes it at 03:50 after that). From Archived, a workspace owner or admin can **Delete forever** (`delete_thread_forever`), which deletes only an already-archived thread, now. It removes our copy only; the customer still has theirs.
  - **Bulk actions**: select rows → Mark read (skips threads you are not on: there is no read state, and joining would assign you), Done / Reopen, add a Label, Archive. One call per thread, four at a time; a partial run is reported as "10 of 12 — 2 failed: <reason>" and the failed rows stay selected.
  - **Formatting**: email replies and new emails take **bold**, *italic*, [links](https://…), lists and quotes, with a preview. `src/utils/emailMarkup.ts` (mirrored to Deno) renders it after escaping everything with the canonical escaper; the HTML part is sent only when formatting is used.
  - **New conversation** has four tabs: Team, Customer, Email (To with CRM suggestions, Cc/Bcc, subject, several attachments) and WhatsApp (opens the thread by number; the first message is a template).
  - Client service: [`inboxApi`](../src/services/inboxApi.ts).
- **Public route** `/i/:token` → [`PublicInboxThreadPage`](../src/pages/PublicInboxThreadPage.tsx). Minimal chrome, one thread, reply box + attachments. Anonymous customers can't use RLS realtime, so it **polls every 15s** via `token_get_thread`. A "Create account to continue" modal routes to signup carrying the token (`/auth?mode=signup&inbox_token=…&redirect=/inbox`); on return the app calls `token_claim` (a fallback in `InboxPage` also claims a token stashed in `localStorage` across the email-confirmation round trip).

---

## 10. Shipped vs pending

**Shipped:** the thread/message/participant/token backbone; directional ACL + shared team inbox; WhatsApp inbound reply-capture with assign-on-reply + 24h-window enforcement; the AI takeover (auto-engage, credit metering, data-grounded thread-scoped tools, human-takeover pause, editable persona); per-workspace `auto_respond` / `allow_account_data` settings **with the UI toggle**; the CRM/finance context rail; the public tokenized thread page + `token_claim` conversion; the marketplace inquiry bridge; Flows-based notifications.

**Pending:** nothing structural from #471. Gmail opens to tenants once Google verification and the CASA assessment for the restricted scopes are done (§10b). Templates outside Meta's 24h window are no longer pending: the composer offers every approved template of the workspace (§5).

---

## 10a. Email channel (#342)

### One address per USER, not per workspace

`user_email_addresses` is 1:1 with `auth.users` (enforced by a UNIQUE column, not convention). Role
mailboxes (`sales@`, `info@`) and per-agent mailboxes are deliberately out — one person, one
address, and any agent can be pointed at it. `workspace_id` on the row decides which tenant the mail
files into, because a user can belong to several and threads, contacts and the credit debit are all
workspace-scoped.

Local parts must be **globally** unique, because every tenant shares one receiving domain. Non-Latin
names go through the platform's existing ELOT 743 / Transliteration Act mapper first —
`Γιάννης Παπαδόπουλος` → `giannis.papadopoulos@`, not `user4821@`.

**No suffixes of any kind.** On a collision the allocator writes nothing and returns
`conflict: 'taken'` with the handle it tried, and the user picks their own. `basilis.kanonidis2@` is
an address its owner has to spell out every time they say it aloud, handed to whichever of two
identical names signed up second; two people sharing a full name on one platform is rare enough to
be worth one question. A random suffix is rejected for the same reason — this is an address you
print on a business card, and what protects it is `setReject()` on unknown recipients, the DKIM gate
and per-sender limits, not obscurity.

A chosen handle goes through `validateChosenLocalPart` before it reaches the column, which refuses
`+` explicitly (it is the thread delimiter — a local part containing one would make every reply
resolve to a *different* mailbox), anything the column CHECK would reject, and the reserved
role names. `postmaster`/`abuse`/`security` belong to whoever runs the domain; `sales`/`support`/
`info` would let one workspace's user appear to speak for the platform.

The address is allocated the first time `get_my_email_address` is read, which the Inbox does on
open — an explicit button cost every new user a step before mail could arrive. It stays idempotent
(`user_id` is UNIQUE), and a taken or invalid handle comes back as a `conflict` the user resolves in
the Inbox settings popover, where the copy button and the "assistant answers email" toggle live.

### Receiving — never bounced on a platform hiccup

The Cloudflare email Worker (`cloudflare/email-worker`) writes the raw message to R2
(`inbound-email-spool`) before any hand-off, tries delivery to `email-webhooks` three times inline,
and otherwise **accepts** the message and leaves it spooled; a `*/2` cron re-delivers until the
platform has it. Cloudflare turns every `setReject()` into a permanent 5xx, so only a wrong domain,
a message over 25 MiB, an unknown recipient or an R2 failure still bounce. `email-webhooks` answers
409 to a delivery whose claim is still `processing`, so a retry never deletes the only copy, and
takes over a crashed run's stale claim. Attachments are parsed as raw bytes (no base64 round trip,
which killed the function on 10–25 MB parts), uploaded directly, and de-duplicated by name +
SHA-256. `health-check` reports `cloudflare.inbound_spool` (waiting = degraded, > 30 min =
unhealthy). The Worker is deployed with local `wrangler`, not CI.

### How a reply finds its thread

Outbound replies go out with `Reply-To: basilis+t.<threadId>@mail.…`. **The recipient address is
what threads a reply**, because it is the one field in the round trip that no intermediary rewrites
— a custom `Message-ID` header is a request an ESP may decline, and then the token we stored matches
nothing. Cloudflare's catch-all accepts any local part, so this needs no extra routing rule, and
`resolveRecipient` matches on the untagged base mailbox.

The full ladder is: **reply tag** → our own `Message-ID` token → a stored `Message-ID` from
`In-Reply-To`/`References` → subject+sender heuristic (fenced to `open` threads within 30 days) →
a new thread. Every step is workspace-checked; a tag is attacker-supplied like anything else.

### Sending

`insertMessageAndNotify` relays an `email` thread through `email-api` with
`emailType: 'agent_reply'`, threading headers, and **`requireWorkspaceSender` deliberately unset** —
an inbox reply is not a business document and must never borrow the finance sending identity. An
assistant-authored message additionally carries `Auto-Submitted: auto-replied` / `Precedence:
auto_reply` so two autoresponders cannot ping-pong; a finance send must **never** carry those, which
[tests/security/inbound-email-isolation.test.ts](../tests/security/inbound-email-isolation.test.ts)
enforces.

The send result is checked and a failure **throws** (502, "stored but NOT delivered"), for the same
reason the WhatsApp relay does: a stored message with a cleared composer and no delivery is
indistinguishable from success from the operator's side.

- **Recipients.** A reply goes to the customer's `Reply-To` when their last email set one, else to
  the sender. Inbound mail stores every `To`/`Cc`/`Reply-To` (`email_to_all`, `email_cc`,
  `email_reply_to`), so **Reply all** copies in everyone on that email except our own mailbox and
  the thread's tagged address. Cc/Bcc are validated before the message is stored (400 on a bad
  address, at most 20) and recorded on the outgoing row.
- **Attachments** are read back from storage and sent as files (25 MB total); a file that cannot be
  read refuses the send rather than delivering the text without it.
- **A first email** (`compose_email`) goes out with its subject as typed, not `Re:`.

---

## 10b. Gmail

A person connects their own Gmail with the platform's one Google OAuth client (`GOOGLE_CLIENT_ID`, shared with Calendar and Search Console through `_shared/google-oauth.ts`). [`gmail-api`](../supabase/functions/gmail-api/index.ts) works it **live** — labels, Gmail search, paging, threads, attachments, label changes and sends all go to the Gmail API, and nothing is mirrored into `inbox_messages`, so deleting in Gmail is never a sync bug.

- **Personal.** `mail_accounts` rows are readable only by their owner, and every action refuses (404) unless the caller owns the account. Workspace membership grants nothing.
- **Tokens.** The refresh token is in Vault; `mail_account_store_refresh_token` / `mail_account_refresh_token` / `mail_account_forget_token` are service-role-only definer functions and `refresh_secret_id` is not selectable. Access tokens are never stored.
- **Consent.** `state` is HMAC-signed and lives 10 minutes; `prompt=consent` forces a refresh token; a grant without `gmail.modify` is refused (`scope_missing`). `invalid_grant` marks the account `needs_reauth` and the Inbox shows a Reconnect banner.
- **Sending** goes through `messages.send`, so it lands in the user's own Sent and threads on their phone. Replies carry `In-Reply-To` / `References` from the message answered (which must belong to the same thread) and default to its Reply-To. MIME is built by `_shared/mail-mime.ts` (pure, unit-tested), which strips CR/LF from every header and decodes legacy Greek charsets on the way in.
- **Google setup (once, in the Google Cloud console of the existing client):** enable the Gmail API; add `https://<project>.supabase.co/functions/v1/gmail-api` as an authorised redirect URI; add the `gmail.modify` and `gmail.send` scopes to the consent screen. While the app is in Testing, only listed test users can connect; opening it to tenants needs Google verification and a CASA assessment for those restricted scopes.

- **Our facts on a Gmail thread** live in `mail_thread_index`, never in Gmail: the CRM contact (matched by sender email, linked in one click, or "Add to CRM", which reuses a contact with that email before creating one), the assignee, and a snooze. Snooze (**Boomerang** in the UI) removes the INBOX label and records the time; `mail-scheduler` puts it back (INBOX + UNREAD) when due and stamps `woken_at`. Gmail itself still sorts the thread by its last message, so `threads` merges woken threads into the first Inbox page at `max(last message, woken_at)` for 7 days — the thread comes back on top, as Gmail's own snooze shows it.
- **Automatic outreach** (`outreach_schedule`): a chain of up to 5 replies queued in `mail_scheduled_sends` with `if_no_reply`, the `gmail_thread_id` and one `sequence_id`, addressed to the other side of the thread's latest message. At send time `mail-scheduler` reads the thread and CANCELS the step and every later one if they wrote after it was set — our own sends carry Gmail's SENT label (any alias), and an out-of-office does not count. It re-checks sent steps for 30 days to stamp `replied_at`. A Gmail "remind if no reply" that fires also brings the thread back on top. `best_time` reads when that sender usually writes from their last 30 messages. Inbox → Follow up lists Boomerang / Outreach / Reminders.
- **Shared mailboxes.** The owner marks a mailbox shared and picks active members of its workspace (`mail_account_members`). Members get it in their switcher, assign threads and filter All / Mine / Unassigned; settings and disconnect stay owner-only. Every RLS policy on the three mail tables goes through `mail_account_visible()`, so the policies cannot recurse into each other.
- **Scheduled send** (Gmail replies, new Gmail emails, Inbox messages): `mail_scheduled_sends`, delivered by the `mail-scheduler` cron (every minute), which CLAIMS each row (`pending → sending`) before acting. Gmail sends replay the validated payload through `_shared/gmail-client.ts`; Inbox sends go through inbox-api `internal_scheduled_send`, which re-runs `send_message` as the person who scheduled it (access checked again, the row id as idempotency token). A row stuck in `sending` for 15 minutes is failed with "it may have gone", never resent. The owner can only cancel a pending row; the payload is not client-readable. Probe: `mail.scheduler_overdue` (critical).
- **Rules are Flows.** For SHARED mailboxes only, `mail-scheduler` reads Gmail history and emits `mail.received` (sender, subject, snippet, thread, mailbox, CRM contact when known, the mailbox `workspace_id`). Personal mailboxes never emit `mail.received`: a workspace flow must not read one person's private mail. Their owner's own email rules (§10c) are the one thing that reads them. The tenant action `gmail_modify` ("Label / Archive Email") adds or removes labels by name (creating missing ones), archives, marks read or stars; flow-engine and gmail-api `internal_modify` both refuse anything but an active shared mailbox of the flow's own workspace. Default flow: the owner's bell rings when a known CRM contact writes; strangers stay quiet.
- **JARVIS on a thread**: Summarise, and Draft with AI (optional steer). One agent-chat turn as the `customer` audience (the mail is fenced as data, three safe tools), billed to the asker through agent-chat's metering (402 up front when they cannot pay). Instructions are the prompt rows `gmail_thread_summary` / `gmail_reply_draft`. The call is `_shared/agent-chat-once.ts`, which the Inbox draft path uses too.
- **Labels and tasks** on an open thread: toggle the user's own Gmail labels; turn the email into a project task (project, title from the subject, details with the sender, snippet and a link back to the Gmail thread).

- **Reminders** on a Gmail thread (`mail_thread_index.remind_*`): a dated reminder with a note, or "if no reply in 3 days / a week". `mail-scheduler` claims a due row on its `remind_at`; an if-no-reply reminder clears silently when the last message in the thread is theirs, and otherwise rings through the existing `inbox.follow_up_due` flow. A Reminders view lists the pending ones. Probe: `mail.scheduler_overdue` covers reminders too.
- **Copilot** (Gmail and Inbox): summary, action items, Q&A, draft, and Rewrite / Shorten / Formal on the composer text. Every mode is one fenced `customer`-audience turn with its instructions in a `mail_assist_<mode>` prompt row.

### Open tracking (opt-in, per send)

"Track opens" on any email composer (Gmail compose and reply, Inbox compose and email replies, scheduled sends included; the choice is remembered per browser) adds a 1×1 pixel served by the public [`mail-track`](../supabase/functions/mail-track/index.ts) function. `mail_open_tracking` holds one row per tracked send, and its id is the pixel token, an unguessable UUID. The row is written **before** the send. If that write fails, the mail goes out untracked rather than with a pixel that points nowhere. `mail-track` answers the same GIF for every request and counts only through the service-role `mail_track_open` RPC, which ignores hits in the first 5 seconds. **Our own views never fire our own pixel**: `gmail-api` strips it from the HTML it returns, and Inbox cards render the stored body, not the sent HTML. Receipts ("Opened 3× · last …" or "No open recorded yet") show on our own messages, to members only; a customer projection never carries `message_opens`. The count is approximate and the UI says so. Apple Mail privacy prefetch and Gmail's image proxy can register an open nobody made, image blocking hides a real one, and the sender viewing their copy in Gmail's own web client counts.

Deliberately not built: permanent delete (`gmail.modify` can trash but not purge; purging needs the full `https://mail.google.com/` scope, a heavier verification for little gain), Outlook (no customer has asked; the mail tables carry a `provider` column so it can be added beside Gmail), and Pub/Sub push (polling shared mailboxes every minute is enough, and needs no Google Cloud topic). `gmail-api` is `userJwt`, so it is outside the agent's generic API reach by construction; the agent reaches it only through the mail toolkit below.

**Operator only.** `gmail-api` refuses every user action (403) unless `isPlatformOperator(caller)`. The OAuth callback is exempt: it carries the signed state minted by an operator's `connect`.

**Delete is verified.** `modify` with `trash` (or `untrash`) reads the thread back and reports success only when Gmail shows every message in (or out of) the Bin. Otherwise it returns 502 naming how many messages are off. A verified delete also removes our own copies: the `mail_thread_index` row and its open-tracking rows. Every attempt writes a `mail_delete_log` row (who, mailbox, thread, level, `verified`, detail, `via` app or agent), readable by the person who did it and by platform admins.

### The agent's mail toolkit (`_shared/tools/mail-tools.ts`)

One surface over both mailboxes, so the internal Inbox and Gmail behave the same for the agent. A thread is a `ref`: `inbox:<thread>` or `gmail:<account>:<thread>`. An attachment is an `attachment_ref` that `mail_read` returns. Gmail paths are refused unless agent-chat bound the toolkit with `isOperator` from `isPlatformOperator` (server-side, never from the request), and `gmail-api` refuses again on its own.

| Tool | Does | Asks to Approve |
|---|---|---|
| `mail_search` | Threads across the Inbox and (operator) every connected Gmail account | — |
| `mail_read` | Messages and attachment refs; bodies wrapped as untrusted data | — |
| `mail_attachment` | `read` transcribes a PDF or image (`mail_attachment_read` prompt, per-document `mail-attachment-read` price, debited before the call, refunded on failure); `bill_fields` runs `scan-receipt` | — |
| `mail_book_bill` | Scan, then `recordExpense` (the same writer as `record_expense`), then attach the file to the bill | yes |
| `mail_reply` | Gmail send in the thread, or Inbox `send_message` on its channel | yes |
| `mail_update` | archive / read / star / label / done / reopen / delete / restore; an Inbox "delete" archives | Gmail delete/restore |
| `mail_sender_to_crm` | Gmail `create_contact` or Inbox `create_contact_from_thread` (reuses a contact by email/phone) | — |
| `mail_rules` | List, create from a sentence, pause, resume and remove email rules; list, approve or dismiss the emails waiting (§10c) | every change |
| `mail_templates` | List, save, change and remove message templates (§10e) | every change |

They chain into tools elsewhere: `pay_bill_via_revolut` (Expenses) prepares a Revolut **draft** for a bill. It is never a direct send; the money moves when someone approves it in Revolut, and the idempotency key derived from bill + amount makes a second approval replay rather than pay twice. `convert_quote_to_order` (Quotes) marks a quote accepted as the user, so `tg_quote_accepted_create_order` creates the order and pre-invoice exactly as Sales does. JARVIS's prompt row carries the chaining playbook (email → bill → payment, email → quote → order). Guarded by [tests/unit/agentMailToolkit.test.ts](../tests/unit/agentMailToolkit.test.ts).

---

## 10c. Documents in the conversation, and email rules

### The card

An attached PDF or photo is read once by `inbox-attachment-intelligence.ts`: kind, issuer and its country, who it is billed to, number, dates, net, VAT, total, lines, whether it is paid, bank details. Quotes, invoices, receipts, credit notes, orders, delivery notes and statements show as a `DocumentCard` above the message. An email with no such document, whose own text describes a parcel, a trip or a purchase, shows a `MailCardView` in place of the text, with **Show original email** under it (`_shared/mail-card.ts`; the model is asked only when `mayHoldMailCard` finds a cue).

- The Inbox reads as mail arrives and keeps the result on the message (`attachments[].document`, `metadata.mail_card`). Gmail is never mirrored, so its reads are kept in `mail_message_reads`, keyed by account and message. A Gmail email up to 30 days old is read when it is opened; an older one has a **Show the details** button.
- **What can be done with it** is one hook, `useDocumentActions`, behind the card and every file's menu: create a purchase or sales order with the lines filled in, create a quote, add as expense, pay, file in Supplier Documents, download. Finance actions need `finance.operate`.
- Before an expense form opens, `mail_document_context` looks for the same document in the books. An existing bill is opened instead, and a document already received through myDATA is booked from there, so one invoice is never two costs. If the lookup fails, nothing opens.
- Net and VAT are prefilled only when the document states the split. A total alone is named in the description, never entered as net.
- **Pay** opens Record Payment on *send*. It pays from whichever connected account has a payout provider (Revolut or Viva); an unbooked invoice is booked first.

### Email rules

A rule is an automation with the trigger `mail.arrived`, made from one sentence in **Inbox → Settings → Email Rules**, in the Automations builder, or by the agent. `inbox-api` `draft_mail_rule` turns the sentence into conditions and steps, the person checks them, and `save_mail_rule` stores the flow.

- **Where it shows**: the trigger decides. Every `mail.arrived` automation is listed in Inbox Settings and carries the tag **Inbox Rule** in Automations (`flowTag` in `paletteItems.ts`), however it was made. The tag is derived, never typed.
- **One editor**: `MailRuleFields` edits mailboxes and conditions in both screens, and `flowInWords` writes the When / Mailboxes / Then lines. The builder refuses to save an Email Arrived trigger with no condition, because it would run on every email.
- **Mailbox ownership** is checked by the `flows_mail_rule_guard` trigger on every save path, which also sets `private_to` when a personal mailbox is picked.
- **Mailboxes**: one rule works on any of the platform Inbox and the connected mailboxes; a new one starts with all of them ticked. **Open the workflow** shows the same rule in Automations.
- **Conditions**: address delivered to, sender, document kind, company it is billed to, issuer's country (inside or outside a list), words, has an attachment. `src/modules/messaging/mailRules.ts` is the one matcher, mirrored to Deno.
- **Steps**: send a copy to up to 10 addresses separated by commas (one email, so recipients see each other), add a label, file the supplier document, notify.
- **Billed to** takes company names or VAT numbers. Names are compared without accents, dots or legal form (EE, SP, LTD), in Greek or Latin letters; a one-letter difference, or a document that names nobody, waits for a person. In an email with documents for several companies, the files billed to another company are left out of the copy and not filed.
- A country nobody states, or a document read with low confidence, is **unsure**: the email waits for a person rather than being sent or skipped.
- **Ask me first**, and every unsure match, leaves a `mail_rule_matches` row at `awaiting`. Nothing runs and nothing is charged until someone with `workspace.manage` approves it (`flow-engine` `decide-match`, which claims the row). One row exists per rule and message, so an email is never acted on twice.
- An address the person did not write and the workspace does not hold is dropped from the draft; the form asks for it.
- A copy carries `X-MaterialsHub-Rule` and is never matched again. Mail from a rule's own recipient is skipped too.
- **Private Gmail**: a rule on a personal mailbox has `flows.private_to` set to its owner. Nobody else can see, change or approve it, and its steps refuse any other mailbox. `mail-scheduler` reads a personal mailbox only while its owner has an active rule on it.
- Each email a rule acts on is one automation run (20 credits). Rules apply to mail that arrives after they are made; old mail is never touched.

Guarded by [tests/unit/mailRules.test.ts](../tests/unit/mailRules.test.ts).

## 10d. Viber

Viber has no API for a personal account, so the operator's Android phone forwards its Viber **notifications** to [`viber-ingest`](../supabase/functions/viber-ingest/index.ts) (MacroDroid: Notification Received → HTTP Request). Inbox → Viber → Phone mints the key and shows the full setup guide (Viber preview setting, MacroDroid permissions, both triggers, the HTTP Request fields, testing, troubleshooting); **Copy guide** copies it as text, with the key once one exists. The guide is declared once in [`viberSetupGuide.ts`](../src/pages/Inbox/viber/viberSetupGuide.ts).

- **Private and apart.** `viber_devices` / `viber_chats` / `viber_messages` are their own tables, readable only by the owner while they are a platform operator. Nothing is written to `inbox_threads`, so AI replies, order intake, flows and follow-ups never see a Viber message, and no CRM contact is created.
- **Read only.** Incoming text only: no history, media, muted chats or own replies. The chat is the notification title, stored as it arrives.
- **Device key.** Stored as SHA-256, shown once; disconnecting deletes the row and refuses the key at once.
- **Going quiet is visible.** The macro also posts an empty hourly check-in; three missed ones show a warning.
- **Hiding a chat** drops its new messages on arrival. Deleting a chat erases our copy only.
- **Agent.** `mail_search` (source `viber`) and `mail_read` (`viber:<chat>`) read it for the operator. The tools that write refuse the ref.

Guarded by [tests/unit/viberInbox.test.ts](../tests/unit/viberInbox.test.ts).

## 10e. Message templates

A template is a ready-made text in `inbox_snippets`, private to its workspace: seen by the person who made it, or by the whole team when shared, and changed only by that person. It is **not** a knowledge base document, so no public Knowledge Base setting can ever show one.

- **Insert**: the **Templates** button (`TemplatePicker`, the one picker) is on every message box: Inbox replies on every channel, new email, Gmail, follow-ups and the first message of a conversation. `{first_name}`, `{name}` and `{email}` are filled in for the recipient. WhatsApp still refuses free text when its 24-hour window is closed; only a Meta-approved template can go out then.
- **Add**: from that button (new, or save the message being written), Knowledge Base → Templates, the agent (`mail_templates`), Quick Fill, or the Mac app.
- **Quick Fill** (Profile → Keys → Quick Fill, open to every member) fills a field on any website from the knowledge base and templates. It is a bookmark, not an extension: the bookmark holds the filling code ([quickFill.bookmarklet.js](../src/pages/QuickFill/quickFill.bookmarklet.js)), opens `/quick-fill?window=1`, and the two talk by `postMessage`, each checking the other's origin. The window is always the live version; a change to the filling code reaches a person only when they add the bookmark again. A site that cuts the link between windows, or a form from a third site inside the page, gets the text copied instead.
- **Mac app** ([creativeghq/hub-widget](https://github.com/creativeghq/hub-widget)): the **Quick Fill** tab of the top bar does the same in every app. It calls [`quick-fill`](../supabase/functions/quick-fill/index.ts) with a `kai_` key; everything runs as the caller. The text is split into fillable parts by `src/utils/quickFillText.ts`, mirrored to Deno.
- Search is `kb_quick_search`, one best passage per document, which leaves admin-only categories out for anyone without `workspace.manage`.

Guarded by [tests/unit/messageTemplates.test.ts](../tests/unit/messageTemplates.test.ts).

---

## 11. Order intake (#342)

An order that arrives as a **conversation** — over email or WhatsApp — becomes a real sales order
without anyone re-typing it.

### The proposal is not an order

Extraction writes a proposal to **`inbox_threads.metadata.order_intake`**, and **nothing exists in
`orders` until a member approves it**. That placement was measured, not assumed: `orders` is read by
71 SQL functions, 7 triggers and 11 TS files, ~30 of them set-scanning. A `status='proposed'` row
would need ~30 query edits and still leave four things a filter cannot fix — `tg_order_number` is
BEFORE INSERT so every AI proposal burns a customer-visible `ORD-YYYY-NNNN`,
`_notify_upstream_order_created` is AFTER INSERT, `dic_heal__finance_order_total_mismatch` would
rewrite the model's numbers on the nightly sweep, and `order_items` write RLS is owner/admin, which
makes "sales may approve" *harder*. One nullable `orders.source_thread_id` is the only schema change
to the orders model.

There is **one intake per thread**, by construction — it is a single jsonb key, so a follow-up
("and one box of the grey") amends the proposal under review instead of racing a second one. It
stores no money total; `_recompute_order_totals_core` is the authoritative number.

### The pipeline

`maybeRunOrderIntake` runs immediately **before** `maybeRunAgentReply` at all three places an
inbound customer message lands (`send_message`, `token_send_message`, `internal_agent_reply`), so
both channels are served from one chokepoint and neither webhook needed a change. Gated on
`workspaces.settings.order_intake.enabled` — **opt-in**, unlike the agent's opt-out, because
extraction spends credits on every inbound message.

[`_shared/order-intake/`](../supabase/functions/_shared/order-intake/): a Haiku classifier (free,
most mail is not an order) → schema-enforced extraction with the conversation fenced as DATA
(invariant 9) → catalog matching (MIVAA multi_vector → `ilike` fallback → **visual**, for "2 boxes
of this" plus a photo) → pricing via `get_product_price_for_workspace` and nothing else. The model
reads quantities and descriptions; it never supplies a price or a product id. Credits are debited
before the extraction call and refunded when it yields nothing.

`p_quantity` is deliberately **not** passed to the price resolver, so an intake line prices
identically to the same line typed into a quote. Passing it would make order intake the platform's
first caller to fire quantity breaks — an untested pricing path, on a money quantity.

### Approval

`create_order_from_thread_intake(thread_id)` — SECURITY DEFINER, callable by
**owner / admin / sales / sales_manager**. It is the one path that lets a `sales` member write to
`orders` (which `is_workspace_finance_manager` otherwise limits to owner/admin), and it is safe
because the privilege has **no reachable parameter**: `order_type` and `status` are literals, so it
can only ever produce a **draft sales order** ("Pre-order"). Stored jsonb is untrusted input, so
every column is written explicitly and every `product_id` is re-validated against the workspace
(a foreign one degrades to an ad-hoc line). Idempotent via `order_intake.order_id`.

> **Why the totals split.** SECURITY DEFINER changes the ROLE, not the JWT, so `auth.uid()` inside
> it is still the caller — and the public `recompute_order_totals` self-guards on
> `is_workspace_finance_manager`. Approval therefore raised `order not found` for exactly the sales
> roles it exists to empower, while working fine for an owner. The fix was **not** to recompute the
> money locally (that is a second derivation of a money quantity); the arithmetic moved into
> `_recompute_order_totals_core`, REVOKEd from clients, and the permission check stayed at the
> public entry point — the same shape `_deliver_order_line_core` already uses for the stock ledger.

### Telling the customer

`approve_intake` resolves a confirmation channel explicitly and **reports which one ran**: freeform
WhatsApp inside the 24h window → the approved `order_confirmation` template outside it → the email
thread → none. Both Zernio helpers resolve `{success:false}` rather than throwing, so the result is
checked; reporting "sent" for a message that never left is precisely the failure this path exists
to prevent. **Approval never rolls back because a message failed** — the order is the commitment,
the notification is best-effort and visible. The outcome is stored on the intake, and
`ops.silent_zero` probes for orders approved from the Inbox where nothing was ever confirmed.

### Surface

The details rail gains an **Order** panel above Customer value: proposed lines, needs-review
markers, a customer picker, **Edit lines**, Approve / Dismiss. Approve is **hidden** for roles the
RPC would refuse. It is deliberately small — not a second order editor; per-line supplier,
warehouse, customs and dispatch stay on the real order, which it links to once one exists. The
conversation list gains an **Order** badge and an order filter, so a proposal is visible without
opening the thread.

**Edit lines** is what makes the panel usable on a reading that is *mostly* right. Without it a
reviewer could only accept all of the model's lines or dismiss all of them, so one wrong line cost
four right ones — and `update_intake_items` / `search_intake_products` existed, complete and
routed, with nothing calling them. Each line takes a quantity, a catalog repoint (the same MIVAA →
ilike ladder the extractor ran, so the reviewer picks from the catalog the reading came from), an
optional price, and removal; a line the extractor missed can be added.

Two rules the editor obeys, both of which are invisible when broken:

- **A price the member did not type is never sent back.** Supplying `unit_price` is exactly what
  stamps `unit_price_source='manual'`, and a manual line stops re-pricing when the customer is
  assigned — the one thing assigning a customer is for. So the payload carries a price only for a
  field that was actually touched, and repointing a line clears it, because the point of repointing
  is to get *that* product's price for *this* customer.
- **`line_no` is the server's handle on the previous reading**, not a display position. An existing
  line keeps its original number through reordering and deletion; the server renumbers on save. A
  member-added line sends none, so it inherits nothing from a neighbour.

Reachability is guarded: [tests/unit/inboxApiReachability.test.ts](../tests/unit/inboxApiReachability.test.ts)
fails the build for any `inbox-api` action with no caller in `src/`.

---

## 12. Suggesting a product or a service from a conversation

A member types `/product` or `/service` in the composer (or presses the cart button next to the
paperclip). A picker searches the thread's workspace catalog by name or SKU — products, or
`products(item_type='service')` for services — and each pick becomes a **card** on the outgoing
message. Several cards go in one message, up to `INBOX_CARD_MAX` (10).

### The client sends ids; the card is resolved for the customer

`send_message` accepts `cards: [{ kind, product_id }]` from members only. `resolveInboxCards` in
`inbox-api` derives everything else for **this thread's customer**:

- the product must belong to the thread's workspace (a foreign id is not a card);
- the **price** comes from `get_product_price_for_workspace` through `resolveLinePrice` — the same
  resolver a quote line and an intake line use, for the contact and company on the thread — shown
  **gross** to a consumer and **net** to a VAT-registered buyer (the `derive_invoice_document_type`
  split). A member cannot type a price into a card; the list price in the picker is orientation;
- the **link** is the storefront (`/store/:slug?product=<id>`) when the product is
  `storefront_published`, the seller's public profile (`/u/:id`) for a listed service, and nothing
  otherwise — never an app route the customer cannot open.

The resolved cards are stored on the message (`inbox_messages.metadata.cards`) and rendered by
`InboxCatalogCards` in the member's transcript and on the customer's `/i/:token` page.

The card's `price_line` ("€54.50 / m² incl. VAT") is derived once at resolve time; every rendering
prints it. VAT is the product's own `mydata_vat_category` rate when set, the workspace default
otherwise — the rate the invoice will apply. **Who the customer is** comes from ONE derivation,
`_shared/inbox-customer-party.ts` (`threadCustomerParty`): the thread's customer contact, the
company the platform links them to, and `isBusiness` following the SQL predicate
`invoice_buyer_is_business`. The rail, the card resolver and agent-chat's account scope all read it.

### One shape, three renderings (`_shared/inbox-cards.ts`)

| Channel | What goes out |
|---|---|
| WhatsApp | Meta's interactive **`cta_url`** message, **one per card**: image header (or a text header when there is no image), body = the member's words + name + price, footer = SKU/unit, one link button. The words ride in the first card when they fit Meta's body cap and go out first as their own message when they do not — they are never cut. No public link → image with caption; no image either → plain text. All are session messages, gated by the same 24h-window check as any reply. Meta's media carousel is deliberately not used: Zernio accepts it, but whether Meta delivers it as a session message could not be verified, and its failure would arrive asynchronously. |
| Email | The member's words, then an HTML **table** (thumbnail · name · description · SKU · price · button), every field through the canonical `escapeHtml`, `href`/`src` through the `safeUrl` allowlist, plus a text alternative listing the same cards. |
| Social DM / comment | The cards as text lines under the message, fitted to the 1,000-character DM cap: the words are never cut, cards that do not fit are counted ("…and 3 more"). |

**Several WhatsApp sends for one stored message** (anti-regression rule 4): `relayWhatsAppLegs`
records each leg as it completes (`metadata.relay_legs`, `wamids`; `wamid` stays the first id),
stops at the first failure, and the error names WHICH part did not go. The composer mints a
`client_token` once per send and keeps it across a failure; a retry with the same token finds the
stored message and **resumes the missing legs** — nothing already delivered is sent twice. A
delivery receipt or an outbound echo for any leg matches the row (`apply_inbox_delivery_receipt`
and the webhook's `findInboxMessageByProviderId` both read `wamids`).

Guarded by [tests/unit/inboxCatalogCards.test.ts](../tests/unit/inboxCatalogCards.test.ts).

### Order status, on the rail and for the assistant

`get_thread_context` returns the customer's recent **sales orders** (number, status, ledger-derived
payment status and outstanding from `get_order_settlements`), shown as an *Orders* section on the
Customer profile rail with a link to the order. The customer-audience assistant has a fourth
account tool, `list_orders`. Both read `_shared/customer-orders.ts` — one query, contact OR
company — so the assistant cannot deny an order the rail beside it shows.

### Steering "Draft with AI", and asking JARVIS about a conversation

*Draft with AI* opens a small popover: an optional instruction ("offer the oak decking, say it
ships Monday") goes to agent-chat as `operator_instruction`, appended **after** the customer-data
fence and labelled as the operator's words; the fence neutralises its own markers inside customer
text so the block cannot be forged from the other side. The *Ask JARVIS* button in the thread
header opens the Agent Hub with a prompt naming the thread by id (never its subject — on an email
thread that is the customer's text); `manage_inbox action:"read"` calls `get_thread` with
`peek: true` — no read stamp, no read receipt to the customer, the newest 40 messages — and returns
the same transcript the assistant's own replies are built from, wrapped as untrusted data together
with the subject, plus the orders/quotes/invoices context the rail shows.
