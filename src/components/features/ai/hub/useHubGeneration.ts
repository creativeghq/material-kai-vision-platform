import { useCallback, useEffect, useMemo } from 'react';
import { getErrorMessage } from '@/core/errors/utils';
import { supabase } from '@/integrations/supabase/client';
import { agentChatHistoryService } from '@/services/agents/agentChatHistoryService';
import { useVoiceInput } from '@/hooks/useVoiceInput';
import { VirtualStagingParams } from '@/components/features/ai/VirtualStagingModal';
import { useEnabledModules } from '@/modules/_core';
import { sceneStudioService, type SceneProduct } from '@/services/sceneStudioService';
import { recordBeforeAfter } from '@/lib/scene/beforeAfterVideo';
import { useEntitlements } from '@/hooks/useEntitlements';
import type { SceneRenderedEvent } from '@/components/features/scenestudio/SceneEditor';
import type { DrawingSetSaved } from '@/components/features/scenestudio/KitchenDrawingsDialog';
import { useEscapeKey } from '@/hooks/useEscapeKey';
import { GENERATION_MODELS } from '@/config/generationModels.generated';
import { AGENTS } from '@/components/features/ai/hub/hubAgents';
import type { Message } from '@/components/features/ai/hub/hubTypes';
import { useHubActions } from '@/components/features/ai/hub/useHubActions';
import type { HubState } from '@/components/features/ai/hub/useHubState';

