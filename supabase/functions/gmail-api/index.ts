/** gmail-api — a person's own Gmail, live: connect, browse, read, reply, label. Gmail stays the source of truth. */
import { countOf } from '../_shared/countOf.generated.ts';
import { findOrCreateParty } from '../_shared/crm-party.ts';
import { mailIdentityImages } from '../_shared/mail-identity.ts';
import { loadEmailSignature } from '../_shared/email-signature.ts';
import { createClient } from '@supabase/supabase-js';
import { withApiLogging, HttpError } from '../_shared/api-logger.ts';
import { authenticate, callerIsPlatformOperator, isServiceRoleRequest, userHasWorkspaceCapability } from '../_shared/auth.ts';
import { bootstrapForFunction } from '../_shared/secrets-bootstrap.ts';
import { jsonResponse as json } from '../_shared/http.ts';
import { corsHeaders } from '../_shared/cors.ts';
import {
  exchangeGoogleCode, googleClientId, googleConsentUrl, GOOGLE_USERINFO_URL, revokeGoogleToken,
  signOAuthState, verifyOAuthState,
} from '../_shared/google-oauth.ts';
import { parseAddress, parseAddressList, parseGmailPayload, type GmailPart } from '../_shared/mail-mime.ts';
import { stripTrackingPixels } from '../_shared/mail-tracking.ts';
import { AUTO_REPLY_GMAIL_HEADERS, isAutoReplyFromHeaderList } from '../_shared/mail-auto-reply.ts';
import { parseOutreachSteps } from '../_shared/outreach-steps.ts';
import { cachedGmailReads, gmailAttachmentKey, readGmailMessage } from '../_shared/gmail-reads.ts';
import { runAgentTurn } from '../_shared/agent-chat-once.ts';
import { loadPrompt } from '../_shared/prompt-utils.ts';
import { brandDraftCheck, loadBrandContext } from '../_shared/brand-context.ts';
import {
  EMAIL_ADDRESS, gmailAccessToken, gmailFetch, gmailHeader, prepareGmailSend, sendPreparedGmail,
} from '../_shared/gmail-client.ts';

// deno-lint-ignore no-explicit-any
type Db = any;

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const APP_URL = () => (Deno.env.get('PUBLIC_APP_URL') || 'https://app.materialshub.gr').replace(/\/+$/, '');
const REDIRECT_URI = () => `${SUPABASE_URL}/functions/v1/gmail-api`;
const SCOPE = 'https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/gmail.send openid email profile';
const SCHEDULE_LIMIT_BYTES = 10 * 1024 * 1024;
const ASSIST_MODES = new Set(['summary', 'draft', 'actions', 'ask', 'rewrite', 'shorten', 'formal', 'followup']);
const REWRITE_MODES = new Set(['rewrite', 'shorten', 'formal']);
const PAGE_SIZE = 25;

interface Account { id: string; user_id: string; workspace_id: string; email: string; display_name: string | null; status: string; is_shared: boolean; picture_url: string | null }

/** The caller's own mailbox, or a SHARED one they were let into. `ownerOnly` for settings and disconnect. */
async function accountFor(db: Db, userId: string, accountId: string, ownerOnly = false): Promise<Account> {
  const { data, error } = await db.from('mail_accounts')
    .select('id, user_id, workspace_id, email, display_name, status, is_shared, picture_url').eq('id', accountId).maybeSingle();
  if (error) throw new HttpError(500, `Could not read the mailbox: ${error.message}`);
  if (!data || data.status === 'disconnected') throw new HttpError(404, 'Mailbox not found');
  // Same rule as SQL `mail_account_visible`: a suspended or removed member reaches no mailbox.
  const { data: membership, error: wmErr } = await db.from('workspace_members')
    .select('user_id').eq('workspace_id', data.workspace_id).eq('user_id', userId).eq('status', 'active')
    .limit(1).maybeSingle();
  if (wmErr) throw new HttpError(500, `Could not read your workspace membership: ${wmErr.message}`);
  if (!membership) throw new HttpError(404, 'Mailbox not found');
  if (data.user_id === userId) return data as Account;
  if (!ownerOnly && data.is_shared) {
    const { data: member, error: mErr } = await db.from('mail_account_members')
      .select('user_id').eq('account_id', accountId).eq('user_id', userId).maybeSingle();
    if (mErr) throw new HttpError(500, `Could not read the mailbox members: ${mErr.message}`);
    if (member) return data as Account;
  }
  throw new HttpError(404, 'Mailbox not found');
}

const GMAIL_ID = /^[0-9a-f]{6,32}$/i;
const clientTokenOf = (v: unknown): string | null => (typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v) ? v : null);

async function upsertIndex(db: Db, account: Account, threadId: string, patch: Record<string, unknown>) {
  const { data, error } = await db.from('mail_thread_index').upsert({
    account_id: account.id, gmail_thread_id: threadId, workspace_id: account.workspace_id,
    ...patch, updated_at: new Date().toISOString(),
  }, { onConflict: 'account_id,gmail_thread_id' }).select('*').single();
  if (error) throw new HttpError(500, `Could not save that on the conversation: ${error.message}`);
  return data;
}

async function indexFacts(db: Db, accountId: string, threadIds: string[]) {
  if (!threadIds.length) return new Map<string, Record<string, unknown>>();
  const { data, error } = await db.from('mail_thread_index')
    .select('gmail_thread_id, contact_id, company_id, assignee_user_id, snoozed_until, remind_at, remind_note, remind_if_no_reply, crm_contacts(name)')
    .eq('account_id', accountId).in('gmail_thread_id', threadIds);
  if (error) throw new HttpError(500, `Could not read conversation facts: ${error.message}`);
  return new Map<string, Record<string, unknown>>((data ?? []).map((r: Record<string, unknown>) => [String(r.gmail_thread_id), r]));
}

const accessTokenFor = (db: Db, account: Account) => gmailAccessToken(db, account);
const gmail = gmailFetch;
const headerOf = gmailHeader;

function listRow(t: Record<string, unknown>) {
  const messages = (t.messages ?? []) as Array<Record<string, unknown>>;
  const first = messages[0] ?? {};
  const last = messages[messages.length - 1] ?? {};
  const labels = new Set(messages.flatMap((m) => (m.labelIds ?? []) as string[]));
  return {
    id: t.id,
    subject: headerOf(first, 'Subject') || '(no subject)',
    from: parseAddress(headerOf(last, 'From')),
    participants: [...new Set(messages.map((m) => parseAddress(headerOf(m, 'From')).name ?? parseAddress(headerOf(m, 'From')).address))].filter(Boolean),
    snippet: String(last.snippet ?? ''),
    date: last.internalDate ? new Date(Number(last.internalDate)).toISOString() : null,
    unread: labels.has('UNREAD'),
    starred: labels.has('STARRED'),
    message_count: messages.length,
    label_ids: [...labels],
    has_attachment: messages.some((m) => ((m.payload as GmailPart | undefined)?.mimeType ?? '').toLowerCase() === 'multipart/mixed'),
  };
}

