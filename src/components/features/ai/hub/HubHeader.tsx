import React from 'react';
import { Gauge, History, LayoutTemplate, Plus } from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/core/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import { artifactKindIcon, artifactKindLabel } from '@/components/features/ai/CanvasPanel';
import { AgentAvatar } from '@/components/features/ai/AgentAvatar';
import type { Hub } from '@/components/features/ai/hub/useAgentHub';

/** Who is answering, what this conversation produced, and the way to the others. */
export const HubHeader: React.FC<{ h: Hub; cockpitOpen: boolean; onCockpitChange?: (open: boolean) => void }> = ({ h, cockpitOpen, onCockpitChange }) => {
  const {
    setConvManagerOpen, isMobile, handleNewConversation, producedArtifacts, producedGroups, focusCanvas,
    currentAgent, currentConversationTitle,
  } = h;
  return (
    <div className="flex shrink-0 items-center gap-3 border-b border-hairline px-3 py-2.5 sm:px-4">
      <AgentAvatar agentId={currentAgent?.id} className={cn('w-9 h-9 flex-shrink-0', currentAgent?.color)} />
      <div className="min-w-0 flex-1">
        <h3 className="text-sm font-bold tracking-tight leading-tight truncate">{currentAgent?.name}</h3>
        {currentConversationTitle && (
          <p className="text-xs text-muted-foreground truncate">{currentConversationTitle}</p>
        )}
      </div>
      {/* Everything this conversation has produced. The tab strip used to be the only way
          back to an earlier artifact; without it, this list is — so it enumerates the same
          `canvasGroups` the modal draws from rather than keeping its own idea of what
          exists. Hidden entirely when the conversation has produced nothing, which is the
          common case and used to render as a "Canvas" button leading to welcome copy. */}
      {producedArtifacts.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size={isMobile ? 'icon' : 'sm'}
              className={cn('relative shrink-0', !isMobile && 'gap-2')}
              title="Everything this conversation produced"
              aria-label="Artifacts"
            >
              <LayoutTemplate className="h-4 w-4" />
              <span className="hidden sm:inline">Artifacts</span>
              <span
                className={cn(
                  'inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-semibold',
                  isMobile
                    ? 'absolute -right-0.5 -top-0.5 bg-[hsl(var(--accent-soft))] text-[hsl(var(--accent-text))]'
                    : 'bg-primary/20',
                )}
              >
                {producedArtifacts.length}
              </span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-72">
            {producedGroups.map((g) => {
              const lead = g.members[g.members.length - 1];
              const GroupIcon = artifactKindIcon(lead.kind);
              return (
                <DropdownMenuItem key={g.id} onClick={() => focusCanvas(lead.id)}>
                  <GroupIcon className="mr-2 mt-0.5 h-4 w-4 shrink-0 self-start text-primary" />
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate">{lead.title}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {artifactKindLabel(lead.kind)}
                      {g.members.length > 1 && ` · ${g.members.length} Steps`}
                    </span>
                  </span>
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {onCockpitChange && (
        <Button
          variant="ghost"
          size={isMobile ? 'icon' : 'sm'}
          onClick={() => onCockpitChange(!cockpitOpen)}
          aria-pressed={cockpitOpen}
          aria-label="Cockpit"
          title="Everything that needs you, on one page"
          className={cn('shrink-0', !isMobile && 'gap-2', cockpitOpen && 'bg-[hsl(var(--accent-soft))] text-[hsl(var(--accent-text))]')}
        >
          <Gauge className="h-4 w-4" />
          <span className="hidden sm:inline">Cockpit</span>
        </Button>
      )}
      <Button
        variant="ghost"
        size="sm"
        onClick={() => setConvManagerOpen(true)}
        className="shrink-0 gap-2"
        title="Conversations (⌘K)"
        aria-label="Conversations"
      >
        <History className="h-4 w-4" />
        <span className="sm:hidden">History</span>
        <span className="hidden sm:inline">Conversations</span>
        <kbd className="hidden rounded border border-hairline bg-surface-sunken px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground md:inline">⌘K</kbd>
      </Button>
      <Button
        variant="outline"
        size="sm"
        onClick={handleNewConversation}
        className="shrink-0 gap-1.5"
        title="New conversation"
        aria-label="New conversation"
      >
        <Plus className="h-4 w-4" />
        <span>New</span>
      </Button>
    </div>
  );
};
