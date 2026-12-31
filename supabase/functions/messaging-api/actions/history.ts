// deno-lint-ignore-file no-explicit-any
/** Bringing history and lost media in from Zernio. */
import { countOf } from '../../_shared/countOf.generated.ts';
import { jsonResponse } from '../../_shared/http.ts';
import { materialiseInlineAttachments } from '../../_shared/inbox-media.ts';
import { HttpError } from '../../_shared/api-logger.ts';
import { signZernioBody, zernioApi } from '../../_shared/zernio.ts';
import type { Action } from '../lib/context.ts';

type Conversation = Record<string, any>;

const MEDIA_KEYS = [
  'attachments', 'media', 'files', 'documents', 'attachment', 'file', 'document', 'image', 'video', 'audio',
  'mediaUrl', 'fileUrl', 'attachmentUrl', 'mediaType', 'mimeType', 'fileName', 'caption',
];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

export const repairAttachments: Action = async ({ supabaseClient, requestBody, requireWorkspace, requireMessaging }) => {
  const { workspaceId, threadId, messageId } = requestBody;
  const wsId = await requireWorkspace(workspaceId);
  await requireMessaging(wsId);

  let q = supabaseClient
    .from('inbox_messages')
    .select('id, thread_id, attachments, inbox_threads!inbox_messages_thread_id_fkey!inner(workspace_id, channel)')
    .eq('inbox_threads.workspace_id', wsId)
    .not('attachments', 'eq', '[]')
    .limit(200);
  if (messageId) q = q.eq('id', String(messageId));
  else if (threadId) q = q.eq('thread_id', String(threadId));

  const { data: rows, error: readErr } = await q;
  if (readErr) throw new HttpError(500, `Could not read messages: ${readErr.message}`);

  let repaired = 0;
  let stillBroken = 0;
  let tooLarge = 0;
  const errors: string[] = [];

  for (const row of (rows ?? []) as Array<{ id: string; thread_id: string; attachments: Array<Record<string, unknown>> }>) {
    const atts = Array.isArray(row.attachments) ? row.attachments : [];
    if (!atts.some((a) => !a.storage_object_path && typeof a.url === 'string' && a.url)) continue;

    try {
      // The whole list goes through, so a file that still fails keeps its place on the message.
      const next = await materialiseInlineAttachments(supabaseClient, row.thread_id, atts);
      const stored = (list: Array<Record<string, unknown>>) => list.filter((a) => a.storage_object_path).length;
      const recovered = stored(next) - stored(atts);
      const oversized = next.filter((a) => a.too_large).length;
      tooLarge += oversized;
      if (stored(next) < next.length) stillBroken++;
      if (!recovered && !oversized) continue;

      const { error: upErr } = await supabaseClient
        .from('inbox_messages').update({ attachments: next }).eq('id', row.id);
      if (upErr) { errors.push(`${row.id}: ${upErr.message}`); continue; }
      repaired += recovered;
    } catch (err) {
      errors.push(`${row.id}: ${String(err)}`);
    }
  }

  return jsonResponse({
    success: true,
    scanned: (rows ?? []).length,
    repaired,
    still_broken: stillBroken,
    message: repaired === 0 && stillBroken === 0
      ? 'Nothing needed repairing — every attachment is already stored.'
      : tooLarge > 0
        ? `${repaired} recovered. ${countOf(tooLarge, 'file')} over 50 MB cannot be stored here: open it on the phone or ask for a link.`
      : stillBroken > 0
        ? `${repaired} recovered; ${stillBroken} could not be fetched (the media may have expired on WhatsApp).`
        : `${countOf(repaired, 'attachment')} recovered.`,
    errors: errors.slice(0, 10),
  });
};

/** The listing keeps going until a short page comes back, capped so a large account cannot run the function out of time. */
async function listConversations(accountId: string, cap: number): Promise<Conversation[]> {
  const pageSize = 50;
  const found: Conversation[] = [];
  for (let page = 1; page <= 20 && found.length < cap; page++) {
    const qs = new URLSearchParams({ accountId, limit: String(Math.min(pageSize, cap - found.length)), page: String(page) });
    const data = await zernioApi('GET', `/inbox/conversations?${qs.toString()}`);
    const batch = (data.data ?? data.conversations ?? []) as Conversation[];
    found.push(...batch);
    if (batch.length < pageSize) break;
  }
  return found;
}