/** Photos we already hold for these addresses: the account's own Google photo, then platform users. */
async function photosFor(db: Db, account: { email: string; picture_url?: string | null }, emails: Array<string | null>) {
  const wanted = [...new Set(emails.filter((e): e is string => !!e).map((e) => e.toLowerCase()))].slice(0, 200);
  const map = new Map<string, string>();
  if (account.picture_url) map.set(account.email.toLowerCase(), account.picture_url);
  const rest = wanted.filter((e) => !map.has(e));
  if (rest.length) {
    const { data, error } = await db.from('user_profiles').select('email, avatar_url').in('email', rest).not('avatar_url', 'is', null);
    if (error) console.error('[gmail-api] profile photos unavailable', error.message);
    for (const r of (data ?? []) as Array<{ email: string | null; avatar_url: string | null }>) {
      if (r.email && r.avatar_url && /^https:\/\//.test(r.avatar_url)) map.set(r.email.toLowerCase(), r.avatar_url);
    }
  }
  const unknown = wanted.filter((e) => !map.has(e));
  if (unknown.length) {
    for (const [email, img] of await mailIdentityImages(db, unknown)) map.set(email, img.url);
  }
  return map;
}

const withPhoto = (photos: Map<string, string>) => (a: { name: string | null; address: string | null }) =>
  ({ ...a, photo_url: a.address ? photos.get(a.address.toLowerCase()) ?? null : null });

const SYSTEM_LABELS = ['INBOX', 'STARRED', 'SNOOZED', 'SENT', 'DRAFT', 'IMPORTANT', 'SPAM', 'TRASH'];

/** Read the thread back: a delete is reported only when Gmail itself shows every message in (or out of) the Bin. */
async function verifyTrashState(token: string, threadId: string, wantTrash: boolean): Promise<{ verified: boolean; detail: string; subject: string | null }> {
  try {
    const t = await gmailFetch(token, `/threads/${threadId}?format=metadata&metadataHeaders=Subject`);
    const msgs = (t.messages ?? []) as Array<Record<string, unknown>>;
    if (!msgs.length) return { verified: false, detail: 'Gmail returned the thread with no messages', subject: null };
    const off = msgs.filter((m) => ((m.labelIds ?? []) as string[]).includes('TRASH') !== wantTrash).length;
    const subject = gmailHeader(msgs[0], 'Subject') || null;
    return off === 0
      ? { verified: true, detail: `${countOf(msgs.length, 'message')} ${wantTrash ? 'in the Bin; Gmail erases them after 30 days' : 'restored'}`, subject }
      : { verified: false, detail: `${off} of ${countOf(msgs.length, 'message')} ${wantTrash ? 'are still outside the Bin' : 'are still in the Bin'}`, subject };
  } catch (e) {
    return { verified: false, detail: `could not read the thread back: ${(e as Error).message}`, subject: null };
  }
}

/** A binned thread must not wake or ring later; its CRM link, assignee and receipts stay so a restore loses nothing. */
async function forgetThread(db: Db, accountId: string, threadId: string): Promise<void> {
  const { error } = await db.from('mail_thread_index')
    .update({ snoozed_until: null, remind_at: null, remind_note: null, remind_if_no_reply: false, remind_user_id: null, remind_set_at: null, woken_at: null })
    .eq('account_id', accountId).eq('gmail_thread_id', threadId);
  if (error) console.error('[gmail-api] could not clear the binned thread timers', threadId, error.message);
  const { error: oErr } = await db.from('mail_scheduled_sends')
    .update({ status: 'cancelled', cancel_reason: 'deleted', error: 'The conversation was deleted, so it was not sent.' })
    .eq('account_id', accountId).eq('gmail_thread_id', threadId).eq('if_no_reply', true).eq('status', 'pending');
  if (oErr) console.error('[gmail-api] could not cancel the binned thread follow-ups', threadId, oErr.message);
}

const BOOMERANG_PIN_MS = 7 * 86_400_000;
const LIST_META = '&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date';

/** Woken Boomerangs still in the Inbox, merged in at their wake time so they sit on top the way Gmail shows a woken snooze. */
async function withWokenOnTop(db: Db, token: string, accountId: string, threads: Array<Record<string, unknown>>) {
  const { data, error } = await db.from('mail_thread_index').select('gmail_thread_id, woken_at')
    .eq('account_id', accountId).gt('woken_at', new Date(Date.now() - BOOMERANG_PIN_MS).toISOString())
    .order('woken_at', { ascending: false }).limit(PAGE_SIZE);
  if (error) { console.error('[gmail-api] woken boomerangs unavailable', error.message); return { threads, woken: new Map<string, string>() }; }
  const woken = new Map<string, string>((data ?? []).map((r: { gmail_thread_id: string; woken_at: string }) => [r.gmail_thread_id, r.woken_at]));
  if (!woken.size) return { threads, woken };
  const dateOf = (t: Record<string, unknown>) => {
    const msgs = (t.messages ?? []) as Array<Record<string, unknown>>;
    return Number(msgs[msgs.length - 1]?.internalDate ?? 0);
  };
  const oldest = threads.length >= PAGE_SIZE ? Math.min(...threads.map(dateOf)) : 0;
  const have = new Set(threads.map((t) => String(t.id)));
  const missing = [...woken.entries()].filter(([id, at]) => !have.has(id) && Date.parse(at) >= oldest).map(([id]) => id);
  const extra = (await Promise.all(missing.map((id) => gmailFetch(token, `/threads/${id}?format=metadata${LIST_META}`).catch(() => null))))
    .filter((t): t is Record<string, unknown> => !!t && ((t.messages ?? []) as Array<{ labelIds?: string[] }>).some((m) => (m.labelIds ?? []).includes('INBOX')));
  const sortKey = (t: Record<string, unknown>) => Math.max(dateOf(t), Date.parse(woken.get(String(t.id)) ?? '') || 0);
  return { threads: [...threads, ...extra].sort((a, b) => sortKey(b) - sortKey(a)), woken };
}

/** Who a follow-up on this thread goes to: the other side of its latest message. */
function outreachRecipients(msgs: Array<Record<string, unknown>>, me: string): { to: string[]; cc: string[]; replyTo: string } {
  const labelsOf = (m: Record<string, unknown>) => (m.labelIds ?? []) as string[];
  const ours = new Set([me, ...msgs.filter((m) => labelsOf(m).includes('SENT')).map((m) => parseAddress(gmailHeader(m, 'From')).address?.toLowerCase() ?? '')]);
  const list = (v: string) => parseAddressList(v).map((x) => x.address?.toLowerCase() ?? null).filter((a): a is string => !!a && !ours.has(a));
  const last = [...msgs].reverse().find((m) => !labelsOf(m).includes('DRAFT'));
  if (!last) throw new HttpError(400, 'This conversation has no messages to follow up on');
  const fromMe = labelsOf(last).includes('SENT');
  const to = fromMe ? list(gmailHeader(last, 'To')) : list(gmailHeader(last, 'Reply-To') || gmailHeader(last, 'From'));
  const cc = fromMe ? list(gmailHeader(last, 'Cc')) : [];
  if (!to.length) throw new HttpError(400, 'Could not tell who to follow up with on this conversation');
  return { to: [...new Set(to)], cc: [...new Set(cc)].filter((a) => !to.includes(a)), replyTo: String(last.id) };
}

function validTimeZone(tz: string): string {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return tz; } catch { return 'UTC'; }
}

