import React, { useEffect } from 'react';
import { Palette, X } from 'lucide-react';
import { ConversationManagerModal } from '@/components/features/ai/ConversationManagerModal';
import { ArtifactModal } from '@/components/features/ai/CanvasPanel';
import { WorkflowWizardCard } from '@/components/features/ai/workflows/WorkflowWizardCard';
import { wizardHasSomethingToShow } from '@/components/features/ai/workflows/wizardState';
import { RunCanvas } from '@/components/features/ai/runs/RunCanvas';
import { ActiveMoodboardProvider } from '@/contexts/ActiveMoodboardContext';
import type { AgentHubProps } from '@/components/features/ai/hub/hubTypes';
import { useAgentHub } from '@/components/features/ai/hub/useAgentHub';
import { Cockpit } from '@/components/features/ai/cockpit/Cockpit';
import { HubHeader } from '@/components/features/ai/hub/HubHeader';
import { HubConversation } from '@/components/features/ai/hub/HubConversation';
import { HubComposer } from '@/components/features/ai/hub/HubComposer';
import { HubDialogs } from '@/components/features/ai/hub/HubDialogs';
import { renderCanvasArtifact, renderCanvasInspector } from '@/components/features/ai/hub/HubArtifact';

/**
 * AgentHub - Multi-Agent AI Interface. The state lives in hub/useAgentHub; the parts below only read it.
 */
export const AgentHub: React.FC<AgentHubProps> = (props) => {
  const h = useAgentHub(props);
  const { cockpitOpen = false, onCockpitChange } = props;
  const {
    activeMoodboard, setActiveMoodboard, convManagerOpen, setConvManagerOpen, activeCanvasId,
    setActiveCanvasId, setInput, currentConversationId, conversations, handleCardAsk,
    handleWizardAdvance, handleWizardSkip, handleWorkflowStepAction, handleWizardDismiss,
    handleLoadConversation, handleNewConversation, handleDeleteConversation,
    handleRenameConversation, handleTogglePin, handleCloseArtifact, handleDeleteArtifact, focusCanvas,
    currentAgent, activeCanvasMessage, activeRun, activeRunResults, activeRunWorkflow,
    activeRunRetryText, activeCanvasGroup, queueSend, isLoading,
  } = h;

  // A turn that starts is what the reader wants to see, whoever started it.
  useEffect(() => {
    if (isLoading && cockpitOpen) onCockpitChange?.(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoading]);

  return (
    <ActiveMoodboardProvider value={activeMoodboard} onChange={setActiveMoodboard}>
    <div className="flex flex-1 min-h-0">
      <ConversationManagerModal
        open={convManagerOpen}
        onOpenChange={setConvManagerOpen}
        conversations={conversations}
        currentConversationId={currentConversationId}
        agentName={currentAgent?.name}
        onSelect={handleLoadConversation}
        onNew={handleNewConversation}
        onDelete={handleDeleteConversation}
        onRename={handleRenameConversation}
        onTogglePin={handleTogglePin}
      />

      {/* The open artifact, full size, over the conversation. Mounted only when something IS
          open — there is no empty canvas to hold welcome copy any more, because the chat is
          never behind anything. */}
      <ArtifactModal
        group={activeCanvasGroup}
        activeId={activeCanvasId}
        onSelect={setActiveCanvasId}
        onCloseArtifact={handleCloseArtifact}
        onDeleteArtifact={handleDeleteArtifact}
        onClose={() => setActiveCanvasId(null)}
        inspector={activeCanvasMessage ? renderCanvasInspector(h, activeCanvasMessage) : null}
        // The same "set the input and send" every result card already uses — not a second
        // composer, and the one thing a modal would otherwise take away from the docked pane.
        onAsk={handleCardAsk}
      >
          {activeRun ? (
            <RunCanvas
              run={activeRun}
              results={activeRunResults}
              onOpenResult={focusCanvas}
              onRetry={activeRunRetryText ? () => {
                setInput(activeRunRetryText);
                queueSend();
              } : undefined}
              onStepAction={activeRunWorkflow
                ? (stepId, action) => handleWorkflowStepAction(activeRunWorkflow.run_id, stepId, action)
                : undefined}
              // The step that is asking gets its form here, in place. A question about step 3
              // belongs next to step 3, not in a rail on the other pane — which on a phone is
              // unmounted entirely while the canvas is up.
              formSlot={activeRunWorkflow && wizardHasSomethingToShow(activeRunWorkflow) ? (
                <WorkflowWizardCard
                  embedded
                  runtime={activeRunWorkflow}
                  onAdvance={handleWizardAdvance}
                  onSkip={handleWizardSkip}
                  onDismiss={handleWizardDismiss}
                />
              ) : undefined}
            />
          ) : activeCanvasMessage
            ? renderCanvasArtifact(h, activeCanvasMessage)
            : null}
      </ArtifactModal>

      {/* The conversation — the whole window. No rail, no collapse handle, no single-pane
          mobile fork: there is only ever one thing behind the modal. */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {/* Studio header — agent identity + conversation manager launcher */}
        <HubHeader h={h} cockpitOpen={cockpitOpen} onCockpitChange={onCockpitChange} />
        {/* Active moodboard context — products added from the agent land here */}
        {activeMoodboard && (
          <div className="flex items-center justify-between gap-2 px-3 sm:px-4 py-2 bg-primary/10 border-b border-primary/20 text-sm">
            <span className="flex items-center gap-2 min-w-0 text-foreground">
              <Palette className="h-4 w-4 text-primary flex-shrink-0" />
              <span className="truncate">
                Adding to moodboard <span className="font-semibold">{activeMoodboard.title}</span>
              </span>
            </span>
            <button
              onClick={() => setActiveMoodboard(null)}
              className="text-muted-foreground hover:text-foreground flex-shrink-0"
              title="Stop adding to this moodboard"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
        {cockpitOpen ? (
          <Cockpit
            onAsk={(prompt) => { handleNewConversation(); handleCardAsk(prompt); }}
            onOpenConversation={(id) => void handleLoadConversation(id)}
            onClose={() => onCockpitChange?.(false)}
          />
        ) : <HubConversation h={h} />}

        <HubComposer h={h} />
      </div>

      <HubDialogs h={h} /></div>
    </ActiveMoodboardProvider>
  );
};
