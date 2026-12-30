import { jsonResponse as json } from '../../_shared/http.ts';
import { HttpError } from '../../_shared/api-logger.ts';
import { runInBackground } from '../../_shared/background.ts';
import { mailIdentityImages } from '../../_shared/mail-identity.ts';
import { markConversationRead } from '../../_shared/zernio.ts';
import { resolveSecret } from '../../_shared/secrets.ts';
import { escapeLike } from '../../_shared/searchFold.ts';
import { DEFAULT_INBOUND_DOMAIN, type Json } from '../lib/config.ts';
import {
  counterpartyEmail, ACTIVE_MEMBER, BUSINESS_ROLES, counterpartyParticipantId, counterpartyAvatarSlot,
  resolveThreadAccess, assertThreadVisible, whatsappWindow, getThreadOrThrow,
} from '../lib/access.ts';
import { CUSTOMER_HIDDEN_MESSAGE_TYPES, buildTranscript } from '../lib/agentReplies.ts';
import { signAttachmentsForCustomer } from '../lib/attachments.ts';
import { INBOX_CHANNELS, parseMessageCursor, parseThreadCursor, pgrstQuote, pendingOutreachByThread } from '../lib/threads.ts';
import { messageOpens } from '../lib/delivery.ts';
import type { InboxCall } from './call.ts';

export async function readingActions({ db, userId, action, payload, operator }: InboxCall): Promise<Response | null> {
  switch (action) {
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

    default:
      return null;
  }
}
