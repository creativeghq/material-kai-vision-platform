import React from 'react';
import { UserPlus, Bot, CheckCheck, CheckCircle2, ChevronDown, ArchiveRestore, Trash2, Sparkles, Link2, MoreHorizontal, RotateCcw, Settings2 } from 'lucide-react';
import { marketplaceService } from '@/services/marketplaceService';
import { Button } from '@/components/core/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/core/ui/dropdown-menu';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from '@/components/core/ui/alert-dialog';
import { inboxApi, type InboxThread } from '@/services/inboxApi';
import { askJarvisAboutThreadPrompt } from '../inboxFormat';
import { LabelAssignButton } from './InboxLabels';
import { FollowUpButton } from './FollowUpButton';
import { AssigneePicker } from './AssigneePicker';
import type { InboxPageState } from '../useInboxPage';


type AgentMode = 'off' | 'suggesting' | 'active';
const AGENT_MODES: Array<{ value: AgentMode; label: string; hint: string; done: string }> = [
  { value: 'off', label: 'Off', hint: 'You write every reply.', done: 'Assistant off for this conversation' },
  { value: 'suggesting', label: 'Drafts Replies', hint: 'You check and send them.', done: 'The AI will draft replies here' },
  { value: 'active', label: 'Answers Directly', hint: 'Sent to the customer without review.', done: 'The AI will answer this conversation directly' },
];

