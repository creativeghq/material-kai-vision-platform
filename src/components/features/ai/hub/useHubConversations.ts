import { useCallback, useEffect } from 'react';
import { agentChatHistoryService } from '@/services/agents/agentChatHistoryService';
import { dropRepeats } from '@/components/features/ai/agentTurnShape';
import { ALWAYS_ON_TOOLKIT_IDS } from '@/components/features/ai/agentToolsCatalog';
import type { InputRequestData } from '@/components/features/ai/ClarifyCard';
import type { SEOGenericCardData } from '@/components/features/ai/SEOGenericCard';
import { AGENTS } from '@/components/features/ai/hub/hubAgents';
import { RESUME_BUBBLE, isSeoToolkitCard } from '@/components/features/ai/hub/hubShared';
import type { Message } from '@/components/features/ai/hub/hubTypes';
import { useHubActions } from '@/components/features/ai/hub/useHubActions';
import { useHubGeneration } from '@/components/features/ai/hub/useHubGeneration';
import { useSendMessage } from '@/components/features/ai/hub/useSendMessage';
import { useHubComposer } from '@/components/features/ai/hub/useHubComposer';
import type { HubState } from '@/components/features/ai/hub/useHubState';
import { getErrorMessage } from '@/utils/errorText';

/** A turn saved while the titles map shadowed the card: the chunk survives inside `data`. */
const seoCardFromSavedResult = (saved: any): SEOGenericCardData | undefined =>
  isSeoToolkitCard(saved?.resultType) && saved?.data && typeof saved.data === 'object'
    ? ({ ...saved.data, type: saved.resultType } as SEOGenericCardData)
    : undefined;

