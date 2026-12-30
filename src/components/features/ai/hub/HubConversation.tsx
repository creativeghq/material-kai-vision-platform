import React, { useState, useEffect, memo } from 'react';
import { cn } from '@/lib/utils';
import { TOOLKITS } from '@/components/features/ai/agentToolsCatalog';
import { ToolkitOnboardingCard } from '@/components/features/ai/workflows/ToolkitOnboardingCard';
import { WorkflowWizardCard } from '@/components/features/ai/workflows/WorkflowWizardCard';
import { LiveRunSteps } from '@/components/features/ai/runs/LiveRunSteps';
import { RunChip } from '@/components/features/ai/runs/RunCanvas';
import { AgentAvatar } from '@/components/features/ai/AgentAvatar';
import { AGENTS } from '@/components/features/ai/hub/hubAgents';
import type { Hub } from '@/components/features/ai/hub/useAgentHub';
import { HubMessage } from '@/components/features/ai/hub/HubMessage';
import { renderAgentStarters } from '@/components/features/ai/hub/HubStarters';
import { renderWorkflowTracker } from '@/components/features/ai/hub/HubWorkflow';

/**
 * Isolated timer component — manages its own 100ms interval so the parent
 * AgentHub doesn't re-render 10x/sec just for the elapsed-time display.
 */
const ThinkingTimer = memo(({ isActive, onElapsedCapture }: {
  isActive: boolean;
  onElapsedCapture?: React.MutableRefObject<number>;
}) => {
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    if (!isActive) {
      setElapsed(0);
      return;
    }
    const start = Date.now();
    const interval = setInterval(() => {
      const ms = Date.now() - start;
      setElapsed(ms);
      if (onElapsedCapture) onElapsedCapture.current = ms;
    }, 100);
    return () => clearInterval(interval);
  }, [isActive, onElapsedCapture]);

  return (
    <span className="ml-auto text-xs tabular-nums px-1.5 py-0.5 rounded-sm bg-primary/10 text-primary">
      {(elapsed / 1000).toFixed(1) + 's'}
    </span>
  );
});

ThinkingTimer.displayName = 'ThinkingTimer';

