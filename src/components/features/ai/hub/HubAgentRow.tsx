import React from 'react';
import { ChevronDown, Check } from 'lucide-react';
import { Switch } from '@/components/core/ui/switch';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/core/ui/tooltip';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/core/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import { AgentAvatar } from '@/components/features/ai/AgentAvatar';
import { AGENTS } from '@/components/features/ai/hub/hubAgents';
import type { Hub } from '@/components/features/ai/hub/useAgentHub';

/** Who to ask, and the switches beside it. */
export const HubAgentRow: React.FC<{ h: Hub }> = ({ h }) => {
  const {
    selectedAgent, setSelectedAgent, routingTo, autoApprove, setAutoApprove, isLoading, availableAgents,
    comingSoonAgents, currentAgent,
  } = h;
  return (
    <div className="flex items-center gap-2 px-2 py-1.5 border-b border-input">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium bg-muted/60 hover:bg-muted text-foreground transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            title="Switch agent"
          >
            <AgentAvatar agentId={currentAgent?.id} className={cn('h-4 w-4', currentAgent?.color)} />
            <span>{currentAgent?.name || 'JARVIS'}</span>
            {selectedAgent === 'orchestrator' && (() => {
              /* WHILE a routed turn is running, say who is running it. */
              const live = isLoading && routingTo
                ? (AGENTS.find((a) => a.id === routingTo.id) ?? { id: routingTo.id, name: routingTo.name, color: undefined })
                : null;
              if (!live) {
                return (
                  <span className="ml-0.5 rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-semibold text-primary">
                    Auto-assign
                  </span>
                );
              }
              return (
                <span
                  className="ml-0.5 inline-flex items-center gap-1 rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-semibold text-primary"
                  title={`JARVIS routed this turn to ${live.name}. Your next message is auto-assigned again.`}
                >
                  <span aria-hidden>→</span>
                  <AgentAvatar agentId={live.id} className={cn('h-3 w-3', live.color)} />
                  {live.name}
                </span>
              );
            })()}
            <ChevronDown className="h-3.5 w-3.5 opacity-60" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" avoidCollisions align="start" className="w-72">
          <div className="px-2 py-1.5">
            <p className="text-xs font-semibold">Choose an agent</p>
            <p className="text-[11px] text-muted-foreground leading-snug">
              JARVIS auto-routes to the right specialist — or pick one directly.
            </p>
          </div>
          <DropdownMenuSeparator />
          {availableAgents.map((agent) => {
            const isOrchestrator = agent.id === 'orchestrator';
            // `kai` is the hidden generalist behind JARVIS and has no row of its own,
            // so a kai thread (every cron-posted digest is one) left the whole menu
            // looking unselected while the header above it read JARVIS. Both ARE JARVIS.
            const isActive = selectedAgent === agent.id || (isOrchestrator && selectedAgent === 'kai');
            return (
              <DropdownMenuItem
                key={agent.id}
                onSelect={() => setSelectedAgent(agent.id)}
                className="flex items-start gap-2.5 py-2 cursor-pointer"
              >
                <AgentAvatar agentId={agent.id} className={cn('h-7 w-7 mt-0.5', agent.color)} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-sm font-medium">{agent.name}</span>
                    {isOrchestrator && (
                      <span className="rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-semibold text-primary">
                        Auto-assign
                      </span>
                    )}
                    {isActive && <Check className="h-3.5 w-3.5 ml-auto shrink-0 text-primary" />}
                  </div>
                  <p className="text-[11px] text-muted-foreground leading-snug">{agent.description}</p>
                </div>
              </DropdownMenuItem>
            );
          })}
          {comingSoonAgents.length > 0 && (
            <>
              <DropdownMenuSeparator />
              {comingSoonAgents.map((agent) => {
                return (
                  <DropdownMenuItem
                    key={agent.id}
                    disabled
                    onSelect={(e) => e.preventDefault()}
                    className="flex items-start gap-2.5 py-2 opacity-100 data-[disabled]:opacity-100"
                  >
                    <AgentAvatar agentId={agent.id} className={cn('h-7 w-7 mt-0.5 opacity-60', agent.color)} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="text-sm font-medium text-muted-foreground">{agent.name}</span>
                        <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
                          Coming soon
                        </span>
                      </div>
                      <p className="text-[11px] text-muted-foreground/70 leading-snug">{agent.description}</p>
                    </div>
                  </DropdownMenuItem>
                );
              })}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <label className="ml-auto flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
            <Switch
              checked={autoApprove}
              onCheckedChange={setAutoApprove}
              aria-label="Auto-approve actions"
              className="scale-75"
            />
            <span className={cn(autoApprove && 'font-medium text-foreground')}>Auto-approve</span>
          </label>
        </TooltipTrigger>
        <TooltipContent side="top" className="max-w-xs">
          <p>
            {autoApprove
              ? 'On: routine actions run without asking and show on their card with the outcome. Anything that deletes, moves money, files with an authority or reaches a customer or the public still waits for your click.'
              : 'Off: the agent asks once per message before it changes anything.'}
          </p>
        </TooltipContent>
      </Tooltip>
    </div>
  );
};
