import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarClock, ChevronDown, Copy, FileText, Globe, MoreHorizontal, Phone, Plus, Settings2, ShieldQuestion, Tag, TextSearch, UserRound, UserRoundCheck, UserX, Users, X } from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup,
  DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/core/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/core/ui/popover';
import { FilterBar, FilterChips, NONE_VALUE } from '@/components/core/filters';
import { UserAvatar } from '@/components/core/ui/UserAvatar';
import { whatsAppNumberLabel } from '@/modules/messaging/services/messagingService';
import { inboxApi } from '@/services/inboxApi';
import { labelDot } from '../inboxFormat';
import type { InboxPageState } from '../useInboxPage';
import { WhatsAppIcon } from './ChannelIcon';
import { LabelManagerPopover, LabelSidebarRow } from './InboxLabels';

const picked = 'border-transparent bg-[hsl(var(--accent-soft))] text-[hsl(var(--accent-text))]';
const ANYONE = '__anyone__';
const MINE = '__mine__';
const itemIcon = 'w-4 h-4 mr-2 shrink-0 text-muted-foreground';

/** Fields with a control of their own beside it; the Filters window does not offer them twice. */
const OWN_CONTROL = new Set(['label', 'assignee', 'mine', 'unread', 'wa_number']);

const AssignedMenu: React.FC<{ s: InboxPageState }> = ({ s }) => {
  const { filterValues, setFilterValues, filterGroups, assignmentCounts, threads } = s;
  const field = filterGroups.flatMap((g) => g.fields).find((f) => f.key === 'assignee');
  const people = field && 'options' in field ? field.options.filter((o) => o.value !== NONE_VALUE) : [];
  const chosen = Array.isArray(filterValues.assignee) ? filterValues.assignee as string[] : [];
  const value = filterValues.mine === true ? MINE : chosen.length === 1 ? chosen[0] : ANYONE;
  const label = value === MINE ? 'Mine' : value === NONE_VALUE ? 'Unassigned'
    : chosen.length > 1 ? `${chosen.length} people` : value === ANYONE ? 'Assigned' : value;
  const TriggerIcon = value === MINE ? UserRoundCheck : value === NONE_VALUE ? UserX : UserRound;
  const pick = (v: string) => setFilterValues({
    ...filterValues,
    mine: v === MINE ? true : undefined,
    assignee: v === ANYONE || v === MINE ? undefined : [v],
  });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className={`h-8 gap-1.5 text-xs max-w-[11rem] ${label === 'Assigned' ? '' : picked}`} title="Who owns the conversation">
          <TriggerIcon className="w-3.5 h-3.5 shrink-0" /><span className="truncate">{label}</span><ChevronDown className="w-3 h-3 shrink-0" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        <DropdownMenuRadioGroup value={value} onValueChange={pick}>
          <DropdownMenuRadioItem value={ANYONE}><Users className={itemIcon} />Anyone</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value={MINE}><UserRoundCheck className={itemIcon} />Mine<Count n={assignmentCounts?.mine} /></DropdownMenuRadioItem>
          <DropdownMenuRadioItem value={NONE_VALUE}><UserX className={itemIcon} />Unassigned<Count n={assignmentCounts?.unassigned} /></DropdownMenuRadioItem>
          {people.length > 0 && <DropdownMenuSeparator />}
          {people.map((p) => <DropdownMenuRadioItem key={p.value} value={p.value}>
            <UserAvatar userId={threads.find((t) => t.assignee_name === p.value)?.assigned_user_id} name={p.label} className="h-5 w-5 mr-2 shrink-0 text-[8px]" />{p.label}
          </DropdownMenuRadioItem>)}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

const Count: React.FC<{ n?: string }> = ({ n }) => (n ? <span className="ml-auto pl-3 text-xs tabular-nums text-muted-foreground">{n}</span> : null);

const LabelsMenu: React.FC<{ s: InboxPageState }> = ({ s }) => {
  const { activeWorkspaceId, wsLabels, labelIds, labelCounts, canManageLabels, filterValues, setFilterValues, loadLabels, loadThreads } = s;
  const manage = canManageLabels && !!activeWorkspaceId;
  const changed = () => { void loadLabels(); void loadThreads({ silent: true }); };
  const set = (ids: string[]) => setFilterValues({ ...filterValues, label: ids.length ? ids : undefined });
  const one = labelIds.length === 1 ? wsLabels.find((l) => l.id === labelIds[0]) : undefined;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className={`h-8 gap-1.5 text-xs max-w-[11rem] ${labelIds.length ? picked : ''}`}>
          {one ? <span className={`w-2 h-2 rounded-full shrink-0 ${labelDot(one.color)}`} /> : <Tag className="w-3.5 h-3.5 shrink-0" />}
          <span className="truncate">{one ? one.name : labelIds.length ? `${labelIds.length} Labels` : 'Labels'}</span><ChevronDown className="w-3 h-3 shrink-0" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-1.5">
        <div className="max-h-72 overflow-y-auto space-y-0.5">
          {wsLabels.map((l) => (
            <LabelSidebarRow
              key={l.id}
              workspaceId={activeWorkspaceId ?? ''}
              label={l}
              dot={labelDot(l.color)}
              count={labelCounts ? String(labelCounts[l.id] ?? 0) : undefined}
              active={labelIds.includes(l.id)}
              canManage={manage}
              onSelect={() => set(labelIds.includes(l.id) ? labelIds.filter((x) => x !== l.id) : [...labelIds, l.id])}
              onChanged={changed}
            />
          ))}
          {wsLabels.length === 0 && !manage && (
            <p className="px-2.5 py-2 text-xs text-muted-foreground">A workspace owner or admin can create labels.</p>
          )}
        </div>
        {(manage || labelIds.length > 0) && (
          <div className="mt-1 flex items-center justify-between gap-2 border-t border-hairline px-1 pt-1.5">
            {manage && activeWorkspaceId ? (
              <LabelManagerPopover workspaceId={activeWorkspaceId} labels={wsLabels} onChanged={changed}
                trigger={<Button variant="ghost" size="sm" className="h-7 text-xs"><Plus className="w-3.5 h-3.5 mr-1" />New Label</Button>} />
            ) : <span />}
            {labelIds.length > 0 && (
              <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => set([])}><X className="w-3.5 h-3.5 mr-1" />Clear</Button>
            )}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
};

const NumbersMenu: React.FC<{ s: InboxPageState }> = ({ s }) => {
  const { waNumbers, waNumberFilter, setWaNumberFilter } = s;
  const current = waNumbers.find((n) => n.zernio_account_id === waNumberFilter);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className={`h-8 gap-1.5 text-xs max-w-[11rem] ${current ? picked : ''}`}>
          <Phone className="w-3.5 h-3.5 shrink-0" /><span className="truncate">{current ? whatsAppNumberLabel(current) : 'Every Number'}</span><ChevronDown className="w-3 h-3 shrink-0" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-60">
        <DropdownMenuRadioGroup value={waNumberFilter ?? ANYONE} onValueChange={(v) => setWaNumberFilter(v === ANYONE ? null : v)}>
          <DropdownMenuRadioItem value={ANYONE}><Phone className={itemIcon} />Every Number</DropdownMenuRadioItem>
          {waNumbers.map((n) => <DropdownMenuRadioItem key={n.id} value={n.zernio_account_id}><WhatsAppIcon className="w-4 h-4 mr-2 shrink-0" />{whatsAppNumberLabel(n)}</DropdownMenuRadioItem>)}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

function useOwnFilters(s: InboxPageState) {
  const { filterGroups, filterValues, setFilterValues } = s;
  const groups = filterGroups
    .map((g) => ({ ...g, fields: g.fields.filter((f) => !OWN_CONTROL.has(f.key)) }))
    .filter((g) => g.fields.length > 0);
  const own = Object.fromEntries(Object.entries(filterValues).filter(([k]) => OWN_CONTROL.has(k)));
  return { groups, values: filterValues, onChange: (next: typeof filterValues) => setFilterValues({ ...next, ...own }) };
}

/** What narrows the list, beside the folder menu. */
export const InboxTools: React.FC<{ s: InboxPageState }> = ({ s }) => {
  const { mode, isMember, waNumbers, previewCount } = s;
  return (
    <>
      {mode === 'whatsapp' && waNumbers.length > 1 && <NumbersMenu s={s} />}
      {isMember && <AssignedMenu s={s} />}
      <LabelsMenu s={s} />
      <FilterBar {...useOwnFilters(s)} previewCount={previewCount} searchKey={null} title="Filter conversations" showChips={false} />
    </>
  );
};

/** The filters in force, above the list they narrow. */
export const InboxFilterChips: React.FC<{ s: InboxPageState }> = ({ s }) => <FilterChips {...useOwnFilters(s)} />;

/** Compose, what waits for approval, and the things used once in a while. */
export const InboxActions: React.FC<{ s: InboxPageState }> = ({ s }) => {
  const {
    toast, mode, isMember, isPlatformOperator, activeWorkspaceId, allWorkspaces, setAllWorkspaces, inboxSettings, rulesWaiting,
    setShowScheduled, setShowMessageSearch, setShowNew,
  } = s;
  const [address, setAddress] = useState<string | null>(null);
  useEffect(() => {
    if (mode === 'whatsapp' || !activeWorkspaceId) { setAddress(null); return; }
    let cancelled = false;
    inboxApi.getMyEmailAddress(activeWorkspaceId)
      .then((r) => { if (!cancelled) setAddress(r.address?.is_active ? r.address.full_address : null); })
      .catch(() => { if (!cancelled) setAddress(null); });
    return () => { cancelled = true; };
  }, [mode, activeWorkspaceId]);
  return (
    <>
      {allWorkspaces && (
        <Button variant="outline" size="sm" className={`h-9 ${picked}`} title="Show only this workspace" onClick={() => setAllWorkspaces(false)}>
          <Globe className="w-4 h-4 mr-1.5" />All Workspaces<X className="w-3.5 h-3.5 ml-1.5" />
        </Button>
      )}
      {isMember && mode !== 'whatsapp' && rulesWaiting > 0 && (
        <Button variant="outline" size="sm" className="h-9" onClick={() => inboxSettings.open('rules')}>
          <ShieldQuestion className="w-4 h-4 mr-1.5" />To Approve <span className="ml-1.5 tabular-nums">{rulesWaiting}</span>
        </Button>
      )}
      {isMember && (
        <Button variant="outline" size="icon" className={`h-9 w-9 ${inboxSettings.tab ? picked : ''}`} title="Settings" aria-label="Settings"
          onClick={() => (inboxSettings.tab ? inboxSettings.close() : inboxSettings.open('rules'))}>
          <Settings2 className="w-4 h-4" />
        </Button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="icon" className="h-9 w-9" title="More" aria-label="More"><MoreHorizontal className="w-4 h-4" /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          <DropdownMenuItem onSelect={() => { inboxSettings.close(); setShowMessageSearch(true); }}><TextSearch className="w-4 h-4 mr-2" />Search Messages</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setShowScheduled(true)}><CalendarClock className="w-4 h-4 mr-2" />Scheduled</DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link to="/profile?tab=social-accounts&section=wa-templates"><FileText className="w-4 h-4 mr-2" />Message Templates</Link>
          </DropdownMenuItem>
          {address && (
            <DropdownMenuItem onSelect={() => { void navigator.clipboard.writeText(address); toast({ title: 'Address copied' }); }}>
              <Copy className="w-4 h-4 mr-2 shrink-0" />
              <span className="min-w-0"><span className="block">Copy Your Address</span><span className="block truncate text-xs text-muted-foreground">{address}</span></span>
            </DropdownMenuItem>
          )}
          {isPlatformOperator && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuCheckboxItem checked={allWorkspaces} onCheckedChange={(v) => setAllWorkspaces(v === true)}><Globe className="w-4 h-4 mr-2" />All workspaces</DropdownMenuCheckboxItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {isMember && (
        <Button size="sm" className="h-9" onClick={() => setShowNew(true)} disabled={!activeWorkspaceId}><Plus className="w-4 h-4 mr-1.5" />Compose</Button>
      )}
    </>
  );
};
