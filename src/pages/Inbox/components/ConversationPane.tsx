import React, { useEffect, useState } from 'react';
import { Loader2, MessageSquare, User as UserIcon, ArrowLeft, Archive, Pin, CalendarClock, AlertTriangle, Clock } from 'lucide-react';
import { MobileFullScreen } from './MobileFullScreen';
import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import { HubLoadFailed } from '@/components/core/hub';
import { inboxThreadSource } from '../inboxSource';
import { formatDate, formatTime } from '@/utils/datetime';
import { inboxApi } from '@/services/inboxApi';
import { avatarTint } from '../inboxFormat';
import { LabelChips, SourceTag, ThreadAvatar } from './InboxPrimitives';
import { MessageBubble } from './MessageBubble';
import { EmailMessageCard } from './EmailMessageCard';
import { AttachmentActionsProvider } from './AttachmentActions';
import type { InboxPageState } from '../useInboxPage';
import { InboxComposer } from './InboxComposer';
import { useInboxComposerModel } from '../composerModel';
import { ConversationActions } from './ConversationActions';
import { READER_COLUMN } from './InboxFrame';

export const ConversationPane: React.FC<{ s: InboxPageState }> = ({ s }) => {
  const {
    toast,
    myUserId,
    starredIds,
    messageOpens,
    setForwarding,
    activeId,
    messages,
    labels,
    activeThread,
    loadingThread,
    replyTo,
    setReplyTo,
    setShowDetails,
    detailsDock,
    threads,
    nextCursor,
    filterValues,
    setFilterValues,
    goToNav,
    navView,
    query,
    backToList,
    isMember,
    loadThreads,
    assignToMe,
    openThread,
    messageMoods,
    context,
    listRef,
    contentRef,
    olderCursor,
    loadingOlder,
    loadOlderMessages,
    stickToBottom,
    togglePin,
    toggleStar,
    deleteMessage,
    addToNote,
    activeThreadLabels,
    isCommentThread,
    handlePrivateReply,
    handleToggleHidden,
    threadDisplayName,
    activeCount,
    pinnedMessage,
    isMobile,
  } = s;
  const openDetails = () => { if (detailsDock.wide) detailsDock.toggle(); else setShowDetails(true); };
  const waiting = threads.filter((t) => t.waiting_on === 'us' && t.status === 'open').length;
  const fullScreen = isMobile && !!activeId;
  const composerModel = useInboxComposerModel(s);
  const showMemberControls = isMember && !!activeThread;
  // Only the newest handoff of an unowned thread offers "Assign to me"; older cards are history.
  const lastHandoffId = [...messages].reverse().find((m) => m.message_type === 'system' && (m.metadata as Record<string, unknown> | null)?.agent_handoff)?.id ?? null;
  const isEmail = activeThread?.channel === 'email';
  const [openMail, setOpenMail] = useState<Set<string>>(new Set());
  useEffect(() => { setOpenMail(new Set()); }, [activeId]);
  const mailIds = isEmail ? messages.filter((x) => x.message_type === 'text' || x.message_type === 'agent').map((x) => x.id) : [];
  const lastMailId = mailIds[mailIds.length - 1];
  return (
    <MobileFullScreen
      active={fullScreen}
      className={`${READER_COLUMN} ${activeId ? 'flex' : 'hidden md:flex'}`}
    >
      {!activeThread ? (
        <div className="flex-1 flex flex-col items-center justify-center text-muted-foreground text-sm gap-2">
          {activeId && loadingThread ? <Loader2 className="w-5 h-5 animate-spin" /> : activeId ? (
            <>
              <HubLoadFailed what="This conversation" onRetry={() => void openThread(activeId)} className="pb-3" />
              <Button variant="ghost" onClick={backToList}><ArrowLeft className="w-4 h-4" />Back to the List</Button>
            </>
          ) : (
            <>
          <MessageSquare className="w-10 h-10 opacity-30" />
          {navView === 'all' && waiting > 0 && !query.trim() && filterValues.needs_reply !== true ? (
            <>
              <p className="text-base text-foreground">
                <span className="tabular-nums">{waiting}{nextCursor ? '+' : ''}</span> conversation{waiting === 1 ? ' is' : 's are'} waiting for your answer
              </p>
              <Button size="sm" variant="outline" onClick={() => { goToNav('all'); setFilterValues({ ...filterValues, needs_reply: true }); }}>
                <Clock className="w-4 h-4 mr-1.5" />Show Only Those
              </Button>
            </>
          ) : 'Select a conversation to read it'}
            </>
          )}
        </div>
      ) : (
        <>
          <div className="px-1.5 md:px-4 pb-2 pt-[calc(0.5rem+env(safe-area-inset-top))] md:py-3 border-b border-hairline bg-card flex items-center md:flex-wrap gap-2 md:gap-x-3 shrink-0">
            {/* Mobile: back to the conversation list */}
            <button
              type="button"
              onClick={backToList}
              aria-label="Back to conversations"
              className="md:hidden shrink-0 h-11 w-9 flex items-center justify-center rounded-sm text-foreground active:bg-surface-hover"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            {/* The avatar and the name open the customer's details, like the Profile button. */}
            <button
              type="button"
              onClick={openDetails}
              title="Customer profile — contact, quotes, invoices & projects"
              aria-label={`Open the profile for ${threadDisplayName(activeThread)}`}
              className="shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ThreadAvatar
                thread={activeThread}
                name={threadDisplayName(activeThread)}
                className="h-9 w-9 md:h-10 md:w-10"
                fallbackClassName={`text-sm ${avatarTint(threadDisplayName(activeThread))}`}
                showMood
              />
            </button>
            <div className="flex-1 min-w-0 md:min-w-[7rem]">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={openDetails}
                  title="Customer profile — contact, quotes, invoices & projects"
                  className="min-w-0 truncate text-left text-[15px] font-semibold rounded-sm hover:underline decoration-hairline underline-offset-2"
                >
                  {threadDisplayName(activeThread)}
                </button>
                {activeThread.archived_at && (
                  <Badge variant="neutral" className="text-[10px] shrink-0"><Archive className="w-2.5 h-2.5" />Archived</Badge>
                )}
              </div>
              {/* Here the source DOES get a tag: it stands alone with room around it, and
                  this is the one place that has to answer "what am I about to reply on"
                  before the operator starts typing. */}
              <div className="hidden md:flex items-center gap-1.5 flex-wrap mt-1">
                <SourceTag source={inboxThreadSource(activeThread)} />
                {activeCount > 2 && <span className="text-xs text-muted-foreground">{activeCount} participants</span>}
                <LabelChips labels={activeThreadLabels} />
              </div>
              <div className="md:hidden text-xs text-muted-foreground truncate leading-tight">
                {inboxThreadSource(activeThread).label}
                {activeCount > 2 ? ` · ${activeCount} participants` : ''}
              </div>
            </div>
            {/* Desktop: inline member controls. Mobile: collapsed into the details sheet. */}
            {showMemberControls && <div className="hidden md:flex flex-wrap items-center gap-1.5 md:max-lg:order-last md:max-lg:w-full"><ConversationActions s={s} /></div>}
            <Button
              variant="outline" size="sm"
              onClick={openDetails}
              title="Customer profile — contact, quotes, invoices & projects"
              aria-label="Customer profile"
              aria-pressed={detailsDock.wide ? detailsDock.open : undefined}
              className="shrink-0 gap-1.5 md:h-9 md:max-[1799px]:w-9 md:max-[1799px]:p-0 aria-pressed:border-transparent aria-pressed:bg-[hsl(var(--accent-soft))] aria-pressed:text-[hsl(var(--accent-text))] max-md:h-10 max-md:w-10 max-md:p-0 max-md:border-0"
            >
              <UserIcon className="w-4 h-4" /> <span className="hidden sm:inline md:hidden min-[1800px]:inline">Profile</span>
            </Button>
          </div>

          {activeThread.follow_up_at && !activeThread.follow_up_fired_at && (
            /* Above the scroller, like the pin: a follow-up you cannot see is the shelf
               this feature exists to replace. It states the three things that decide what
               to do — when, what you wrote to your future self, and whether a message is
               going out on its own. */
            <div className="shrink-0 flex items-start gap-2 px-4 py-2 border-b border-hairline
                            bg-[hsl(var(--warning-bg))] text-warning">
              <CalendarClock className="w-3.5 h-3.5 mt-0.5 shrink-0" />
              <div className="min-w-0 flex-1 text-xs">
                <div className="font-medium">
                  Following up {formatDate(activeThread.follow_up_at)} at {formatTime(activeThread.follow_up_at)}
                  {activeThread.follow_up_message ? ' — sending automatically' : ''}
                </div>
                {activeThread.follow_up_note && (
                  <div className="opacity-90 truncate">{activeThread.follow_up_note}</div>
                )}
              </div>
              <button
                type="button"
                className="text-xs underline underline-offset-2 shrink-0"
                onClick={async () => {
                  try {
                    await inboxApi.clearFollowUp(activeThread.id);
                    void openThread(activeThread.id);
                    loadThreads({ silent: true });
                  } catch (e) {
                    toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' });
                  }
                }}
              >
                Cancel
              </button>
            </div>
          )}
          {activeThread.follow_up_error && (
            /* The chase did NOT go out. Louder than the banner above and kept until the
               next follow-up is set, because the operator now has to do by hand the thing
               they scheduled — and the commonest reason (Meta's 24h window) is fixable
               only by them. */
            <div className="shrink-0 flex items-start gap-2 px-4 py-2 border-b border-hairline
                            bg-destructive/10 text-destructive text-xs">
              <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
              <span className="min-w-0 flex-1">
                Your follow-up message was not sent — {activeThread.follow_up_error}
              </span>
            </div>
          )}
          {pinnedMessage && (
            <button
              type="button"
              onClick={() => {
                const el = document.getElementById(`inbox-msg-${pinnedMessage.id}`);
                const box = listRef.current;
                if (!el || !box) return;
                // Measured rather than `scrollIntoView`, which this file bars: the
                // open-at-the-bottom fix exists because a `scrollIntoView` keyed on
                // `messages` fought the initial scroll, and keeping the API out is what
                // stops that shape returning. Deltas of two rects need no positioned
                // ancestor and no assumption about layout.
                const delta = el.getBoundingClientRect().top - box.getBoundingClientRect().top;
                box.scrollTop += delta - 24;
                // Reading it counts as reading it: the operator has left the bottom
                // deliberately, and auto-scroll must not yank them back on the next message.
                stickToBottom.current = false;
              }}
              className="shrink-0 w-full text-left flex items-start gap-2 px-4 py-2
                         border-b border-hairline bg-surface-sunken hover:bg-surface-hover
                         transition-colors"
              title="Jump to the pinned message"
            >
              <Pin className="w-3.5 h-3.5 mt-0.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1">
                <span className="block text-xs text-muted-foreground">
                  Pinned
                </span>
                <span className="block text-xs truncate">
                  {pinnedMessage.body
                    || (pinnedMessage.attachments?.length ? 'Attachment' : 'Message')}
                </span>
              </span>
            </button>
          )}

          <div
            ref={listRef}
            className="flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-3 py-3 md:p-4"
            onScroll={(e) => {
              // "Near enough" rather than exact: a fractional scrollHeight (any zoom level,
              // any sub-pixel row height) never satisfies an equality check, so an exact
              // test would decide the reader had scrolled up while they sat at the bottom.
              const el = e.currentTarget;
              stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
              if (el.scrollTop < 120 && olderCursor && !loadingOlder) void loadOlderMessages();
            }}
          >
            <AttachmentActionsProvider value={isMember ? {
              workspaceId: activeThread.workspace_id,
              customer: context?.contact
                ? { type: 'contact', id: context.contact.id, label: context.contact.name || context.contact.email || 'Contact', sub: context.contact.email ?? undefined }
                : null,
              subject: activeThread.subject ?? null,
              threadId: activeThread.id,
              senderEmail: context?.contact?.email ?? null,
            } : null}>
            <div ref={contentRef} className="space-y-3">
            {olderCursor && !loadingThread && (
              <div className="flex justify-center py-1">
                <Button size="sm" variant="ghost" className="h-7 text-xs text-muted-foreground" disabled={loadingOlder} onClick={() => { void loadOlderMessages(); }}>
                  {loadingOlder ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Load Earlier Messages'}
                </Button>
              </div>
            )}
            {isEmail && !loadingThread && (
              <h1 className="font-sans text-xl sm:text-2xl font-semibold leading-tight break-words pb-1">
                {activeThread.subject || threadDisplayName(activeThread)}
              </h1>
            )}
            {loadingThread ? (
              <MessageSkeleton />
            ) : messages.map((m) => (isEmail && (m.message_type === 'text' || m.message_type === 'agent') ? (
              <EmailMessageCard
                key={m.id} m={m}
                info={m.sender_participant_id ? labels.get(m.sender_participant_id) : undefined}
                ours={(() => {
                  const info = m.sender_participant_id ? labels.get(m.sender_participant_id) : undefined;
                  return activeThread.thread_type !== 'internal'
                    ? (info?.kind === 'member' || info?.kind === 'agent')
                    : (info?.userId != null && info.userId === myUserId);
                })()}
                collapsed={m.id !== lastMailId && !openMail.has(m.id)}
                onToggle={m.id === lastMailId ? undefined : () => setOpenMail((cur) => {
                  const n = new Set(cur);
                  if (n.has(m.id)) n.delete(m.id); else n.add(m.id);
                  return n;
                })}
                starred={starredIds.has(m.id)}
                opens={messageOpens[m.id]}
                onAttachmentsRepaired={() => { void openThread(activeThread.id); }}
                onReplyTo={(msg) => setReplyTo(msg)}
                onReact={async (msg, emoji) => {
                  try {
                    await inboxApi.reactMessage(activeThread.id, msg.id, emoji);
                    void openThread(activeThread.id);
                  } catch (e) {
                    toast({ title: 'Could not react', description: (e as Error).message, variant: 'destructive' });
                  }
                }}
                onForward={isMember ? (msg) => setForwarding(msg) : undefined}
                onTogglePin={isMember ? togglePin : undefined}
                onToggleStar={toggleStar}
                onAddToNote={isMember ? addToNote : undefined}
                onDelete={isMember ? deleteMessage : undefined}
              />
            ) : (
              <MessageBubble
                key={m.id} m={m}
                info={m.sender_participant_id ? labels.get(m.sender_participant_id) : undefined}
                myUserId={myUserId}
                // Keyed by message id, resolved server-side from the model's indices — the
                // client never re-derives that mapping, because an off-by-one here paints the
                // wrong bubble, which looks like a working feature giving a wrong answer.
                mood={messageMoods[m.id]}
                isCustomerThread={activeThread.thread_type !== 'internal'}
                onTakeOver={isMember && myUserId && !activeThread.assigned_user_id && m.id === lastHandoffId ? () => { void assignToMe(); } : undefined}
                onAttachmentsRepaired={() => { void openThread(activeThread.id); }}
                onReplyTo={(msg) => setReplyTo(msg)}
                onReact={async (msg, emoji) => {
                  try {
                    await inboxApi.reactMessage(activeThread.id, msg.id, emoji);
                    void openThread(activeThread.id);
                  } catch (e) {
                    toast({ title: 'Could not react', description: (e as Error).message, variant: 'destructive' });
                  }
                }}
                onPrivateReply={isCommentThread && isMember ? handlePrivateReply : undefined}
                onToggleHidden={isCommentThread && isMember ? handleToggleHidden : undefined}
                // Member-only, all of them except the star: forwarding writes into another
                // conversation, pinning and removing change what the whole team sees. A star
                // is nobody else's business, so a customer on a shared thread keeps it.
                onForward={isMember ? (msg) => setForwarding(msg) : undefined}
                onTogglePin={isMember ? togglePin : undefined}
                onToggleStar={toggleStar}
                starred={starredIds.has(m.id)}
                onAddToNote={isMember ? addToNote : undefined}
                onDelete={isMember ? deleteMessage : undefined}
              />
            )))}
            </div>
            </AttachmentActionsProvider>
          </div>

          {/* Composer */}
          {composerModel && (
            <InboxComposer
              m={composerModel}
              context={isEmail ? (() => {
                const shown = (replyTo && mailIds.includes(replyTo.id) ? replyTo : null)
                  ?? messages.find((x) => x.id === lastMailId);
                if (!shown) return null;
                const info = shown.sender_participant_id ? labels.get(shown.sender_participant_id) : undefined;
                return (
                  <EmailMessageCard
                    m={shown} info={info} collapsed={false}
                    ours={activeThread.thread_type !== 'internal' ? (info?.kind === 'member' || info?.kind === 'agent') : (info?.userId != null && info.userId === myUserId)}
                    onAddToNote={isMember ? addToNote : undefined}
                  />
                );
              })() : undefined}
            />
          )}
        </>
      )}
    </MobileFullScreen>
  );
};

const MessageSkeleton: React.FC = () => (
  <div className="space-y-3 animate-pulse" aria-label="Loading messages" role="status">
    {['w-2/3', 'w-1/2 ml-auto', 'w-3/5', 'w-2/5 ml-auto', 'w-1/2'].map((w, i) => (
      <div key={i} className={`h-12 rounded-md bg-surface-sunken ${w}`} />
    ))}
  </div>
);
