import React from 'react';
import { cn } from '@/lib/utils';
import { TOOLKITS } from '@/components/features/ai/agentToolsCatalog';
import { ToolkitOnboardingCard } from '@/components/features/ai/workflows/ToolkitOnboardingCard';
import { AgentAvatar } from '@/components/features/ai/AgentAvatar';
import type { Hub } from '@/components/features/ai/hub/useAgentHub';

// The agent welcome + toolkit starters — a fresh conversation's empty state, full width in
// the chat. It used to have a second home in the canvas pane, which is why it was written to
// take `withHero`: the pane rendered it with no hero mid-conversation, to avoid sitting there
// as a void while outputs had not landed. Nothing is a void now — a conversation with no
// artifacts is just a conversation — so this renders in exactly one place.
export const renderAgentStarters = (h: Hub, withHero: boolean): React.ReactNode => {
  const {
    justEnabledToolkitId, setJustEnabledToolkitId, currentAgent, launchQuickStartFromOnboarding,
    starterToolkits,
  } = h;
  const justTk = justEnabledToolkitId ? TOOLKITS.find((t) => t.id === justEnabledToolkitId) : null;
  const showJustEnabled = !!justTk && (justTk.quick_starts?.length || 0) > 0;
  return (
    <div className="min-h-full flex flex-col items-center justify-center py-6">
      {withHero && (
        <div className="text-center space-y-4 mb-6">
          <AgentAvatar agentId={currentAgent?.id} className={cn('w-24 h-24 mx-auto', currentAgent?.color)} />
          <div>
            <h3 className="text-lg font-semibold">
              Welcome to {currentAgent?.name}
            </h3>
            <p className="text-sm text-muted-foreground">
              {currentAgent?.description}
            </p>
          </div>
        </div>
      )}
      <ToolkitOnboardingCard
        mode={showJustEnabled ? 'just_enabled' : 'empty_state'}
        toolkits={showJustEnabled ? [justTk!] : starterToolkits}
        agentName={currentAgent?.name}
        onLaunch={launchQuickStartFromOnboarding}
        onDismiss={showJustEnabled ? () => setJustEnabledToolkitId(null) : undefined}
      />
    </div>
  );
};
