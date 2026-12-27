import React from 'react';
import { Sheet, SheetContent, SheetTitle } from '@/components/core/ui/sheet';
import { scopedFilterValue } from '@/components/core/filters';
import { ForwardDialog } from './components/MessageBubble';
import { DetailsRail } from './components/DetailsRail';
import { NewThreadDialog } from './components/NewThreadDialog';
import { AddParticipantDialog } from './components/AddParticipantDialog';
import { useInboxPage } from './useInboxPage';
import { ConversationPane } from './components/ConversationPane';
import { ThreadListPane } from './components/ThreadListPane';
import { InboxSidebar } from './components/InboxSidebar';
import { InboxFrame } from './components/InboxFrame';
import { InboxActions, InboxTools } from './components/InboxTools';
import { INBOX_VIEWS, type InboxNavView } from './inboxViews';
import { ConversationActions } from './components/ConversationActions';
import { GmailInbox } from './gmail/GmailInbox';
import { ViberInbox } from './viber/ViberInbox';
import { isExternalMode } from './inboxModes';
import { ScheduledDialog } from './components/SendLater';
import { InboxSettingsPane } from './components/InboxSettingsPane';
import { usePermissions } from '@/hooks/usePermissions';
import { MessageSearchPanel } from './components/MessageSearchPanel';

