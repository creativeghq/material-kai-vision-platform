import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/core/ui/tabs';
import { useToast } from '@/hooks/use-toast';
import { inboxApi, type InboxLabel } from '@/services/inboxApi';
import { useComposerSettings } from '../useComposerSettings';
import { ReplySettings } from './ComposerSettingsPopover';
import { InboxAssistantSettings } from './InboxAgentSettings';
import { LabelManager } from './InboxLabels';
import { LabelRulesDialog } from './LabelRulesDialog';
import { MailRulesPanel } from './MailRulesPanel';

const TABS = [
  { key: 'rules', label: 'Email Rules' },
  { key: 'assistant', label: 'Assistant' },
  { key: 'replies', label: 'Replies' },
  { key: 'labels', label: 'Labels' },
] as const;

export type InboxSettingsTab = (typeof TABS)[number]['key'];

/** Open state lives in `?settings=`, so Automations and a reply can link straight to a tab. */
export function useInboxSettings(): { tab: InboxSettingsTab | null; open: (tab: InboxSettingsTab) => void; close: () => void } {
  const [params, setParams] = useSearchParams();
  const tab = TABS.find((t) => t.key === params.get('settings'))?.key ?? null;
  const set = useCallback((next: InboxSettingsTab | null) => setParams((prev) => {
    const p = new URLSearchParams(prev);
    if (next) p.set('settings', next); else p.delete('settings');
    return p;
  }, { replace: true }), [setParams]);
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

/** Everything about how the Inbox behaves, in one place. */
export const InboxSettingsDialog: React.FC<{
  workspaceId: string; userId: string | null; canManage: boolean; tab: InboxSettingsTab;
  onTab: (tab: InboxSettingsTab) => void; onClose: () => void; onWaitingChanged: () => void; onLabelsChanged?: () => void;
}> = ({ workspaceId, userId, canManage, tab, onTab, onClose, onWaitingChanged, onLabelsChanged }) => (
  <Dialog open onOpenChange={(o) => !o && onClose()}>
    <DialogContent className="max-w-3xl max-h-[88vh] overflow-y-auto">
      <DialogHeader>
        <DialogTitle>Inbox Settings</DialogTitle>
        <DialogDescription>Rules for arriving emails, the assistant, your replies and labels.</DialogDescription>
      </DialogHeader>
      <Tabs value={tab} onValueChange={(v) => onTab(v as InboxSettingsTab)}>
        <TabsList>{TABS.map((t) => <TabsTrigger key={t.key} value={t.key}>{t.label}</TabsTrigger>)}</TabsList>
        <TabsContent value="rules" className="pt-2"><MailRulesPanel workspaceId={workspaceId} canManage={canManage} onClose={onClose} onWaitingChanged={onWaitingChanged} /></TabsContent>
        <TabsContent value="assistant" className="pt-2"><InboxAssistantSettings workspaceId={workspaceId} /></TabsContent>
        <TabsContent value="replies" className="pt-2"><RepliesTab workspaceId={workspaceId} userId={userId} /></TabsContent>
        <TabsContent value="labels" className="pt-2"><LabelsTab workspaceId={workspaceId} canManage={canManage} onChanged={onLabelsChanged} /></TabsContent>
      </Tabs>
    </DialogContent>
  </Dialog>
);
