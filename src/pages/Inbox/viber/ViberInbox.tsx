import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, EyeOff, Loader2, MessageCircle, MoreVertical, Search, Smartphone } from 'lucide-react';
import { useIsMobile } from '@/hooks/use-mobile';
import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/core/ui/alert-dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/core/ui/dropdown-menu';
import { HubEmptyState } from '@/components/core/hub';
import { VIBER_PAGE, viberApi, viberDeviceState, type ViberChat, type ViberDevice, type ViberMessage } from '@/services/viberApi';
import { formatDate, formatTime } from '@/utils/datetime';
import { MobileFullScreen } from '../components/MobileFullScreen';
import { NavRow } from '../components/InboxPrimitives';
import { MailAvatar } from '../gmail/mailParts';
import { timeAgo } from '../inboxFormat';
import { visibleModes, type InboxMode } from '../inboxModes';
import { ViberSetupDialog, type NewViberDevice } from './ViberSetupDialog';

const REFRESH_MS = 20_000;

export const ViberInbox: React.FC<{ mode: InboxMode; setMode: (m: InboxMode) => void }> = ({ mode, setMode }) => {
  const isMobile = useIsMobile();
  const { toast } = useToast();
  const [devices, setDevices] = useState<ViberDevice[] | null>(null);
  const [chats, setChats] = useState<ViberChat[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<'chats' | 'hidden'>('chats');
  const [query, setQuery] = useState('');
  const [mentioning, setMentioning] = useState<Set<string>>(new Set());
  const [openId, setOpenId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ViberMessage[]>([]);
  const [hasOlder, setHasOlder] = useState(false);
  const [loadingThread, setLoadingThread] = useState(false);
  const [setup, setSetup] = useState(false);
  // Held here, not in the dialog: connecting swaps this page's layout, and the key is never shown again.
  const [created, setCreated] = useState<NewViberDevice | null>(null);
  const [deleting, setDeleting] = useState<ViberChat | null>(null);
  const openRef = useRef<string | null>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);

  const refresh = useCallback(async () => {
    try {
      const [d, c] = await Promise.all([viberApi.devices(), viberApi.chats()]);
      setDevices(d);
      setChats(c);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
      setDevices((cur) => cur ?? []);
    }
  }, []);

  const loadThread = useCallback(async (id: string, silent: boolean) => {
    if (!silent) { setLoadingThread(true); setMessages([]); }
    try {
      const page = await viberApi.messages(id);
      if (openRef.current !== id) return;
      setMessages((cur) => {
        if (!silent) return page;
        const fresh = new Set(page.map((m) => m.id));
        return [...cur.filter((m) => !fresh.has(m.id)), ...page];
      });
      if (!silent) setHasOlder(page.length === VIBER_PAGE);
      const last = page[page.length - 1];
      if (last) {
        await viberApi.markRead(id, last.received_at);
        setChats((cur) => cur.map((c) => (c.id === id ? { ...c, unread_count: 0 } : c)));
      }
    } catch (e) {
      if (!silent) toast({ title: 'Could not open the chat', description: (e as Error).message, variant: 'destructive' });
    } finally {
      if (!silent && openRef.current === id) setLoadingThread(false);
    }
  }, [toast]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      if (document.hidden) return;
      void refresh();
      if (openRef.current) void loadThread(openRef.current, true);
    }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [refresh, loadThread]);

  const term = query.trim();
  useEffect(() => {
    setMentioning(new Set());
    if (term.length < 2) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      viberApi.chatsMentioning(term).then(
        (ids) => { if (!cancelled) setMentioning(new Set(ids)); },
        (e: Error) => { if (!cancelled) toast({ title: 'Message search failed', description: e.message, variant: 'destructive' }); },
      );
    }, 300);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [term, toast]);

  const lastId = messages[messages.length - 1]?.id;
  useEffect(() => {
    const el = paneRef.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [lastId]);

  const open = (id: string | null) => {
    openRef.current = id;
    stickToBottom.current = true;
    setOpenId(id);
    if (id) void loadThread(id, false);
    else setMessages([]);
  };
  const loadOlder = async () => {
    if (!openId || !messages[0]) return;
    try {
      const page = await viberApi.messages(openId, messages[0].received_at);
      if (openRef.current !== openId) return;
      setMessages((cur) => [...page, ...cur]);
      setHasOlder(page.length === VIBER_PAGE);
    } catch (e) {
      toast({ title: 'Could not load older messages', description: (e as Error).message, variant: 'destructive' });
    }
  };
  const act = async (fn: () => Promise<void>, done: string) => {
    try { await fn(); toast({ title: done }); await refresh(); } catch (e) {
      toast({ title: 'That did not work', description: (e as Error).message, variant: 'destructive' });
    }
  };

  const modeTabs = (
    <div role="tablist" aria-label="Inbox source" className="flex items-center gap-3 px-3 border-b border-hairline shrink-0 overflow-x-auto">
      {visibleModes(true).map((m) => (
        <button key={m.key} role="tab" aria-selected={mode === m.key} onClick={() => setMode(m.key)} className="text-xs py-2 shrink-0">{m.label}</button>
      ))}
    </div>
  );
  const setupDialog = setup && <ViberSetupDialog devices={devices ?? []} created={created} onCreated={setCreated} onChanged={refresh} onClose={() => setSetup(false)} />;

  if (devices !== null && !error && devices.length === 0 && chats.length === 0) {
    return (
      <div className="dashboard-card md:col-span-12 flex-1 min-h-0 flex flex-col overflow-hidden p-0">
        {modeTabs}
        <div className="flex-1 flex items-center justify-center p-6">
          <HubEmptyState icon={Smartphone} title="Connect your Viber phone"
            description="Read new Viber messages here. Your Android phone forwards them, and only you see them."
            action={<Button onClick={() => setSetup(true)}><Smartphone className="w-4 h-4 mr-1.5" />Connect a phone</Button>} />
        </div>
        {setupDialog}
      </div>
    );
  }

  const inView = chats.filter((c) => c.is_hidden === (view === 'hidden'));
  const shown = term ? inView.filter((c) => c.title.toLowerCase().includes(term.toLowerCase()) || mentioning.has(c.id)) : inView;
  const unread = chats.filter((c) => !c.is_hidden && c.unread_count > 0).length;
  const hiddenCount = chats.filter((c) => c.is_hidden).length;
  const active = chats.find((c) => c.id === openId) ?? null;
  const live = (devices ?? []).some((d) => viberDeviceState(d) === 'live');
  const goTo = (v: 'chats' | 'hidden') => { setView(v); open(null); };

  return (
    <>
      <aside className="dashboard-card md:col-span-3 lg:col-span-2 hidden md:flex flex-col overflow-hidden p-0">
        {modeTabs}
        <nav className="p-2 space-y-0.5">
          <NavRow icon={<MessageCircle className="w-4 h-4 shrink-0" />} label="Chats" active={view === 'chats'} count={unread ? String(unread) : null} emphasiseCount onClick={() => goTo('chats')} />
          <NavRow icon={<EyeOff className="w-4 h-4 shrink-0" />} label="Hidden" active={view === 'hidden'} count={hiddenCount ? String(hiddenCount) : null} onClick={() => goTo('hidden')} />
          <NavRow icon={<Smartphone className="w-4 h-4 shrink-0" />} label="Phone" active={false} onClick={() => setSetup(true)} />
        </nav>
      </aside>

      <div className={`dashboard-card md:col-span-4 lg:col-span-3 flex-1 min-h-0 md:flex-none flex-col overflow-hidden p-0 ${openId ? 'hidden md:flex' : 'flex'}`}>
        <div className="md:hidden">{modeTabs}</div>
        <div className="p-3 border-b border-hairline bg-surface-sunken flex items-center gap-2 shrink-0">
          <div className="relative flex-1">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
            <Input aria-label="Search Viber" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search chats and messages" className="pl-9 h-9" />
          </div>
          <Button size="icon" variant="outline" className="h-9 w-9 shrink-0 md:hidden" aria-label="Hidden chats" aria-pressed={view === 'hidden'} onClick={() => goTo(view === 'hidden' ? 'chats' : 'hidden')}><EyeOff className="w-4 h-4" /></Button>
          <Button size="icon" variant="outline" className="h-9 w-9 shrink-0 md:hidden" aria-label="Phone" onClick={() => setSetup(true)}><Smartphone className="w-4 h-4" /></Button>
        </div>
        {devices !== null && !error && !live && (
          <div className="m-3 text-xs rounded-sm border border-warning/25 bg-[hsl(var(--warning-bg))] text-warning px-3 py-2 flex items-start gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
            <span className="flex-1">{devices.length ? 'The phone has not checked in lately. New messages may be missing.' : 'No phone is connected. New messages will not arrive.'}</span>
            <Button size="sm" variant="outline" className="h-6 text-xs" onClick={() => setSetup(true)}>Check</Button>
          </div>
        )}
        <div className="flex-1 overflow-y-auto">
          {devices === null ? (
            <div className="flex items-center justify-center h-32 text-muted-foreground"><Loader2 className="w-5 h-5 animate-spin" /></div>
          ) : error ? (
            <div className="p-4 text-sm text-destructive">Could not load Viber: {error}</div>
          ) : shown.length === 0 ? (
            term
              ? <HubEmptyState icon={Search} variant="filtered" title="Nothing matches" description={`No chat or message has “${term}”.`}
                action={<Button size="sm" variant="outline" onClick={() => setQuery('')}>Clear search</Button>} />
              : view === 'hidden'
              ? <HubEmptyState icon={EyeOff} title="No hidden chats" description="Hide a chat from its menu and its new messages are no longer saved."
                action={<Button size="sm" variant="outline" onClick={() => goTo('chats')}>Back to chats</Button>} />
              : <HubEmptyState icon={MessageCircle} title="No messages yet" description="The next Viber message your phone receives appears here."
                action={<Button size="sm" variant="outline" onClick={() => setSetup(true)}>Check the phone</Button>} />
          ) : shown.map((c) => (
            <button key={c.id} type="button" onClick={() => open(c.id)}
              className={`w-full text-left px-4 py-3 flex gap-3 border-b border-hairline border-l-2 transition-colors ${openId === c.id ? 'bg-surface-hover border-l-primary' : 'border-l-transparent hover:bg-surface-hover'}`}>
              <MailAvatar name={c.title} className="h-9 w-9 mt-0.5 shrink-0" />
              <span className="flex-1 min-w-0">
                <span className="flex items-center gap-2">
                  <span className={`flex-1 truncate text-sm ${c.unread_count ? 'font-semibold' : 'font-medium text-foreground/90'}`}>{c.title}</span>
                  <span className="text-[11px] text-muted-foreground shrink-0 tabular-nums">{c.last_message_at ? timeAgo(c.last_message_at) : ''}</span>
                </span>
                <span className="flex items-center gap-2">
                  <span className="flex-1 text-xs text-muted-foreground truncate">{c.last_message_preview}</span>
                  {c.unread_count > 0 && <span className="text-[11px] rounded-xs bg-primary text-primary-foreground px-1.5 tabular-nums shrink-0">{c.unread_count}</span>}
                </span>
              </span>
            </button>
          ))}
        </div>
      </div>

      <MobileFullScreen active={isMobile && !!openId}
        className={`md:dashboard-card md:col-span-5 lg:col-span-7 flex-1 min-h-0 flex-col overflow-hidden p-0 md:p-0 max-md:pt-[env(safe-area-inset-top)] ${openId ? 'flex' : 'hidden md:flex'}`}>
        {!active ? (
          <div className="flex-1 flex items-center justify-center text-sm text-muted-foreground">Pick a chat to read it.</div>
        ) : (
          <>
            <div className="px-3 py-2 border-b border-hairline bg-surface-sunken flex items-center gap-2 shrink-0">
              <Button variant="ghost" size="icon" className="h-9 w-9 md:hidden" aria-label="Back" onClick={() => open(null)}><ArrowLeft className="w-4 h-4" /></Button>
              <MailAvatar name={active.title} className="h-8 w-8 shrink-0" />
              <span className="flex-1 min-w-0 text-sm font-medium truncate">{active.title}</span>
              <DropdownMenu>
                <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" className="h-9 w-9" aria-label="Chat actions"><MoreVertical className="w-4 h-4" /></Button></DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => {
                    void act(() => viberApi.setHidden(active.id, !active.is_hidden), active.is_hidden ? 'Chat is back in the list' : 'Chat hidden. New messages are not saved.');
                    open(null);
                  }}>
                    {active.is_hidden ? 'Show this chat again' : 'Hide and stop saving'}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setDeleting(active)}>Delete from here</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            <div ref={paneRef} className="flex-1 min-h-0 overflow-y-auto p-4 space-y-2"
              onScroll={(e) => {
                const el = e.currentTarget;
                stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
              }}>
              {hasOlder && <div className="flex justify-center"><Button size="sm" variant="outline" onClick={() => { void loadOlder(); }}>Load older</Button></div>}
              {loadingThread && <div className="flex justify-center py-8 text-muted-foreground"><Loader2 className="w-5 h-5 animate-spin" /></div>}
              {messages.map((m) => (
                <div key={m.id} className="max-w-[80%] w-fit rounded-sm border border-hairline bg-surface-sunken px-3 py-2">
                  <p className="text-sm whitespace-pre-wrap break-words">{m.body}</p>
                  <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">{formatDate(m.received_at)} {formatTime(m.received_at)}</p>
                </div>
              ))}
            </div>
            <div className="px-4 py-2.5 border-t border-hairline bg-surface-sunken text-xs text-muted-foreground shrink-0">Read only. Answer in Viber on your phone.</div>
          </>
        )}
      </MobileFullScreen>

      {setupDialog}
      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this chat from here?</AlertDialogTitle>
            <AlertDialogDescription>The copy of “{deleting?.title}” is erased and cannot be restored. Viber on your phone is not touched, and a new message starts the chat again.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => {
              const c = deleting;
              if (!c) return;
              open(null);
              void act(() => viberApi.deleteChat(c.id), 'Chat deleted');
            }}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};
