import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { X } from 'lucide-react';
import { HubTabNav } from '@/components/core/hub/HubTabNav';
import { Button } from '@/components/core/ui/button';
import { useToast } from '@/hooks/use-toast';
import { inboxApi, type InboxLabel } from '@/services/inboxApi';
import { useComposerSettings } from '../useComposerSettings';
import { ReplySettings } from './ComposerSettingsPopover';
import { InboxAssistantSettings } from './InboxAgentSettings';
import { LabelManager } from './InboxLabels';
import { LabelRulesDialog } from './LabelRulesDialog';
import { MailRulesPanel } from './MailRulesPanel';

const TABS = [
  { id: 'rules', label: 'Email Rules' },
  { id: 'assistant', label: 'Assistant' },
  { id: 'replies', label: 'Replies' },
  { id: 'labels', label: 'Labels' },
] as const;

export type InboxSettingsTab = (typeof TABS)[number]['id'];

/** Open state lives in `?settings=`, so Automations and a reply can link straight to a tab. */
export function useInboxSettings(): { tab: InboxSettingsTab | null; open: (tab: InboxSettingsTab) => void; close: () => void } {
  const [params, setParams] = useSearchParams();
  const tab = TABS.find((t) => t.id === params.get('settings'))?.id ?? null;
  const isOpen = tab !== null;
  const set = useCallback((next: InboxSettingsTab | null) => setParams((prev) => {
    const p = new URLSearchParams(prev);
    if (next) p.set('settings', next); else p.delete('settings');
    return p;
  }, { replace: isOpen || !next }), [setParams, isOpen]);
  return { tab, open: set, close: useCallback(() => set(null), [set]) };
}

const RepliesTab: React.FC<{ workspaceId: string; userId: string | null }> = ({ workspaceId, userId }) => {
  const { settings, save } = useComposerSettings(workspaceId, userId);
  return <ReplySettings settings={settings} save={save} />;
};

const LabelsTab: React.FC<{ workspaceId: string; canManage: boolean; onChanged?: () => void }> = ({ workspaceId, canManage, onChanged }) => {
  const { toast } = useToast();
  const [labels, setLabels] = useState<InboxLabel[]>([]);
  const [rulesFor, setRulesFor] = useState<InboxLabel | null>(null);
  const load = useCallback(() => {
    inboxApi.listLabels(workspaceId).then((r) => setLabels(r.labels), (e: Error) => toast({ title: 'Could not load the labels', description: e.message, variant: 'destructive' }));
  }, [workspaceId, toast]);
  useEffect(() => { load(); }, [load]);
  const changed = () => { load(); onChanged?.(); };
  if (!canManage) return <p className="text-sm text-muted-foreground">Only a workspace owner or admin can change labels.</p>;
  return (
    <div className="space-y-2">
      <p className="text-sm text-muted-foreground">Labels for conversations in the platform Inbox. The lightning icon applies one by itself. Gmail keeps its own labels.</p>
      <LabelManager workspaceId={workspaceId} labels={labels} onChanged={changed} onEditRule={setRulesFor} />
      {rulesFor && <LabelRulesDialog label={rulesFor} onClose={() => setRulesFor(null)} onSaved={changed} />}
    </div>
  );
};

/** Everything about how the Inbox behaves, shown beside the mailbox sidebar. */
export const InboxSettingsPane: React.FC<{
  workspaceId: string; userId: string | null; canManage: boolean; tab: InboxSettingsTab;
  onTab: (tab: InboxSettingsTab) => void; onClose: () => void; onWaitingChanged: () => void; onLabelsChanged?: () => void;
}> = ({ workspaceId, userId, canManage, tab, onTab, onClose, onWaitingChanged, onLabelsChanged }) => (
  <section className="dashboard-card md:col-span-9 lg:col-span-10 flex-1 min-h-0 flex flex-col overflow-hidden p-0">
    <div className="px-4 pt-4 shrink-0 space-y-2">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold">Inbox Settings</h3>
          <p className="text-sm text-muted-foreground">Rules for arriving emails, the assistant, your replies and labels.</p>
        </div>
        <Button size="sm" variant="ghost" className="shrink-0" onClick={onClose}><X className="w-4 h-4 mr-1.5" />Close</Button>
      </div>
      <HubTabNav aria-label="Inbox Settings" items={[...TABS]} activeId={tab} onSelect={(id) => onTab(id as InboxSettingsTab)} />
    </div>
    <div className="flex-1 min-h-0 overflow-y-auto p-4">
      <div className="max-w-3xl">
        {tab === 'rules' && <MailRulesPanel workspaceId={workspaceId} canManage={canManage} onWaitingChanged={onWaitingChanged} />}
        {tab === 'assistant' && <InboxAssistantSettings workspaceId={workspaceId} />}
        {tab === 'replies' && <RepliesTab workspaceId={workspaceId} userId={userId} />}
        {tab === 'labels' && <LabelsTab workspaceId={workspaceId} canManage={canManage} onChanged={onLabelsChanged} />}
      </div>
    </div>
  </section>
);