/** Open, start, rename, pin and delete a conversation. */
export function useHubConversations(h: HubState & ReturnType<typeof useHubActions> & ReturnType<typeof useHubGeneration> & ReturnType<typeof useSendMessage> & ReturnType<typeof useHubComposer>) {
  const {
    initialConversationId, onConversationChange, toast, setConvManagerOpen, setSelectedAgent,
    setMessages, setHiddenArtifactIds, setAttachedImages, setSelectedGenerationMode,
    currentConversationId, setCurrentConversationId, setConversations, setActiveToolkits,
    setJustEnabledToolkitId, clearLiveWork, adoptedConversationAgentRef, loadedConversationParamRef,
    setPinnedMaterials,
  } = h;
  const handleLoadConversation = useCallback(
    async (conversationId: string) => {
      // This load IS the answer to `?conversation=<this id>`, however it was reached —
      // so the URL update below does not bounce back through the deep-link effect.
      loadedConversationParamRef.current = conversationId;
      setCurrentConversationId(conversationId);
      onConversationChange?.(conversationId);
      // The ROW, not the in-memory list: `conversations` only ever holds the
      // SELECTED agent's conversations, and the one being opened may well belong
      // to another agent — which is the whole reason the agent is adopted below.
      const convo = await agentChatHistoryService.getConversation(conversationId);
      // Hydrate the conversation's saved toolkit set so resuming a chat
      // restores its toolset. Always merges in the always-on Core. Suppress
      // the onboarding card on hydration (the user isn't enabling anything
      // new — they're loading an existing conversation).
      if (convo?.toolkits && convo.toolkits.length > 0) {
        const merged = new Set<string>([...convo.toolkits, ...ALWAYS_ON_TOOLKIT_IDS]);
        setActiveToolkits([...merged]);
      } else {
        setActiveToolkits([...ALWAYS_ON_TOOLKIT_IDS]);
      }
      /** A conversation BELONGS to an agent, so opening one selects that agent. */
      const ownerAgent = convo?.agentId && AGENTS.some((a) => a.id === convo.agentId) ? convo.agentId : null;
      if (ownerAgent) {
        adoptedConversationAgentRef.current = ownerAgent;
        setSelectedAgent(ownerAgent);
      }
      setJustEnabledToolkitId(null);
      const msgs = await agentChatHistoryService.getConversationMessages(conversationId);
      // Conversations from before approvals were batched echo each click as a user bubble.
      const confirmTitles = new Set(msgs.map((m) => (m.metadata?.actionConfirmationData as { title?: string } | undefined)?.title).filter(Boolean));
      const isApprovalEcho = (m: (typeof msgs)[number]) => m.role === 'user' && (m.metadata?.hidden === true
        || m.content === RESUME_BUBBLE
        || (m.content.startsWith('▶ ') && confirmTitles.has(m.content.slice(2))));
      setMessages(dropRepeats(
        msgs.map((msg) => ({
          id: msg.id,
          // A restored message IS its row, but say so explicitly rather than letting
          // the delete path infer it from the shape of the id.
          dbId: msg.id,
          role: msg.role,
          content: msg.content,
          hidden: isApprovalEcho(msg) || undefined,
          timestamp: new Date(msg.createdAt),
          agentId: msg.metadata?.agentId as string,
          model: msg.metadata?.model as string,
          images: msg.metadata?.attachedImages as string[] | undefined,
          demoData: msg.metadata?.demoData as any | undefined,
          materialData: msg.metadata?.materialData as any | undefined,
          generation_job: msg.metadata?.generation_job as any | undefined,
          geminiImageData: msg.metadata?.geminiImageData as any | undefined,
          videoData: msg.metadata?.videoData as any | undefined,
          articleData: msg.metadata?.articleData as any | undefined,
          virtualStagingData: msg.metadata?.virtualStagingData as any | undefined,
          materialsBoardData: msg.metadata?.materialsBoardData as any | undefined,
          inspirationData: msg.metadata?.inspirationData as any | undefined,
          heatPumpData: msg.metadata?.heatPumpData as any | undefined,
          heatingCostData: msg.metadata?.heatingCostData as any | undefined,
          interiorCostData: msg.metadata?.interiorCostData as Message['interiorCostData'],
          tileQuantityData: msg.metadata?.tileQuantityData as Message['tileQuantityData'],
          kitchenCostData: msg.metadata?.kitchenCostData as any | undefined,
          tileInstallationData: msg.metadata?.tileInstallationData as any | undefined,
          projectPlanData: msg.metadata?.projectPlanData as any | undefined,
          searchSpec: msg.metadata?.searchSpec as any | undefined,
          followUps: msg.metadata?.followUps as any | undefined,
          nextSteps: msg.metadata?.nextSteps as any | undefined,
          mentionSummaryData: msg.metadata?.mentionSummaryData as any | undefined,
          sourcingOptionsData: msg.metadata?.sourcingOptionsData as any | undefined,
          purchaseOrderCreatedData: msg.metadata?.purchaseOrderCreatedData as any | undefined,
          purchaseOrderSentData: msg.metadata?.purchaseOrderSentData as any | undefined,
          agentResultData: seoCardFromSavedResult(msg.metadata?.agentResultData)
            ? undefined
            : (msg.metadata?.agentResultData as any | undefined),
          llmVisibilityData: msg.metadata?.llmVisibilityData as any | undefined,
          mentionFeedData: msg.metadata?.mentionFeedData as any | undefined,
          mentionTrackingStartedData: msg.metadata?.mentionTrackingStartedData as any | undefined,
          techRadarData: msg.metadata?.techRadarData as any | undefined,
          // Job-research daily digest cards (cron-posted directly into the convo by the dispatcher,
          // so the chunk arrives as `metadata.chunk_type === 'job_findings'` rather than via a streaming chunk)
          jobFindingsData: (msg.metadata?.chunk_type === 'job_findings'
            ? {
                tracked_job_id: msg.metadata.tracked_job_id,
                tracked_job_label: msg.metadata.tracked_job_label,
                discovered_at_window: msg.metadata.discovered_at_window,
                listings: msg.metadata.listings || [],
              }
            : (msg.metadata?.jobFindingsData as any | undefined)),
          seoResearchData: msg.metadata?.seoResearchData as any | undefined,
          seoGenericData: (msg.metadata?.seoGenericData as SEOGenericCardData | undefined)
            ?? seoCardFromSavedResult(msg.metadata?.agentResultData),
          // Agent-streamed sheet/catalog cards are saved to metadata but were omitted
          // from this restore map, so they vanished on conversation reload.
          sheetCanvasData: msg.metadata?.sheetCanvasData as any | undefined,
          actionConfirmationData: msg.metadata?.actionConfirmationData as any | undefined,
          routed: msg.metadata?.routed as boolean | undefined,
          turnId: msg.metadata?.turn_id as string | undefined,
          recovered: msg.metadata?.recovered_by_server === true,
          inputRequestData: msg.metadata?.inputRequestData as InputRequestData | undefined,
          sheetPdfData: msg.metadata?.sheetPdfData as any | undefined,
          quoteData: msg.metadata?.quoteData as any | undefined,
          sceneData: msg.metadata?.sceneData as Message['sceneData'],
          sceneListData: msg.metadata?.sceneListData as Message['sceneListData'],
          catalogData: msg.metadata?.catalogData as any | undefined,
          catalogExtractionData: msg.metadata?.catalogExtractionData as any | undefined,
          catalogImageCandidatesData: msg.metadata?.catalogImageCandidatesData as any | undefined,
        })),
      ));
    },
    [],
  );

  /** Load a specific conversation when navigated with `?conversation=`. */
  useEffect(() => {
    if (!initialConversationId) return;
    if (loadedConversationParamRef.current === initialConversationId) return;
    handleLoadConversation(initialConversationId);
  }, [initialConversationId, handleLoadConversation]);

  const handleNewConversation = useCallback(() => {
    setCurrentConversationId(null);
    setMessages([]);
    clearLiveWork();
    setHiddenArtifactIds([]);
    // Nothing is open, so nothing has been honoured: clicking the notification for the
    // conversation just left must reopen it rather than read as "already there".
    loadedConversationParamRef.current = null;
    onConversationChange?.(null);
    setJustEnabledToolkitId(null);
    // Clear transient per-turn state so a new conversation starts truly blank — no
    // leftover attached image, pinned materials, generation mode, or reasoning steps
    // bleeding in from the previous chat. (There is no response cache; every send calls
    // the agent fresh regardless — this is just UI hygiene.)
    setAttachedImages([]);
    setPinnedMaterials([]);
    setSelectedGenerationMode(null);
    setActiveToolkits([...ALWAYS_ON_TOOLKIT_IDS]);
  }, [onConversationChange]);

  const handleDeleteConversation = useCallback(async (conversationId: string) => {
    const confirmed = window.confirm('Are you sure you want to delete this conversation? This cannot be undone.');
    if (!confirmed) return;

    try {
      const success = await agentChatHistoryService.deleteConversation(conversationId);
      if (success) {
        // Remove from local state
        setConversations((prev) => prev.filter((c) => c.id !== conversationId));

        // If we deleted the current conversation, clear the chat
        if (currentConversationId === conversationId) {
          setCurrentConversationId(null);
          setMessages([]);
        }

        toast({
          title: 'Conversation Deleted',
          description: 'The conversation has been permanently deleted.',
        });
      } else {
        throw new Error('Failed to delete');
      }
    } catch (error) {
      console.error('Error deleting conversation:', error);
      toast({
        title: 'Could not delete the conversation',
        description: getErrorMessage(error),
        variant: 'destructive',
      });
    }
  }, [currentConversationId, toast]);

  const handleRenameConversation = useCallback(async (conversationId: string, title: string) => {
    const next = title.trim();
    if (!next) return;
    const success = await agentChatHistoryService.renameConversation(conversationId, next);
    if (success) {
      setConversations((prev) => prev.map((c) => c.id === conversationId ? { ...c, title: next } : c));
    }
  }, []);

  const handleTogglePin = useCallback(async (conversationId: string, pinned: boolean) => {
    const success = await agentChatHistoryService.togglePin(conversationId, pinned);
    if (success) {
      const stamp = pinned ? new Date().toISOString() : null;
      setConversations((prev) => prev.map((c) => c.id === conversationId ? { ...c, pinnedAt: stamp } : c));
    }
  }, []);

  // ⌘K / Ctrl-K toggles the conversation manager from anywhere in the Studio.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setConvManagerOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return {
    handleLoadConversation, handleNewConversation, handleDeleteConversation, handleRenameConversation,
    handleTogglePin,
  };
}