const InboxPage: React.FC = () => {
  const s = useInboxPage();
  const { can } = usePermissions();
  const {
    activeWorkspaceId,
    mode,
    setMode,
    showScheduled,
    setShowScheduled,
    inboxSettings,
    reloadRulesWaiting,
    showMessageSearch,
    setShowMessageSearch,
    wsLabels,
    isPlatformOperator,
    threads,
    query,
    setQuery,
    navView,
    goToNav,
    inboxUnread,
    nextCursor,
    detailsDock,
    forwarding,
    setForwarding,
    activeId,
    filterValues,
    labelFilter,
    messages,
    participants,
    labels,
    activeThread,
    context,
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
    isMobile,
    isMember,
    loadThreads,
    openThread,
  } = s;
  const showMemberControls = isMember && !!activeThread;
  const unread = navView === 'all' && inboxUnread > 0 ? `${inboxUnread}${nextCursor ? '+' : ''}` : undefined;
  const views = INBOX_VIEWS.map((v) => ({
    ...v,
    count: v.id === 'unread' ? unread : undefined,
  }));
  const details = activeThread && (
    <DetailsRail
      key={activeThread.id}
      thread={activeThread}
      context={context}
      participants={participants}
      labels={labels}
      isMember={isMember}
      // The channel tab derives the 24-hour service window from the last INBOUND
      // message, so it needs the transcript, not just the thread row.
      messages={messages}
      // Approving writes a `system` message onto the thread; reopen so the transcript
      // shows it without the member having to click away and back.
      onIntakeChanged={() => { void openThread(activeThread.id); }}
      onOpenThread={(id) => { setShowDetails(false); void openThread(id); }}
      onClose={detailsDock.wide ? detailsDock.toggle : undefined}
    />
  );
  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {mode === 'gmail' ? <GmailInbox mode={mode} setMode={setMode} /> : mode === 'viber' ? <ViberInbox mode={mode} setMode={setMode} /> : (
        <InboxFrame
          mode={mode}
          setMode={setMode}
          isOperator={isPlatformOperator}
          search={{ value: query, onChange: (v) => { inboxSettings.close(); setShowMessageSearch(false); setQuery(v); }, placeholder: 'Search conversations' }}
          actions={<InboxActions s={s} />}
          views={views}
          activeView={inboxSettings.tab || showMessageSearch ? undefined : navView}
          viewNote={unread && !inboxSettings.tab && !showMessageSearch ? `${unread} unread` : undefined}
          onView={(id) => { inboxSettings.close(); setShowMessageSearch(false); goToNav(id as InboxNavView); }}
          tools={inboxSettings.tab || showMessageSearch ? undefined : <InboxTools s={s} />}
        >
          {inboxSettings.tab && isMember && activeWorkspaceId ? (
            <InboxSettingsPane workspaceId={activeWorkspaceId} userId={s.myUserId} canManage={can('workspace.manage')} tab={inboxSettings.tab}
              onTab={inboxSettings.open} onClose={inboxSettings.close} onWaitingChanged={reloadRulesWaiting}
              onLabelsChanged={() => { s.loadLabels(); void loadThreads({ silent: true }); }} />
          ) : showMessageSearch && activeWorkspaceId ? (
            <MessageSearchPanel
              workspaceId={activeWorkspaceId}
              labels={wsLabels}
              initialQuery={query.trim()}
              initialChannels={mode === 'whatsapp' ? ['whatsapp'] : []}
              onOpenThread={(id) => { setShowMessageSearch(false); void openThread(id); }}
              onClose={() => setShowMessageSearch(false)}
            />
          ) : (
            <>
              <ThreadListPane s={s} />
              <ConversationPane s={s} />
              {details && detailsDock.wide && detailsDock.open && (
                <aside aria-label="Customer profile" className="flex w-[21rem] shrink-0 flex-col overflow-hidden border-l border-hairline bg-card">{details}</aside>
              )}
            </>
          )}
        </InboxFrame>
      )}

      {isMobile && !isExternalMode(mode) && (
        <Sheet open={showMailbox} onOpenChange={setShowMailbox}>
          <SheetContent side="left" className="p-0 w-[85vw] max-w-xs bg-card">
            <SheetTitle className="sr-only">Mailbox</SheetTitle>
            <InboxSidebar s={s} />
          </SheetContent>
        </Sheet>
      )}
      {showScheduled && <ScheduledDialog onClose={() => setShowScheduled(false)} />}
      {showNew && activeWorkspaceId && (
        <NewThreadDialog
          workspaceId={activeWorkspaceId}
          initialMode={
            composeSeed || scopedFilterValue(filterValues, 'source') === 'email'
              ? 'email'
              : scopedFilterValue(filterValues, 'source') === 'whatsapp' || mode === 'whatsapp'
                ? 'whatsapp'
                : scopedFilterValue(filterValues, 'thread_type') === 'customer' || scopedFilterValue(filterValues, 'source') === 'customer'
                ? 'customer'
                : 'team'
          }
          scopedLabelId={labelFilter}
          emailSeed={composeSeed}
          onClose={() => { setShowNew(false); setComposeSeed(null); }}
          onCreated={(id) => { setShowNew(false); setComposeSeed(null); loadThreads(); openThread(id); }}
        />
      )}
      <ForwardDialog
        message={forwarding}
        threads={threads}
        currentThreadId={activeId}
        onClose={() => setForwarding(null)}
        // The destination thread is where the message now IS, so it moves to the top of the
        // list — refreshed silently, since the operator did not ask to look at a spinner.
        onForwarded={() => { void loadThreads({ silent: true }); }}
      />
      {showAdd && activeThread && (
        <AddParticipantDialog
          thread={activeThread}
          onClose={() => setShowAdd(false)}
          onAdded={() => { setShowAdd(false); openThread(activeThread.id); }}
        />
      )}

      {/* The details slide over the conversation where there is no room beside it (from below on a
          phone, with the member controls its header has no room for). */}
      {activeThread && !detailsDock.wide && (
        <Sheet open={showDetails} onOpenChange={setShowDetails}>
          <SheetContent
            side={isMobile ? 'bottom' : 'right'}
            className={`p-0 bg-card overflow-hidden flex flex-col ${isMobile ? 'h-[85vh] rounded-t-2xl' : 'h-full w-full sm:max-w-md'}`}
          >
            {/* sr-only: this panel has no visible heading, and without a SheetTitle Radix
                logs a warning and a screen reader announces it with no name at all. */}
            <SheetTitle className="sr-only">Conversation details</SheetTitle>
            {showMemberControls && (
              <div className="md:hidden flex flex-wrap items-center gap-1.5 px-4 py-3 border-b border-hairline shrink-0">
                <ConversationActions s={s} />
              </div>
            )}
            <div className="flex-1 min-h-0 overflow-y-auto">
              {details}
            </div>
          </SheetContent>
        </Sheet>
      )}
    </div>
  );
};

export default InboxPage;
