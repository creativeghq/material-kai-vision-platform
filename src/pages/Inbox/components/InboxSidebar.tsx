import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Mail, Tag, CalendarClock, TextSearch, UserRound, UserX, Copy, FileText, Phone, Globe, Settings2, ShieldQuestion } from 'lucide-react';
import { whatsAppNumberLabel } from '@/modules/messaging/services/messagingService';
import { threadWhatsAppAccount } from '../inboxFilters';
import { useToast } from '@/hooks/use-toast';
import { inboxApi } from '@/services/inboxApi';
import { visibleModes } from '../inboxModes';
import { INBOX_VIEWS } from '../inboxViews';
import { Button } from '@/components/core/ui/button';
import { NoneYet } from '@/components/core/hub/NoneYet';
import { initials, labelDot } from '../inboxFormat';
import { ChannelIcon, WhatsAppIcon } from './ChannelIcon';
import { NavRow, SidebarHeading } from './InboxPrimitives';
import { LabelManagerPopover, LabelSidebarRow } from './InboxLabels';
import type { InboxPageState } from '../useInboxPage';


/** The mailbox on a phone. On a computer the same things are the menus above the list. */
export const InboxSidebar: React.FC<{ s: InboxPageState }> = ({ s }) => {
  const {
    isPlatformOperator,
    activeWorkspaceId,
    activeWorkspace,
    wsLabels,
    labelCounts,
    canManageLabels,
    labelIds,
    setLabelFilter,
    mode,
    setMode,
    navView,
    goToNav,
    assignmentCounts,
    assignmentView,
    setAssignmentView,
    setShowScheduled,
    inboxSettings,
    rulesWaiting,
    showMessageSearch,
    setShowMessageSearch,
    threads,
    nextCursor,
    waNumbers,
    waNumberFilter,
    setWaNumberFilter,
    setShowNew,
    isMember,
    loadThreads,
    loadLabels,
    inboxUnread,
    threadTotal,
    setShowMailbox,
    allWorkspaces,
    setAllWorkspaces,
  } = s;
  // In the drawer, picking where to go IS the end of the visit — even the row you are already on.
  const asideRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = asideRef.current;
    if (!el) return;
    const close = (e: MouseEvent) => { if ((e.target as HTMLElement).closest('[data-nav-row]')) setShowMailbox(false); };
    el.addEventListener('click', close);
    return () => el.removeEventListener('click', close);
  }, [setShowMailbox]);
  const thenClose = (fn: () => void) => () => { fn(); setShowMailbox(false); };
  const more = nextCursor ? '+' : '';
  const { toast } = useToast();
  const [address, setAddress] = useState<string | null>(null);
  useEffect(() => {
    if (mode !== 'platform' || !activeWorkspaceId) return;
    let cancelled = false;
    inboxApi.getMyEmailAddress(activeWorkspaceId)
      .then((r) => { if (!cancelled) setAddress(r.address?.is_active ? r.address.full_address : null); })
      .catch(() => { if (!cancelled) setAddress(null); });
    return () => { cancelled = true; };
  }, [mode, activeWorkspaceId]);
  return (
    <aside ref={asideRef} onClickCapture={(e) => { if (inboxSettings.tab && (e.target as HTMLElement).closest('[data-nav-row]')) inboxSettings.close(); }} className="h-full flex flex-col overflow-hidden bg-card">
      {/* Workspace header. Flat: the ladder is bg-background → bg-card → bg-surface-sunken,
          and a gradient block here would be the only thing on the page that is not on it. */}
      <div className="px-3 py-2.5 flex items-center gap-2 border-b border-hairline bg-surface-sunken shrink-0">
        <div className="h-8 w-8 rounded-sm bg-primary text-primary-foreground flex items-center justify-center text-xs font-semibold shrink-0">
          {initials(activeWorkspace?.name || 'Inbox')}
        </div>
        <div className="min-w-0">
          <div className="text-sm font-medium truncate">{activeWorkspace?.name || 'Workspace'}</div>
          <div className="text-[11px] text-muted-foreground leading-tight">Inbox</div>
        </div>
      </div>
      {isPlatformOperator && (
        <div className="px-3 pt-3">
          <Button variant={allWorkspaces ? 'default' : 'outline'} size="sm" className="w-full" onClick={thenClose(() => setAllWorkspaces((v) => !v))}>
            <Globe className="w-4 h-4 mr-1.5" /> All workspaces
          </Button>
        </div>
      )}

      <div role="group" aria-label="Inbox source" className="flex shrink-0 flex-wrap items-center gap-x-0.5 gap-y-1 border-b border-hairline p-2">
        {visibleModes(isPlatformOperator).map((m) => (
          <button key={m.key} type="button" data-nav-row aria-pressed={mode === m.key} onClick={() => setMode(m.key)}
            className={`inline-flex items-center gap-1.5 min-h-8 rounded-sm px-2 text-xs transition-colors ${mode === m.key ? 'bg-[hsl(var(--nav-active))] text-[hsl(var(--nav-active-foreground))]' : 'text-muted-foreground hover:bg-surface-hover hover:text-foreground'}`}>
            <ChannelIcon mode={m.key} className="h-3.5 w-3.5 shrink-0" monochrome={m.key === mode} />{m.label}
          </button>
        ))}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto">
        {mode === 'platform' && address && (
          <div className="px-3 pt-3 flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <Mail className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate flex-1" title={address}>{address}</span>
            <button
              type="button"
              className="shrink-0 hover:text-foreground"
              title="Copy your address"
              onClick={() => { void navigator.clipboard.writeText(address); toast({ title: 'Address copied' }); }}
            >
              <Copy className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        {isMember && (
          <div className="p-3">
            <Button className="w-full" onClick={thenClose(() => setShowNew(true))} disabled={!activeWorkspaceId}>
              <Plus className="w-4 h-4 mr-1.5" /> Compose
            </Button>
          </div>
        )}

        <nav className="px-2 pb-1 space-y-0.5">
          {INBOX_VIEWS.map((v) => (
            <NavRow
              key={v.id}
              icon={<v.icon className="w-4 h-4 shrink-0" />}
              label={v.label}
              active={!inboxSettings.tab && navView === v.id}
              count={v.id === 'all' && navView === 'all' ? threadTotal : v.id === 'unread' && inboxUnread > 0 && navView === 'all' ? `${inboxUnread}${more}` : null}
              emphasiseCount={v.id === 'unread'}
              onClick={() => goToNav(v.id)}
            />
          ))}
          <NavRow icon={<CalendarClock className="w-4 h-4 shrink-0" />} label="Scheduled" active={false} onClick={thenClose(() => setShowScheduled(true))} />
          {isMember && mode !== 'whatsapp' && rulesWaiting > 0 && (
            <NavRow icon={<ShieldQuestion className="w-4 h-4 shrink-0" />} label="To Approve" active={false} count={String(rulesWaiting)} emphasiseCount onClick={thenClose(() => inboxSettings.open('rules'))} />
          )}
          <NavRow icon={<TextSearch className="w-4 h-4 shrink-0" />} label="Search messages" active={!inboxSettings.tab && showMessageSearch} onClick={() => setShowMessageSearch(!showMessageSearch)} />
          {isMember && (
            <NavRow icon={<Settings2 className="w-4 h-4 shrink-0" />} label="Settings" active={!!inboxSettings.tab} onClick={thenClose(() => inboxSettings.open('rules'))} />
          )}
        </nav>

        {isMember && (
          <>
            <SidebarHeading>Assignment</SidebarHeading>
            <nav className="px-2 pb-1 space-y-0.5">
              <NavRow
                icon={<UserRound className="w-3.5 h-3.5 shrink-0 text-muted-foreground" />}
                label="Mine" dense active={assignmentView === 'mine'}
                count={assignmentCounts?.mine}
                onClick={() => setAssignmentView(assignmentView === 'mine' ? null : 'mine')}
              />
              <NavRow
                icon={<UserX className="w-3.5 h-3.5 shrink-0 text-muted-foreground" />}
                label="Unassigned" dense active={assignmentView === 'unassigned'}
                count={assignmentCounts?.unassigned}
                onClick={() => setAssignmentView(assignmentView === 'unassigned' ? null : 'unassigned')}
              />
            </nav>
          </>
        )}

        {mode === 'whatsapp' && waNumbers.length > 1 && (<>
        <SidebarHeading>Numbers</SidebarHeading>
        <nav className="px-2 pb-1 space-y-0.5">
          <NavRow
            icon={<Phone className="w-3.5 h-3.5 shrink-0 text-muted-foreground" />}
            label="Every Number"
            dense
            active={!waNumberFilter}
            onClick={() => setWaNumberFilter(null)}
          />
          {waNumbers.map((n) => (
            <NavRow
              key={n.id}
              icon={<WhatsAppIcon className="w-3.5 h-3.5 shrink-0" />}
              label={whatsAppNumberLabel(n)}
              dense
              active={waNumberFilter === n.zernio_account_id}
              count={`${threads.filter((t) => threadWhatsAppAccount(t) === n.zernio_account_id).length}${more}`}
              onClick={() => setWaNumberFilter(waNumberFilter === n.zernio_account_id ? null : n.zernio_account_id)}
            />
          ))}
        </nav>
        </>)}

        {mode === 'whatsapp' && (
          <nav className="px-2 pt-2 pb-1">
            <Link
              to="/profile?tab=social-accounts&section=wa-templates"
              className="w-full flex items-center gap-2.5 rounded-sm text-sm px-2.5 py-1.5 text-foreground/80 hover:bg-surface-hover"
            >
              <FileText className="w-3.5 h-3.5 shrink-0 text-muted-foreground" />
              Message templates
            </Link>
          </nav>
        )}

        <SidebarHeading
          action={canManageLabels && activeWorkspaceId ? (
            <LabelManagerPopover
              workspaceId={activeWorkspaceId}
              labels={wsLabels}
              onChanged={() => { loadLabels(); loadThreads(); }}
            />
          ) : undefined}
        >
          Labels
        </SidebarHeading>
        <nav className="px-2 pb-3 space-y-0.5">
          <NavRow
            icon={<Tag className="w-3.5 h-3.5 shrink-0 text-muted-foreground" />}
            label="All Labels"
            dense
            active={labelIds.length === 0}
            onClick={() => setLabelFilter(null)}
          />
          {wsLabels.map((l) => (
            <LabelSidebarRow
              key={l.id}
              workspaceId={activeWorkspaceId ?? ''}
              label={l}
              dot={labelDot(l.color)}
              count={labelCounts ? String(labelCounts[l.id] ?? 0) : undefined}
              active={labelIds.includes(l.id)}
              canManage={canManageLabels && !!activeWorkspaceId}
              onSelect={() => setLabelFilter(labelIds.length === 1 && labelIds[0] === l.id ? null : l.id)}
              onChanged={() => { loadLabels(); loadThreads({ silent: true }); }}
            />
          ))}
          {wsLabels.length === 0 && (
            canManageLabels && activeWorkspaceId ? (
              <LabelManagerPopover
                workspaceId={activeWorkspaceId}
                labels={wsLabels}
                onChanged={() => { loadLabels(); loadThreads({ silent: true }); }}
                trigger={(
                  <button
                    type="button"
                    className="w-full flex items-center gap-1.5 px-2.5 py-2 rounded-sm text-[11px]
                               text-muted-foreground hover:bg-surface-hover hover:text-foreground text-left"
                  >
                    <Plus className="w-3 h-3 shrink-0" />
                    Create your first label
                  </button>
                )}
              />
            ) : (
              <div className="text-[11px] text-muted-foreground px-2.5 py-2">
                <NoneYet>No labels yet. Ask a workspace owner or admin to create some.</NoneYet>
              </div>
            )
          )}
        </nav>
      </div>
    </aside>
  );
};