/**
 * One old message as the webhook would have delivered it, so there is a single importer. `backfill`
 * is what stops history being answered: without it on 2026-08-24, 22 AI replies went into 8 real chats.
 */
function replayPayload(accountId: string, conv: Conversation, m: Record<string, any>): string {
  const mediaPassthrough: Record<string, unknown> = {};
  for (const k of MEDIA_KEYS) if (m[k] !== undefined) mediaPassthrough[k] = m[k];
  return JSON.stringify({
    event: 'message.received',
    backfill: true,
    account: { accountId, platform: conv.platform },
    message: {
      id: m.id,
      platformMessageId: m.platformMessageId ?? m.id,
      platform: conv.platform,
      direction: m.direction ?? 'incoming',
      text: m.text ?? m.message ?? null,
      ...mediaPassthrough,
      conversationId: conv.id,
      sentAt: m.sentAt ?? m.createdTime ?? null,
      sender: {
        phoneNumber: conv.platform === 'whatsapp' ? (conv.participantPhone ?? conv.participantId ?? conv.contactId) : undefined,
        id: conv.participantId,
        name: conv.participantName,
        username: conv.accountUsername ?? conv.participantName,
      },
    },
  });
}

/** Through the real signature check: a second door "only for replay" is the one that ends up reachable. */
async function replay(payload: string): Promise<Response> {
  return fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/zernio-webhook-handler`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Zernio-Signature': await signZernioBody(payload) },
    body: payload,
  });
}

/** Supabase caps nested function calls per trace and says how long to wait. Waited out once, then the error stands. */
async function replayWithinBudget(payload: string): Promise<Response> {
  try {
    return await replay(payload);
  } catch (err) {
    const retryMs = Number((err as { retryAfterMs?: number })?.retryAfterMs ?? messageOf(err).match(/Retry after (\d+)ms/)?.[1] ?? 0);
    if (!(retryMs > 0 && retryMs <= 45_000)) throw err;
    await sleep(retryMs + 250);
    return replay(payload);
  }
}

/** Pull past conversations into the inbox. Safe to run again: a message already filed is dropped by the importer. */
export const backfillInbox: Action = async ({ supabaseClient, requestBody, requireWorkspace, requireMessaging, requireWorkspaceManager }) => {
  const { workspaceId, limit, phone: onlyPhone, conversationId: onlyConversationId } = requestBody;
  // Digits only: Zernio hands back `306948408542`, a person types `+30 694 840 8542`.
  const wantDigits = String(onlyPhone ?? '').replace(/\D/g, '');
  const wantConversation = String(onlyConversationId ?? '').trim();
  const targeted = !!(wantDigits || wantConversation);
  const wsId = await requireWorkspace(workspaceId);
  await requireMessaging(wsId);
  await requireWorkspaceManager(wsId, 'backfill the inbox');
  const cap = Math.min(Math.max(Number(limit) || 500, 1), 1000);

  // Only this workspace's accounts: the key is platform-wide and would import another tenant's chats.
  const [{ data: channels, error: chErr }, { data: socials, error: soErr }] = await Promise.all([
    supabaseClient.from('messaging_channels').select('zernio_account_id')
      .eq('workspace_id', wsId).eq('channel_type', 'whatsapp').not('zernio_account_id', 'is', null),
    supabaseClient.from('social_accounts').select('zernio_account_id')
      .eq('workspace_id', wsId).eq('is_active', true).not('zernio_account_id', 'is', null),
  ]);
  if (chErr || soErr) throw chErr ?? soErr;
  const accountIds = [...(channels ?? []), ...(socials ?? [])].map((c) => c.zernio_account_id as string).filter(Boolean);
  if (!accountIds.length) {
    return jsonResponse({ success: true, imported: 0, message: 'No connected accounts to back-fill from.' });
  }

  // Count what LANDS: the importer answers 200 to a message it deliberately drops.
  const countMessages = async (): Promise<number> => {
    const { count, error } = await supabaseClient.from('inbox_messages')
      .select('id, inbox_threads!inbox_messages_thread_id_fkey!inner(workspace_id)', { count: 'exact', head: true }).eq('inbox_threads.workspace_id', wsId);
    if (error) throw error;
    return count ?? 0;
  };
  const before = await countMessages();

  let accepted = 0;
  let scanned = 0;
  let matched = 0;
  let budgetHit = false;
  let namedRead = false;
  const errors: string[] = [];
  // A named conversation is tried on every account; the ones that do not own it answer 404, which is not a fault.
  const namedErrors: string[] = [];
  const dropReasons: Record<string, number> = {};

  accounts: for (const accountId of accountIds) {
    let convs: Conversation[];
    try {
      if (wantConversation) {
        const det = await zernioApi('GET', `/inbox/conversations/${encodeURIComponent(wantConversation)}?accountId=${encodeURIComponent(accountId)}`);
        const conv = (det?.data ?? det) as Conversation;
        convs = [{ ...conv, id: conv?.id ?? wantConversation }];
      } else {
        convs = await listConversations(accountId, cap);
      }
    } catch (err) {
      (wantConversation ? namedErrors : errors).push(`${accountId}: ${String(err)}`);
      continue;
    }

    for (const conv of convs) {
      if (targeted) {
        const convDigits = [conv.participantPhone, conv.participantId, conv.contactId]
          .map((v) => String(v ?? '').replace(/\D/g, '')).filter(Boolean);
        const phoneHit = wantDigits && convDigits.some((d) => d.endsWith(wantDigits) || wantDigits.endsWith(d));
        if (!phoneHit && !(wantConversation && String(conv.id) === wantConversation)) continue;
        matched++;
      }
      scanned++;
      let messages: Array<Record<string, any>>;
      try {
        const md = await zernioApi(
          'GET', `/inbox/conversations/${encodeURIComponent(String(conv.id))}/messages?accountId=${encodeURIComponent(accountId)}&limit=50`,
        );
        messages = md.data ?? md.messages ?? [];
      } catch (err) {
        if (wantConversation) namedErrors.push(`${accountId}: ${String(err)}`);
        else errors.push(`${conv.id}: ${String(err)}`);
        continue;
      }
      if (wantConversation) namedRead = true;

      for (const m of messages) {
        let res: Response;
        try {
          res = await replayWithinBudget(replayPayload(accountId, conv, m));
        } catch (err) {
          budgetHit = true;
          errors.push(`replay ${m.id}: ${messageOf(err)}`);
          break accounts;
        }
        if (res.ok) {
          accepted++;
          const body = await res.json().catch(() => ({}));
          if (body?.outcome === 'dropped') {
            const why = String(body.reason ?? 'unspecified');
            dropReasons[why] = (dropReasons[why] ?? 0) + 1;
          }
        } else {
          errors.push(`replay ${m.id}: ${res.status}`);
        }
        await sleep(120);
      }
    }
  }

  const imported = Math.max((await countMessages()) - before, 0);
  const reported = namedRead ? errors : [...errors, ...namedErrors];
  return jsonResponse({
    success: true,
    accounts: accountIds.length,
    conversations: scanned,
    imported,
    accepted,
    dropped_silently: Math.max(accepted - imported, 0),
    matched: targeted ? matched : undefined,
    drop_reasons: Object.keys(dropReasons).length ? dropReasons : undefined,
    stopped_early: budgetHit || undefined,
    message: backfillVerdict({ budgetHit, targeted, matched, imported, accepted, scanned, namedMiss: !!wantConversation && !namedRead }),
    errors: reported.slice(0, 20),
    truncated: reported.length > 20,
  });
};

/** Each zero means something different and needs a different response, so each gets its own sentence. */
function backfillVerdict(r: {
  budgetHit: boolean; targeted: boolean; matched: number; imported: number; accepted: number; scanned: number; namedMiss: boolean;
}): string | undefined {
  if (r.budgetHit) {
    return `Imported ${countOf(r.imported, 'message')}, then the platform's limit on nested calls was reached. `
      + 'Nothing was lost: run it again to continue from here.';
  }
  if (r.namedMiss) {
    return 'No connected account could read that conversation. Check the id: waiting will not change it. See errors.';
  }
  if (r.targeted && r.matched === 0) {
    return 'WhatsApp has not handed that conversation over yet. On a number shared with the phone app, Meta '
      + 'syncs history in the background over several hours. Try again later.';
  }
  if (r.targeted && r.imported === 0) return 'That conversation was found and every message in it is already in the inbox.';
  if (r.accepted > 0 && r.imported === 0) {
    return 'Every message was accepted and none was filed. See drop_reasons for why '
      + '("already imported" means an earlier run brought it in).';
  }
  if (r.scanned === 0) {
    return 'Zernio returned no conversations for these accounts. A number shared with the phone app keeps its '
      + 'existing chats on the phone; only messages that flow through Zernio after connecting can be imported.';
  }
  return undefined;
}
