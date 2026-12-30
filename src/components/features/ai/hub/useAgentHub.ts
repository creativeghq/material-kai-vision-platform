import type { AgentHubProps } from '@/components/features/ai/hub/hubTypes';
import { useHubState } from '@/components/features/ai/hub/useHubState';
import { useHubActions } from '@/components/features/ai/hub/useHubActions';
import { useHubGeneration } from '@/components/features/ai/hub/useHubGeneration';
import { useSendMessage } from '@/components/features/ai/hub/useSendMessage';
import { useHubComposer } from '@/components/features/ai/hub/useHubComposer';
import { useHubConversations } from '@/components/features/ai/hub/useHubConversations';
import { useHubCanvas } from '@/components/features/ai/hub/useHubCanvas';

/** The whole chat in one object. Each step reads what the steps before it returned. */
export function useAgentHub(props: AgentHubProps) {
  const state = useHubState(props);
  const actions = { ...state, ...useHubActions(state) };
  const generation = { ...actions, ...useHubGeneration(actions) };
  const send = { ...generation, ...useSendMessage(generation) };
  const composer = { ...send, ...useHubComposer(send) };
  const conversations = { ...composer, ...useHubConversations(composer) };
  return { ...conversations, ...useHubCanvas(conversations) };
}

export type Hub = ReturnType<typeof useAgentHub>;
