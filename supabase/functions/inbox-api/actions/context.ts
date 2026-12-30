import { jsonResponse as json } from '../../_shared/http.ts';
import { extractLinkPreview } from '../../_shared/link-preview.ts';
import { messageUrls } from '../../_shared/messageLinks.generated.ts';
import { fetchTextGuarded, SSRFError } from '../../_shared/fetch-image.ts';
import { HttpError } from '../../_shared/api-logger.ts';
import { sha256hex } from '../../_shared/hash.ts';
import { userHasWorkspaceCapability } from '../../_shared/auth.ts';
import { draftMailRule } from '../../_shared/mail-rule-builder.ts';
import { threadCustomerParty, partyFilter } from '../../_shared/inbox-customer-party.ts';
import { listCustomerSalesOrders } from '../../_shared/customer-orders.ts';
import { INBOX_CONVERSATION_INTENTS } from '../../_shared/inboxConversationIntents.generated.ts';
import { INBOX_DOCUMENT_KINDS } from '../../_shared/inboxDocumentKinds.generated.ts';
import { attachmentKindVerdict, conversationIntentVerdict, type ClassifierVerdict } from '../../_shared/classifier-outcomes.ts';
import { enrichInboundAttachments } from '../../_shared/inbox-attachment-intelligence.ts';
import { readMailCard } from '../../_shared/mail-card.ts';
import type { MailCard } from '../../_shared/mailCards.generated.ts';
import { reserveCredits, refundCredits, settleCredits } from '../../_shared/credit-reserve.ts';
import { resolveTokenPrice, usageCostUsd, type UsageLike } from '../../_shared/ai-logger.ts';
import { resolveThreadAccess, assertThreadVisible, getThreadOrThrow } from '../lib/access.ts';
import { recentConversations } from '../lib/threads.ts';
import { ATTACHMENT_READ_LIMIT } from '../lib/attachments.ts';
import type { InboxCall } from './call.ts';
import { SENTIMENT_MODEL, readConversationSentiment } from '../lib/sentiment.ts';

export async function contextActions({ db, userId, action, payload, operator }: InboxCall): Promise<Response | null> {
  switch (action) {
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

      let row: ClassifierVerdict | null;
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
        row = att ? attachmentKindVerdict(String(thread.workspace_id), messageId, index, att, (att.document ?? {}) as Record<string, unknown>) : null;
        if (!row) throw new HttpError(409, 'There is no reading of this attachment to confirm or correct');
      } else if (classifier === 'inbox_conversation_intent') {
        if (!(INBOX_CONVERSATION_INTENTS as readonly string[]).includes(human)) throw new HttpError(400, 'Unknown intent');
        const s = ((thread.metadata ?? {}) as Record<string, unknown>).sentiment as Record<string, unknown> | undefined;
        row = conversationIntentVerdict(String(thread.workspace_id), threadId, thread.thread_type, SENTIMENT_MODEL, s);
        if (!row) throw new HttpError(409, 'This conversation has no intent reading to confirm or correct');
      } else {
        throw new HttpError(400, 'Unknown classifier');
      }
      const { error: outErr } = await db.from('classifier_outcomes').upsert({
        ...row, human_verdict: human,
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

    default:
      return null;
  }
}
