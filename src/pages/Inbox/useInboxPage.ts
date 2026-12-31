import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { INBOX_CARD_MAX, type InboxCardKind } from '@/modules/messaging/inboxCardKinds';
import { supabase } from '@/integrations/supabase/client';
import { messagingService, type WhatsAppNumber } from '@/modules/messaging/services/messagingService';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { castSlotFor, nameGender } from '@/utils/characterAvatar';
import { safeImageSrc } from '@/utils/safeUrl';
import { fetchDisplayProfiles } from '@/services/displayProfilesService';
import { usePermissions } from '@/hooks/usePermissions';
import { useToast } from '@/hooks/use-toast';
import { undoToastAction } from './undoToast';
import { useIsMobile } from '@/hooks/use-mobile';
import { useFilters } from '@/components/core/filters';
import { buildInboxFilters } from './inboxFilters';
import { channelForSource, inboxThreadSource } from './inboxSource';
import { inboxApi, signInboxAttachment, type InboxThread, type InboxMessage, type InboxParticipant, type WhatsAppWindow, type InboxThreadContext, type InboxLabel, type InboxThreadStatus, type InboxCatalogItem } from '@/services/inboxApi';
import { applyPlatformPlan, describePlan, type SendFollowUpPlan } from './components/FollowUpOnSend';
import { dayBucket } from './inboxFormat';
import { ParticipantLabel } from './components/InboxPrimitives';
import { emailReplyRecipients, splitAddresses } from './emailRecipients';
import { isExternalMode, modeChannels, modeSources, parseInboxMode, type InboxFolder, type InboxMode } from './inboxModes';
import { NONE_VALUE } from '@/components/core/filters';
import { bulkSummary, runBulk } from './inboxBulk';
import { formatDate, formatTime } from '@/utils/datetime';
import { useTrackOpens, type MailOpens } from './components/OpenTracking';
import { encodeAttachments } from './composerAttachments';
import { useComposerSettings } from './useComposerSettings';
import { useMailRulesWaiting } from './components/MailRulesPanel';
import { useInboxSettings } from './components/InboxSettingsPane';
import { useDetailsDock } from './useDetailsDock';
import type { InboxNavView } from './inboxViews';
import { takeComposeEmailSeed, type ComposeEmailSeed } from './composeLink';









type ProfileMap = Record<string, { full_name?: string; email?: string; avatar_url?: string }>;

/** What one open conversation looked like last time — painted at once on re-open, then refreshed. */
interface ThreadSnapshot {
  thread: InboxThread;
  participants: InboxParticipant[];
  messages: InboxMessage[];
  waWindow: WhatsAppWindow | null;
  starredIds: string[];
  opens: Record<string, MailOpens>;
  olderCursor: string | null;
  farPinned: InboxMessage | null;
  labels: Map<string, ParticipantLabel>;
  context: InboxThreadContext | null | undefined;
}
const THREAD_CACHE_MAX = 30;

/** Signed URL per channel avatar; a signed URL lives an hour, so it is reused for 50 minutes. */
const channelAvatarCache = new Map<string, { url: string | null; at: number }>();
async function channelAvatar(channelId: string): Promise<string | null> {
  const hit = channelAvatarCache.get(channelId);
  if (hit && Date.now() - hit.at < 50 * 60_000) return hit.url;
  const { data: chan } = await supabase.from('messaging_channels').select('config').eq('id', channelId).maybeSingle();
  const cfg = ((chan as { config?: Record<string, unknown> } | null)?.config ?? {}) as Record<string, unknown>;
  const url = typeof cfg.avatar_bucket === 'string' && typeof cfg.avatar_path === 'string'
    ? await signInboxAttachment({
      storage_bucket: cfg.avatar_bucket, storage_object_path: cfg.avatar_path,
    }).catch(() => null)
    : null;
  channelAvatarCache.set(channelId, { url, at: Date.now() });
  return url;
}

function buildParticipantLabels(
  participants: InboxParticipant[],
  profMap: ProfileMap,
  customerName: string,
  myUserId: string | null,
  channelAvatarUrl: string | null,
  customerPhotoUrl: string | null = null,
): Map<string, ParticipantLabel> {
  const next = new Map<string, ParticipantLabel>();
  for (const p of participants) {
    if (p.participant_type === 'member') {
      const isMe = p.user_id && p.user_id === myUserId;
      const prof = p.user_id ? profMap[p.user_id] : undefined;
      next.set(p.id, {
        // Their NAME, not "You": a shared inbox is read by the whole team.
        label: prof?.full_name || prof?.email || (isMe ? 'You' : 'Team Member'),
        kind: 'member', userId: p.user_id, avatarUrl: prof?.avatar_url ?? channelAvatarUrl,
        avatarSlot: castSlotFor(p.id, nameGender(prof?.full_name)),
      });
    } else if (p.participant_type === 'customer') {
      // Server-derived slot — never re-answered from the name, or one person gets two faces.
      next.set(p.id, { label: customerName, kind: 'customer', userId: p.user_id, avatarSlot: p.avatar_slot ?? null, avatarUrl: safeImageSrc(customerPhotoUrl) ?? undefined });
    } else {
      next.set(p.id, { label: 'Assistant', kind: 'agent', userId: null });
    }
  }
  return next;
}

type RowAction = 'done' | 'open' | 'archive' | 'restore';
const ROW_ACTION_VERB: Record<RowAction, string> = { done: 'Marked Done', open: 'Reopened', archive: 'Deleted', restore: 'Restored' };
function isRowAction(a: string): a is RowAction { return a in ROW_ACTION_VERB; }
function runRowAction(id: string, a: RowAction): Promise<unknown> {
  if (a === 'archive') return inboxApi.archiveThread(id);
  if (a === 'restore') return inboxApi.restoreThread(id);
  return inboxApi.setStatus(id, a === 'done' ? 'closed' : 'open');
}

/** A conversation with automatic outreach waiting: a chain step, or the older single follow-up message. */
function hasOutreach(t: InboxThread): boolean {
  return (t.outreach?.length ?? 0) > 0 || (!!t.follow_up_message && !!t.follow_up_at && !t.follow_up_fired_at);
}

/** When this conversation's next follow-up happens, for ordering the Follow up view. */
function followUpDue(t: InboxThread): number {
  const next = t.outreach?.[0]?.send_at ?? (t.follow_up_at && !t.follow_up_fired_at ? t.follow_up_at : null);
  return next ? Date.parse(next) : Infinity;
}

