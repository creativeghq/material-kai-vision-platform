const DIR = 'src/components/features/ai/';

export const HUB_FILES = [
  'hub/hubAgents.ts', 'hub/hubShared.ts', 'hub/imageActions.ts', 'hub/resultTitles.ts', 'hub/hubTypes.ts', 'hub/useAgentHub.ts',
  'hub/useHubState.ts', 'hub/useHubActions.ts', 'hub/useHubGeneration.ts', 'hub/useSendMessage.ts',
  'hub/useHubComposer.ts', 'hub/useHubConversations.ts', 'hub/useHubCanvas.ts', 'hub/HubDataCard.tsx',
  'hub/HubTurnCards.tsx', 'hub/HubArtifact.tsx', 'hub/HubStarters.tsx', 'hub/HubWorkflow.tsx', 'AgentHub.tsx',
  'hub/HubHeader.tsx', 'hub/HubConversation.tsx', 'hub/HubMessage.tsx', 'hub/HubComposer.tsx',
  'hub/HubAttachments.tsx', 'hub/HubAgentRow.tsx', 'hub/HubInputRow.tsx', 'hub/HubDialogs.tsx',
  'hub/HubImageDialogs.tsx', 'cockpit/Cockpit.tsx', 'cockpit/useCockpit.ts',
].map((f) => DIR + f);

export const hubSource = (read: (path: string) => string): string => HUB_FILES.map(read).join('\n');