/** The turns, the welcome when there are none, and the work in progress. */
export const HubConversation: React.FC<{ h: Hub }> = ({ h }) => {
  const {
    activeCanvasId, routingTo, messages, isLoading, justEnabledToolkitId,
    setJustEnabledToolkitId, workflows,
    handleWizardAdvance, handleWizardSkip, handleWizardDismiss, elapsedTimeRef,
    streamingText, messagesEndRef, visibleMessages, turnLayout, displayRuns, liveRun,
    focusCanvas, currentAgent, isLiveWorkflow, turnBoundRunIds, orphanWorkflows, launchQuickStartFromOnboarding,
  } = h;
  return (
    <div className="custom-scrollbar flex-1 min-h-0 space-y-5 overflow-y-auto px-3 pb-6 pt-4 sm:px-5 sm:pb-8 sm:pt-5">
      {/* Active workflow wizards — render whenever any are active, regardless
          of message count. This is what makes the "click Build my first
          catalog → wizard appears instantly on an empty chat" path work.
          Without this rendered above the empty/non-empty branch, booting
          a workflow locally would update state but show nothing because
          the empty state still wins until the first message arrives. */}
      {/* A running run with no turn on screen (e.g. booted before the first message). Every
          other run, live or finished, renders under the user message that started it. */}
      {displayRuns.some((r) => r.status === 'running' && !turnBoundRunIds.has(r.run_id) && !workflows[r.run_id]) && (
        <div className="max-w-md space-y-2 pl-11">
          {displayRuns.filter((r) => r.status === 'running' && !turnBoundRunIds.has(r.run_id) && !workflows[r.run_id]).map((run) => (
            <RunChip
              key={`chip-${run.run_id}`}
              run={run}
              title={run.title}
              active={activeCanvasId === `run:${run.run_id}`}
              onOpen={() => focusCanvas(`run:${run.run_id}`)}
            />
          ))}
        </div>
      )}

      {/*
        * A workflow booted on an EMPTY chat — "Build my first catalog" — renders its ask
        * here, because the empty state below wins until the first message arrives and the
        * wizard would otherwise update state and show nothing.
        */}
      {visibleMessages.length === 0 && Object.values(workflows)
        .filter(isLiveWorkflow)
        .filter((wf) => activeCanvasId !== `run:${wf.run_id}`)
        .map((wf) => (
          <WorkflowWizardCard
            key={`wizard-${wf.run_id}`}
            runtime={wf}
            onAdvance={handleWizardAdvance}
            onSkip={handleWizardSkip}
            onDismiss={handleWizardDismiss}
          />
        ))}

      {/* Just-enabled toolkit onboarding card — the moment a toolkit is enabled, surface
          its quick-starts. The condition used to also ask whether the canvas pane was
          mounted, because an empty canvas hosted a second copy of these starters; there is
          no empty canvas to host them any more, so the chat is simply where they live. */}
      {justEnabledToolkitId && messages.length > 0 && (() => {
        const tk = TOOLKITS.find((t) => t.id === justEnabledToolkitId);
        if (!tk || !(tk.quick_starts?.length || 0)) return null;
        return (
          <ToolkitOnboardingCard
            mode="just_enabled"
            toolkits={[tk]}
            onLaunch={launchQuickStartFromOnboarding}
            onDismiss={() => setJustEnabledToolkitId(null)}
          />
        );
      })()}

      {visibleMessages.length === 0 && !Object.values(workflows).some(isLiveWorkflow) ? (
        // A fresh conversation opens on the welcome + starters, full width. This used to be
        // conditional on the canvas pane being unmounted, because an open-and-empty canvas
        // hosted the same block; the modal is never open with nothing in it, so this is the
        // one place the starters render.
        renderAgentStarters(h, true)
      ) : visibleMessages.length === 0 ? (
        // Wizard is active but no messages yet — wizard already renders above.
        null
      ) : (
        <>
          {/* Only a workflow bound to no visible turn renders here; every other one renders
              under the user message that started it (see the end of each turn below). */}
          {orphanWorkflows.length > 0 && (
            <div className="space-y-2">{orphanWorkflows.map((wf) => renderWorkflowTracker(h, wf))}</div>
          )}
          {visibleMessages.filter((m) => !turnLayout.absorbed.has(m.id)).map((message) => (
            <HubMessage key={message.id} h={h} message={message} />
          ))}

          {/* Loading/Thinking Animation - Reasoning Trace Style */}
          {isLoading && (
            <div className="flex gap-3 justify-start animate-fade-in">
              {(() => {
                const live = (routingTo && AGENTS.find((a) => a.id === routingTo.id)) || currentAgent;
                return <AgentAvatar agentId={live?.id} className={cn('w-8 h-8 animate-pulse', live?.color)} />;
              })()}
              <div className="min-w-0 flex-1 sm:max-w-[80%]">
                <div className="flex flex-col gap-3">
                  <LiveRunSteps
                    run={liveRun}
                    handedTo={routingTo?.name}
                    timer={<ThinkingTimer isActive={isLoading} onElapsedCapture={elapsedTimeRef} />}
                    onOpen={liveRun ? () => focusCanvas(`run:${liveRun.run_id}`) : undefined}
                  />

                  {/* The answer as it is being written. Appears about a second into the
                      turn instead of after the whole completion lands, which is the
                      difference between a blank wait and watching it work. */}
                  {streamingText && (
                    <div className="text-sm whitespace-pre-wrap break-words border-t border-hairline pt-3">
                      {streamingText}
                      <span className="inline-block w-1.5 h-4 -mb-0.5 ml-0.5 bg-primary/70 animate-pulse" />
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </>
      )}
      <div ref={messagesEndRef} />
    </div>
  );
};