export function useInboxPage() {
  const { activeWorkspaceId, activeWorkspace, isPlatformOperator } = useWorkspace();
  const { persona } = usePermissions();
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const [myUserId, setMyUserId] = useState<string | null>(null);
  const [threads, setThreads] = useState<InboxThread[]>([]);
  const threadsRef = useRef(threads);
  threadsRef.current = threads;
  const [loadingThreads, setLoadingThreads] = useState(true);
  const [threadsFailed, setThreadsFailed] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [query, setQuery] = useState('');
  const [serverSearch, setServerSearch] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setServerSearch(query.trim().length >= 2 ? query.trim() : ''), 300);
    return () => clearTimeout(t);
  }, [query]);
  const [allWorkspaces, setAllWorkspaces] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [folder, setFolder] = useState<InboxFolder | null>(null);
  const mode = parseInboxMode(searchParams.get('src'), isPlatformOperator);
  const [statusTab, setStatusTab] = useState<InboxThreadStatus>('open');
  const [followUpKind, setFollowUpKind] = useState<'boomerang' | 'outreach'>('boomerang');
  const [sendFollowUp, setSendFollowUp] = useState<SendFollowUpPlan | null>(null);
  const [wsLabels, setWsLabels] = useState<InboxLabel[]>([]);
  /** MY starred messages on the open thread. Personal — resolved for the caller by get_thread. */
  const [starredIds, setStarredIds] = useState<Set<string>>(new Set());
  const [messageOpens, setMessageOpens] = useState<Record<string, MailOpens>>({});
  const [trackOpens, setTrackOpens] = useTrackOpens();
  /** The message being forwarded, while the destination is being chosen. */
  const [forwarding, setForwarding] = useState<InboxMessage | null>(null);
  const [canManageLabels, setCanManageLabels] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(searchParams.get('thread'));
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;
  /** Bumped on every open; a response for an older open is dropped instead of painting over the new one. */
  const openSeq = useRef(0);
  /** The thread whose transcript is on screen — an open of THAT id is a refresh, not a switch. */
  const loadedThreadId = useRef<string | null>(null);

  // One bag for every secondary dimension. `label` is a request parameter on listThreads
  // (server-applied) and `source` is half of one — it narrows the request to that source's
  // channel and then separates same-channel sources client-side. The rest are matched
  // client-side against the loaded page. Assignee options come off the loaded threads, so the
  // group def depends on them too.
  const [waNumbers, setWaNumbers] = useState<WhatsAppNumber[]>([]);
  useEffect(() => {
    if (!activeWorkspaceId) { setWaNumbers([]); return; }
    let cancelled = false;
    messagingService.whatsAppNumbers(activeWorkspaceId)
      .then((rows) => { if (!cancelled) setWaNumbers(rows); })
      .catch(() => { if (!cancelled) setWaNumbers([]); });
    return () => { cancelled = true; };
  }, [activeWorkspaceId]);
  // The groups are built before useFilters returns the values, so the active source arrives from the last render.
  const activeSourceRef = useRef<string | null>(null);
  const filterGroups = useMemo(
    () => buildInboxFilters(wsLabels, threads, myUserId ?? undefined, waNumbers, activeSourceRef.current),
    [wsLabels, threads, myUserId, waNumbers],
  );
  const { values: filterValues, setValues: setFilterValues, filtered: matchedThreads, previewCount } =
    useFilters<InboxThread>(threads, filterGroups, { urlKey: 'f' });
  const channelFilter = channelForSource(filterValues.source as string | undefined);
  const labelIds = useMemo(() => {
    const raw = filterValues.label as string | string[] | undefined;
    return Array.isArray(raw) ? raw : raw ? [raw] : [];
  }, [filterValues.label]);
  const labelFilter = labelIds.length === 1 ? labelIds[0] : null;
  // The Unread mailbox folder and the modal's Unread toggle are the same constraint.
  const unreadOnly = filterValues.unread === true;
  const setUnreadOnly = useCallback(
    (on: boolean) => setFilterValues({ ...filterValues, unread: on ? true : undefined }),
    [filterValues, setFilterValues],
  );
  const setLabelFilter = useCallback(
    (id: string | null) => setFilterValues({ ...filterValues, label: id ? [id] : undefined }),
    [filterValues, setFilterValues],
  );
  const waNumberFilter = (filterValues.wa_number as string) || null;
  const setWaNumberFilter = useCallback(
    (accountId: string | null) => setFilterValues({ ...filterValues, wa_number: accountId ?? undefined }),
    [filterValues, setFilterValues],
  );
  const sourceFilter = (filterValues.source as string) || null;
  activeSourceRef.current = sourceFilter;
  const setSourceFilter = useCallback(
    (key: string | null) => setFilterValues({ ...filterValues, source: key ?? undefined }),
    [filterValues, setFilterValues],
  );

  const [messages, setMessages] = useState<InboxMessage[]>([]);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const [participants, setParticipants] = useState<InboxParticipant[]>([]);
  const [labels, setLabels] = useState<Map<string, ParticipantLabel>>(new Map());
  const [activeThread, setActiveThread] = useState<InboxThread | null>(null);
  const [waWindow, setWaWindow] = useState<WhatsAppWindow | null>(null);
  const [context, setContext] = useState<InboxThreadContext | null>(null);
  const [loadingThread, setLoadingThread] = useState(() => !!searchParams.get('thread'));

  const [draft, setDraft] = useState('');
  const draftRef = useRef(draft);
  draftRef.current = draft;
  /** Bumped when a thread's saved draft has been read, so autosave runs even with no new keystroke. */
  const [draftReadyTick, setDraftReadyTick] = useState(0);
  const [isNote, setIsNote] = useState(false);
  const [emailCc, setEmailCc] = useState('');
  const [emailBcc, setEmailBcc] = useState('');
  const [emailCopiesOpen, setEmailCopiesOpen] = useState(false);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [emailPreview, setEmailPreview] = useState(false);
  /** Focused after "Add text to note" fills the box — the point is to type the thought next. */
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const [sending, setSending] = useState(false);
  const [attachments, setAttachments] = useState<File[]>([]);
  /** The message being answered. WhatsApp renders it as the quoted block above our reply. */
  const [replyTo, setReplyTo] = useState<InboxMessage | null>(null);
  const [aiDrafting, setAiDrafting] = useState(false);
  const [aiDraftShown, setAiDraftShown] = useState(false);
  const aiDraftText = useRef('');
  const [aiDraftAvoidHits, setAiDraftAvoidHits] = useState<string[]>([]);
  /** The member's steer for "Draft with AI" — what the reply should offer or say. Optional. */
  const [draftSteer, setDraftSteer] = useState('');
  const [draftSteerOpen, setDraftSteerOpen] = useState(false);
  /** Catalog cards queued for the next send — picked through `/product` or `/service`. */
  const [pendingCards, setPendingCards] = useState<InboxCatalogItem[]>([]);
  /**
   * The composer's slash menu: the command list while `/…` is being typed at the start of a line,
   * or the catalog picker once a command (or the toolbar button) chose a kind.
   */
  const [slashMenu, setSlashMenu] = useState<
    null
    | { mode: 'commands'; query: string; start: number; end: number }
    | { mode: 'picker'; kind: InboxCardKind }
  >(null);
  /**
   * One token per composer send, minted on the first attempt and kept across a failure. A
   * message with cards is several WhatsApp sends; if one fails after others went, the retry
   * carries the same token and inbox-api resumes the missing parts instead of storing a second
   * message and delivering the first parts twice.
   */
  const sendToken = useRef<string | null>(null);
  const seededSay = useRef<string | null>(null);
  const draftLoadedFor = useRef<string | null>(null);
  const draftSnapshot = useRef('');

  const [showNew, setShowNew] = useState(false);
  const [composeSeed, setComposeSeed] = useState<ComposeEmailSeed | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const detailsDock = useDetailsDock();
  /** Mobile: the mailbox (views, sources, labels) as a drawer — the desktop sidebar has no room there. */
  const [showMailbox, setShowMailbox] = useState(false);

  // App Launcher deep-link: /inbox?new=conversation opens the New (internal) thread dialog.
  useEffect(() => {
    if (activeWorkspaceId && searchParams.get('new') === 'conversation') {
      setShowNew(true);
      const p = new URLSearchParams(searchParams);
      p.delete('new');
      setSearchParams(p, { replace: true });
    }
  }, [activeWorkspaceId, searchParams, setSearchParams]);

  useEffect(() => {
    if (!activeWorkspaceId) return;
    const taken = takeComposeEmailSeed(searchParams);
    if (!taken) return;
    setComposeSeed(taken.seed);
    setShowNew(true);
    setSearchParams(taken.rest, { replace: true });
  }, [activeWorkspaceId, searchParams, setSearchParams]);

  /**
   * `/inbox?thread=…&say=…` seeds the composer and sends NOTHING.
   *
   * How a quote or a pay link reaches a customer on the channel they actually use. Sending it
   * from the finance screen would be posting to a customer from a surface with no sight of the
   * conversation or Meta's 24-hour window; this puts the operator in the thread with the text
   * ready, which is where both of those are already handled.
   */
  useEffect(() => {
    const say = searchParams.get('say');
    if (!say) return;
    seededSay.current = say.slice(0, 4000);
    setDraft(say.slice(0, 4000));
    setIsNote(false);
    const p = new URLSearchParams(searchParams);
    p.delete('say');
    setSearchParams(p, { replace: true });
  }, [searchParams, setSearchParams]);
  /** True while a send is in flight. See `send` — a ref, because the state read is stale there. */
  const sendInFlight = useRef(false);
  const isMobile = useIsMobile();

  /** True while the open conversation is a history entry WE pushed (mobile) — back pops it. */
  const pushedThread = useRef(false);
  const clearOpenThread = useCallback(() => {
    openSeq.current += 1;
    loadedThreadId.current = null;
    setActiveId(null);
    setActiveThread(null);
    setMessages([]);
    setShowDetails(false);
    setPendingCards([]);
    setSlashMenu(null);
    setDraftSteer('');
    setLoadingThread(false);
    sendToken.current = null;
  }, []);
  // Mobile drill-in: return from the open conversation to the thread list.
  const backToList = useCallback(() => {
    if (pushedThread.current) {
      pushedThread.current = false;
      window.history.back();
      return;
    }
    clearOpenThread();
    setSearchParams((p) => { p.delete('thread'); return p; }, { replace: true });
  }, [setSearchParams, clearOpenThread]);
  // The back gesture (or history.back above) removed `?thread=` — close what was open.
  const urlThread = searchParams.get('thread');
  useEffect(() => {
    if (!urlThread && activeIdRef.current) { pushedThread.current = false; clearOpenThread(); }
  }, [urlThread, clearOpenThread]);

  useEffect(() => { supabase.auth.getUser().then(({ data }) => setMyUserId(data.user?.id ?? null)); }, []);

  // Members (business roles + operator) get the full controls; an outsider gets read/reply only.
  const isMember = useMemo(
    () => isPlatformOperator || persona !== 'guest',
    [isPlatformOperator, persona],
  );

  const waBlocked = activeThread?.channel === 'whatsapp' && !!waWindow && !waWindow.open && !isNote;

  /**
   * `silent` is the difference between "the operator asked for a different list" and "something
   * happened in the background", and it is not cosmetic.
   */
  const listRequest = useMemo(() => ({
    ...(channelFilter ? { channel: channelFilter } : {}),
    ...(modeChannels(mode).length ? { channels: modeChannels(mode) } : {}),
    ...(folder ? { folder } : {}),
    ...(allWorkspaces && isPlatformOperator ? { scope: 'all' as const } : {}),
    ...(showArchived ? { archived: true } : {}),
    ...(labelIds.length ? { label_ids: labelIds } : {}),
    ...(serverSearch ? { search: serverSearch } : {}),
    ...(!showArchived && !folder && !unreadOnly && statusTab === 'snoozed' ? { follow_up: true, limit: 200 } : {}),
  }), [channelFilter, mode, folder, allWorkspaces, isPlatformOperator, showArchived, labelIds, serverSearch, unreadOnly, statusTab]);

  useEffect(() => { if (isExternalMode(mode)) setShowMailbox(false); }, [mode]);
  const setMode = useCallback((next: InboxMode) => {
    setSearchParams((p) => { p.delete('settings'); if (next === 'all') p.delete('src'); else p.set('src', next); return p; }, { replace: true });
    const allowed = modeSources(next);
    if (sourceFilter && allowed && !allowed.includes(sourceFilter as never)) setSourceFilter(null);
  }, [setSearchParams, sourceFilter, setSourceFilter]);

  type InboxView = 'all' | 'followup' | 'unread' | 'archived' | InboxFolder;
  const view: InboxView = showArchived ? 'archived' : folder ?? (unreadOnly ? 'unread' : statusTab === 'snoozed' ? 'followup' : 'all');
  const goToView = useCallback((next: InboxView) => {
    setShowArchived(next === 'archived');
    setFolder(next === 'starred' || next === 'sent' || next === 'drafts' ? next : null);
    if ((next === 'unread') !== unreadOnly) setUnreadOnly(next === 'unread');
    if (next === 'followup') setStatusTab('snoozed');
    else if (next === 'all' && statusTab === 'snoozed') setStatusTab('open');
  }, [unreadOnly, setUnreadOnly, statusTab]);

  const navView: InboxNavView = view === 'all' && statusTab === 'closed' ? 'done' : view;
  const goToNav = useCallback((next: InboxNavView) => {
    goToView(next === 'done' ? 'all' : next);
    if (next === 'done') setStatusTab('closed');
    if (next === 'all') setStatusTab('open');
  }, [goToView]);

  const assignmentView: 'mine' | 'unassigned' | null = filterValues.mine === true
    ? 'mine'
    : Array.isArray(filterValues.assignee) && filterValues.assignee.length === 1 && filterValues.assignee[0] === NONE_VALUE
      ? 'unassigned' : null;
  const setAssignmentView = useCallback((next: 'mine' | 'unassigned' | null) => {
    setFilterValues({
      ...filterValues,
      mine: next === 'mine' ? true : undefined,
      assignee: next === 'unassigned' ? [NONE_VALUE] : undefined,
    });
  }, [filterValues, setFilterValues]);

  const loadThreads = useCallback(async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) setLoadingThreads(true);
    try {
      const { threads, next_cursor } = await inboxApi.listThreads(listRequest);
      setThreads(threads);
      setNextCursor(next_cursor ?? null);
      setThreadsFailed(false);
    } catch (e) {
      // A background refresh that fails says nothing: the rows on screen are still the last
      // good answer, and a toast per dropped socket event would be its own kind of blink.
      if (!opts?.silent) {
        setThreadsFailed(true);
        toast({ title: 'Could not load inbox', description: (e as Error).message, variant: 'destructive' });
      }
    } finally {
      if (!opts?.silent) setLoadingThreads(false);
    }
  }, [listRequest, toast]);

  const toggleSelected = useCallback((id: string) => {
    setSelectedIds((cur) => { const next = new Set(cur); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  }, []);
  const clearSelection = useCallback(() => setSelectedIds(new Set()), []);
  useEffect(() => { setSelectedIds(new Set()); }, [listRequest]);

  const runBulkAction = useCallback(async (action: 'read' | 'done' | 'open' | 'archive' | 'restore' | 'delete_forever' | 'label' | 'assign_me' | 'follow_up', labelId?: string, plan?: SendFollowUpPlan) => {
    const byId = new Map(threads.map((t) => [t.id, t]));
    const onThread = (id: string) => (byId.get(id)?.assignees ?? []).some((a) => a.user_id === myUserId);
    const ownWorkspace = (id: string) => byId.get(id)?.workspace_id === activeWorkspaceId;
    const ids = action === 'read' ? [...selectedIds].filter(onThread)
      : action === 'delete_forever' ? [...selectedIds].filter(ownWorkspace)
      : [...selectedIds];
    const skipped = selectedIds.size - ids.length;
    if (bulkBusy || !selectedIds.size) return;
    if (!ids.length) {
      toast(action === 'read'
        ? { title: 'Nothing to mark read', description: 'You are not on any of these conversations, so they have no read state for you.' }
        : { title: 'Nothing to delete', description: 'None of these conversations belong to this workspace.' });
      return;
    }
    setBulkBusy(true);
    const verbs = { ...ROW_ACTION_VERB, read: 'Marked read', delete_forever: 'Deleted Permanently', label: 'Labelled', assign_me: 'Assigned to you', follow_up: 'Follow-Up Set' } as const;
    try {
      const r = await runBulk(ids, (id) => {
        if (action === 'read') return inboxApi.markRead(id);
        if (isRowAction(action)) return runRowAction(id, action);
        if (action === 'delete_forever') return inboxApi.deleteThreadForever(id);
        if (action === 'follow_up') return plan ? applyPlatformPlan(id, plan) : Promise.reject(new Error('No follow-up chosen'));
        if (action === 'assign_me') return myUserId ? inboxApi.setAssignee(id, myUserId) : Promise.reject(new Error('Not signed in'));
        const current = (byId.get(id)?.labels ?? []).map((l) => l.id);
        return current.includes(labelId as string) ? Promise.resolve() : inboxApi.setThreadLabels(id, [...current, labelId as string]);
      });
      const summary = bulkSummary(verbs[action], r);
      const skipNote = !skipped ? undefined
        : action === 'delete_forever' ? `${skipped} skipped: they belong to another workspace.`
        : `${skipped} skipped: you are not on them.`;
      toast({
        title: summary.title,
        description: [summary.description, skipNote].filter(Boolean).join(' ') || undefined,
        variant: summary.failed ? 'destructive' : undefined,
      });
      setSelectedIds(new Set(r.failed.map((f) => f.id)));
      await loadThreads({ silent: true });
    } finally { setBulkBusy(false); }
  }, [selectedIds, bulkBusy, threads, myUserId, activeWorkspaceId, toast, loadThreads]);

  const loadMoreThreads = useCallback(async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const { threads: more, next_cursor } = await inboxApi.listThreads({ ...listRequest, before: nextCursor });
      setThreads((cur) => [...cur, ...more.filter((t) => !cur.some((c) => c.id === t.id))]);
      setNextCursor(next_cursor ?? null);
    } catch (e) {
      toast({ title: 'Could not load more conversations', description: (e as Error).message, variant: 'destructive' });
    } finally { setLoadingMore(false); }
  }, [nextCursor, loadingMore, listRequest, toast]);

  useEffect(() => { if (!isExternalMode(mode)) void loadThreads(); }, [loadThreads, mode]);

  /** Go and get the profile photos, once, when some thread is missing one. */
  const avatarSyncDone = useRef(false);
  useEffect(() => {
    if (avatarSyncDone.current || !activeWorkspaceId || !threads.length) return;
    const missing = threads.some((t) => {
      if (t.channel !== 'whatsapp') return false;
      const wa = ((t.metadata as Record<string, unknown> | undefined)?.wa_profile ?? null) as
        Record<string, unknown> | null;
      return !wa || typeof wa.avatar_path !== 'string';
    });
    if (!missing) return;
    avatarSyncDone.current = true;
    void messagingService.syncAvatars(activeWorkspaceId)
      // Reload only when something actually landed — a no-op refresh on every inbox open is
      // a wasted round trip and a visible flicker for nothing.
      .then((r) => { if (r.stored > 0) loadThreads({ silent: true }); })
      // Never a toast: a photo failing must not interrupt reading messages. But not swallowed
      // either — a silent catch here is how "the avatars do not work" becomes unanswerable.
      .catch((e) => console.warn('[inbox] profile photo sync failed:', (e as Error).message));
  }, [threads, activeWorkspaceId, loadThreads]);

  // Workspace labels drive the filter pills + the per-thread assignment popover.
  const loadLabels = useCallback(async () => {
    if (!activeWorkspaceId) { setWsLabels([]); setCanManageLabels(false); return; }
    try {
      const { labels } = await inboxApi.listLabels(activeWorkspaceId);
      setWsLabels(labels);
    } catch { /* labels are optional chrome — never block the inbox on them */ }
    // Managing labels (create/edit/delete) is owner/admin — reuse the agent-settings can_edit gate.
    try {
      const { can_edit } = await inboxApi.getAgentSettings(activeWorkspaceId);
      setCanManageLabels(can_edit);
    } catch { setCanManageLabels(false); }
  }, [activeWorkspaceId]);
  useEffect(() => { loadLabels(); }, [loadLabels]);
  // Server-side, so a count covers every open conversation, not the loaded page. Refreshed with the list.
  const [labelCounts, setLabelCounts] = useState<Record<string, number> | null>(null);
  const hasLabels = wsLabels.length > 0;
  // What the counts depend on: which conversations carry which labels, and which are done. Not reads.
  const labelSignature = useMemo(
    () => threads.map((t) => `${t.id}:${t.status}:${(t.labels ?? []).map((l) => l.id).join(',')}`).join('|'),
    [threads],
  );
  useEffect(() => {
    if (!activeWorkspaceId || !hasLabels) { setLabelCounts(null); return; }
    let live = true;
    inboxApi.labelCounts(activeWorkspaceId)
      .then(({ counts }) => { if (live) setLabelCounts(counts); })
      .catch(() => { if (live) setLabelCounts(null); });
    return () => { live = false; };
  }, [activeWorkspaceId, hasLabels, labelSignature]);
  // A label the filter points at may be deleted — clear a dangling filter.
  useEffect(() => {
    if (!wsLabels.length || !labelIds.length) return;
    const known = labelIds.filter((id) => wsLabels.some((l) => l.id === id));
    if (known.length !== labelIds.length) setFilterValues({ ...filterValues, label: known.length ? known : undefined });
  }, [wsLabels, labelIds, filterValues, setFilterValues]);

  const threadCache = useRef(new Map<string, ThreadSnapshot>());

  const applySnapshot = useCallback((snap: ThreadSnapshot) => {
    setOlderCursor(snap.olderCursor);
    setFarPinned(snap.farPinned);
    setActiveThread(snap.thread);
    setParticipants(snap.participants);
    setMessages(snap.messages);
    setWaWindow(snap.waWindow);
    setStarredIds(new Set(snap.starredIds));
    setMessageOpens(snap.opens);
    setLabels(snap.labels);
    if (snap.context !== undefined) setContext(snap.context);
  }, []);

  const openThread = useCallback(async (id: string) => {
    const seq = ++openSeq.current;
    const stale = () => seq !== openSeq.current;
    const refresh = loadedThreadId.current === id;
    setActiveId(id);
    if (!refresh) {
      loadedThreadId.current = null;
      // On a phone, opening from the list is a page in the history, so the back gesture closes it.
      const push = isMobile && !new URLSearchParams(window.location.search).has('thread');
      if (push) pushedThread.current = true;
      setSearchParams((p) => { p.set('thread', id); return p; }, { replace: !push });
      // The composer's queued cards, slash menu, AI steer and send token belong to the thread they
      // were started on — carried over, three products picked for one customer go to the next.
      setPendingCards([]);
      setSlashMenu(null);
      setDraftSteer('');
      setDraftSteerOpen(false);
      sendToken.current = null;
      draftLoadedFor.current = null;
      lastSeenTail.current = { id: null, count: 0 };
      setDraft('');
      setAiDraftShown(false);
      const row = threadsRef.current.find((t) => t.id === id) ?? null;
      const hit = threadCache.current.get(id);
      // A snapshot is shown only while the list says nothing has happened on the thread since.
      const cached = hit && (!row || (row.last_message_at === hit.thread.last_message_at
        && row.status === hit.thread.status && row.archived_at === hit.thread.archived_at)) ? hit : null;
      if (cached) {
        applySnapshot(cached);
        setLoadingThread(false);
      } else {
        // The list row already holds the header — name, source, labels — so it paints now.
        setActiveThread(row);
        setMessages([]);
        setParticipants([]);
        setLabels(new Map());
        setContext(null);
        setOlderCursor(null);
        setFarPinned(null);
        setWaWindow(null);
        setLoadingThread(true);
      }
    }
    const seeded = refresh ? null : seededSay.current;
    if (!refresh) seededSay.current = null;
    // `.then` is what SENDS a PostgREST query; without it this would wait behind getThread.
    const draftP = refresh && draftLoadedFor.current === id ? null : supabase.from('inbox_drafts')
      .select('body, email_cc, email_bcc').eq('thread_id', id).maybeSingle().then((r) => r);
    const contextP = isMember ? inboxApi.getThreadContext(id).catch(() => null) : Promise.resolve(null);
    try {
      const { thread, participants, messages, whatsapp_window, starred_message_ids, older_cursor, pinned_message, message_opens } = await inboxApi.getThread(id);
      if (stale()) return;
      loadedThreadId.current = id;
      setOlderCursor((cur) => (refresh && messagesRef.current.length > messages.length ? cur : older_cursor ?? null));
      setFarPinned(pinned_message ?? null);
      setActiveThread(thread);
      setParticipants(participants);
      // A refresh keeps the older pages the reader already scrolled into.
      setMessages((cur) => {
        if (!refresh || !messages.length) return messages;
        const firstAt = messages[0].created_at;
        const older = cur.filter((m) => m.created_at < firstAt && !messages.some((x) => x.id === m.id));
        return [...older, ...messages];
      });
      setWaWindow(whatsapp_window);
      setStarredIds(new Set(starred_message_ids || []));
      setMessageOpens(message_opens ?? {});
      setThreads((prev) => prev.map((t) => (t.id === id ? { ...t, unread: false } : t)));
      const firstLabels = buildParticipantLabels(participants, {}, thread.subject || 'Customer', myUserId, null, thread.counterparty_photo_url ?? null);
      if (!refresh && !threadCache.current.has(id)) setLabels(firstLabels);
      setLoadingThread(false);

      if (draftP) {
        // A reply the assistant wrote while nobody was looking — only while it still answers the
        // customer's LATEST message (`agent_draft_is_current`, derived server-side).
        const { data: saved, error: savedErr } = await draftP;
        if (stale()) return;
        if (savedErr) console.warn('[inbox] could not load the saved draft', savedErr.message);
        const typed = draftRef.current;
        if (typed && !seeded) {
          // The operator started typing before the saved draft arrived; theirs wins and is saved.
        } else if (seeded) {
          setDraft(seeded);
          setIsNote(false);
        } else if (saved && (saved.body || saved.email_cc || saved.email_bcc)) {
          setDraft(saved.body);
          setEmailCc(saved.email_cc);
          setEmailBcc(saved.email_bcc);
          if (saved.email_cc || saved.email_bcc) setEmailCopiesOpen(true);
          setIsNote(false);
        } else if (thread.agent_draft && thread.agent_draft_is_current) {
          setDraft(thread.agent_draft);
          aiDraftText.current = thread.agent_draft;
          setIsNote(false);
          setAiDraftAvoidHits(thread.agent_draft_avoid_hits ?? []);
          setAiDraftShown(true);
        }
        draftSnapshot.current = JSON.stringify(seeded
          ? [seeded, '', '']
          : saved && (saved.body || saved.email_cc || saved.email_bcc) ? [saved.body, saved.email_cc, saved.email_bcc] : ['', '', '']);
        draftLoadedFor.current = id;
        setDraftReadyTick((n) => n + 1);
      }

      const memberIds = participants
        .filter((p) => p.participant_type === 'member' && p.user_id)
        .map((p) => p.user_id as string);
      const threadChannelId = (thread.metadata as Record<string, unknown> | undefined)?.channel_id;
      const [ctx, profs, channelAvatarUrl] = await Promise.all([
        contextP,
        memberIds.length ? fetchDisplayProfiles(memberIds) : Promise.resolve([]),
        typeof threadChannelId === 'string' && threadChannelId ? channelAvatar(threadChannelId) : Promise.resolve(null),
      ]);
      if (stale()) return;
      if (isMember) setContext(ctx);
      const profMap: ProfileMap = {};
      for (const prof of profs) {
        profMap[prof.userId] = { full_name: prof.fullName ?? undefined, email: prof.email ?? undefined, avatar_url: prof.avatarUrl ?? undefined };
      }
      const nextLabels = buildParticipantLabels(participants, profMap, ctx?.contact?.name || thread.subject || 'Customer', myUserId, channelAvatarUrl, thread.counterparty_photo_url ?? null);
      setLabels(nextLabels);
      threadCache.current.delete(id);
      threadCache.current.set(id, {
        thread, participants, messages, waWindow: whatsapp_window, starredIds: starred_message_ids || [],
        opens: message_opens ?? {}, olderCursor: older_cursor ?? null, farPinned: pinned_message ?? null,
        labels: nextLabels, context: isMember ? ctx : undefined,
      });
      if (threadCache.current.size > THREAD_CACHE_MAX) {
        threadCache.current.delete(threadCache.current.keys().next().value as string);
      }
    } catch (e) {
      if (stale()) return;
      if (!refresh) setActiveThread(null);
      toast({ title: 'Could not open conversation', description: (e as Error).message, variant: 'destructive' });
    } finally {
      if (!stale()) setLoadingThread(false);
    }
  }, [setSearchParams, toast, isMember, myUserId, isMobile, applySnapshot]);

  /**
   * Per-message moods for the OPEN thread, from the cached conversation reading.
   *
   * Read straight off the thread rather than fetched: the analysis already stored it, and a
   * second request for something we hold would be a round trip per thread open.
   */
  const messageMoods = useMemo(() => {
    const sentiment = ((activeThread?.metadata as Record<string, unknown> | undefined)?.sentiment ?? null) as
      Record<string, unknown> | null;
    const map = sentiment?.message_moods;
    return (map && typeof map === 'object' ? map : {}) as Record<string, string>;
  }, [activeThread]);

  useEffect(() => { if (activeId) openThread(activeId); /* eslint-disable-next-line */ }, []);

  // Fallback: claim an inbox-conversion token that survived an email-confirmation round trip.
  useEffect(() => {
    const pending = localStorage.getItem('inbox_claim_token');
    if (!pending) return;
    (async () => {
      const { data } = await supabase.auth.getUser();
      if (!data.user) return;
      try {
        const r = await inboxApi.tokenClaim(pending, data.user.id);
        localStorage.removeItem('inbox_claim_token');
        await loadThreads();
        if (r?.thread_id) openThread(r.thread_id);
      } catch { localStorage.removeItem('inbox_claim_token'); }
    })();
    // eslint-disable-next-line
  }, []);

  // Realtime: new messages on the open thread + thread-list bumps.
  useEffect(() => {
    if (!activeId) return;
    const ch = supabase
      .channel(`inbox-thread:${activeId}`)
      .on('postgres_changes', {
        event: 'INSERT', schema: 'public', table: 'inbox_messages', filter: `thread_id=eq.${activeId}`,
      }, (payload) => {
        const m = payload.new as InboxMessage;
        setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
        threadCache.current.delete(activeId);
      })
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [activeId]);

  useEffect(() => {
    // One inbound message touches the thread row several times (preview, counters, labels);
    // a burst is one list read, not one per row event.
    let timer: ReturnType<typeof setTimeout> | null = null;
    const ch = supabase
      .channel('inbox-threads-list')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'inbox_threads' }, () => {
        // Trailing throttle, not a debounce: a busy inbox must not postpone the read for ever.
        if (timer) return;
        timer = setTimeout(() => { timer = null; void loadThreads({ silent: true }); }, 600);
      })
      .subscribe();
    return () => { if (timer) clearTimeout(timer); supabase.removeChannel(ch); };
  }, [loadThreads]);

  /** Opening a conversation lands at the BOTTOM. Every time, without animating there. */
  const listRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [olderCursor, setOlderCursor] = useState<string | null>(null);
  const [farPinned, setFarPinned] = useState<InboxMessage | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const prependAnchor = useRef<number | null>(null);
  const lastSeenTail = useRef<{ id: string | null; count: number }>({ id: null, count: 0 });
  /** False once the reader scrolls up deliberately — see the handler below. */
  const stickToBottom = useRef(true);

  const scrollToBottom = useCallback((smooth = false) => {
    const el = listRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  }, []);

  // Opening a thread: jump, and hold the bottom while attachments finish laying out. An image
  // that decodes 300ms later would otherwise push the last message back off screen.
  useEffect(() => {
    if (!activeId || loadingThread) return;
    stickToBottom.current = true;
    scrollToBottom(false);
    // Twice more across paint, for content that sizes after the first frame.
    const r1 = requestAnimationFrame(() => scrollToBottom(false));
    const t1 = setTimeout(() => scrollToBottom(false), 120);

    const el = contentRef.current ?? listRef.current;
    if (!el) return () => { cancelAnimationFrame(r1); clearTimeout(t1); };
    // Media and email frames size after paint; the CONTENT box grows with all of them.
    const ro = new ResizeObserver(() => { if (stickToBottom.current) scrollToBottom(false); });
    ro.observe(el);
    const stop = setTimeout(() => ro.disconnect(), 6000);
    return () => { cancelAnimationFrame(r1); clearTimeout(t1); clearTimeout(stop); ro.disconnect(); };
  }, [activeId, loadingThread, scrollToBottom]);

  // A new message in an already-open thread: follow it, but only if the reader is still at the
  // bottom. Yanking someone out of the history they are reading is worse than a missed message,
  // and they can see there is a new one.
  useLayoutEffect(() => {
    const el = listRef.current;
    const tail = messages[messages.length - 1]?.id ?? null;
    const prev = lastSeenTail.current;
    lastSeenTail.current = { id: tail, count: messages.length };
    if (el && prependAnchor.current !== null) {
      el.scrollTop = el.scrollHeight - prependAnchor.current;
      prependAnchor.current = null;
      return;
    }
    if (!stickToBottom.current || tail === prev.id) return;
    const oneNew = prev.id !== null && messages.length === prev.count + 1;
    scrollToBottom(oneNew);
  }, [messages, scrollToBottom]);

  const loadOlderMessages = useCallback(async () => {
    if (!activeId || !olderCursor || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const r = await inboxApi.getOlderMessages(activeId, olderCursor);
      const el = listRef.current;
      if (el) prependAnchor.current = el.scrollHeight - el.scrollTop;
      setMessages((cur) => [...r.messages.filter((m) => !cur.some((c) => c.id === m.id)), ...cur]);
      setOlderCursor(r.older_cursor ?? null);
      if (r.starred_message_ids?.length) setStarredIds((cur) => new Set([...cur, ...r.starred_message_ids!]));
      if (r.message_opens) setMessageOpens((cur) => ({ ...cur, ...r.message_opens }));
    } catch (e) {
      toast({ title: 'Could not load older messages', description: (e as Error).message, variant: 'destructive' });
    } finally { setLoadingOlder(false); }
  }, [activeId, olderCursor, loadingOlder, toast]);

  useEffect(() => {
    const threadId = activeId;
    if (!threadId || !myUserId || isNote || !isMember || aiDraftShown || draftLoadedFor.current !== threadId) return;
    const body = draft;
    const cc = emailCc;
    const bcc = emailBcc;
    const snapshot = JSON.stringify([body, cc, bcc]);
    if (snapshot === draftSnapshot.current) return;
    let pending = true;
    const save = async () => {
      pending = false;
      draftSnapshot.current = snapshot;
      const empty = !body.trim() && !cc.trim() && !bcc.trim();
      const { error } = empty
        ? await supabase.from('inbox_drafts').delete().eq('user_id', myUserId).eq('thread_id', threadId)
        : await supabase.from('inbox_drafts').upsert({
          user_id: myUserId, thread_id: threadId, body: body.slice(0, 20000), email_cc: cc, email_bcc: bcc,
          updated_at: new Date().toISOString(),
        });
      if (error) console.warn('[inbox] draft not saved', error.message);
    };
    const timer = setTimeout(() => { void save(); }, 800);
    return () => { clearTimeout(timer); if (pending) void save(); };
  }, [draft, emailCc, emailBcc, activeId, myUserId, isNote, isMember, aiDraftShown, draftReadyTick]);

  const isEmailReply = activeThread?.channel === 'email' && isMember && !isNote;
  const composerSettings = useComposerSettings(activeThread?.workspace_id, myUserId);
  const [includeSignature, setIncludeSignature] = useState(true);
  useEffect(() => { setIncludeSignature(true); }, [activeId]);
  const emailRecipients = useMemo(
    () => (activeThread?.channel === 'email' ? emailReplyRecipients(messages, activeThread.metadata as Record<string, unknown> | null) : null),
    [activeThread, messages],
  );
  useEffect(() => { setEmailCc(''); setEmailBcc(''); setEmailCopiesOpen(false); setTemplateOpen(false); setEmailPreview(false); setAttachments([]); setSendFollowUp(null); }, [activeId]);
  const replyAll = useCallback(() => {
    if (!emailRecipients?.replyAllCc.length) return;
    setEmailCc((cur) => [...new Set([...splitAddresses(cur), ...emailRecipients.replyAllCc])].join(', '));
    setEmailCopiesOpen(true);
  }, [emailRecipients]);

  const assignToMe = useCallback(async () => {
    const threadId = activeId;
    if (!threadId || !myUserId) return;
    try {
      await inboxApi.setAssignee(threadId, myUserId);
      setActiveThread((t) => (t && t.id === threadId ? { ...t, assigned_user_id: myUserId } : t));
      void openThread(threadId);
      void loadThreads({ silent: true });
    } catch (e) {
      toast({ title: 'Could not assign', description: (e as Error).message, variant: 'destructive' });
    }
  }, [activeId, myUserId, openThread, loadThreads, toast]);

  const resetComposer = useCallback(() => {
    sendToken.current = null;
    setDraft('');
    setAttachments([]);
    setPendingCards([]);
    setSlashMenu(null);
    setReplyTo(null);
    setAiDraftShown(false);
    setEmailCc('');
    setEmailBcc('');
    setEmailCopiesOpen(false);
    setEmailPreview(false);
  }, []);

  const send = useCallback(async (): Promise<boolean> => {
    if (!activeId || (!draft.trim() && !attachments.length && pendingCards.length === 0)) return false;
    // Re-entrancy guard, on a ref rather than the `sending` state.
    if (sendInFlight.current) return false;
    sendInFlight.current = true;
    setSending(true);
    if (!sendToken.current) sendToken.current = crypto.randomUUID();
    try {
      const encoded = attachments.length ? await encodeAttachments(attachments) : undefined;
      const tracked = isEmailReply && trackOpens;
      const sent = await inboxApi.sendMessage({
        thread_id: activeId,
        body: draft.trim() || undefined,
        attachments: encoded,
        message_type: isNote ? 'note' : 'text',
        // A private note quotes nothing on the platform — there is no platform message to quote.
        reply_to_message_id: !isNote && replyTo ? replyTo.id : undefined,
        // Picks only. The card the customer sees — price included — is resolved by inbox-api.
        cards: !isNote && pendingCards.length ? pendingCards.map((c) => ({ kind: c.kind, product_id: c.product_id })) : undefined,
        client_token: sendToken.current ?? undefined,
        ...(!isNote && aiDraftShown && aiDraftText.current ? { agent_draft_text: aiDraftText.current } : {}),
        ...(isEmailReply ? { email_cc: splitAddresses(emailCc), email_bcc: splitAddresses(emailBcc) } : {}),
        ...(tracked ? { track_opens: true } : {}),
        ...(isEmailReply && includeSignature ? { include_signature: true } : {}),
      });
      if (tracked && sent?.message?.id) setMessageOpens((cur) => ({ ...cur, [sent.message.id]: { count: 0, first_opened_at: null, last_opened_at: null } }));
      sendToken.current = null;
      threadCache.current.delete(activeId);
      // Another conversation may be open by now; its draft and messages are not ours to touch.
      if (loadedThreadId.current === activeId) {
        const delivered = sent?.message;
        if (delivered) setMessages((prev) => (prev.some((x) => x.id === delivered.id) ? prev : [...prev, delivered]));
        resetComposer();
      }
      if (sendFollowUp && !isNote) {
        const plan = sendFollowUp;
        setSendFollowUp(null);
        try {
          const warning = await applyPlatformPlan(activeId, plan);
          toast(warning ? { title: 'Sent — follow-up set, but it may not send', description: warning } : { title: `Sent · ${describePlan(plan)}` });
        } catch (e) {
          toast({ title: 'Sent, but the follow-up was not set', description: (e as Error).message, variant: 'destructive' });
        }
      }
      // Human takeover: a member's text reply pauses the assistant server-side — reflect it locally.
      if (!isNote && isMember && activeThread?.agent_state === 'active') {
        setActiveThread((t) => (t ? { ...t, agent_state: 'paused' } : t));
      }
      return true;
    } catch (e) {
      toast({ title: 'Send failed', description: (e as Error).message, variant: 'destructive' });
      return false;
    } finally {
      sendInFlight.current = false;
      setSending(false);
    }
  }, [activeId, draft, attachments, pendingCards, isNote, isMember, activeThread, replyTo, isEmailReply, emailCc, emailBcc, trackOpens, toast, resetComposer, includeSignature, sendFollowUp, aiDraftShown]);

  const sendAndClose = useCallback(async () => {
    const threadId = activeId;
    const boomerang = sendFollowUp?.kind === 'remind';
    if (!threadId || !(await send())) return;
    if (boomerang) { void loadThreads({ silent: true }); return; }
    try {
      await inboxApi.setStatus(threadId, 'closed');
      setActiveThread((t) => (t && t.id === threadId ? { ...t, status: 'closed' } : t));
      void loadThreads({ silent: true });
    } catch (e) {
      toast({ title: 'Sent, but not marked done', description: (e as Error).message, variant: 'destructive' });
    }
  }, [activeId, send, loadThreads, toast, sendFollowUp]);

  const [showScheduled, setShowScheduled] = useState(false);
  const inboxSettings = useInboxSettings();
  const { waiting: rulesWaiting, reload: reloadRulesWaiting } = useMailRulesWaiting(isMember ? activeWorkspaceId ?? null : null);
  const [showMessageSearch, setShowMessageSearch] = useState(false);
  useEffect(() => { setShowMessageSearch(false); }, [view, mode, labelIds.length, assignmentView]);
  const scheduleSend = useCallback(async (sendAt: Date) => {
    if (!activeId || isNote || (!draft.trim() && !attachments.length)) return;
    if (sendFollowUp) {
      toast({ title: 'Send now, or remove the follow-up', description: 'A follow-up starts when the message goes out, so it cannot be set on a message scheduled for later.', variant: 'destructive' });
      return;
    }
    if (pendingCards.length) {
      toast({ title: 'Catalog cards cannot be scheduled', description: 'Send them now, or remove them to schedule the text.', variant: 'destructive' });
      return;
    }
    setSending(true);
    try {
      const encoded = attachments.length ? await encodeAttachments(attachments) : undefined;
      await inboxApi.scheduleMessage({
        thread_id: activeId, send_at: sendAt.toISOString(), body: draft.trim() || undefined, attachments: encoded,
        reply_to_message_id: replyTo ? replyTo.id : undefined,
        ...(isEmailReply ? { email_cc: splitAddresses(emailCc), email_bcc: splitAddresses(emailBcc), track_opens: trackOpens, include_signature: includeSignature } : {}),
      });
      toast({ title: 'Scheduled', description: `It goes out ${formatDate(sendAt.toISOString())} ${formatTime(sendAt.toISOString())}.` });
      resetComposer();
    } catch (e) {
      toast({ title: 'Could not schedule', description: (e as Error).message, variant: 'destructive' });
    } finally { setSending(false); }
  }, [activeId, isNote, draft, attachments, pendingCards, replyTo, isEmailReply, emailCc, emailBcc, trackOpens, toast, resetComposer, includeSignature, sendFollowUp]);

  // "Help me write" — the assistant drafts the next reply into the composer for review/edit/send.
  // The steer, when the member typed one, tells it WHAT the reply should do.
  const aiSuggest = useCallback(async () => {
    if (!activeId) return;
    setAiDrafting(true);
    setDraftSteerOpen(false);
    try {
      const { draft: suggestion, avoid_hits } = await inboxApi.suggestReply(activeId, draftSteer);
      setDraft(suggestion);
      aiDraftText.current = suggestion;
      setIsNote(false);
      setAiDraftAvoidHits(avoid_hits ?? []);
      setAiDraftShown(true);
    } catch (e) {
      toast({ title: 'Could not draft a reply', description: (e as Error).message, variant: 'destructive' });
    } finally {
      setAiDrafting(false);
    }
  }, [activeId, draftSteer, toast]);

  /**
   * `/product` chosen (by Enter, Tab or click): drop exactly the token that opened the menu —
   * wherever in the draft it was typed — and open the picker.
   */
  const chooseSlashCommand = useCallback((kind: InboxCardKind) => {
    setSlashMenu((menu) => {
      if (menu?.mode === 'commands') {
        const { start, end } = menu;
        setDraft((d) => d.slice(0, start) + d.slice(end));
      }
      return { mode: 'picker', kind };
    });
  }, []);

  const togglePendingCard = useCallback((item: InboxCatalogItem) => {
    setPendingCards((cur) => {
      if (cur.some((c) => c.product_id === item.product_id)) return cur.filter((c) => c.product_id !== item.product_id);
      if (cur.length >= INBOX_CARD_MAX) return cur;
      return [...cur, item];
    });
  }, []);

  /*
   * The five things you can do TO one message, beyond replying to it.
   *
   * All five re-open the thread rather than patching a message in place. A pin, a star and a
   * removal each change what the transcript should render, and re-reading is one request against
   * a screen the operator is already looking at — where a hand-maintained local copy is how a
   * pinned banner ends up disagreeing with the message it names.
   */
  const togglePin = useCallback(async (m: InboxMessage, pinned: boolean) => {
    if (!activeId) return;
    try {
      await inboxApi.pinMessage(activeId, m.id, pinned);
      void openThread(activeId);
    } catch (e) { toast({ title: 'Could not pin', description: (e as Error).message, variant: 'destructive' }); }
  }, [activeId, openThread, toast]);

  const toggleStar = useCallback(async (m: InboxMessage, starred: boolean) => {
    if (!activeId) return;
    // Optimistic, and only here: a star is mine alone, so there is no other reader to disagree
    // with, and a bookmark that waits for a round trip feels broken.
    setStarredIds((prev) => {
      const next = new Set(prev);
      if (starred) next.add(m.id); else next.delete(m.id);
      return next;
    });
    try {
      await inboxApi.starMessage(activeId, m.id, starred);
    } catch (e) {
      setStarredIds((prev) => {
        const next = new Set(prev);
        if (starred) next.delete(m.id); else next.add(m.id);
        return next;
      });
      toast({ title: 'Could not star', description: (e as Error).message, variant: 'destructive' });
    }
  }, [activeId, toast]);

  const deleteMessage = useCallback(async (m: InboxMessage) => {
    if (!activeId || !confirm('Remove this message from the conversation? The customer still has it.')) return;
    try {
      await inboxApi.deleteMessage(activeId, m.id);
      // Said plainly, because the obvious reading of "removed" is the wrong one: the customer
      // still has it. WhatsApp gives us no unsend, and an operator who thinks they retracted
      // something they did not will act on that belief.
      toast({
        title: 'Removed from this inbox',
        description: 'It stays on the recipient\'s phone — WhatsApp gives us no way to unsend it.',
      });
      void openThread(activeId);
    } catch (e) { toast({ title: 'Could not remove', description: (e as Error).message, variant: 'destructive' }); }
  }, [activeId, openThread, toast]);

  /*
   * "Add text to note" — the message, quoted into a private note in the composer.
   *
   * It fills the box rather than writing the note, because the point of pulling a customer's
   * words into a note is to say something ABOUT them. Posting the quote on its own would leave
   * the operator with a note nobody needed and the thought still untyped.
   */
  const addToNote = useCallback((m: InboxMessage) => {
    if (!m.body) return;
    const quoted = m.body.split('\n').map((line) => `> ${line}`).join('\n');
    setIsNote(true);
    setDraft((d) => (d ? `${quoted}\n\n${d}` : `${quoted}\n\n`));
    composerRef.current?.focus();
  }, []);

  // Archive (soft-delete) / restore the open thread.
  const archiveActive = useCallback(async () => {
    if (!activeThread) return;
    try {
      await inboxApi.archiveThread(activeThread.id);
      threadCache.current.delete(activeThread.id);
      toast({ title: 'Moved to Archived', description: 'Restorable for 30 days, then permanently deleted.' });
      backToList();
      loadThreads();
    } catch (e) { toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' }); }
  }, [activeThread, toast, backToList, loadThreads]);

  const restoreActive = useCallback(async () => {
    if (!activeThread) return;
    try {
      await inboxApi.restoreThread(activeThread.id);
      threadCache.current.delete(activeThread.id);
      toast({ title: 'Conversation restored' });
      setActiveThread({ ...activeThread, archived_at: null, status: 'open' });
      loadThreads();
    } catch (e) { toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' }); }
  }, [activeThread, toast, loadThreads]);

  const quickAction = useCallback(async (id: string, action: RowAction) => {
    const row = threadsRef.current.find((t) => t.id === id);
    if (!row) return;
    const at = threadsRef.current.indexOf(row);
    const leaves = action === 'archive' || action === 'restore';
    const putBack = () => setThreads((cur) => (leaves
      ? (cur.some((t) => t.id === id) ? cur : [...cur.slice(0, at), row, ...cur.slice(at)])
      : cur.map((t) => (t.id === id ? { ...t, status: row.status } : t))));
    setThreads((cur) => (leaves
      ? cur.filter((t) => t.id !== id)
      : cur.map((t) => (t.id === id ? { ...t, status: action === 'done' ? 'closed' : 'open' } : t))));
    threadCache.current.delete(id);
    try {
      await runRowAction(id, action);
    } catch (e) {
      putBack();
      toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' });
      return;
    }
    toast({
      title: ROW_ACTION_VERB[action],
      action: undoToastAction(() => {
        threadCache.current.delete(id);
        const undo = leaves ? runRowAction(id, action === 'archive' ? 'restore' : 'archive') : inboxApi.setStatus(id, row.status);
        putBack();
        undo.catch((e: Error) => {
          toast({ title: 'Could not undo', description: e.message, variant: 'destructive' });
          void loadThreads({ silent: true });
        });
      }),
    });
  }, [toast, loadThreads]);

  const deleteForeverActive = useCallback(async () => {
    if (!activeThread) return;
    try {
      await inboxApi.deleteThreadForever(activeThread.id);
      threadCache.current.delete(activeThread.id);
      toast({ title: 'Conversation deleted permanently' });
      backToList();
      loadThreads();
    } catch (e) { toast({ title: 'Could not delete', description: (e as Error).message, variant: 'destructive' }); }
  }, [activeThread, toast, backToList, loadThreads]);

  const visibleThreads = useMemo(() => {
    let list = matchedThreads;
    const q = query.trim().toLowerCase();
    if (q && query.trim() !== serverSearch) list = list.filter((t) =>
      (t.subject || '').toLowerCase().includes(q) || (t.last_message_preview || '').toLowerCase().includes(q));
    // Folder + status semantics: Unread ignores status (the unread predicate itself already ran
    // in the filter matcher); Archived is its own view; otherwise the Open / Follow-up (snoozed) /
    // Done (closed) tab narrows the working set.
    if (view === 'followup') {
      list = list.filter((t) => (followUpKind === 'outreach' ? hasOutreach(t) : t.status === 'snoozed' && !hasOutreach(t)))
        .sort((a, b) => followUpDue(a) - followUpDue(b));
    } else if (!unreadOnly && !showArchived && !folder) list = list.filter((t) => t.status === statusTab);
    return list;
  }, [matchedThreads, query, serverSearch, unreadOnly, showArchived, folder, statusTab, view, followUpKind]);

  const followUpCounts = useMemo(() => {
    if (view !== 'followup') return null;
    return {
      outreach: matchedThreads.filter(hasOutreach).length,
      boomerang: matchedThreads.filter((t) => t.status === 'snoozed' && !hasOutreach(t)).length,
    };
  }, [view, matchedThreads]);

  // Threads grouped into Today / Yesterday / This week / Earlier for the email-client day headers.
  const groupedThreads = useMemo(() => {
    if (view === 'followup') {
      return visibleThreads.length ? [[followUpKind === 'outreach' ? 'Sends next' : 'Comes back next', visibleThreads] as const] : [];
    }
    const order = ['Today', 'Yesterday', 'This week', 'Earlier'];
    const buckets = new Map<string, InboxThread[]>();
    for (const t of visibleThreads) {
      const k = dayBucket(t.last_message_at);
      const arr = buckets.get(k) || [];
      arr.push(t);
      buckets.set(k, arr);
    }
    return order.filter((k) => buckets.has(k)).map((k) => [k, buckets.get(k)!] as const);
  }, [visibleThreads, view, followUpKind]);

  // The open thread's labels (kept fresh from the list, which carries labels per thread).
  const activeThreadLabels = useMemo(
    () => threads.find((t) => t.id === activeId)?.labels || [],
    [threads, activeId],
  );

  const inboxUnread = useMemo(
    () => (showArchived ? 0 : threads.filter((t) => t.unread).length),
    [threads, showArchived],
  );

  const unfiltered = !assignmentView && !filterValues.assignee && !sourceFilter && !String(query ?? '').trim();
  const more = nextCursor ? '+' : '';
  const assignmentCounts = unfiltered
    ? { mine: `${threads.filter((t) => t.assigned_user_id === myUserId).length}${more}`, unassigned: `${threads.filter((t) => !t.assigned_user_id).length}${more}` }
    : null;

  const threadTotal = nextCursor ? `${threads.length}+` : String(threads.length);

  const isCommentThread = activeThread?.channel === 'social'
    && (activeThread.metadata as Record<string, unknown> | null)?.social_kind === 'comments';

  const handlePrivateReply = async (m: InboxMessage) => {
    if (!activeId) return;
    const body = window.prompt('Send this person a private DM instead of replying under the post:');
    if (!body?.trim()) return;
    try {
      await inboxApi.commentPrivateReply(activeId, m.id, body.trim());
      toast({ title: 'Sent privately', description: 'They received it as a direct message.' });
      await openThread(activeId);
    } catch (e: any) {
      // One shot per comment, inside a window — a failure here is final, not a retry prompt.
      toast({ title: 'Private reply not delivered', description: e?.message ?? String(e), variant: 'destructive' });
    }
  };

  const handleToggleHidden = async (m: InboxMessage, hidden: boolean) => {
    if (!activeId) return;
    try {
      await inboxApi.setCommentHidden(activeId, m.id, hidden);
      toast({ title: hidden ? 'Comment hidden' : 'Comment visible again' });
      await openThread(activeId);
    } catch (e: any) {
      toast({ title: 'Could not update the comment', description: e?.message ?? String(e), variant: 'destructive' });
    }
  };

  // Falls back to the SOURCE, which is the one thing always known about a subject-less thread —
  // "WhatsApp contact" beats "Conversation", and so does "Public profile enquiry".
  const threadDisplayName = (t: InboxThread) => t.subject || `${inboxThreadSource(t).label} conversation`;

  const activeCount = participants.filter((p) => p.status === 'active').length;

  /*
   * The most recently pinned message, for the banner above the transcript.
   *
   * The LATEST rather than a list: a pin means "read this first", and a stack of six of them is
   * a second inbox. Older pins keep their marker on the message itself, so nothing is lost —
   * the banner is the one the team was asked to look at most recently.
   */
  const pinnedMessage = useMemo(() => {
    const pinned = messages
      .filter((m) => {
        const at = (m.metadata as Record<string, unknown> | undefined)?.pinned_at;
        return typeof at === 'string' && !!at;
      })
      .sort((a, b) => String((b.metadata as Record<string, unknown>).pinned_at)
        .localeCompare(String((a.metadata as Record<string, unknown>).pinned_at)));
    return pinned[0] ?? farPinned;
  }, [messages, farPinned]);

  // The per-thread member action cluster (AI toggle, settings, add teammate,
  // status). Reused inline in the desktop header and inside the mobile details
  // sheet so the controls stay reachable without crowding the mobile header.


  return {
    activeWorkspaceId,
    activeWorkspace,
    waNumbers,
    waNumberFilter,
    setWaNumberFilter,
    isPlatformOperator,
    persona,
    toast,
    searchParams,
    setSearchParams,
    myUserId,
    setMyUserId,
    threads,
    setThreads,
    loadingThreads,
    threadsFailed,
    setLoadingThreads,
    query,
    setQuery,
    allWorkspaces,
    setAllWorkspaces,
    showArchived,
    setShowArchived,
    statusTab,
    setStatusTab,
    followUpKind,
    setFollowUpKind,
    sendFollowUp,
    setSendFollowUp,
    followUpCounts,
    wsLabels,
    setWsLabels,
    starredIds,
    setStarredIds,
    messageOpens,
    trackOpens,
    setTrackOpens,
    forwarding,
    setForwarding,
    canManageLabels,
    setCanManageLabels,
    activeId,
    setActiveId,
    filterGroups,
    filterValues,
    setFilterValues,
    matchedThreads,
    previewCount,
    channelFilter,
    labelFilter,
    labelIds,
    mode,
    setMode,
    view,
    goToView,
    navView,
    goToNav,
    assignmentCounts,
    detailsDock,
    folder,
    assignmentView,
    setAssignmentView,
    nextCursor,
    loadingMore,
    loadMoreThreads,
    selectedIds,
    toggleSelected,
    clearSelection,
    setSelectedIds,
    runBulkAction,
    quickAction,
    bulkBusy,
    unreadOnly,
    setUnreadOnly,
    setLabelFilter,
    sourceFilter,
    setSourceFilter,
    messages,
    setMessages,
    participants,
    setParticipants,
    labels,
    setLabels,
    activeThread,
    setActiveThread,
    waWindow,
    setWaWindow,
    context,
    setContext,
    loadingThread,
    setLoadingThread,
    draft,
    setDraft,
    isNote,
    setIsNote,
    composerRef,
    sending,
    setSending,
    attachments,
    setAttachments,
    replyTo,
    setReplyTo,
    isEmailReply,
    emailRecipients,
    emailCc,
    setEmailCc,
    emailBcc,
    setEmailBcc,
    emailCopiesOpen,
    setEmailCopiesOpen,
    replyAll,
    templateOpen,
    setTemplateOpen,
    scheduleSend,
    showScheduled,
    setShowScheduled,
    inboxSettings,
    rulesWaiting,
    reloadRulesWaiting,
    showMessageSearch,
    setShowMessageSearch,
    emailPreview,
    setEmailPreview,
    aiDrafting,
    setAiDrafting,
    aiDraftShown,
    setAiDraftShown,
    aiDraftAvoidHits,
    draftSteer,
    setDraftSteer,
    draftSteerOpen,
    setDraftSteerOpen,
    pendingCards,
    setPendingCards,
    slashMenu,
    setSlashMenu,
    sendToken,
    showNew,
    setShowNew,
    composeSeed,
    setComposeSeed,
    showAdd,
    setShowAdd,
    showDetails,
    setShowDetails,
    showMailbox,
    setShowMailbox,
    sendInFlight,
    isMobile,
    backToList,
    isMember,
    waBlocked,
    loadThreads,
    avatarSyncDone,
    loadLabels,
    labelCounts,
    openThread,
    messageMoods,
    listRef,
    contentRef,
    olderCursor,
    loadingOlder,
    loadOlderMessages,
    stickToBottom,
    scrollToBottom,
    send,
    sendAndClose,
    discardDraft: resetComposer,
    composerSettings,
    includeSignature,
    setIncludeSignature,
    assignToMe,
    aiSuggest,
    chooseSlashCommand,
    togglePendingCard,
    togglePin,
    toggleStar,
    deleteMessage,
    addToNote,
    archiveActive,
    restoreActive,
    deleteForeverActive,
    visibleThreads,
    groupedThreads,
    activeThreadLabels,
    inboxUnread,
    threadTotal,
    isCommentThread,
    handlePrivateReply,
    handleToggleHidden,
    threadDisplayName,
    activeCount,
    pinnedMessage,
  };
}

export type InboxPageState = ReturnType<typeof useInboxPage>;