export const ConversationActions: React.FC<{ s: InboxPageState }> = ({ s }) => {
  const {
    toast,
    wsLabels,
    canManageLabels,
    activeThread,
    setActiveThread,
    setShowAdd,
    isMember,
    loadThreads,
    loadLabels,
    openThread,
    archiveActive,
    restoreActive,
    deleteForeverActive,
    activeWorkspaceId,
    activeThreadLabels,
    myUserId,
    inboxSettings,
  } = s;
  const agentMode: AgentMode = activeThread?.agent_state === 'active' || activeThread?.agent_state === 'suggesting' ? activeThread.agent_state : 'off';
  const setAgent = async (next: AgentMode) => {
    if (!activeThread || next === agentMode) return;
    try {
      await inboxApi.setAgent(activeThread.id, next);
      setActiveThread({ ...activeThread, agent_state: next });
      const m = AGENT_MODES.find((x) => x.value === next);
      toast({ title: m?.done ?? 'Saved', description: next === 'off' ? undefined : m?.hint });
    } catch (e) { toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' }); }
  };
  const setStatus = async (status: InboxThread['status']) => {
    if (!activeThread) return;
    try {
      await inboxApi.setStatus(activeThread.id, status);
      setActiveThread({ ...activeThread, status });
      loadThreads({ silent: true });
    } catch (e) { toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' }); }
  };
  const copyShareLink = async () => {
    if (!activeThread) return;
    try {
      const { url } = await inboxApi.createShareLink(activeThread.id);
      await navigator.clipboard.writeText(url);
      toast({ title: 'Share link copied', description: url });
    } catch (e) { toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' }); }
  };
  return isMember && activeThread ? (
    <>
      {(activeThread.metadata as any)?.marketplace_inquiry_id && (
        <Button
          variant="default" size="sm"
          title="Accept this surplus inquiry — creates a draft purchase order in the buyer's workspace"
          onClick={async () => {
            try {
              const res = await marketplaceService.acceptInquiry(String((activeThread.metadata as any).marketplace_inquiry_id));
              toast({ title: res.already ? 'Already accepted' : 'Inquiry accepted', description: 'A draft purchase order was created for the buyer.' });
            } catch (e) { toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' }); }
          }}
        >
          <CheckCircle2 className="w-4 h-4 mr-1.5" /> Accept Inquiry
        </Button>
      )}
      <AssigneePicker
        threadId={activeThread.id}
        workspaceId={activeThread.workspace_id}
        assignedUserId={activeThread.assigned_user_id}
        myUserId={myUserId}
        onAssigned={(uid) => {
          setActiveThread({ ...activeThread, assigned_user_id: uid });
          void openThread(activeThread.id);
          loadThreads({ silent: true });
        }}
      />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" className={`h-9 gap-1.5 px-2.5 text-xs ${agentMode === 'off' ? '' : 'border-transparent bg-[hsl(var(--accent-soft))] text-[hsl(var(--accent-text))]'}`}
            title="What the AI does in this conversation">
            <Bot className="w-4 h-4" /><span className="md:max-xl:sr-only 2xl:max-[1799px]:sr-only">AI: {AGENT_MODES.find((m) => m.value === agentMode)?.label}</span><ChevronDown className="w-3 h-3" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          <DropdownMenuRadioGroup value={agentMode} onValueChange={(v) => { void setAgent(v as AgentMode); }}>
            {AGENT_MODES.map((m) => (
              <DropdownMenuRadioItem key={m.value} value={m.value}>
                <span><span className="block">{m.label}</span><span className="block text-xs text-muted-foreground">{m.hint}</span></span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => { s.setShowDetails(false); inboxSettings.open('assistant'); }}><Settings2 className="w-4 h-4 mr-2" />Assistant Settings</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <LabelAssignButton
        workspaceId={activeThread.workspace_id}
        threadId={activeThread.id}
        labels={wsLabels}
        assigned={activeThreadLabels}
        canManage={canManageLabels}
        onChanged={() => { loadThreads(); loadLabels(); }}
      />
      <FollowUpButton
        thread={activeThread}
        recipient={{ name: s.threadDisplayName(activeThread) }}
        onChanged={() => { void openThread(activeThread.id); loadThreads({ silent: true }); }}
      />
      {activeThread.archived_at ? (
        <>
          <Button variant="outline" size="sm" title="Restore this conversation" onClick={restoreActive}>
            <ArchiveRestore className="w-4 h-4 mr-1.5" /> Restore
          </Button>
          {canManageLabels && activeThread.workspace_id === activeWorkspaceId && (
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button variant="outline" size="sm" className="text-destructive hover:text-destructive" title="Delete this conversation permanently">
                  <Trash2 className="w-4 h-4 mr-1.5" /> Delete Forever
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Delete this conversation permanently?</AlertDialogTitle>
                  <AlertDialogDescription>
                    Every message, note and attachment in it is removed now and cannot be restored.
                    {activeThread.channel === 'whatsapp' || activeThread.channel === 'email'
                      ? ' It only leaves this Inbox: the other person still has their copy.' : ''}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction onClick={() => { void deleteForeverActive(); }}>Delete Forever</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}
        </>
      ) : (
        <Button
          variant="outline" size="icon"
          className="h-9 w-9 text-muted-foreground hover:text-destructive"
          title="Delete — moves to Archived for 30 days, then permanently removed"
          onClick={archiveActive}
        >
          <Trash2 className="w-4 h-4" />
        </Button>
      )}
      {activeThread.status === 'closed' ? (
        <Button variant="outline" size="sm" className="h-9" title="Put this conversation back in the Inbox" onClick={() => { void setStatus('open'); }}>
          <RotateCcw className="w-4 h-4 mr-1.5" />Reopen
        </Button>
      ) : (
        <Button variant="outline" size="sm" className="h-9" title="Finished: moves to Done, and comes back if they write again" onClick={() => { void setStatus('closed'); }}>
          <CheckCheck className="w-4 h-4 mr-1.5" />Done
        </Button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="icon" className="h-9 w-9" title="More" aria-label="More for this conversation"><MoreHorizontal className="w-4 h-4" /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          <DropdownMenuItem asChild>
            <a href={`/agent-hub?agent=kai&prompt=${encodeURIComponent(askJarvisAboutThreadPrompt(activeThread))}`}><Sparkles className="w-4 h-4 mr-2" />Ask JARVIS About This Conversation</a>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setShowAdd(true)}><UserPlus className="w-4 h-4 mr-2" />Add a Teammate</DropdownMenuItem>
          {activeThread.thread_type !== 'internal' && (
            <DropdownMenuItem onSelect={() => { void copyShareLink(); }}><Link2 className="w-4 h-4 mr-2" />Copy a Private Share Link</DropdownMenuItem>
          )}
          {activeThread.status === 'snoozed' && (
            <DropdownMenuItem onSelect={() => { void setStatus('open'); }}><RotateCcw className="w-4 h-4 mr-2" />Move Back to Open</DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  ) : null;
};