/** Loading, ratings, and the pictures, videos and 3D scenes made from the chat. */
export function useHubGeneration(h: HubState & ReturnType<typeof useHubActions>) {
  const {
    userRole, toast, setActiveCanvasId, selectedAgent, setSelectedAgent, setSelectedModel, messages,
    setMessages, setInput, isLoading, setAttachedImages, setGeminiModalImage, currentConversationId,
    setCurrentConversationId, setConversations, userId, setUserId, workspaceId, setFirstName, runs,
    clearLiveWork, saveAndLinkMessage, conversationIdRef, elapsedTimeRef,
    messageRatings, setMessageRatings, ratingAsk, setRatingAsk, ratingReason, setRatingReason,
    messagesEndRef, previousAgentRef, adoptedConversationAgentRef, pinnedMaterials, setPinnedMaterials,
    lightboxImage, setLightboxImage, openingIn3D, setOpeningIn3D,
  } = h;
  // Enabled modules from public.modules — drives module-gated toolkit visibility
  // (Catalogs needs `presentation-catalogs`, Mentions needs `mention-monitoring`, etc.)
  const { enabledSlugs: enabledModuleSlugs } = useEnabledModules();
  const enabledModulesArray = useMemo(() => Array.from(enabledModuleSlugs), [enabledModuleSlugs]);

  const handlePinMaterial = useCallback((material: { id: string; name: string; imageUrl?: string }) => {
    setPinnedMaterials(prev => {
      if (prev.some(m => m.id === material.id)) return prev; // avoid duplicates
      if (prev.length >= 14) return prev; // Gemini supports max 14 reference images
      return [...prev, material];
    });
    toast({ title: 'Pinned to design tray', description: material.name });
  }, [toast]);

  const handleUnpinMaterial = useCallback((materialId: string) => {
    setPinnedMaterials(prev => prev.filter(m => m.id !== materialId));
  }, []);
  useEscapeKey(lightboxImage !== null, () => setLightboxImage(null));

  // Voice input hook
  const {
    isRecording,
    interimTranscript,
    isSupported: isVoiceSupported,
    toggleRecording,
  } = useVoiceInput({
    onTranscript: (text) => {
      setInput((prev) => prev + ' ' + text);
    },
    onError: (error) => {
      toast({
        title: 'Voice Input Error',
        description: error,
        variant: 'destructive',
      });
    },
  });

  useEffect(() => {
    const fetchUserId = async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (user) {
        setUserId(user.id);
        const { data: profileRow } = await supabase
          .from('user_profiles')
          .select('full_name')
          .eq('user_id', user.id)
          .maybeSingle();
        const full = (profileRow?.full_name ?? user.user_metadata?.full_name ?? '').trim();
        setFirstName(full.split(/\s+/)[0] ?? '');
      }
    };
    fetchUserId();
  }, []);

  // Load conversations when user ID or agent changes
  useEffect(() => {
    if (!userId) return;

    // Check if this is an actual agent switch (not initial load)
    const isAgentSwitch = previousAgentRef.current !== null && previousAgentRef.current !== selectedAgent;
    previousAgentRef.current = selectedAgent;
    // …and not the agent being adopted from a conversation we are opening: the thread
    // is the REASON for that change, so clearing it would discard what was clicked.
    const adoptedForConversation = adoptedConversationAgentRef.current === selectedAgent;
    adoptedConversationAgentRef.current = null;

    // Track if this effect is still active (for cleanup)
    let isActive = true;

    const loadConversations = async () => {
      const convos = await agentChatHistoryService.getUserConversations(userId, selectedAgent);

      // Clean up empty conversations (0 messages) - but only if they're old (>30 seconds)
      // This prevents deleting a just-created conversation before messages are saved
      const now = Date.now();
      const emptyConvos = convos.filter(c => {
        if (c.messageCount > 0) return false;
        const createdAt = new Date(c.createdAt || c.lastMessageAt).getTime();
        const ageMs = now - createdAt;
        return ageMs > 30000; // Only delete if older than 30 seconds
      });
      for (const emptyConvo of emptyConvos) {
        await agentChatHistoryService.deleteConversation(emptyConvo.id);
      }

      // Only update state if effect is still active
      if (!isActive) return;

      // Filter out empty conversations and deduplicate by ID
      const nonEmptyConvos = convos.filter(c => c.messageCount > 0);
      const uniqueConvos = nonEmptyConvos.reduce((acc, conv) => {
        if (!acc.some(c => c.id === conv.id)) {
          acc.push(conv);
        }
        return acc;
      }, [] as typeof nonEmptyConvos);

      setConversations(uniqueConvos);

      // ONLY reset conversation when actually switching agents, not on initial load
      // This prevents race condition where user starts chatting before effect completes
      if (isAgentSwitch && !adoptedForConversation) {
        setCurrentConversationId(null);
        setMessages([]);
        // The id may already be null, in which case the conversation-reset effect never fires.
        clearLiveWork({ keepFreshWizards: true });
      }
    };

    loadConversations();

    // Cleanup function to prevent state updates after unmount
    return () => {
      isActive = false;
    };
  }, [userId, selectedAgent]);

  // Update model when agent changes to use agent's default model
  useEffect(() => {
    const agent = AGENTS.find(a => a.id === selectedAgent);
    if (agent?.defaultModel) {
      setSelectedModel(agent.defaultModel);
    }
  }, [selectedAgent]);

  // Auto-scroll to bottom when new messages or reasoning steps arrive
  useEffect(() => {
    if (messages.length === 0) return;
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, runs]);

  useEffect(() => {
    if (isLoading) elapsedTimeRef.current = 0;
  }, [isLoading]);

  // Subscribe to background task results — when a task dispatched from this chat
  // completes, the runner inserts an assistant message into agent_chat_messages
  // and we push it into local state so it appears in the conversation.
  useEffect(() => {
    if (!currentConversationId) return;

    const channel = supabase
      .channel(`background-results:${currentConversationId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'agent_chat_messages',
          filter: `conversation_id=eq.${currentConversationId}`,
        },
        (payload) => {
          const msg = payload.new as any;
          // Only inject assistant messages flagged as background task results
          if (msg.role !== 'assistant' || !msg.metadata?.background_task) return;
          setMessages(prev => {
            // Avoid duplicates if the message was already added locally
            if (prev.some(m => m.id === msg.id)) return prev;
            return [...prev, {
              id:        msg.id,
              role:      'assistant' as const,
              content:   msg.content,
              timestamp: new Date(msg.created_at),
              agentId:   'kai',
              // Structured completion (emitBackgroundResult resultData) → renders as an
              // AgentResultCard with the rail-3 "Open in {Hub}" handoff instead of plain text.
              agentResultData: msg.metadata?.agentResultData || undefined,
            }];
          });
        },
      )
      .subscribe();

    return () => { channel.unsubscribe(); supabase.removeChannel(channel); };
  }, [currentConversationId]);

  // Handle message rating
  const handleMessageRating = async (messageId: string, rating: 'up' | 'down') => {
    const currentRating = messageRatings[messageId];
    const newRating = currentRating === rating ? null : rating;

    setMessageRatings((prev) => ({
      ...prev,
      [messageId]: newRating,
    }));

    // Find the message to get conversation context
    const message = messages.find((m) => m.id === messageId);
    if (!message || !currentConversationId) return;

    try {
      // By linked row id; timestamp proximity only when the save has not linked one yet.
      const base = supabase
        .from('agent_chat_messages')
        .select('id, metadata, created_at')
        .eq('conversation_id', currentConversationId)
        .eq('role', 'assistant');
      const { data: dbMessages } = message.dbId
        ? await base.eq('id', message.dbId)
        : await base.order('created_at', { ascending: false }).limit(50);

      const targetMs = message.timestamp.getTime();
      const match = dbMessages?.reduce((best: any, row: any) => {
          const diff = Math.abs(new Date(row.created_at).getTime() - targetMs);
          const bestDiff = best ? Math.abs(new Date(best.created_at).getTime() - targetMs) : Infinity;
          return diff < bestDiff ? row : best;
        }, null);

      if (!match) {
        console.error('Rating: could not find matching DB message');
        return;
      }

      // Checked before thanking the user (#389). supabase-js resolves on an RLS denial,
      // so a refused write showed "Thanks for the feedback" for a rating that was never
      // stored — and rating data is only worth collecting if it is actually collected.
      const ratedMetadata: Record<string, unknown> = { ...(match.metadata || {}), rating: newRating, ratedAt: new Date().toISOString() };
      delete ratedMetadata.ratingReason;
      const { error } = await supabase
        .from('agent_chat_messages')
        .update({ metadata: ratedMetadata })
        .eq('id', match.id);

      if (error) {
        toast({
          title: 'Could not save rating',
          description: 'Please try again.',
          variant: 'destructive',
        });
        return;
      }

      setRatingReason('');
      setRatingAsk(newRating === 'down' ? { messageId, rowId: match.id, metadata: ratedMetadata } : null);
      if (newRating !== 'down') {
        toast({
          title: newRating ? '👍 Thanks!' : 'Rating removed',
          description: newRating ? 'Your feedback helps improve our AI responses.' : '',
        });
      }
    } catch (error) {
      console.error('Error saving rating:', error);
    }
  };

  const saveRatingReason = async () => {
    const ask = ratingAsk;
    const reason = ratingReason.trim().slice(0, 300);
    if (!ask || !reason) { setRatingAsk(null); return; }
    const { error } = await supabase
      .from('agent_chat_messages')
      .update({ metadata: { ...ask.metadata, ratingReason: reason } })
      .eq('id', ask.rowId);
    if (error) {
      toast({ title: 'Could not save your note', description: 'Please try again.', variant: 'destructive' });
      return;
    }
    setRatingAsk(null);
    setRatingReason('');
    toast({ title: 'Thanks for the feedback', description: 'Your agent reviews this to do better next time.' });
  };

  // Filter agents based on user role
  const roleHierarchy = { viewer: 0, member: 1, admin: 2, owner: 3 };
  const availableAgents = AGENTS.filter(
    (agent) => agent.available && roleHierarchy[userRole] >= roleHierarchy[agent.requiredRole],
  );
  // Registered-but-not-runnable agents (sandbox tier unbuilt) — rendered
  // disabled in the picker so the full roster is visible.
  const comingSoonAgents = AGENTS.filter(
    (agent) => agent.comingSoon && roleHierarchy[userRole] >= roleHierarchy[agent.requiredRole],
  );

  const makeBeforeAfter = useCallback(async (beforeUrl: string, afterUrl: string) => {
    if (!workspaceId) return;
    toast({ title: 'Making the before and after…', description: 'Drawn from the two pictures in about 10 seconds. Free; keep this tab in front.' });
    try {
      const saved = await sceneStudioService.saveBeforeAfterVideo(workspaceId, afterUrl, await recordBeforeAfter(beforeUrl, afterUrl));
      const videoData = { video_url: saved.video_url, job_id: saved.id, status: 'completed' as const, video_type: 'before_after' };
      const msg: Message = { id: `msg-before-after-${Date.now()}`, role: 'assistant', content: 'Before and after, drawn from the two real pictures.', timestamp: new Date(), agentId: 'interior-designer', videoData };
      setMessages((prev) => [...prev, msg]);
      const convId = conversationIdRef.current;
      if (convId) void saveAndLinkMessage(msg.id, { conversationId: convId, role: 'assistant', content: msg.content, metadata: { agentId: 'interior-designer', videoData } });
    } catch (e) {
      toast({ title: 'The before and after could not be made', description: getErrorMessage(e), variant: 'destructive' });
    }
  }, [workspaceId, saveAndLinkMessage, toast]);

  // Generate video from a Gemini-generated image
  const handleGenerateVideo = useCallback(async (
    imageUrl: string,
    sourceMessage: Message,
    videoType: string = 'walkthrough',
    videoModel: string = 'auto',
  ) => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('Not authenticated');

      const supabaseUrl = (supabase as any).supabaseUrl || process.env.SUPABASE_URL;

      const resolvedVideoType = videoType || 'walkthrough';

      // A picture rendered from a 3D room gets the real camera path through that room, not an invented one.
      if (resolvedVideoType !== 'product_spotlight' && resolvedVideoType !== 'social_reel') {
        const scene = await sceneStudioService.sceneOfRender(imageUrl).catch(() => null);
        if (scene && resolvedVideoType !== 'before_after') {
          const sceneData = { scene_id: scene.id, name: scene.name, source_kind: scene.source_kind, intent: { mode: 'record_walkthrough' as const, object_id: null, room_id: null, nonce: Date.now() } };
          const msg: Message = { id: `msg-scene-${Date.now()}`, role: 'assistant', content: `${scene.name} is recording its walkthrough from the 3D room, free; keep this tab in front.`, timestamp: new Date(), agentId: 'interior-designer', sceneData };
          setMessages((prev) => [...prev, msg]);
          setActiveCanvasId(msg.id);
          setGeminiModalImage(null);
          return;
        }
        if (resolvedVideoType === 'before_after') {
          const at = messages.findIndex((m) => m.id === sourceMessage.id);
          const earlier = messages.slice(0, at < 0 ? undefined : at + 1).reverse().find((m) => m.role === 'user' && (m.images?.length ?? 0) > 0);
          const before = scene?.capture_url ?? earlier?.images?.[0] ?? null;
          if (!before) throw new Error('Attach the before photo to the conversation first; the clip needs both pictures.');
          setGeminiModalImage(null);
          await makeBeforeAfter(before, imageUrl);
          return;
        }
      }
      const resolvedModel = videoModel === 'auto' ? undefined : videoModel;

      // Read from the registry projection rather than a hand-kept map. The map this
      // replaced listed three models and the picker offers eleven, so choosing Wan,
      // Seedance, MiniMax or Ray produced a toast reading "Using undefined." — a lookup
      // miss renders as the word, not as a blank. `display_name` is the same string the
      // admin sees, and it cannot drift: the projection is regenerated from the table.
      const modelLabel = resolvedModel
        ? (GENERATION_MODELS.find((m) => m.id === resolvedModel)?.display_name ?? resolvedModel)
        : 'auto-selected model';
      toast({
        title: `Generating ${resolvedVideoType.replace('_', ' ')} video…`,
        description: `Using ${modelLabel}. This can take from under a minute to several minutes, depending on the model.`,
      });

      const res = await fetch(`${supabaseUrl}/functions/v1/generate-interior-video-v2`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${session.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          source_image_url: imageUrl,
          workspace_id: workspaceId,
          conversation_id: conversationIdRef.current ?? undefined,
          video_type: resolvedVideoType,
          model: resolvedModel,
        }),
      });

      const result = await res.json();
      if (!result.success) throw new Error(result.error || 'Video generation failed');
      // Still rendering on the provider: no URL yet, so this is a job to check on, not a video.
      const stillRunning = Boolean(result.async_job) || !result.video_url;

      const videoMessage: Message = {
        id: `video-${Date.now()}`,
        role: 'assistant',
        content: stillRunning
          ? `Your ${resolvedVideoType.replace('_', ' ')} video is being generated with ${modelLabel}. I'll notify you when it's ready. Job ID: ${result.job_id}`
          : `Your ${resolvedVideoType.replace('_', ' ')} video is ready! ${result.credits_used} credits used (${modelLabel}).`,
        timestamp: new Date(),
        agentId: 'interior-designer',
        videoData: {
          video_url: result.video_url ?? undefined,
          job_id: result.job_id,
          status: stillRunning ? 'processing' as const : 'completed' as const,
        },
      };

      setMessages(prev => [...prev, videoMessage]);

      if (currentConversationId) {
        await saveAndLinkMessage(videoMessage.id, {
          conversationId: currentConversationId,
          role: 'assistant',
          content: videoMessage.content,
          metadata: { videoData: videoMessage.videoData },
        });
      }

      toast(stillRunning
        ? { title: 'Video is rendering', description: 'It will appear here when the provider finishes.' }
        : { title: 'Video ready!', description: `${result.credits_used} credits used.` });
    } catch (error: any) {
      console.error('Video generation error:', error);
      toast({ title: 'Video generation failed', description: error.message, variant: 'destructive' });
    }
  }, [workspaceId, currentConversationId, toast]);

  // Generate a Materials Selection Board from a Gemini-generated image
  const handleGenerateMaterialsBoard = useCallback(async (
    imageUrl: string,
    boardMode: 'presentation-board' | 'selection-board' | 'photorealistic-render',
    _sourceMessage: Message,
  ) => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('Not authenticated');

      const supabaseUrl = (supabase as any).supabaseUrl || process.env.SUPABASE_URL;

      const boardLabels = {
        'presentation-board': 'Presentation Board',
        'selection-board': 'Selection Board',
        'photorealistic-render': 'Photorealistic Render',
      };

      toast({
        title: `Generating ${boardLabels[boardMode]}…`,
        description: 'This may take 20–40 seconds.',
      });

      const res = await fetch(`${supabaseUrl}/functions/v1/generate-interior-gemini`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${session.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          mode: 'materials-selection-board',
          board_mode: boardMode,
          reference_image_url: imageUrl,
          model_tier: 'fast',
          aspect_ratio: boardMode === 'photorealistic-render' ? '16:9' : '1:1',
          workspace_id: workspaceId,
          conversation_id: conversationIdRef.current ?? undefined,
        }),
      });

      const result = await res.json();
      if (!result.success) throw new Error(result.error || 'Board generation failed');

      const boardMessage: Message = {
        id: `board-${Date.now()}`,
        role: 'assistant',
        content: `Your ${boardLabels[boardMode]} is ready! ${result.credits_used} credits used.`,
        timestamp: new Date(),
        agentId: 'interior-designer',
        materialsBoardData: {
          image_url: result.image_url,
          job_id: result.job_id,
          board_mode: boardMode,
          credits_used: result.credits_used,
        },
      };

      setMessages(prev => [...prev, boardMessage]);

      if (currentConversationId) {
        await saveAndLinkMessage(boardMessage.id, {
          conversationId: currentConversationId,
          role: 'assistant',
          content: boardMessage.content,
          metadata: { materialsBoardData: boardMessage.materialsBoardData },
        });
      }

      toast({ title: `${boardLabels[boardMode]} ready!`, description: `${result.credits_used} credits used.` });
    } catch (error: any) {
      console.error('Materials board generation error:', error);
      toast({ title: 'Board generation failed', description: error.message, variant: 'destructive' });
    }
  }, [workspaceId, currentConversationId, toast]);

  // Generate virtual staging directly (bypasses AI chat — calls edge function with structured params)
  const handleGenerateVirtualStaging = useCallback(async (
    imageUrl: string,
    params: VirtualStagingParams,
  ) => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('Not authenticated');

      const supabaseUrl = (supabase as any).supabaseUrl || process.env.SUPABASE_URL;

      toast({
        title: 'Generating virtual staging…',
        description: `${params.room} — ${params.style} style. This may take 30–60 seconds.`,
      });

      const res = await fetch(`${supabaseUrl}/functions/v1/generate-virtual-staging`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${session.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          source_image_url: imageUrl,
          room: params.room,
          furniture_style: params.style,
          furniture_items: params.furnitureItems,
          workspace_id: workspaceId,
          conversation_id: conversationIdRef.current ?? undefined,
        }),
      });

      const result = await res.json();
      if (!result.success) throw new Error(result.error || 'Virtual staging failed');

      const stagingMessage: Message = {
        id: `staging-${Date.now()}`,
        role: 'assistant',
        content: `Virtual Staging complete — ${result.room} in ${result.furniture_style} style. ${result.credits_used} credits used.`,
        timestamp: new Date(),
        agentId: 'interior-designer',
        virtualStagingData: {
          image_url: result.image_url,
          source_image_url: imageUrl,
          job_id: result.job_id,
          room: result.room,
          furniture_style: result.furniture_style,
          credits_used: result.credits_used,
        },
      };

      setMessages(prev => [...prev, stagingMessage]);

      if (currentConversationId) {
        await saveAndLinkMessage(stagingMessage.id, {
          conversationId: currentConversationId,
          role: 'assistant',
          content: stagingMessage.content,
          metadata: { virtualStagingData: stagingMessage.virtualStagingData },
        });
      }

      toast({ title: 'Virtual Staging ready!', description: `${result.credits_used} credits used.` });
    } catch (error: any) {
      console.error('Virtual staging error:', error);
      toast({ title: 'Virtual staging failed', description: error.message, variant: 'destructive' });
    }
  }, [workspaceId, currentConversationId, toast]);

  const scenePinned = useMemo<SceneProduct[]>(
    () => pinnedMaterials.map((m) => ({ id: m.id, name: m.name, imageUrl: m.imageUrl ?? null, attributes: null, metadata: null })),
    [pinnedMaterials],
  );

  const openSceneInCanvas = useCallback((sceneData: NonNullable<Message['sceneData']>) => {
    const existing = messages.find((m) => m.sceneData?.scene_id === sceneData.scene_id);
    if (existing) { setActiveCanvasId(existing.id); return; }
    const msg: Message = {
      id: `msg-scene-${Date.now()}`,
      role: 'assistant',
      content: 'Your 3D room is open on the canvas. Arrange it, then pick a style to render it.',
      timestamp: new Date(),
      agentId: 'interior-designer',
      sceneData,
    };
    setMessages((prev) => [...prev, msg]);
    setActiveCanvasId(msg.id);
    const convId = conversationIdRef.current;
    if (convId) {
      void saveAndLinkMessage(msg.id, { conversationId: convId, role: 'assistant', content: msg.content, metadata: { agentId: 'interior-designer', sceneData } });
    }
  }, [messages, saveAndLinkMessage]);

  const { isModuleAvailable } = useEntitlements();
  const can3D = isModuleAvailable('scene-studio');
  const handleOpenIn3D = useCallback(async (imageUrl: string, kind: 'plan_image' | 'photo' | 'render' = 'render') => {
    if (!workspaceId || openingIn3D) return;
    setOpeningIn3D(true);
    try {
      const name = kind === 'plan_image' ? 'Floor plan in 3D' : kind === 'photo' ? 'Room photo in 3D' : 'Render in 3D';
      const scene = await sceneStudioService.openFromImage(workspaceId, imageUrl, kind, name);
      setGeminiModalImage(null);
      openSceneInCanvas({ scene_id: scene.id, name: scene.name, source_kind: scene.source_kind });
      toast({ title: 'Reading the image into 3D', description: 'Rooms, walls and furniture appear on the canvas in about a minute.' });
    } catch (e) {
      toast({ title: 'The image could not be opened in 3D', description: getErrorMessage(e), variant: 'destructive' });
    } finally {
      setOpeningIn3D(false);
    }
  }, [workspaceId, openingIn3D, openSceneInCanvas, toast]);

  const handleSceneRendered = useCallback((ev: SceneRenderedEvent, sceneName: string) => {
    const geminiImageData = { image_url: ev.image_url, mode: ev.kind === 'full' || ev.kind === 'elevation' ? 'scene-render' : 'image-edit', model: 'scene-studio', job_id: '', credits_used: ev.credits_used };
    const msg: Message = {
      id: `msg-scene-render-${Date.now()}`,
      role: 'assistant',
      content: ev.kind === 'full' ? `${sceneName}, rendered in ${ev.label}.` : `${sceneName}: ${ev.label} in the render.`,
      timestamp: new Date(),
      agentId: 'interior-designer',
      geminiImageData,
    };
    setMessages((prev) => [...prev, msg]);
    const convId = conversationIdRef.current;
    if (convId) {
      void saveAndLinkMessage(msg.id, { conversationId: convId, role: 'assistant', content: msg.content, metadata: { agentId: 'interior-designer', geminiImageData } });
    }
  }, [saveAndLinkMessage]);

  const handleDrawingSetSaved = useCallback(async (saved: DrawingSetSaved) => {
    const signed = (await supabase.storage.from('pdf-documents').createSignedUrl(saved.pdf_path, 60 * 60 * 24 * 7)).data?.signedUrl;
    const sheetPdfData = { sheet_id: saved.sheet_id ?? '', sheet_type: 'drawing_set' as const, title: saved.title, pdf_url: signed ?? '', page_count: saved.page_count, credits_used: 0 };
    const msg: Message = {
      id: `msg-drawings-${Date.now()}`,
      role: 'assistant',
      content: saved.set === 'assembly'
        ? `${saved.title}: ${saved.page_count} ${saved.page_count === 1 ? 'sheet' : 'sheets'} for the workshop, one per distinct cabinet, each with its exploded view, panel list, edge banding and checks.`
        : saved.set === 'elevations'
          ? `${saved.title}: ${saved.page_count} ${saved.page_count === 1 ? 'sheet' : 'sheets'}, one per kitchen wall, the photo-real render above the dimensioned elevation${saved.project_id ? ', saved to the project for the client view and the deck' : ''}.${
            saved.failed?.length ? `\n\n**Check before showing the client:**\n${saved.failed.map((f) => `- ${f}`).join('\n')}` : ''}`
        : `${saved.title}: ${saved.page_count} ${saved.page_count === 1 ? 'sheet' : 'sheets'}${saved.project_id ? ' saved to the project. They can go on the client view and into the deck.' : ' as a PDF. Put the room on a project to add them to the client view and the deck.'}${
          saved.trades?.length ? `\n\nIt includes the **${saved.trades.join('** and the **')}** drawings, each labelled on its own sheet.` : ''}${
          saved.failed?.length ? `\n\n**Not ready to build from yet.** These checks fail on the sheets:\n${saved.failed.map((f) => `- ${f}`).join('\n')}` : ''}`,
      timestamp: new Date(),
      agentId: 'interior-designer',
      sheetPdfData,
    };
    setMessages((prev) => [...prev, msg]);
    const convId = conversationIdRef.current;
    if (convId) void saveAndLinkMessage(msg.id, { conversationId: convId, role: 'assistant', content: msg.content, metadata: { agentId: 'interior-designer', sheetPdfData } });
  }, [saveAndLinkMessage]);

  const handleWalkthroughVideo = useCallback((video: { id: string; video_url: string; label: string }) => {
    const videoData = { video_url: video.video_url, job_id: video.id, status: 'completed' as const, video_type: 'walkthrough' };
    const msg: Message = {
      id: `msg-walkthrough-${Date.now()}`,
      role: 'assistant',
      content: `${video.label}, recorded from the 3D room.`,
      timestamp: new Date(),
      agentId: 'interior-designer',
      videoData,
    };
    setMessages((prev) => [...prev, msg]);
    const convId = conversationIdRef.current;
    if (convId) void saveAndLinkMessage(msg.id, { conversationId: convId, role: 'assistant', content: msg.content, metadata: { agentId: 'interior-designer', videoData } });
  }, [saveAndLinkMessage]);

  // Use a product image as input for a 3D interior design scene
  const handleUseProductIn3DScene = useCallback((imageUrl: string, productName: string) => {
    setAttachedImages([imageUrl]);
    setInput(`Design a 3D interior scene featuring this product: ${productName}`);
    // Switch to interior-designer agent for best 3D generation results
    setSelectedAgent('interior-designer');
  }, []);

  return {
    enabledModulesArray, handlePinMaterial, handleUnpinMaterial, isRecording, interimTranscript,
    isVoiceSupported, toggleRecording, handleMessageRating, saveRatingReason, availableAgents,
    comingSoonAgents, makeBeforeAfter, handleGenerateVideo, handleGenerateMaterialsBoard,
    handleGenerateVirtualStaging, scenePinned, openSceneInCanvas, can3D, handleOpenIn3D,
    handleSceneRendered, handleDrawingSetSaved, handleWalkthroughVideo, handleUseProductIn3DScene,
  };
}
