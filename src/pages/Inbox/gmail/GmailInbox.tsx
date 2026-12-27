import React, { useEffect, useRef, useState } from 'react';
import { useIsMobile } from '@/hooks/use-mobile';
import { MobileFullScreen } from '../components/MobileFullScreen';
import { AlarmClock, AlertTriangle, Archive, BellRing, CalendarClock, ChevronDown, Users, FilePen, Inbox as InboxIcon, Loader2, Mail, Paperclip, Plus, Search, Send, ShieldAlert, Star, Tag, Trash2, Settings2, ShieldQuestion, X, type LucideIcon } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Textarea } from '@/components/core/ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/core/ui/dropdown-menu';
import { HubEmptyState } from '@/components/core/hub';
import { gmailApi } from '@/services/gmailApi';
import { timeAgo } from '../inboxFormat';
import { formatDate, formatTime } from '@/utils/datetime';
import { visibleModes, type InboxMode } from '../inboxModes';
import { ChannelIcon } from '../components/ChannelIcon';
import { InboxFrame, LIST_COLUMN, READER_COLUMN, rowClass } from '../components/InboxFrame';
import { EmailFormatBar, EmailPreview } from '../components/EmailFormatBar';
import { ComposerInsertMenu } from '../components/ComposerInsertMenu';
import { useFileDrop } from '../useFileDrop';
import { TrackOpensToggle, useTrackOpens } from '../components/OpenTracking';
import { GmailThreadView } from './GmailThreadView';
import { fileToAttachment } from '../composerAttachments';
import { FOLLOW_UP_VIEWS, OUTREACH_VIEW, REMINDERS_VIEW, SNOOZED_VIEW, useGmailMailbox, type GmailMailboxState } from './useGmailMailbox';

const FOLLOW_UP_TABS = [
  { id: SNOOZED_VIEW, label: 'Boomerang', empty: 'Nothing is away. Boomerang a conversation and it comes back to the top of the Inbox on the day you pick.' },
  { id: OUTREACH_VIEW, label: 'Outreach', empty: 'No follow-ups waiting. Schedule one from a conversation and it is sent on the day you pick, unless they reply first.' },
  { id: REMINDERS_VIEW, label: 'Reminders', empty: 'No reminders set.' },
];
import { GmailShareDialog } from './GmailShareDialog';
import { MailAvatar, RecipientInput } from './mailParts';
import { InboxSettingsPane, useInboxSettings } from '../components/InboxSettingsPane';
import { useMailRulesWaiting } from '../components/MailRulesPanel';
import { useAuth } from '@/contexts/AuthContext';
import { usePermissions } from '@/hooks/usePermissions';
import { ScheduledDialog, SendLaterMenu } from '../components/SendLater';
import { FollowUpOnSend, applyGmailPlan, describePlan, remindAt, type SendFollowUpPlan } from '../components/FollowUpOnSend';
import { WritingScore } from '../components/WritingScore';
import { Checkbox } from '@/components/core/ui/checkbox';
import { FollowUpStatsLine } from '../components/FollowUpStatsLine';
import { BulkFollowUp } from '../components/BulkFollowUp';

/** Gmail's own id for All Mail is the empty label. */
const ALL_MAIL = '__all_mail__';

const SYSTEM_ROWS: Array<{ id: string; label: string; icon: LucideIcon }> = [
  { id: 'INBOX', label: 'Inbox', icon: InboxIcon },
  { id: 'STARRED', label: 'Starred', icon: Star },
  { id: 'DRAFT', label: 'Drafts', icon: FilePen },
  { id: 'SENT', label: 'Sent', icon: Send },
  { id: 'SPAM', label: 'Spam', icon: ShieldAlert },
  { id: 'TRASH', label: 'Trash', icon: Trash2 },
];