function bestSlot(stamps: number[], tz: string): { best_hour: number | null; best_dow: number | null; sample: number; basis: 'contact' | 'none' } {
  if (stamps.length < 3) return { best_hour: null, best_dow: null, sample: stamps.length, basis: 'none' };
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', hourCycle: 'h23', weekday: 'short' });
  const DOW: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
  const hours = new Map<number, number>();
  const days = new Map<number, number>();
  for (const ms of stamps) {
    const parts = fmt.formatToParts(new Date(ms));
    const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
    const d = DOW[parts.find((p) => p.type === 'weekday')?.value ?? 'Mon'] ?? 1;
    hours.set(h, (hours.get(h) ?? 0) + 1);
    days.set(d, (days.get(d) ?? 0) + 1);
  }
  const top = (m: Map<number, number>) => [...m.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
  return { best_hour: top(hours), best_dow: top(days), sample: stamps.length, basis: 'contact' };
}

Deno.serve(withApiLogging('gmail-api', async (req) => {
  await bootstrapForFunction();
  if (req.method === 'OPTIONS') return new Response(null, { status: 200, headers: corsHeaders });
  const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const url = new URL(req.url);

  if (req.method === 'GET' && (url.searchParams.has('code') || url.searchParams.has('error'))) {
    const back = (msg: string) => Response.redirect(`${APP_URL()}/inbox?src=gmail&gmail=${encodeURIComponent(msg)}`, 302);
    const state = await verifyOAuthState(db, url.searchParams.get('state') ?? '');
    if (!state?.user_id || !state.workspace_id) return back('invalid_state');
    if (url.searchParams.has('error')) return back(url.searchParams.get('error') === 'access_denied' ? 'denied' : 'failed');
    try {
      const tok = await exchangeGoogleCode(url.searchParams.get('code') ?? '', REDIRECT_URI());
      if (!tok.refresh_token) return back('no_refresh_token');
      const granted = String(tok.scope ?? '').split(' ');
      if (!granted.some((s) => s.endsWith('/gmail.modify')) || !granted.some((s) => s.endsWith('/gmail.send'))) {
        return back('scope_missing');
      }
      const who = await fetch(GOOGLE_USERINFO_URL, { headers: { Authorization: `Bearer ${tok.access_token}` } })
        .then((r) => r.json()).catch(() => ({})) as { email?: string; name?: string; picture?: string };
      if (!who.email) return back('no_email');
      const { data: acct, error } = await db.from('mail_accounts').upsert({
        user_id: state.user_id, workspace_id: state.workspace_id, provider: 'gmail',
        email: who.email.toLowerCase(), display_name: who.name ?? null, status: 'active',
        picture_url: typeof who.picture === 'string' && who.picture.startsWith('https://') ? who.picture : null,
        scopes: granted, last_error: null, updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id,provider,email' }).select('id').single();
      if (error || !acct) return back('save_failed');
      const { error: vaultErr } = await db.rpc('mail_account_store_refresh_token', { p_account_id: acct.id, p_token: tok.refresh_token });
      if (vaultErr) return back('save_failed');
      return back('connected');
    } catch {
      return back('failed');
    }
  }

  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (isServiceRoleRequest(req)) {
    const body = await req.json().catch(() => ({})) as Record<string, unknown>;
    if (body.action !== 'internal_modify') throw new HttpError(400, 'Unknown internal action');
    const { data: acct, error } = await db.from('mail_accounts')
      .select('id, email, display_name, status, is_shared').eq('id', String(body.account_id ?? '')).maybeSingle();
    if (error) throw new HttpError(500, error.message);
    if (!acct || !acct.is_shared || acct.status !== 'active') throw new HttpError(404, 'Shared mailbox not found');
    const threadId = String(body.thread_id ?? '');
    if (!GMAIL_ID.test(threadId)) throw new HttpError(400, 'thread_id is required');
    const token = await gmailAccessToken(db, acct);
    const labels = ((await gmailFetch(token, '/labels')).labels ?? []) as Array<{ id: string; name: string }>;
    const byName = new Map(labels.map((l) => [l.name.toLowerCase(), l.id]));
    const resolve = async (name: string, create: boolean): Promise<string | null> => {
      const hit = byName.get(name.toLowerCase());
      if (hit || !create) return hit ?? null;
      const made = await gmailFetch(token, '/labels', { method: 'POST', body: JSON.stringify({ name, labelListVisibility: 'labelShow', messageListVisibility: 'show' }) });
      byName.set(name.toLowerCase(), String(made.id));
      return String(made.id);
    };
    const asNames = (v: unknown) => (Array.isArray(v) ? v.map(String).filter(Boolean).slice(0, 10) : []);
    const add = (await Promise.all(asNames(body.add_names).map((n) => resolve(n, true)))).filter((x): x is string => !!x);
    const remove = (await Promise.all(asNames(body.remove_names).map((n) => resolve(n, false)))).filter((x): x is string => !!x);
    if (body.archive === true) remove.push('INBOX');
    if (body.mark_read === true) remove.push('UNREAD');
    if (body.star === true) add.push('STARRED');
    if (add.length || remove.length) {
      await gmailFetch(token, `/threads/${threadId}/modify`, { method: 'POST', body: JSON.stringify({ addLabelIds: add, removeLabelIds: remove }) });
    }
    return json({ ok: true, added: add, removed: remove });
  }
  const auth = await authenticate(req, { requireUser: true });
  if (!auth.success || !auth.userId) return json({ error: auth.error || 'Unauthorized' }, 401);
  const userId = auth.userId;
  if (!(await callerIsPlatformOperator(auth))) throw new HttpError(403, 'Gmail is available to the platform operator only.');
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const action = String(body.action ?? '');

  switch (action) {
    case 'status': {
      const workspaceId = String(body.workspace_id ?? '');
      if (!workspaceId || !(await userHasWorkspaceCapability(db, userId, workspaceId, 'inbox.use'))) throw new HttpError(404, 'Workspace not found');
      const { data: memberOf, error: memErr } = await db.from('mail_account_members').select('account_id').eq('user_id', userId);
      if (memErr) throw new HttpError(500, memErr.message);
      const sharedIds = (memberOf ?? []).map((m: { account_id: string }) => m.account_id);
      let q = db.from('mail_accounts')
        .select('id, user_id, email, display_name, status, last_error, workspace_id, is_shared, picture_url')
        .neq('status', 'disconnected').order('created_at', { ascending: true });
      q = sharedIds.length
        ? q.or(`user_id.eq.${userId},and(is_shared.eq.true,id.in.(${sharedIds.join(',')}))`)
        : q.eq('user_id', userId);
      const { data, error } = await q;
      if (error) throw new HttpError(500, error.message);
      const accounts = (data ?? []).map((a: Record<string, unknown>) => {
        const { user_id: ownerId, ...rest } = a;
        return { ...rest, is_owner: ownerId === userId };
      });
      return json({ configured: !!googleClientId(), accounts });
    }

    case 'connect': {
      const workspaceId = String(body.workspace_id ?? '');
      if (!workspaceId || !(await userHasWorkspaceCapability(db, userId, workspaceId, 'inbox.use'))) throw new HttpError(404, 'Workspace not found');
      if (!googleClientId()) throw new HttpError(503, 'Google is not configured on this platform.');
      const state = await signOAuthState(db, { user_id: userId, workspace_id: workspaceId });
      const hint = typeof body.login_hint === 'string' ? body.login_hint : undefined;
      return json({ auth_url: googleConsentUrl({ redirectUri: REDIRECT_URI(), scope: SCOPE, state, loginHint: hint }) });
    }

    case 'disconnect': {
      const account = await accountFor(db, userId, String(body.account_id ?? ''), true);
      const { data: refresh } = await db.rpc('mail_account_refresh_token', { p_account_id: account.id });
      const revoked = refresh ? await revokeGoogleToken(String(refresh)) : true;
      if (!revoked) console.error('[gmail-api] Google did not confirm the token revoke', account.id);
      const { error } = await db.rpc('mail_account_forget_token', { p_account_id: account.id });
      if (error) throw new HttpError(500, `Could not disconnect: ${error.message}`);
      return json({ ok: true, google_access_revoked: revoked });
    }

    case 'labels': {
      const account = await accountFor(db, userId, String(body.account_id ?? ''));
      const token = await accessTokenFor(db, account);
      const list = await gmail(token, '/labels');
      const labels = (list.labels ?? []) as Array<{ id: string; name: string; type: string }>;
      const wanted = labels.filter((l) => l.type === 'user' || SYSTEM_LABELS.includes(l.id)).slice(0, 60);
      const detailed = await Promise.all(wanted.map((l) => gmail(token, `/labels/${encodeURIComponent(l.id)}`).catch(() => l)));
      return json({
        labels: detailed.map((l) => {
          const x = l as Record<string, unknown>;
          return {
            id: x.id, name: x.name, type: x.type,
            unread: Number(x.threadsUnread ?? 0), total: Number(x.threadsTotal ?? 0),
            color: (x.color as { backgroundColor?: string } | undefined)?.backgroundColor ?? null,
          };
        }),
      });
    }

    case 'threads': {
      const account = await accountFor(db, userId, String(body.account_id ?? ''));
      const token = await accessTokenFor(db, account);
      const qs = new URLSearchParams({ maxResults: String(PAGE_SIZE) });
      const labelId = typeof body.label_id === 'string' && body.label_id ? body.label_id : (body.q ? '' : 'INBOX');
      if (labelId) qs.append('labelIds', labelId);
      if (typeof body.q === 'string' && body.q.trim()) qs.set('q', body.q.trim().slice(0, 500));
      if (typeof body.page_token === 'string' && body.page_token) qs.set('pageToken', body.page_token);
      const list = await gmail(token, `/threads?${qs}`);
      const pageIds = ((list.threads ?? []) as Array<{ id: string }>).map((t) => t.id);
      const fetched = await Promise.all(pageIds.map((id) => gmail(token, `/threads/${id}?format=metadata${LIST_META}`)));
      const firstInboxPage = labelId === 'INBOX' && !qs.has('q') && !qs.has('pageToken');
      const { threads, woken } = firstInboxPage
        ? await withWokenOnTop(db, token, account.id, fetched)
        : { threads: fetched, woken: new Map<string, string>() };
      const ids = threads.map((t) => String(t.id));
      const { error: usedErr } = await db.from('mail_accounts').update({ last_used_at: new Date().toISOString() }).eq('id', account.id);
      if (usedErr) console.error('[gmail-api] last_used_at not stamped', account.id, usedErr);
      const facts = await indexFacts(db, account.id, ids);
      const base = threads.map(listRow);
      const photos = await photosFor(db, account, base.map((r) => r.from.address));
      const rows = threads.map((t, i) => {
        const f = facts.get(String(t.id));
        return {
          ...base[i],
          from: withPhoto(photos)(base[i].from),
          contact_id: f?.contact_id ?? null,
          contact_name: (f?.crm_contacts as { name?: string } | null)?.name ?? null,
          assignee_user_id: f?.assignee_user_id ?? null,
          snoozed_until: f?.snoozed_until ?? null,
          woken_at: woken.get(String(t.id)) ?? null,
        };
      });
      return json({ threads: rows, next_page_token: list.nextPageToken ?? null, estimate: list.resultSizeEstimate ?? null });
    }

    case 'thread': {
      const account = await accountFor(db, userId, String(body.account_id ?? ''));
      const token = await accessTokenFor(db, account);
      const threadId = String(body.thread_id ?? '');
      if (!/^[0-9a-f]+$/i.test(threadId)) throw new HttpError(400, 'thread_id is required');
      const t = await gmail(token, `/threads/${threadId}?format=full`);
      const raw = ((t.messages ?? []) as Array<Record<string, unknown>>).map((m) => ({ m, parsed: parseGmailPayload(m.payload as GmailPart) }));
      const people = raw.map(({ parsed }) => ({
        from: parseAddress(parsed.headers.from),
        to: parseAddressList(parsed.headers.to),
        cc: parseAddressList(parsed.headers.cc),
      }));
      const photos = await photosFor(db, account, people.flatMap((p) => [p.from.address, ...p.to.map((a) => a.address), ...p.cc.map((a) => a.address)]));
      const photo = withPhoto(photos);
      const { data: tracked, error: trackErr } = await db.from('mail_open_tracking')
        .select('gmail_message_id, open_count, first_opened_at, last_opened_at')
        .eq('account_id', account.id).eq('gmail_thread_id', threadId).not('gmail_message_id', 'is', null);
      if (trackErr) console.error('[gmail-api] open tracking read failed', trackErr.message);
      const opensById = new Map(((tracked ?? []) as Array<{ gmail_message_id: string; open_count: number; first_opened_at: string | null; last_opened_at: string | null }>)
        .map((r) => [r.gmail_message_id, { count: r.open_count, first_opened_at: r.first_opened_at, last_opened_at: r.last_opened_at }]));
      const reads = await cachedGmailReads(db, account.id, raw.map(({ m }) => String(m.id)));
      const messages = raw.map(({ m, parsed }, i) => {
        const h = parsed.headers;
        const read = reads.get(String(m.id));
        return {
          id: m.id,
          label_ids: m.labelIds ?? [],
          date: m.internalDate ? new Date(Number(m.internalDate)).toISOString() : null,
          from: photo(people[i].from),
          to: people[i].to.map(photo),
          cc: people[i].cc.map(photo),
          reply_to: parseAddress(h['reply-to']).address,
          subject: h.subject ?? '',
          message_id: h['message-id'] ?? null,
          text: parsed.text,
          html: parsed.html ? stripTrackingPixels(parsed.html) : null,
          attachments: parsed.attachments.map((a) => ({ ...a, document: read?.documents[gmailAttachmentKey(a)] ?? null })),
          card: read?.card ?? null,
          read: !!read,
          opens: opensById.get(String(m.id)) ?? null,
          snippet: m.snippet ?? '',
        };
      });
      if (body.mark_read === true && messages.some((m) => (m.label_ids as string[]).includes('UNREAD'))) {
        await gmail(token, `/threads/${threadId}/modify`, { method: 'POST', body: JSON.stringify({ removeLabelIds: ['UNREAD'] }) });
      }
      return json({ id: t.id, account_email: account.email, messages });
    }

    case 'attachment': {
      const account = await accountFor(db, userId, String(body.account_id ?? ''));
      const token = await accessTokenFor(db, account);
      const messageId = String(body.message_id ?? '');
      const attachmentId = String(body.attachment_id ?? '');
      if (!/^[0-9a-f]+$/i.test(messageId) || !attachmentId) throw new HttpError(400, 'message_id and attachment_id are required');
      const a = await gmail(token, `/messages/${messageId}/attachments/${encodeURIComponent(attachmentId)}`);
      const data = String(a.data ?? '').replace(/-/g, '+').replace(/_/g, '/');
      return json({ data_base64: data + '='.repeat((4 - (data.length % 4)) % 4), size: a.size ?? null });
    }

    case 'message_attachments': {
      const account = await accountFor(db, userId, String(body.account_id ?? ''));
      const token = await accessTokenFor(db, account);
      const messageId = String(body.message_id ?? '');
      if (!/^[0-9a-f]+$/i.test(messageId)) throw new HttpError(400, 'message_id is required');
      const m = await gmail(token, `/messages/${messageId}?format=full`);
      return json({ attachments: parseGmailPayload(m.payload as GmailPart).attachments.filter((a) => !a.inline) });
    }

    case 'read_message': {
      const account = await accountFor(db, userId, String(body.account_id ?? ''));
      const messageId = String(body.message_id ?? '');
      if (!GMAIL_ID.test(messageId)) throw new HttpError(400, 'message_id is required');
      const token = await accessTokenFor(db, account);
      const m = await gmail(token, `/messages/${messageId}?format=full`);
      const parsed = parseGmailPayload(m.payload as GmailPart);
      const read = await readGmailMessage(db, token, {
        accountId: account.id, workspaceId: account.workspace_id, payerUserId: userId, messageId, parsed, force: body.force === true,
        sentAt: m.internalDate ? new Date(Number(m.internalDate)).toISOString() : null,
      });
      return json({
        card: read.card,
        documents: parsed.attachments.map((a) => ({ filename: a.filename, size: a.size, document: read.documents[gmailAttachmentKey(a)] ?? null })),
      });
    }

    case 'modify': {
      const account = await accountFor(db, userId, String(body.account_id ?? ''));
      const token = await accessTokenFor(db, account);
      const threadId = String(body.thread_id ?? '');
      if (!/^[0-9a-f]+$/i.test(threadId)) throw new HttpError(400, 'thread_id is required');
      const labelList = (v: unknown) => (Array.isArray(v) ? v.map(String).filter((x) => /^[A-Za-z0-9_-]{1,64}$/.test(x)).slice(0, 20) : []);
      if (body.trash === true || body.untrash === true) {
        const restoring = body.untrash === true;
        await gmail(token, `/threads/${threadId}/${restoring ? 'untrash' : 'trash'}`, { method: 'POST' });
        const check = await verifyTrashState(token, threadId, !restoring);
        if (check.verified && !restoring) await forgetThread(db, account.id, threadId);
        const { error: logErr } = await db.from('mail_delete_log').insert({
          workspace_id: account.workspace_id, user_id: userId, source: 'gmail', account_id: account.id,
          thread_ref: threadId, subject: check.subject, level: restoring ? 'restore' : 'trash',
          verified: check.verified, detail: check.detail, via: body.via === 'agent' ? 'agent' : 'app',
        });
        if (logErr) console.error('[gmail-api] delete log write failed', threadId, logErr.message);
        if (!check.verified) throw new HttpError(502, `Gmail accepted the request but the thread is not ${restoring ? 'out of' : 'in'} the Bin: ${check.detail}`);
        return json({ ok: true, verified: true, detail: check.detail });
      }
      await gmail(token, `/threads/${threadId}/modify`, {
        method: 'POST',
        body: JSON.stringify({ addLabelIds: labelList(body.add), removeLabelIds: labelList(body.remove) }),
      });
      return json({ ok: true });
    }

    case 'send': {
      const account = await accountFor(db, userId, String(body.account_id ?? ''));
      const prepared = prepareGmailSend(body);
      if (body.include_signature === true) prepared.signature = await loadEmailSignature(db, userId, account.workspace_id);
      const token = clientTokenOf(body.client_token);
      let claimId: string | null = null;
      if (token) {
        const { data: claim, error: claimErr } = await db.from('mail_send_claims').insert({
          user_id: userId, workspace_id: account.workspace_id, account_id: account.id, client_token: token,
        }).select('id').single();
        if (claimErr?.code === '23505') {
          const { data: prior } = await db.from('mail_send_claims').select('status, gmail_message_id, gmail_thread_id, tracked')
            .eq('user_id', userId).eq('client_token', token).maybeSingle();
          if (prior?.status === 'sent') {
            return json({ ok: true, replayed: true, message_id: prior.gmail_message_id, thread_id: prior.gmail_thread_id, tracked: prior.tracked });
          }
          throw new HttpError(409, 'This email is already being sent.');
        }
        if (claimErr) throw new HttpError(500, `Could not record the send: ${claimErr.message}`);
        claimId = (claim as { id: string }).id;
      }
      let sent: Awaited<ReturnType<typeof sendPreparedGmail>>;
      try {
        sent = await sendPreparedGmail(db, account, prepared, { user_id: userId, workspace_id: account.workspace_id });
      } catch (e) {
        if (claimId) {
          const { error: relErr } = await db.from('mail_send_claims').delete().eq('id', claimId).eq('status', 'sending');
          if (relErr) console.error('[gmail-api] unsent claim could not be released', claimId, relErr.message);
        }
        throw e;
      }
      if (claimId) {
        const { error: stampErr } = await db.from('mail_send_claims').update({
          status: 'sent', gmail_message_id: sent.message_id, gmail_thread_id: sent.thread_id, tracked: sent.tracked,
        }).eq('id', claimId);
        if (stampErr) console.error('[gmail-api] sent but the claim was not stamped', claimId, stampErr.message);
      }
      return json({ ok: true, ...sent });
    }

    case 'schedule': {
      const account = await accountFor(db, userId, String(body.account_id ?? ''));
      const prepared = prepareGmailSend(body, SCHEDULE_LIMIT_BYTES);
      if (body.include_signature === true) prepared.signature = await loadEmailSignature(db, userId, account.workspace_id);
      const sendAt = new Date(String(body.send_at ?? ''));
      const now = Date.now();
      if (Number.isNaN(sendAt.getTime()) || sendAt.getTime() < now + 60_000 || sendAt.getTime() > now + 366 * 86_400_000) {
        throw new HttpError(400, 'Pick a send time between a minute and a year from now');
      }
      const scheduleToken = clientTokenOf(body.client_token);
      const { data, error } = await db.from('mail_scheduled_sends').insert({
        user_id: userId, workspace_id: account.workspace_id, kind: 'gmail', account_id: account.id,
        payload: prepared, send_at: sendAt.toISOString(), client_token: scheduleToken,
        summary: (prepared.subject || 'Reply').slice(0, 200), recipients: prepared.to.join(', ').slice(0, 300),
      }).select('id, send_at').single();
      if (error?.code === '23505' && scheduleToken) {
        const { data: prior, error: priorErr } = await db.from('mail_scheduled_sends').select('id, send_at')
          .eq('user_id', userId).eq('client_token', scheduleToken).maybeSingle();
        if (priorErr || !prior) throw new HttpError(500, `Could not schedule: ${priorErr?.message ?? 'earlier request not found'}`);
        return json({ ok: true, scheduled: prior, replayed: true });
      }
      if (error) throw new HttpError(500, `Could not schedule: ${error.message}`);
      return json({ ok: true, scheduled: data });
    }

    case 'assist': {
      const account = await accountFor(db, userId, String(body.account_id ?? ''));
      const threadId = String(body.thread_id ?? '');
      if (!GMAIL_ID.test(threadId)) throw new HttpError(400, 'thread_id is required');
      const mode = ASSIST_MODES.has(String(body.mode)) ? String(body.mode) : 'draft';
      const steer = typeof body.instruction === 'string' ? body.instruction.trim().slice(0, 500) : '';
      const draftText = typeof body.text === 'string' ? body.text.trim().slice(0, 8000) : '';
      if (REWRITE_MODES.has(mode) && !draftText) throw new HttpError(400, 'Write something first, then rewrite it');
      if (mode === 'ask' && !steer) throw new HttpError(400, 'Ask a question');
      const token = await accessTokenFor(db, account);
      const t = await gmail(token, `/threads/${threadId}?format=full`);
      const me = account.email.toLowerCase();
      const parts = ((t.messages ?? []) as Array<Record<string, unknown>>).slice(-15).map((m) => {
        const parsed = parseGmailPayload(m.payload as GmailPart);
        const from = parseAddress(parsed.headers.from);
        const who = from.address === me ? 'Our team' : `${from.name ?? ''} <${from.address ?? 'unknown'}>`.trim();
        const text = (parsed.text ?? (parsed.html ?? '').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' '))
          .replace(/\s+\n/g, '\n').replace(/[ \t]+/g, ' ').trim().slice(0, 4000);
        const when = m.internalDate ? new Date(Number(m.internalDate)).toISOString() : '';
        return `From: ${who}\nDate: ${when}\nSubject: ${parsed.headers.subject ?? ''}\n\n${text}`;
      });
      if (!parts.length) throw new HttpError(400, 'This conversation has no messages');
      const base = await loadPrompt(db, 'tool', mode === 'summary' ? 'gmail_thread_summary' : mode === 'draft' ? 'gmail_reply_draft' : `mail_assist_${mode}`);
      const instruction = mode === 'draft' && steer ? `${base}\nWhat the reply should do: ${steer}`
        : mode === 'ask' ? `${base}\nQuestion: ${steer}` : base;
      const turn = await runAgentTurn({
        workspaceId: account.workspace_id, userId,
        transcript: `Email thread in the mailbox ${account.email} (oldest first):\n\n${parts.join('\n\n---\n\n')}`
          + (REWRITE_MODES.has(mode) ? `\n\n---\n\nOur draft:\n${draftText}` : ''),
        operatorInstruction: instruction,
      });
      if (!turn.ok) {
        if (turn.status === 402) throw new HttpError(402, 'Not enough credits for the assistant.');
        throw new HttpError(502, `The assistant did not answer: ${turn.error}`);
      }
      if (!turn.text) throw new HttpError(502, 'The assistant produced nothing — try again.');
      const avoidHits = mode === 'draft' || mode === 'followup' || REWRITE_MODES.has(mode)
        ? brandDraftCheck(await loadBrandContext(db, account.workspace_id), turn.text).avoid_hits
        : [];
      return json({ text: turn.text, mode, avoid_hits: avoidHits });
    }

    case 'remind': {
      const account = await accountFor(db, userId, String(body.account_id ?? ''));
      const threadId = String(body.thread_id ?? '');
      if (!GMAIL_ID.test(threadId)) throw new HttpError(400, 'thread_id is required');
      if (body.at == null) {
        await upsertIndex(db, account, threadId, { remind_at: null, remind_note: null, remind_if_no_reply: false, remind_user_id: null, reminded_at: null, remind_set_at: null });
        return json({ ok: true, remind_at: null });
      }
      const at = new Date(String(body.at));
      const now = Date.now();
      if (Number.isNaN(at.getTime()) || at.getTime() < now + 60_000 || at.getTime() > now + 366 * 86_400_000) {
        throw new HttpError(400, 'Pick a time between a minute and a year from now');
      }
      await upsertIndex(db, account, threadId, {
        remind_at: at.toISOString(), remind_note: typeof body.note === 'string' ? body.note.slice(0, 500) || null : null,
        remind_if_no_reply: body.if_no_reply === true, remind_user_id: userId, reminded_at: null, remind_set_at: new Date().toISOString(),
        ...(typeof body.subject === 'string' ? { subject: body.subject.slice(0, 300) } : {}),
      });
      return json({ ok: true, remind_at: at.toISOString() });
    }

    case 'reminders': {
      const account = await accountFor(db, userId, String(body.account_id ?? ''));
      const token = await accessTokenFor(db, account);
      const { data, error } = await db.from('mail_thread_index').select('gmail_thread_id')
        .eq('account_id', account.id).not('remind_at', 'is', null).order('remind_at').limit(PAGE_SIZE);
      if (error) throw new HttpError(500, error.message);
      const ids = (data ?? []).map((r: { gmail_thread_id: string }) => r.gmail_thread_id);
      const meta = '&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date';
      const threads = (await Promise.all(ids.map((id: string) => gmail(token, `/threads/${id}?format=metadata${meta}`).catch(() => null)))).filter(Boolean) as Array<Record<string, unknown>>;
      const facts = await indexFacts(db, account.id, ids);
      return json({
        threads: threads.map((t) => {
          const f = facts.get(String(t.id));
          return { ...listRow(t), contact_id: f?.contact_id ?? null, contact_name: (f?.crm_contacts as { name?: string } | null)?.name ?? null, assignee_user_id: f?.assignee_user_id ?? null, snoozed_until: f?.snoozed_until ?? null, remind_at: f?.remind_at ?? null, remind_note: f?.remind_note ?? null };
        }),
        next_page_token: null, estimate: threads.length,
      });
    }

    case 'snoozed': {
      const account = await accountFor(db, userId, String(body.account_id ?? ''));
      const token = await accessTokenFor(db, account);
      const { data, error } = await db.from('mail_thread_index').select('gmail_thread_id, snoozed_until')
        .eq('account_id', account.id).gt('snoozed_until', new Date().toISOString()).order('snoozed_until').limit(PAGE_SIZE);
      if (error) throw new HttpError(500, error.message);
      const ids = (data ?? []).map((r: { gmail_thread_id: string }) => r.gmail_thread_id);
      const meta = '&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date';
      const threads = await Promise.all(ids.map((id: string) => gmail(token, `/threads/${id}?format=metadata${meta}`).catch(() => null)));
      const facts = await indexFacts(db, account.id, ids);
      return json({
        threads: threads.filter(Boolean).map((t) => {
          const f = facts.get(String((t as Record<string, unknown>).id));
          return { ...listRow(t as Record<string, unknown>), contact_id: f?.contact_id ?? null, contact_name: (f?.crm_contacts as { name?: string } | null)?.name ?? null, assignee_user_id: f?.assignee_user_id ?? null, snoozed_until: f?.snoozed_until ?? null };
        }),
        next_page_token: null, estimate: ids.length,
      });
    }

    case 'thread_meta': {
      const account = await accountFor(db, userId, String(body.account_id ?? ''));
      const threadId = String(body.thread_id ?? '');
      if (!GMAIL_ID.test(threadId)) throw new HttpError(400, 'thread_id is required');
      const sender = String(body.sender ?? '').trim().toLowerCase();
      const { data: row, error } = await db.from('mail_thread_index')
        .select('contact_id, company_id, assignee_user_id, snoozed_until, remind_at, remind_note, remind_if_no_reply').eq('account_id', account.id).eq('gmail_thread_id', threadId).maybeSingle();
      if (error) throw new HttpError(500, error.message);
      let contactId = row?.contact_id ?? null;
      let suggested = false;
      if (!contactId && EMAIL_ADDRESS.test(sender)) {
        const { data: match, error: mErr } = await db.from('crm_contacts').select('id')
          .eq('workspace_id', account.workspace_id).ilike('email', sender.replace(/[%_\\]/g, '\\$&')).limit(1).maybeSingle();
        if (mErr) throw new HttpError(500, mErr.message);
        if (match) { contactId = match.id; suggested = true; }
      }
      let contact = null;
      if (contactId) {
        const { data: c, error: cErr } = await db.from('crm_contacts')
          .select('id, name, email, phone, position, crm_company_contacts(company:crm_companies(id, name))').eq('id', contactId).maybeSingle();
        if (cErr) throw new HttpError(500, cErr.message);
        if (c) {
          type Co = { id: string; name: string };
          const links = (c.crm_company_contacts ?? []) as unknown as Array<{ company: Co | Co[] | null }>;
          const companies = links.flatMap((l) => (Array.isArray(l.company) ? l.company : l.company ? [l.company] : []));
          contact = { id: c.id, name: c.name, email: c.email, phone: c.phone, position: c.position, companies };
        }
      }
      const { data: outreach, error: oErr } = await db.from('mail_scheduled_sends')
        .select('id, send_at, sequence_id, step, payload').eq('account_id', account.id).eq('gmail_thread_id', threadId).eq('if_no_reply', true).eq('status', 'pending')
        .order('send_at').limit(10);
      if (oErr) throw new HttpError(500, oErr.message);
      let members: Array<{ user_id: string; name: string }> = [];
      if (account.is_shared) {
        const { data: mem, error: memErr } = await db.from('mail_account_members').select('user_id').eq('account_id', account.id);
        if (memErr) throw new HttpError(500, memErr.message);
        const ids = [account.user_id, ...(mem ?? []).map((m: { user_id: string }) => m.user_id)];
        const { data: profs } = await db.from('user_profiles').select('user_id, full_name, email').in('user_id', ids);
        const byId = new Map((profs ?? []).map((p: { user_id: string; full_name: string | null; email: string | null }) => [p.user_id, p.full_name || p.email || p.user_id]));
        members = ids.map((id) => ({ user_id: id, name: String(byId.get(id) ?? id) }));
      }
      return json({
        contact, contact_linked: !!row?.contact_id && !suggested, contact_suggested: suggested,
        assignee_user_id: row?.assignee_user_id ?? null, snoozed_until: row?.snoozed_until ?? null,
        remind_at: row?.remind_at ?? null, remind_note: row?.remind_note ?? null, remind_if_no_reply: row?.remind_if_no_reply ?? false,
        shared: account.is_shared, members,
        outreach: ((outreach ?? []) as Array<{ id: string; send_at: string; sequence_id: string | null; step: number | null; payload: { text?: string } }>)
          .map((o) => ({ id: o.id, send_at: o.send_at, sequence_id: o.sequence_id, step: o.step, preview: String(o.payload?.text ?? '').slice(0, 140) })),
      });
    }

    case 'link_contact': {
      const account = await accountFor(db, userId, String(body.account_id ?? ''));
      const threadId = String(body.thread_id ?? '');
      if (!GMAIL_ID.test(threadId)) throw new HttpError(400, 'thread_id is required');
      const contactId = body.contact_id ? String(body.contact_id) : null;
      let companyId: string | null = null;
      if (contactId) {
        const { data: c, error } = await db.from('crm_contacts').select('id, workspace_id').eq('id', contactId).maybeSingle();
        if (error) throw new HttpError(500, error.message);
        if (!c || c.workspace_id !== account.workspace_id) throw new HttpError(404, 'Contact not found in this workspace');
        const { data: link } = await db.from('crm_company_contacts').select('company_id').eq('contact_id', contactId).limit(1).maybeSingle();
        companyId = link?.company_id ?? null;
      }
      await upsertIndex(db, account, threadId, {
        contact_id: contactId, company_id: companyId,
        ...(typeof body.subject === 'string' ? { subject: body.subject.slice(0, 300) } : {}),
        ...(typeof body.sender === 'string' ? { from_address: body.sender.slice(0, 300).toLowerCase() } : {}),
      });
      return json({ ok: true });
    }

    case 'create_contact': {
      const account = await accountFor(db, userId, String(body.account_id ?? ''));
      const threadId = String(body.thread_id ?? '');
      if (!GMAIL_ID.test(threadId)) throw new HttpError(400, 'thread_id is required');
      const email = String(body.email ?? '').trim().toLowerCase();
      const name = String(body.name ?? '').trim().slice(0, 200) || email;
      if (!EMAIL_ADDRESS.test(email)) throw new HttpError(400, 'A valid email is required');
      if (!(await userHasWorkspaceCapability(db, userId, account.workspace_id, 'inbox.use'))) throw new HttpError(404, 'Workspace not found');
      const made = await findOrCreateParty(db, 'crm_contacts', account.workspace_id, { email }, {
        name, email, created_by: userId, lead_source: 'email',
      });
      if (made.status === 'unavailable') throw new HttpError(503, `Could not check for an existing contact: ${made.message}`);
      if (made.status === 'failed') throw new HttpError(500, `Could not create the contact: ${made.message}`);
      const contactId = made.id;
      const created = made.status === 'created';
      await upsertIndex(db, account, threadId, { contact_id: contactId, from_address: email });
      return json({ ok: true, contact_id: contactId, created });
    }

    case 'outreach_schedule': {
      const account = await accountFor(db, userId, String(body.account_id ?? ''));
      const threadId = String(body.thread_id ?? '');
      if (!GMAIL_ID.test(threadId)) throw new HttpError(400, 'thread_id is required');
      const steps = parseOutreachSteps(body);
      const token = await accessTokenFor(db, account);
      const t = await gmail(token, `/threads/${threadId}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Reply-To&metadataHeaders=Subject`);
      const msgs = (t.messages ?? []) as Array<Record<string, unknown>>;
      const who = outreachRecipients(msgs, account.email.toLowerCase());
      const subject = gmailHeader(msgs[0] ?? {}, 'Subject') || '(no subject)';
      await upsertIndex(db, account, threadId, { subject: subject.slice(0, 300) });
      const sequenceId = crypto.randomUUID();
      const rows = steps.map((st, i) => {
        const prepared = prepareGmailSend({ to: who.to, cc: who.cc, body: st.body, thread_id: threadId, reply_to_message_id: who.replyTo }, SCHEDULE_LIMIT_BYTES);
        return {
          user_id: userId, workspace_id: account.workspace_id, kind: 'gmail', account_id: account.id,
          payload: prepared, send_at: st.sendAt, gmail_thread_id: threadId, if_no_reply: true,
          sequence_id: sequenceId, step: i + 1,
          summary: `Follow-up${steps.length > 1 ? ` ${i + 1}/${steps.length}` : ''}: ${subject}`.slice(0, 200), recipients: prepared.to.join(', ').slice(0, 300),
        };
      });
      const { data, error } = await db.from('mail_scheduled_sends').insert(rows).select('id, send_at, step');
      if (error) throw new HttpError(500, `Could not schedule the follow-up: ${error.message}`);
      return json({ ok: true, outreach: data, sequence_id: sequenceId, to: who.to });
    }

    case 'best_time': {
      const account = await accountFor(db, userId, String(body.account_id ?? ''));
      const threadId = String(body.thread_id ?? '');
      if (!GMAIL_ID.test(threadId)) throw new HttpError(400, 'thread_id is required');
      const tz = validTimeZone(String(body.tz ?? ''));
      const token = await accessTokenFor(db, account);
      const t = await gmail(token, `/threads/${threadId}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Reply-To`);
      const who = outreachRecipients((t.messages ?? []) as Array<Record<string, unknown>>, account.email.toLowerCase());
      const list = await gmail(token, `/messages?maxResults=30&q=${encodeURIComponent(`from:${who.to[0]}`)}`);
      const ids = ((list.messages ?? []) as Array<{ id: string }>).map((m) => m.id);
      const msgs = await Promise.all(ids.map((id) => gmail(token, `/messages/${id}?format=metadata${AUTO_REPLY_GMAIL_HEADERS}`).catch(() => null)));
      const stamps = (msgs.filter(Boolean) as Array<Record<string, unknown>>)
        .filter((m) => !isAutoReplyFromHeaderList(((m.payload as { headers?: Array<{ name: string; value: string }> } | undefined)?.headers) ?? []))
        .map((m) => Number(m.internalDate ?? 0)).filter((n) => n > 0);
      return json({ ...bestSlot(stamps, tz), who: who.to[0] });
    }

    case 'outreach_cancel': {
      const account = await accountFor(db, userId, String(body.account_id ?? ''));
      const id = String(body.id ?? '');
      const sequenceId = String(body.sequence_id ?? '');
      const UUID = /^[0-9a-f-]{36}$/i;
      if (!UUID.test(id) && !UUID.test(sequenceId)) throw new HttpError(400, 'id or sequence_id is required');
      let q = db.from('mail_scheduled_sends').update({ status: 'cancelled', cancel_reason: 'user', error: 'Cancelled before it was sent.' })
        .eq('account_id', account.id).eq('if_no_reply', true).eq('status', 'pending');
      q = UUID.test(sequenceId) ? q.eq('sequence_id', sequenceId) : q.eq('id', id);
      const { data, error } = await q.select('id');
      if (error) throw new HttpError(500, `Could not cancel: ${error.message}`);
      if (!data?.length) throw new HttpError(409, 'It is already being sent, or was already cancelled.');
      return json({ ok: true });
    }

    case 'outreach': {
      const account = await accountFor(db, userId, String(body.account_id ?? ''));
      const token = await accessTokenFor(db, account);
      const { data, error } = await db.from('mail_scheduled_sends').select('id, gmail_thread_id, send_at, summary, recipients, payload, sequence_id, step')
        .eq('account_id', account.id).eq('if_no_reply', true).eq('status', 'pending').order('send_at').limit(200);
      if (error) throw new HttpError(500, error.message);
      const rows = (data ?? []) as Array<{ id: string; gmail_thread_id: string; send_at: string; summary: string | null; recipients: string | null; payload: { text?: string }; sequence_id: string | null; step: number | null }>;
      const ids = [...new Set(rows.map((r) => r.gmail_thread_id))];
      const fetched = await Promise.all(ids.map((id) => gmail(token, `/threads/${id}?format=metadata${LIST_META}`).catch(() => null)));
      const byId = new Map(fetched.filter(Boolean).map((t) => [String((t as Record<string, unknown>).id), t as Record<string, unknown>]));
      const facts = await indexFacts(db, account.id, ids);
      return json({
        threads: ids.map((id) => {
          const f = facts.get(id);
          const first = rows.find((r) => r.gmail_thread_id === id)!;
          const fallback = {
            id, subject: (first.summary ?? '').replace(/^Follow-up: /, '') || '(could not read this conversation from Gmail)',
            from: { name: null, address: first.recipients }, participants: [first.recipients ?? ''], snippet: '', date: null,
            unread: false, starred: false, message_count: 0, label_ids: [], has_attachment: false,
          };
          return {
            ...(byId.has(id) ? listRow(byId.get(id)!) : fallback), contact_id: f?.contact_id ?? null, contact_name: (f?.crm_contacts as { name?: string } | null)?.name ?? null,
            assignee_user_id: f?.assignee_user_id ?? null, snoozed_until: f?.snoozed_until ?? null,
            outreach: rows.filter((r) => r.gmail_thread_id === id).map((r) => ({ id: r.id, send_at: r.send_at, preview: String(r.payload?.text ?? '').slice(0, 140), sequence_id: r.sequence_id, step: r.step })),
          };
        }),
        next_page_token: null, estimate: ids.length,
      });
    }

    case 'snooze': {
      const account = await accountFor(db, userId, String(body.account_id ?? ''));
      const threadId = String(body.thread_id ?? '');
      if (!GMAIL_ID.test(threadId)) throw new HttpError(400, 'thread_id is required');
      const token = await accessTokenFor(db, account);
      if (body.until == null) {
        await gmail(token, `/threads/${threadId}/modify`, { method: 'POST', body: JSON.stringify({ addLabelIds: ['INBOX'] }) });
        await upsertIndex(db, account, threadId, { snoozed_until: null, snoozed_by: null, woken_at: new Date().toISOString() });
        return json({ ok: true, snoozed_until: null });
      }
      const until = new Date(String(body.until));
      const now = Date.now();
      if (Number.isNaN(until.getTime()) || until.getTime() < now + 60_000 || until.getTime() > now + 366 * 86_400_000) {
        throw new HttpError(400, 'Pick a time between a minute and a year from now');
      }
      await gmail(token, `/threads/${threadId}/modify`, { method: 'POST', body: JSON.stringify({ removeLabelIds: ['INBOX'] }) });
      await upsertIndex(db, account, threadId, {
        snoozed_until: until.toISOString(), snoozed_by: userId, woken_at: null,
        ...(typeof body.subject === 'string' ? { subject: body.subject.slice(0, 300) } : {}),
      });
      return json({ ok: true, snoozed_until: until.toISOString() });
    }

    case 'assign': {
      const account = await accountFor(db, userId, String(body.account_id ?? ''));
      if (!account.is_shared) throw new HttpError(400, 'Only a shared mailbox has assignees');
      const threadId = String(body.thread_id ?? '');
      if (!GMAIL_ID.test(threadId)) throw new HttpError(400, 'thread_id is required');
      const assignee = body.user_id ? String(body.user_id) : null;
      if (assignee && assignee !== account.user_id) {
        const { data: m, error } = await db.from('mail_account_members').select('user_id').eq('account_id', account.id).eq('user_id', assignee).maybeSingle();
        if (error) throw new HttpError(500, error.message);
        if (!m) throw new HttpError(400, 'That person does not have this mailbox');
      }
      await upsertIndex(db, account, threadId, { assignee_user_id: assignee });
      return json({ ok: true });
    }

    case 'members': {
      const account = await accountFor(db, userId, String(body.account_id ?? ''), true);
      const { data, error } = await db.from('mail_account_members').select('user_id').eq('account_id', account.id);
      if (error) throw new HttpError(500, error.message);
      return json({ is_shared: account.is_shared, member_ids: (data ?? []).map((m: { user_id: string }) => m.user_id) });
    }

    case 'share': {
      const account = await accountFor(db, userId, String(body.account_id ?? ''), true);
      const isShared = body.is_shared === true;
      const wanted = Array.isArray(body.member_ids) ? [...new Set(body.member_ids.map(String))].filter((id) => id !== userId).slice(0, 50) : [];
      if (isShared && wanted.length) {
        const { data: mem, error } = await db.from('workspace_members').select('user_id, status')
          .eq('workspace_id', account.workspace_id).in('user_id', wanted);
        if (error) throw new HttpError(500, error.message);
        const active = new Set((mem ?? []).filter((m: { status: string }) => m.status === 'active').map((m: { user_id: string }) => m.user_id));
        const outsider = wanted.find((id) => !active.has(id));
        if (outsider) throw new HttpError(400, 'Everyone you share with must be an active member of this workspace');
      }
      const { error: upErr } = await db.from('mail_accounts').update({ is_shared: isShared, updated_at: new Date().toISOString() }).eq('id', account.id);
      if (upErr) throw new HttpError(500, upErr.message);
      const { error: delErr } = await db.from('mail_account_members').delete().eq('account_id', account.id);
      if (delErr) throw new HttpError(500, delErr.message);
      if (isShared && wanted.length) {
        const { error: insErr } = await db.from('mail_account_members')
          .insert(wanted.map((id) => ({ account_id: account.id, user_id: id, added_by: userId })));
        if (insErr) throw new HttpError(500, insErr.message);
      }
      return json({ ok: true, is_shared: isShared, member_ids: isShared ? wanted : [] });
    }

    default:
      throw new HttpError(400, `Unknown action: ${action}`);
  }
}));
