import React from 'react';
import { Inbox as InboxIcon, Search, X } from 'lucide-react';
import { HubSegmented, HubTabNav, type HubTabItem } from '@/components/core/hub';
import { Input } from '@/components/core/ui/input';
import { PageHeader } from '@/components/shared/PageHeader';
import { visibleModes, type InboxMode } from '../inboxModes';

/** The list column, shared by every channel so switching channel moves nothing. */
export const LIST_COLUMN = 'w-full flex-1 min-h-0 flex-col overflow-hidden bg-card md:flex-none md:w-[17rem] lg:w-[23rem] xl:w-[25rem] md:border-r md:border-hairline';
export const READER_COLUMN = 'flex-1 min-h-0 min-w-0 flex-col overflow-hidden';
/** A list row: flat, rounded, tinted when open. */
export const rowClass = (open: boolean, selected = false) =>
  `w-full text-left flex gap-3 md:rounded-md transition-colors ${open
    ? 'md:bg-[hsl(var(--accent-soft))]'
    : selected ? 'bg-primary/[0.06]' : 'hover:bg-surface-hover'} active:bg-surface-hover`;

/** The Inbox page on a computer: channels, search and folders on top, one surface with the mail below. */
export const InboxFrame: React.FC<{
  mode: InboxMode;
  setMode: (m: InboxMode) => void;
  isOperator: boolean;
  search?: { value: string; onChange: (v: string) => void; placeholder: string };
  actions?: React.ReactNode;
  views?: HubTabItem[];
  activeView?: string;
  onView?: (id: string) => void;
  tools?: React.ReactNode;
  children: React.ReactNode;
}> = ({ mode, setMode, isOperator, search, actions, views, activeView, onView, tools, children }) => (
  <>
    <div className="hidden md:block shrink-0">
      <PageHeader
        compact
        icon={InboxIcon}
        title="Inbox"
        badges={(
          <HubSegmented aria-label="Inbox source" value={mode} onChange={setMode}
            options={visibleModes(isOperator).map((m) => ({ value: m.key, label: m.label }))} />
        )}
        actions={(
          <>
            {search && (
              <div className="relative w-56 xl:w-80">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
                <Input aria-label={search.placeholder} value={search.value} onChange={(e) => search.onChange(e.target.value)}
                  placeholder={search.placeholder} className="h-9 pl-9 pr-8" />
                {search.value && (
                  <button type="button" aria-label="Clear search" onClick={() => search.onChange('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded-sm p-1 text-muted-foreground hover:text-foreground">
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}
            {actions}
          </>
        )}
      >
        {views && (
          <div className="flex items-center gap-3 border-b border-hairline">
            <HubTabNav aria-label="Mailbox" className="min-w-0 flex-1 w-auto border-b-0" items={views} activeId={activeView} onSelect={onView} />
            {tools && <div className="flex shrink-0 items-center gap-1.5">{tools}</div>}
          </div>
        )}
      </PageHeader>
    </div>
    <div className="flex-1 min-h-0 flex flex-col md:px-6 md:pt-3 md:pb-4">
      <div className="md:dashboard-card md:p-0 flex-1 min-h-0 flex overflow-hidden">{children}</div>
    </div>
  </>
);