const GmailThreadPane: React.FC<{ g: GmailMailboxState }> = ({ g }) => {
  const isMobile = useIsMobile();
  return (
    <MobileFullScreen
      active={isMobile && !!g.openId}
      className={`${READER_COLUMN} max-md:pt-[env(safe-area-inset-top)] ${g.openId ? 'flex' : 'hidden md:flex'}`}
    >
      <GmailThreadView g={g} />
    </MobileFullScreen>
  );
};

const ComposeGmailDialog: React.FC<{ g: GmailMailboxState; onClose: () => void }> = ({ g, onClose }) => {
  const { toast } = useToast();
  const [to, setTo] = useState<string[]>([]);
  const [cc, setCc] = useState<string[]>([]);
  const [bcc, setBcc] = useState<string[]>([]);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const [trackOpens, setTrackOpens] = useTrackOpens();
  const [followUp, setFollowUp] = useState<SendFollowUpPlan | null>(null);
  const { dragging, dropProps } = useFileDrop((dropped) => setFiles((f) => [...f, ...dropped]));
  const sendToken = useRef<string>(crypto.randomUUID());
  useEffect(() => { sendToken.current = crypto.randomUUID(); }, [to, cc, bcc, subject, body, files]);
  const send = async (sendAt?: Date) => {
    if (!g.account) return;
    if (sendAt && followUp) {
      toast({ title: 'Send now, or remove the follow-up', description: 'A follow-up starts when the message goes out, so it cannot be set on a message scheduled for later.', variant: 'destructive' });
      return;
    }
    setBusy(true);
    try {
      const input = {
        account_id: g.account.id, to, cc, bcc, subject, body, track_opens: trackOpens, client_token: sendToken.current,
        attachments: files.length ? await Promise.all(files.map(fileToAttachment)) : undefined,
      };
      if (sendAt) {
        await gmailApi.schedule({ ...input, send_at: sendAt.toISOString() });
        toast({ title: 'Email scheduled' });
      } else {
        const sent = await gmailApi.send(input);
        if (!followUp) toast({ title: 'Email sent' });
        else {
          await applyGmailPlan(g.account.id, sent.thread_id, followUp, subject).then(
            () => toast({ title: `Email sent · ${describePlan(followUp)}` }),
            (e: unknown) => toast({ title: 'Sent, but the follow-up was not set', description: (e as Error).message, variant: 'destructive' }),
          );
        }
      }
      onClose();
      void g.loadThreads();
    } catch (e) {
      toast({ title: 'Email not sent', description: (e as Error).message, variant: 'destructive' });
    } finally { setBusy(false); }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className={`max-w-2xl${dragging ? ' ring-2 ring-primary/40' : ''}`} {...dropProps}>
        <DialogHeader>
          <DialogTitle>New Email</DialogTitle>
          <DialogDescription>From {g.account?.email}. It goes out through Gmail and lands in your Sent.</DialogDescription>
        </DialogHeader>
        <div className="rounded-sm border border-hairline px-3 divide-y divide-hairline">
          <RecipientInput id="gc-to" label="To" value={to} onChange={setTo} autoFocus />
          <RecipientInput id="gc-cc" label="Cc" value={cc} onChange={setCc} />
          <RecipientInput id="gc-bcc" label="Bcc" value={bcc} onChange={setBcc} />
          <div className="flex items-center gap-2 py-1">
            <label htmlFor="gc-subject" className="text-xs text-muted-foreground w-8 shrink-0">Subj.</label>
            <input id="gc-subject" value={subject} onChange={(e) => setSubject(e.target.value)} className="flex-1 bg-transparent text-sm outline-none py-1.5" />
          </div>
        </div>
        <div className="flex items-center justify-between gap-2">
          <EmailFormatBar textareaRef={ref} value={body} onChange={setBody} preview={preview} onPreview={setPreview} />
          <ComposerInsertMenu workspaceId={g.account?.workspace_id ?? null} currentText={body} recipient={{ email: to[0] ?? null }} onInsert={(t) => setBody((d) => (d.trim() ? `${d.trimEnd()}\n\n${t}` : t))} />
          <TrackOpensToggle on={trackOpens} onChange={setTrackOpens} />
        </div>
        {preview
          ? <EmailPreview value={body} onEdit={() => setPreview(false)} />
          : <Textarea ref={ref} aria-label="Message" value={body} onChange={(e) => setBody(e.target.value)} className="min-h-[180px] resize-y" />}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label className="inline-flex items-center gap-1 cursor-pointer text-muted-foreground hover:text-foreground">
            <Paperclip className="w-3.5 h-3.5" /> Attach files
            <input type="file" multiple className="hidden" onChange={(e) => { const f = Array.from(e.target.files ?? []); setFiles((c) => [...c, ...f]); e.target.value = ''; }} />
          </label>
          {files.map((f, i) => (
            <span key={`${f.name}-${i}`} className="inline-flex items-center gap-1 rounded-sm border border-hairline bg-card px-1.5 py-0.5">
              {f.name}<button type="button" onClick={() => setFiles((c) => c.filter((_, j) => j !== i))} title="Remove"><X className="w-3 h-3" /></button>
            </span>
          ))}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <WritingScore body={body} subject={subject} className="mr-auto self-center" />
          <FollowUpOnSend value={followUp} onChange={setFollowUp} />
          <SendLaterMenu disabled={busy || !to.length || !subject.trim() || (!body.trim() && !files.length)} onPick={(d) => { void send(d); }} />
          <Button onClick={() => { void send(); }} disabled={busy || !to.length || !subject.trim() || (!body.trim() && !files.length)}>
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Send'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export const GmailInbox: React.FC<{ mode: InboxMode; setMode: (m: InboxMode) => void }> = ({ mode, setMode }) => {
  const g = useGmailMailbox();
  const { can } = usePermissions();
  const { user } = useAuth();
  const [composing, setComposing] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [showScheduled, setShowScheduled] = useState(false);
  const inboxSettings = useInboxSettings();
  const { waiting, reload: reloadWaiting } = useMailRulesWaiting(g.account?.workspace_id ?? null);
  const { accounts, account, configured } = g;
  const labelById = new Map(g.labels.map((l) => [l.id, l]));
  const userLabels = g.labels.filter((l) => l.type === 'user').sort((a, b) => a.name.localeCompare(b.name));
  const followUpView = FOLLOW_UP_VIEWS.includes(g.labelId);
  const followUpTab = FOLLOW_UP_TABS.find((t) => t.id === g.labelId);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const { toast } = useToast();
  useEffect(() => { setSelected(new Set()); }, [g.labelId, g.appliedQuery, account?.id]);
  const toggle = (id: string) => setSelected((cur) => { const next = new Set(cur); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const runBulk = async (what: SendFollowUpPlan | 'archive') => {
    if (!account || !selected.size) return;
    setBulkBusy(true);
    const ids = [...selected];
    const failed: string[] = [];
    for (const id of ids) {
      try {
        if (what === 'archive') await gmailApi.modify({ account_id: account.id, thread_id: id, remove: ['INBOX'] });
        else if (what.kind === 'remind') await gmailApi.snooze({ account_id: account.id, thread_id: id, until: remindAt(what.days).toISOString() });
        else await applyGmailPlan(account.id, id, what);
      } catch { failed.push(id); }
    }
    setBulkBusy(false);
    const done = ids.length - failed.length;
    toast(failed.length
      ? { title: `${done} of ${ids.length} done — ${failed.length} failed`, description: 'The ones that failed are still selected.', variant: 'destructive' }
      : { title: what === 'archive' ? `${done} archived` : `Follow-up set on ${done} conversation${done === 1 ? '' : 's'}` });
    setSelected(new Set(failed));
    void g.loadThreads();
  };

  const modeTabs = (
    <div role="tablist" aria-label="Inbox source" className="md:hidden flex items-center gap-3 px-3 scroll-px-3 border-b border-hairline shrink-0">
      {visibleModes(true).map((m) => (
        <button key={m.key} role="tab" aria-selected={mode === m.key} onClick={() => setMode(m.key)} className="text-xs py-2 inline-flex items-center gap-1.5"><ChannelIcon mode={m.key} className="h-3.5 w-3.5 shrink-0" />{m.label}</button>
      ))}
    </div>
  );

  if (accounts !== null && (accounts.length === 0 || !account)) {
    return (
      <InboxFrame mode={mode} setMode={setMode} isOperator>
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-card">
        {modeTabs}
        <div className="flex-1 flex items-center justify-center p-6">
          <HubEmptyState
            icon={Mail}
            title="Connect your Gmail"
            description={configured
              ? 'Read, search and answer your Gmail here, next to your customers. Your mail stays in Gmail: nothing is copied, and only you see this mailbox.'
              : 'Google is not configured on this platform yet. A platform admin adds GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET under Operations → Keys.'}
            action={configured ? <Button onClick={g.connect}><Mail className="w-4 h-4 mr-1.5" />Connect Gmail</Button> : undefined}
          />
        </div>
      </div>
      </InboxFrame>
    );
  }

  const go = (id: string) => { inboxSettings.close(); g.setQuery(''); g.setLabelId(id); };
  const views = [
    ...SYSTEM_ROWS.flatMap(({ id, label, icon }) => {
      const l = labelById.get(id);
      const row = { id, label, icon, count: id === 'INBOX' ? l?.unread : id === 'DRAFT' ? l?.total : undefined };
      return id === 'INBOX' ? [row, { id: SNOOZED_VIEW, label: 'Follow Up', icon: AlarmClock }] : [row];
    }),
    { id: ALL_MAIL, label: 'All Mail', icon: Archive },
  ];
  const activeView = inboxSettings.tab || g.appliedQuery ? undefined : followUpView ? SNOOZED_VIEW : g.labelId || ALL_MAIL;
  const activeLabel = userLabels.find((l) => l.id === g.labelId);
  const accountMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className="h-9 max-w-[15rem] gap-1.5 px-2" title={`${account?.email ?? 'Gmail'}${account?.is_shared ? ' · shared' : ''}`}>
          <MailAvatar name={account?.display_name} email={account?.email} photoUrl={account?.picture_url} className="h-6 w-6" />
          <span className="hidden truncate text-xs xl:inline">{account?.email ?? 'Loading…'}</span><ChevronDown className="w-3 h-3 shrink-0" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {(accounts ?? []).map((a) => (
          <DropdownMenuItem key={a.id} onSelect={() => g.setAccountId(a.id)}>
            <MailAvatar name={a.display_name} email={a.email} photoUrl={a.picture_url} className="h-5 w-5 mr-2 shrink-0" />
            {a.email}{a.is_shared ? ' · shared' : ''}{a.status !== 'active' ? ' (reconnect)' : ''}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => setShowScheduled(true)}><CalendarClock className="w-3.5 h-3.5 mr-1.5" />Scheduled</DropdownMenuItem>
        <DropdownMenuItem onSelect={g.connect}><Plus className="w-3.5 h-3.5 mr-1.5" />Connect another Gmail</DropdownMenuItem>
        {account?.is_owner && <DropdownMenuItem onSelect={() => setSharing(true)}><Users className="w-3.5 h-3.5 mr-1.5" />Share this mailbox…</DropdownMenuItem>}
        {account?.is_owner && <DropdownMenuItem onSelect={() => g.disconnect(account.id)}><X className="w-3.5 h-3.5 mr-1.5" />Disconnect {account.email}</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <InboxFrame
      mode={mode}
      setMode={setMode}
      isOperator
      search={{ value: g.query, onChange: (v) => { inboxSettings.close(); g.setQuery(v); }, placeholder: 'Search Gmail, or from:name' }}
      actions={(
        <>
          {waiting > 0 && (
            <Button variant="outline" size="sm" className="h-9" onClick={() => inboxSettings.open('rules')}>
              <ShieldQuestion className="w-4 h-4 mr-1.5" />To Approve <span className="ml-1.5 tabular-nums">{waiting}</span>
            </Button>
          )}
          {accountMenu}
          <Button variant="outline" size="icon" className="h-9 w-9" title="Settings" aria-label="Settings" aria-pressed={!!inboxSettings.tab}
            onClick={() => (inboxSettings.tab ? inboxSettings.close() : inboxSettings.open('rules'))}>
            <Settings2 className="w-4 h-4" />
          </Button>
          <Button size="sm" className="h-9" onClick={() => setComposing(true)} disabled={account?.status !== 'active'}><Plus className="w-4 h-4 mr-1.5" />Compose</Button>
        </>
      )}
      views={views}
      activeView={activeView}
      viewNote={activeView === 'INBOX' && labelById.get('INBOX')?.unread ? `${labelById.get('INBOX')?.unread} unread` : undefined}
      onView={(id) => go(id === ALL_MAIL ? '' : id)}
      tools={userLabels.length > 0 && !inboxSettings.tab ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" className={`h-8 max-w-[11rem] gap-1.5 text-xs ${activeLabel ? 'border-transparent bg-[hsl(var(--accent-soft))] text-[hsl(var(--accent-text))]' : ''}`}>
              <Tag className="w-3.5 h-3.5 shrink-0" /><span className="truncate">{activeLabel?.name ?? 'Labels'}</span><ChevronDown className="w-3 h-3 shrink-0" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="max-h-80 w-60 overflow-y-auto">
            <DropdownMenuRadioGroup value={activeLabel?.id ?? ''} onValueChange={(id) => go(id)}>
              {userLabels.map((l) => (
                <DropdownMenuRadioItem key={l.id} value={l.id}>
                  <Tag className="w-4 h-4 mr-2 shrink-0 text-muted-foreground" /><span className="truncate">{l.name}</span>{!!l.unread && <span className="ml-auto pl-3 text-xs tabular-nums text-muted-foreground">{l.unread}</span>}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : undefined}
    >
      {inboxSettings.tab && account ? (
        <InboxSettingsPane workspaceId={account.workspace_id} userId={user?.id ?? null} canManage={can('workspace.manage')} tab={inboxSettings.tab}
          onTab={inboxSettings.open} onClose={inboxSettings.close} onWaitingChanged={reloadWaiting} />
      ) : (<>
      <div className={`${LIST_COLUMN} ${g.openId ? 'hidden md:flex' : 'flex'}`}>
        {modeTabs}
        <div className="md:hidden p-3 border-b border-hairline bg-surface-sunken flex items-center gap-2 shrink-0">
          <div className="relative flex-1">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
            <Input value={g.query} onChange={(e) => g.setQuery(e.target.value)} placeholder="Search Gmail (from:, has:attachment…)" className="pl-9 h-9" />
          </div>
          <Button size="icon" className="h-9 w-9 shrink-0 md:hidden" onClick={() => setComposing(true)} title="Compose"><Plus className="w-4 h-4" /></Button>
        </div>
        {!g.appliedQuery && (
          <div role="tablist" aria-label="Follow Up" className={`${followUpView ? 'flex' : 'flex md:hidden'} items-center gap-3 px-3 border-b border-hairline text-xs`}>
            <button role="tab" aria-selected={g.labelId === 'INBOX'} onClick={() => g.setLabelId('INBOX')} className="py-1.5 md:hidden">Inbox</button>
            {FOLLOW_UP_TABS.map((t) => (
              <button key={t.id} role="tab" aria-selected={g.labelId === t.id} onClick={() => g.setLabelId(t.id)} className="py-1.5">{t.label}</button>
            ))}
          </div>
        )}
        {followUpView && !g.appliedQuery && <div className="px-3 py-1.5 border-b border-hairline"><FollowUpStatsLine refreshKey={g.threads.length} /></div>}
        {selected.size > 0 && account && (
          <div className="px-3 py-2 border-b border-hairline flex flex-wrap items-center gap-1.5 text-xs">
            <span className="font-medium tabular-nums mr-1">{selected.size} selected</span>
            <BulkFollowUp disabled={bulkBusy} onPlan={(plan) => { void runBulk(plan); }} />
            <Button size="sm" variant="outline" className="h-7 text-xs" disabled={bulkBusy} onClick={() => { void runBulk('archive'); }}>Archive</Button>
            {bulkBusy && <Loader2 className="w-3.5 h-3.5 animate-spin text-muted-foreground" />}
            <Button size="sm" variant="ghost" className="h-7 text-xs ml-auto" onClick={() => setSelected(new Set())}>Clear</Button>
          </div>
        )}
        {account?.is_shared && (
          <div role="tablist" aria-label="Assignment" className="flex items-center gap-3 px-3 border-b border-hairline text-xs">
            {(['all', 'mine', 'unassigned'] as const).map((k) => (
              <button key={k} role="tab" aria-selected={g.assignFilter === k} onClick={() => g.setAssignFilter(k)} className="py-1.5 capitalize">
                {k} <span className="text-muted-foreground tabular-nums">{g.assignCounts[k]}{g.nextPageToken ? '+' : ''}</span>
              </button>
            ))}
          </div>
        )}
        {account?.status === 'needs_reauth' && (
          <div className="m-3 text-xs rounded-sm border border-warning/25 bg-[hsl(var(--warning-bg))] text-warning px-3 py-2 flex items-start gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
            <span className="flex-1">Google access for {account.email} was revoked or expired.</span>
            <Button size="sm" variant="outline" className="h-6 text-xs" onClick={g.connect}>Reconnect</Button>
          </div>
        )}
        <div className="flex-1 overflow-y-auto" onScroll={(e) => {
          const el = e.currentTarget;
          if (el.scrollHeight - el.scrollTop - el.clientHeight < 200 && g.nextPageToken && !g.loadingMore) void g.loadMore();
        }}>
          {g.loadingList ? (
            <div className="flex items-center justify-center h-32 text-muted-foreground"><Loader2 className="w-5 h-5 animate-spin" /></div>
          ) : g.listError ? (
            <div className="p-4 text-sm text-destructive">Gmail did not answer: {g.listError}</div>
          ) : g.visibleThreads.length === 0 ? (
            g.appliedQuery
              ? <HubEmptyState icon={Search} variant="filtered" title="Nothing matches" description={`Gmail found nothing for “${g.appliedQuery}”.`}
                action={<Button size="sm" variant="outline" onClick={() => g.setQuery('')}>Clear search</Button>} />
              : followUpTab
              ? <HubEmptyState icon={AlarmClock} title={`No ${followUpTab.label.toLowerCase()}`} description={followUpTab.empty} />
              : <HubEmptyState icon={Mail} title="Nothing here" description="This folder is empty in Gmail." />
          ) : (
            <>
              {g.visibleThreads.map((t) => (
                <div key={t.id} className="group relative md:px-2 md:first:pt-2">
                <span className={`absolute left-3 top-1/2 -translate-y-1/2 z-10 ${selected.size > 0 || selected.has(t.id) ? 'flex' : 'hidden md:group-hover:flex'}`}>
                  <Checkbox aria-label={`Select ${t.subject}`} checked={selected.has(t.id)} onCheckedChange={() => toggle(t.id)} />
                </span>
                <button type="button" onClick={() => (selected.size > 0 ? toggle(t.id) : g.openThread(t.id))}
                  className={`${rowClass(g.openId === t.id, selected.has(t.id))} ${selected.size > 0 ? 'pl-9 pr-4' : 'px-4 md:px-3 md:group-hover:pl-9'} py-3 border-b border-hairline md:border-b-0`}>
                  <MailAvatar name={t.from.name} email={t.from.address} photoUrl={t.from.photo_url} className="h-9 w-9 mt-0.5 shrink-0" />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className={`flex-1 truncate text-xs ${t.unread ? 'text-foreground font-medium' : 'text-muted-foreground'}`}>
                        {t.participants.join(', ') || t.from.name || t.from.address}
                        {t.message_count > 1 && <span className="text-muted-foreground font-normal"> · {t.message_count}</span>}
                      </span>
                      <span className="text-[11px] text-muted-foreground shrink-0 tabular-nums">{t.date ? timeAgo(t.date) : ''}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className={`flex-1 truncate text-sm ${t.unread ? 'font-semibold text-foreground' : 'font-medium text-foreground/90'}`}>{t.subject}</span>
                      {t.unread && <span className="w-2 h-2 rounded-full bg-[hsl(var(--accent-text))] shrink-0" title="Unread" />}
                      {t.starred && <Star className="w-3.5 h-3.5 shrink-0 fill-current text-amber-700 dark:text-amber-300" />}
                    </div>
                    <div className="text-xs text-muted-foreground truncate">{t.snippet}</div>
                    {(t.has_attachment || t.contact_name || t.snoozed_until || t.remind_at || t.woken_at || t.outreach?.length) && (
                      <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11px] text-muted-foreground">
                        {t.has_attachment && <span className="inline-flex items-center gap-1 rounded-sm border border-hairline bg-card px-1.5 py-0.5"><Paperclip className="w-3 h-3" />Attachment</span>}
                        {t.contact_name && <span className="inline-flex items-center gap-1 rounded-sm border border-hairline bg-card px-1.5 py-0.5 max-w-[12rem] truncate">CRM · {t.contact_name}</span>}
                        {t.snoozed_until && <span className="inline-flex items-center gap-1 rounded-sm border border-hairline bg-card px-1.5 py-0.5"><AlarmClock className="w-3 h-3" />{formatDate(t.snoozed_until)}</span>}
                        {t.woken_at && <span className="inline-flex items-center gap-1 rounded-sm border border-hairline bg-card px-1.5 py-0.5 text-foreground"><AlarmClock className="w-3 h-3" />Back · {timeAgo(t.woken_at)}</span>}
                        {t.outreach?.map((o) => (
                          <span key={o.id} className="inline-flex items-center gap-1 rounded-sm border border-hairline bg-card px-1.5 py-0.5 max-w-[16rem] truncate" title={o.preview}>
                            <Send className="w-3 h-3" />Sends {formatDate(o.send_at)} {formatTime(o.send_at)} unless they reply
                          </span>
                        ))}
                        {t.remind_at && <span className="inline-flex items-center gap-1 rounded-sm border border-hairline bg-card px-1.5 py-0.5 max-w-[14rem] truncate"><BellRing className="w-3 h-3" />{formatDate(t.remind_at)}{t.remind_note ? ` · ${t.remind_note}` : ''}</span>}
                      </div>
                    )}
                  </div>
                </button>
                </div>
              ))}
              {g.nextPageToken && (
                <div className="p-3 flex justify-center">
                  <Button size="sm" variant="outline" onClick={g.loadMore} disabled={g.loadingMore}>
                    {g.loadingMore ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Load older'}
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      <GmailThreadPane g={g} />
      </>)}
      {composing && <ComposeGmailDialog g={g} onClose={() => setComposing(false)} />}
      {showScheduled && <ScheduledDialog onClose={() => setShowScheduled(false)} />}
      {sharing && account && <GmailShareDialog account={account} onClose={() => setSharing(false)} onSaved={() => { setSharing(false); void g.reloadAccounts(); }} />}
    </InboxFrame>
  );
};
