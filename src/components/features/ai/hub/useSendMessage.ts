import { countOf } from '@/utils/countOf';
import { useCallback } from 'react';
import { getErrorMessage } from '@/core/errors/utils';
import { logger } from '@/config';
import { supabase } from '@/integrations/supabase/client';
import { resolveUploadPath } from '@/utils/storagePaths';
import { getActiveWorkspaceId } from '@/utils/activeWorkspace';
import { agentChatHistoryService, ChatConversation } from '@/services/agents/agentChatHistoryService';
import { INTERNAL_RESULT_TYPES, isResultCardRow, type TurnMessage } from '@/components/features/ai/agentTurnShape';
import type { ActionConfirmationItem } from '@/components/features/ai/ActionConfirmationCard';
import { ALWAYS_ON_TOOLKIT_IDS } from '@/components/features/ai/agentToolsCatalog';
import { getWorkflow as getWorkflowDefinition } from '@/components/features/ai/workflows/workflowRegistry';
import { autoApprovable } from '@/config/platformApiAccess';
import type { WorkflowRuntimeState } from '@/components/features/ai/workflows/types';
import { createRun } from '@/components/features/ai/runs/runDerivation';
import type { SEOGenericCardData } from '@/components/features/ai/SEOGenericCard';
import type { QuoteCanvasData } from '@/components/features/ai/QuoteCanvasCard';
import { SEO_ARTICLE_DEMO_DATA } from '@/data/demo/seo-article';
import { formatNumber } from '@/utils/decimal';
import { looksInsufficientCredits, balanceFromCreditsError, humanEdgeRefusal } from '@/utils/edgeError';
import { confirmItems, isSeoToolkitCard } from '@/components/features/ai/hub/hubShared';
import { AGENT_RESULT_TITLES } from '@/components/features/ai/hub/resultTitles';
import type { Message } from '@/components/features/ai/hub/hubTypes';
import { useHubActions } from '@/components/features/ai/hub/useHubActions';
import { useHubGeneration } from '@/components/features/ai/hub/useHubGeneration';
import type { HubState } from '@/components/features/ai/hub/useHubState';

// The chat roster. JARVIS (orchestrator) is the default and auto-routes each message; tools are
// bound by agent-chat's AGENT_CONFIGS, the one source for what an agent can do.
const AGENT_HISTORY_SENT = 40;

type HistoryMessage = TurnMessage & { images?: unknown[]; geminiImageData?: unknown; virtualStagingData?: unknown; materialsBoardData?: unknown; videoData?: unknown; generation_job?: unknown };

function boundedAgentHistory<T extends HistoryMessage>(input: T[]): T[] {
  const all = input.filter((m) => !isResultCardRow(m));
  if (all.length <= AGENT_HISTORY_SENT) return all;
  const older = all.slice(0, -AGENT_HISTORY_SENT).filter((m) => (m.images?.length ?? 0) > 0 || m.geminiImageData || m.virtualStagingData || m.materialsBoardData || m.videoData || m.generation_job);
  return [...older, ...all.slice(-AGENT_HISTORY_SENT)];
}

/** SEOGenericCard's chunks. One predicate, so the two branches below cannot disagree. */
// A `run:` quick-start calls its tool with no model turn, so silence is by design and the card
// IS the answer — "No response from agent" reads as a failure on a turn that succeeded.
const emptyTurnText = (directRun?: { quickStartLabel?: string } | null) =>
  directRun?.quickStartLabel
    ? `${directRun.quickStartLabel} — the result is in the card below.`
    : 'No response from agent';

const sortedJson = (v: unknown): string => (v && typeof v === 'object' && !Array.isArray(v)
  ? `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${sortedJson((v as Record<string, unknown>)[k])}`).join(',')}}`
  : JSON.stringify(v));

const confirmItemKey = (i: ActionConfirmationItem) => `${i.tool}:${sortedJson(i.input)}`;

/** Rounds of auto-approve + resume one typed message may chain before a human has to look. */
const MAX_AUTO_APPROVE_ROUNDS = 3;

/** One turn: what is sent, how each streamed chunk becomes a card, and what is saved. */
export function useSendMessage(h: HubState & ReturnType<typeof useHubActions> & ReturnType<typeof useHubGeneration>) {
  const {
    onConversationChange, toast, selectedAgent, setRoutingTo, renderedResultCardRef, selectedModel,
    savedSceneIds, messages, setMessages, setJobSitesFormState,
    setTechRadarFormState, pendingDirectRunRef, pendingResumeContextRef, pendingHiddenSendRef,
    turnConfirmRef, autoApproveRef, autoApproveRoundsRef, awaitingUserRef, pendingToolkitsRef, input,
    setInput, setIsLoading, attachedImages, setAttachedImages, attachedCatalogPdfs,
    setAttachedCatalogPdfs, attachedDocuments, setAttachedDocuments, selectedGenerationMode,
    setSelectedGenerationMode, currentConversationId, setCurrentConversationId, setConversations, userId,
    workspaceId, firstName, activeToolkits, setJustEnabledToolkitId, setWorkflows, setRuns,
    activeRunIdRef, pendingWorkflowRunIdRef, adoptedConversationIdRef, feedRunChunk, endRun,
    settleWorkflowsAtTurnEnd, saveAndLinkMessage, handleActionApprove, updateActiveToolkits,
    elapsedTimeRef, setStreamingText, loadedConversationParamRef, referenceOnlyRef, pinnedMaterials,
    makeBeforeAfter, focusCanvas,
  } = h;
  const handleSendMessage = useCallback(async () => {
    // Consume any pending deterministic tool run (set by a quick-start carrying a
    // `run` descriptor). When present we fire mode:'direct_tool' instead of an
    // LLM turn — the same stream pipeline below renders the same result cards.
    const directRun = pendingDirectRunRef.current;
    pendingDirectRunRef.current = null;
    // Read with `directRun`, above the guards below: cleared after them, a send that returns
    // early (empty composer, no user) left the binding set and the NEXT, unrelated turn was
    // folded into that workflow's card.
    const boundWorkflowRunId = pendingWorkflowRunIdRef.current;
    pendingWorkflowRunIdRef.current = null;
    // Toolkits queued by a quick-start launcher for this send (race-proof).
    const pendingToolkits = pendingToolkitsRef.current;
    pendingToolkitsRef.current = [];
    const hiddenSend = pendingHiddenSendRef.current;
    pendingHiddenSendRef.current = false;
    // Only a message the user typed or clicked refills the auto-approve budget.
    if (!hiddenSend) autoApproveRoundsRef.current = 0;

    if (!directRun && !input.trim() && attachedImages.length === 0 && attachedCatalogPdfs.length === 0 && attachedDocuments.length === 0) {
      return;
    }
    if (!userId) {
      return;
    }
    if (!directRun && attachedImages.length === 1 && attachedImages[0] === referenceOnlyRef.current) {
      toast({ title: 'Attach your room photo', description: 'The material is the reference; the photo to edit is still missing.', variant: 'destructive' });
      return;
    }

    // A direct run has no typed text: the bubble shows the sentence the quick-start
    // stands for, marked with ▶ to keep "I clicked this" distinct from "I typed this".
    const userAttachedImages = directRun ? [] : [...attachedImages];
    const userAttachedCatalogPdfs = directRun ? [] : [...attachedCatalogPdfs];
    // Readable PDFs (quotes/invoices/specs) — sent as base64 data URLs so Opus reads them natively.
    const userAttachedDocuments = directRun ? [] : attachedDocuments.map((d) => d.dataUrl);

    // What the user sees in their chat bubble — their own text, or a friendly
    // default when they attached a catalog PDF and typed nothing.
    const userInput = directRun
      ? `▶ ${directRun.say}`
      : (input.trim()
          || (userAttachedCatalogPdfs.length > 0 ? 'Extract the products from this catalog.' : '')
          || (userAttachedDocuments.length > 0 ? 'Read the attached document.' : input));

    // What the agent actually receives — same text plus the machine context it
    // needs to attach the uploaded source PDF(s). Kept out of the visible bubble
    // so the composer/chat stay clean.
    const plural = userAttachedCatalogPdfs.length > 1;
    const resumeContext = directRun ? null : pendingResumeContextRef.current;
    if (!directRun) pendingResumeContextRef.current = null;
    const apiUserInput = (userAttachedCatalogPdfs.length > 0
      ? `${userInput}\n\n[Attached catalog source PDF${plural ? 's' : ''}: ${userAttachedCatalogPdfs.map((p) => p.filename).join(', ')}. `
        + `If we don't have a catalog yet, create one, then attach ${plural ? 'them' : 'it'} with attach_catalog_pdfs `
        + `(source_pdf_id${plural ? 's' : ''}: ${userAttachedCatalogPdfs.map((p) => p.id).join(', ')}) and extract the products.]`
      : userInput) + (resumeContext ? `\n\n${resumeContext}` : '');

    const userMessage: Message = {
      id: `msg-${Date.now()}`,
      role: 'user',
      content: userInput,
      timestamp: new Date(),
      images: userAttachedImages.length > 0 ? userAttachedImages : undefined,
      hidden: hiddenSend || undefined,
    };

    setMessages((prev) => [...prev, userMessage]);

    // Open a RUN for this turn. Every tool the agent calls, every workflow step it reports and
    // every result it produces lands on it, and the canvas shows that live. A turn with no run
    // is a turn the canvas cannot describe — which is what every toolkit outside the eight
    // hand-written pipelines used to be.
    const runId = `run-${userMessage.id}`;
    activeRunIdRef.current = runId;
    setRuns((prev) => ({
      ...prev,
      [runId]: createRun({
        runId,
        userMessageId: userMessage.id,
        // A quick-start's caption is what the user pressed; a typed message is what they wrote.
        // The `[workflow:…]` machine prefix is stripped — it is addressed to the agent, not the
        // reader.
        title: (directRun ? (directRun.quickStartLabel || directRun.say) : userInput)
          .replace(/^\[workflow:[^\]]*\]\s*/, '')
          .trim() || 'Request',
        toolkitId: directRun?.toolkitId
          || pendingToolkits.find((t) => !ALWAYS_ON_TOOLKIT_IDS.includes(t)),
        agentId: selectedAgent,
        // A pinned quick-start already knows its one tool, so the card can name the step the
        // instant it is clicked rather than showing a blank panel until the first chunk lands.
        plannedTools: directRun ? [directRun.toolName] : undefined,
        workflowRunId: boundWorkflowRunId ?? undefined,
      }),
    }));
    // NOTHING is opened here, deliberately. Starting a turn is not a result: the work reports
    // itself on the run line in the stream, and the modal opens only when the turn actually
    // PRODUCES something (the yield effect). This line used to select the turn's run, which is
    // why a conversation of prose answers spent itself behind a checklist.
    // A previous turn's artifact is left open on purpose — you asked a follow-up about the thing
    // you are looking at, so taking it off the screen the moment you press send is wrong.

    // The turn is committed, so the toolkit-onboarding focus has done its job. This is the
    // "or sends any message" clause the state's own comment has always claimed and never
    // implemented — the launchers used to clear it on CLICK instead, which is why cancelling a
    // quick-start's form threw the canvas back to the generic starter card.
    setJustEnabledToolkitId(null);
    setInput('');
    setAttachedImages([]);
    setAttachedCatalogPdfs([]);
    setAttachedDocuments([]);
    setSelectedGenerationMode(null);
    setIsLoading(true);
    // Stale routing from the PREVIOUS turn would otherwise show the wrong specialist while this
    // one is still deciding — the orchestrator routes per turn, not per conversation.
    setRoutingTo(null);
    // Per TURN, not per conversation: a card rendered last turn must not silence this turn's reply.
    renderedResultCardRef.current = false;
    awaitingUserRef.current = false;
    turnConfirmRef.current = null;
    setStreamingText('');

    try {
      // Get current user session
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session) throw new Error('User not authenticated');

      // Create or get the conversation FIRST so any attached images upload under
      // the per-session folder (u/{user_id}/sessions/{conversation_id}/uploads/...).
      // If we uploaded before the conversation existed, first-message attachments
      // would leak into the legacy flat prefix and never be tied to this chat.
      let conversationId = currentConversationId;
      let newConversation: ChatConversation | null = null;
      if (!conversationId) {
        const conversation = await agentChatHistoryService.createConversation({
          title: userInput.slice(0, 50) + (userInput.length > 50 ? '...' : ''),
          agentId: selectedAgent,
          userId: userId,
          // Capture current toolkit selection so the convo persists what was
          // active at creation time. Reloading the convo restores the same set.
          toolkits: activeToolkits,
        });
        if (conversation) {
          conversationId = conversation.id;
          // Mark the URL-driven load as already handled BEFORE updating the URL.
          // Otherwise `onConversationChange` below flips `initialConversationId`,
          // which triggers the load effect → fetches messages from DB while we're
          // still saving the user message → races with saveMessage → wipes the
          // freshly-added user bubble from local state. Result: user's message
          // appears to "disappear" until the page is refreshed.
          loadedConversationParamRef.current = conversationId;
          adoptedConversationIdRef.current = conversationId;
          setCurrentConversationId(conversationId);
          onConversationChange?.(conversationId);
          newConversation = conversation;
        }
      }

      // Upload attached images under the session folder so URLs are available for
      // both the API call and DB persistence.
      let resolvedImageUrls: string[] = [];
      if (userAttachedImages.length > 0) {
        resolvedImageUrls = await Promise.all(
          userAttachedImages.map(async (img, idx) => {
            if (!img.startsWith('data:')) return img;
            try {
              const commaIdx = img.indexOf(',');
              const mimeType = img.slice(5, img.indexOf(';'));
              const ext = mimeType.split('/')[1] || 'jpg';
              const base64Data = img.slice(commaIdx + 1);
              const binaryStr = atob(base64Data);
              const bytes = new Uint8Array(binaryStr.length);
              for (let i = 0; i < binaryStr.length; i++) bytes[i] = binaryStr.charCodeAt(i);
              const fileName = resolveUploadPath(
                { userId, conversationId: conversationId ?? undefined },
                `u/${userId}/uploads`,
                `${Date.now()}-${idx}.${ext}`,
              );
              const { data: up, error } = await supabase.storage
                .from('generation-images')
                .upload(fileName, bytes, { contentType: mimeType, upsert: true });
              if (error || !up) return img;
              return supabase.storage.from('generation-images').getPublicUrl(up.path).data.publicUrl;
            } catch {
              return img;
            }
          }),
        );
      }

      // The bubble was drawn from the data: URLs. Swap in the stored ones, so opening the photo in
      // the editor hands the segmenter and the inpainter a URL they can fetch. A failed upload
      // leaves the data: URL, and the bubble offers no editor for it.
      if (resolvedImageUrls.length > 0) {
        setMessages((prev) => prev.map((m) => (m.id === userMessage.id ? { ...m, images: resolvedImageUrls } : m)));
      }

      // Save user message to database, including image URLs so they survive page refresh
      if (conversationId) {
        await agentChatHistoryService.saveMessage({
          conversationId,
          role: 'user',
          content: userInput,
          metadata: resolvedImageUrls.length > 0 || hiddenSend
            ? { ...(resolvedImageUrls.length > 0 ? { attachedImages: resolvedImageUrls } : {}), ...(hiddenSend ? { hidden: true } : {}) }
            : undefined,
        });
        // Add to sidebar only after message is saved (messageCount > 0 in DB)
        // This prevents empty conversations from appearing in history on page load
        if (newConversation) {
          setConversations((prev) => {
            if (prev.some(c => c.id === newConversation!.id)) return prev;
            return [newConversation!, ...prev];
          });
        }
      }

      // There is NO client-side agent response cache. One replays a 30-min-old
      // full-text answer for a repeated question (keyed on query+agent+workspace, NOT the
      // conversation) WITHOUT ever calling agent-chat — so it served stale answers, ignored
      // fresh KB / live data, and short-circuited the agent entirely (even in a new
      // conversation). A live-data agent MUST run every time.
      let data: any = null;
      let pendingGeminiData: Message['geminiImageData'] | null = null;
      // The instant "Generating…" bubble: shown at once, replaced by the turn's reply, saved ONCE.
      let generationMessageId: string | null = null;
      let generationJobLocal: Message['generation_job'] | null = null;
      // The server's id for this turn, carried on every chunk. Several card paths below build
      // their own `final_result` object locally, so reading it off `data` alone would miss it —
      // and an unstamped save is one the server cannot tell from no save at all.
      let streamTurnId: string | undefined;
      let pendingSearchSpec: Message['searchSpec'] | null = null;

      // Always call the agent (no response cache).
      if (!data) {
        // Prepare request body
        const requestBody: any = {
          // Bounded, but an older message carrying an image still travels: the image tools resolve
          // "change the floor" against images read off this history.
          messages: boundedAgentHistory(messages).concat({
            id: `msg-${Date.now()}`,
            role: 'user',
            // apiUserInput carries the catalog source_pdf_id context (if any);
            // the visible bubble/persisted message use the clean userInput.
            content: apiUserInput,
            timestamp: new Date(),
          }),
          agentId: selectedAgent,
          model: selectedModel,
          client_context: { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, auto_approve: autoApproveRef.current },
          images: resolvedImageUrls,
          ...(userAttachedDocuments.length > 0 ? { documents: userAttachedDocuments } : {}),
          // Use the local `conversationId` (already includes a freshly-created id),
          // not the React state `currentConversationId` — state updates from
          // setCurrentConversationId above haven't committed yet on the first
          // message, so reading state would send null and tool-call logs would
          // land with conversation_id=null ("no conversation id" in the admin).
          conversation_id: conversationId,
          ...(selectedGenerationMode ? { generation_mode: selectedGenerationMode } : {}),
          ...(pinnedMaterials.length > 0 && selectedAgent === 'interior-designer'
            ? { pinned_material_images: pinnedMaterials.filter(m => m.imageUrl).map(m => m.imageUrl!) }
            : {}),
          // Toolkit-level enablement — agent-chat resolves these to tool IDs server-side.
          // Always includes the always-on Core toolkit, and is the single source of truth
          // for tool gating: the visual toolkit picker plus the load_toolkit meta-tool.
          // For a direct run we also force-include the owning toolkit so the server
          // binds the target tool even if the user hasn't pre-enabled that cluster.
          // `pendingToolkits` does the same for seeded-prompt quick-starts (race-proof).
          selected_toolkits: Array.from(new Set([
            ...(activeToolkits || []),
            ...pendingToolkits,
            ...(directRun ? [directRun.toolkitId] : []),
          ])),
          // Deterministic single-tool run — skips the LLM. RBAC still enforced
          // server-side (admin-only tools never bind for non-admins).
          ...(directRun
            ? { mode: 'direct_tool', direct_tool: { name: directRun.toolName, input: directRun.toolInput } }
            : {}),
        };

        // Call Supabase Edge Function for agent execution with STREAMING
        const { data: { session } } = await supabase.auth.getSession();
        if (!session?.access_token) {
          throw new Error('Not authenticated');
        }

        // Tell the agent which workspace to act in — the switcher-active one — so a
        // multi-workspace user's chat writes land in the workspace they're viewing.
        // The server validates this against membership before trusting it.
        requestBody.workspace_id = getActiveWorkspaceId(session.user?.id) ?? workspaceId;

        // Get Supabase URL from the client
        const supabaseUrl = (supabase as any).supabaseUrl || process.env.SUPABASE_URL;

        // Create AbortController to prevent premature cancellation
        const abortController = new AbortController();

        const fetchPromise = fetch(
          `${supabaseUrl}/functions/v1/agent-chat`,
          {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${session.access_token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(requestBody),
            signal: abortController.signal,
          },
        );

        const response = await fetchPromise;

        // Same one-report rule as the final-result guards below: the thrown message already
        // carries the status and the body, and the catch is what reports it. KAI-R0 and KAI-QZ
        // were this pair -- the same 413 filed twice, under two different titles.
        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(`Agent execution failed: ${response.status} - ${errorText}`);
        }

        if (!response.body) {
          throw new Error('No response body');
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let finalResult: any = null;

        while (true) {
          const { done, value } = await reader.read();

          if (done) {
            break;
          }

          const decoded = decoder.decode(value, { stream: true });
          buffer += decoded;
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';

          for (const line of lines) {
            if (!line.trim()) continue;

            try {
              const chunk = JSON.parse(line);

              // The run sees every chunk, before any branch below claims one.
              feedRunChunk(chunk);

              if (typeof chunk.turn_id === 'string') streamTurnId = chunk.turn_id;

              // Capture reasoning steps for Jarvis-style display
              if (chunk.type === 'agent_routed') {
                setRoutingTo({ id: chunk.to, name: chunk.name || chunk.to });
              } else if (chunk.type === 'text_delta') {
                // The model is writing. Append as it arrives — this IS the
                // output and it renders live at the bottom of the working panel.
                setStreamingText((prev) => prev + String(chunk.delta ?? ''));
              } else if (chunk.type === 'assistant_thinking') {
                // Words written before a tool call are not the answer: clear them for the next pass.
                if (chunk.withForm) setStreamingText((prev) => (prev ? `${prev}\n\n` : prev));
                else if (chunk.streamed && chunk.hasToolCalls) setStreamingText('');
              }

              // Handle generation_job_created - IMMEDIATE response
              if (chunk.type === 'generation_job_created') {
                logger.info(`Generation job created: ${chunk.job_id}`, {
                  service: 'AgentHub',
                  metadata: {
                    job_id: chunk.job_id,
                    model_count: chunk.model_count,
                    models: chunk.models,
                    agent: selectedAgent,
                  },
                });

                // IMMEDIATELY add a message with the generation grid
                const generationMessage: Message = {
                  id: `msg-gen-${Date.now()}`,
                  role: 'assistant',
                  content: `🎨 Generating ${chunk.model_count} interior design variations...`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  generation_job: {
                    job_id: chunk.job_id,
                    model_count: chunk.model_count,
                    models: chunk.models,
                    prompt: chunk.prompt || '',
                    room_type: chunk.room_type,
                    style: chunk.style,
                  },
                };

                setMessages((prev) => [...prev, generationMessage]);
                // Not saved here: the reply replaces this bubble and is saved with the job.
                generationMessageId = generationMessage.id;
                generationJobLocal = generationMessage.generation_job ?? null;

                finalResult = {
                  type: 'final_result',
                  text: `Started generating ${chunk.model_count} interior design variations.`,
                  agentId: selectedAgent,
                  model: selectedModel,
                  generation_job: {
                    job_id: chunk.job_id,
                    model_count: chunk.model_count,
                    models: chunk.models,
                    prompt: chunk.prompt || '',
                    room_type: chunk.room_type,
                    style: chunk.style,
                  },
                };
              // Handle gemini_image_ready — store data to merge into the final assistant message
              } else if (chunk.type === 'gemini_image_ready') {
                pendingGeminiData = {
                  image_url: chunk.image_url,
                  mode: chunk.mode,
                  model: chunk.model,
                  job_id: chunk.job_id,
                  credits_used: chunk.credits_used,
                };
                // Don't add a message here — it will be merged into the final assistant message
                // so the agent's explanation text and the image appear in a single bubble.
              } else if (chunk.type === 'visualizer_render') {
                const vizMsg: Message = {
                  id: `msg-visualizer-${Date.now()}`,
                  role: 'assistant',
                  content: `Surface preview — ${chunk.product_name} on the ${chunk.surface_kind} of ${chunk.scene_name}.`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  visualizerData: {
                    scene_id: chunk.scene_id,
                    scene_name: chunk.scene_name,
                    surface_key: chunk.surface_key,
                    surface_kind: chunk.surface_kind,
                    product_id: chunk.product_id,
                    product_name: chunk.product_name,
                    pattern: chunk.pattern,
                    grout_width_mm: chunk.grout_width_mm,
                    grout_color_hex: chunk.grout_color_hex ?? null,
                    rotation_deg: chunk.rotation_deg ?? 0,
                    url: chunk.url,
                  },
                };
                setMessages(prev => [...prev, vizMsg]);
              // Handle video_generated — agent-produced video → the rich player card (was falling
              // through to the generic JSON card because video_generated was in AGENT_RESULT_TITLES).
              } else if (chunk.type === 'before_after_video' && chunk.before_image_url && chunk.after_image_url) {
                void makeBeforeAfter(chunk.before_image_url as string, chunk.after_image_url as string);
              } else if (chunk.type === 'video_generated' && chunk.video_url) {
                const videoMsg: Message = {
                  id: `msg-video-${Date.now()}`,
                  role: 'assistant',
                  content: `Your video is ready!${chunk.credits_used ? ` ${chunk.credits_used} credits used.` : ''}`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  videoData: { video_url: chunk.video_url, job_id: chunk.job_id, status: 'completed' as const },
                };
                setMessages(prev => [...prev, videoMsg]);
                if (conversationId) {
                  await saveAndLinkMessage(videoMsg.id, {
                    conversationId,
                    role: 'assistant',
                    content: videoMsg.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, videoData: videoMsg.videoData },
                  });
                }
                finalResult = { type: 'final_result', text: videoMsg.content, agentId: selectedAgent, model: selectedModel };
              // Handle job_listings_feed (find_jobs) — render the rich JobFindings card interactively,
              // the same card the daily digest cron uses (was falling through to the generic card).
              } else if (chunk.type === 'job_listings_feed') {
                const jobsMsg: Message = {
                  id: `msg-jobs-${Date.now()}`,
                  role: 'assistant',
                  content: `Found ${(chunk.listings || []).length} matching role${(chunk.listings || []).length === 1 ? '' : 's'}.`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  jobFindingsData: {
                    tracked_job_id: chunk.tracked_job_id,
                    tracked_job_label: chunk.tracked_job_label ?? '',
                    discovered_at_window: `last ${chunk.days ?? 30}d`,
                    listings: chunk.listings || [],
                  },
                };
                setMessages(prev => [...prev, jobsMsg]);
                if (conversationId) {
                  await saveAndLinkMessage(jobsMsg.id, {
                    conversationId,
                    role: 'assistant',
                    content: jobsMsg.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, jobFindingsData: jobsMsg.jobFindingsData },
                  });
                }
                finalResult = { type: 'final_result', text: jobsMsg.content, agentId: selectedAgent, model: selectedModel };
              // Handle virtual_staging_ready — virtual staging result
              } else if (chunk.type === 'virtual_staging_ready') {
                const stagingMsg: Message = {
                  id: `msg-staging-${Date.now()}`,
                  role: 'assistant',
                  content: `Virtual Staging complete — ${chunk.room} in ${chunk.furniture_style} style. ${chunk.credits_used} credits used.`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  virtualStagingData: {
                    image_url: chunk.image_url,
                    source_image_url: chunk.source_image_url,
                    job_id: chunk.job_id,
                    room: chunk.room,
                    furniture_style: chunk.furniture_style,
                    credits_used: chunk.credits_used,
                  },
                };
                setMessages(prev => [...prev, stagingMsg]);
                if (conversationId) {
                  await saveAndLinkMessage(stagingMsg.id, {
                    conversationId,
                    role: 'assistant',
                    content: stagingMsg.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, virtualStagingData: stagingMsg.virtualStagingData },
                  });
                }
                finalResult = {
                  type: 'final_result',
                  text: stagingMsg.content,
                  agentId: selectedAgent,
                  model: selectedModel,
                };
              // Handle materials_board_ready — agent-triggered materials selection board
              } else if (chunk.type === 'materials_board_ready') {
                const boardMsg: Message = {
                  id: `msg-board-${Date.now()}`,
                  role: 'assistant',
                  content: `Materials ${(chunk.board_mode as string || 'selection-board').replace(/-/g, ' ')} ready — ${chunk.credits_used} credits used.`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  materialsBoardData: {
                    image_url: chunk.image_url,
                    job_id: chunk.job_id,
                    board_mode: (chunk.board_mode || 'selection-board') as 'presentation-board' | 'selection-board' | 'photorealistic-render',
                    credits_used: chunk.credits_used,
                  },
                };
                setMessages(prev => [...prev, boardMsg]);
                if (conversationId) {
                  await saveAndLinkMessage(boardMsg.id, {
                    conversationId,
                    role: 'assistant',
                    content: boardMsg.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, materialsBoardData: boardMsg.materialsBoardData },
                  });
                }
                finalResult = {
                  type: 'final_result',
                  text: boardMsg.content,
                  agentId: selectedAgent,
                  model: selectedModel,
                };
              // Handle article_generation_started - SEO pipeline async
              } else if (chunk.type === 'article_generation_started') {
                logger.info(`SEO article pipeline started: ${chunk.article_id}`, {
                  service: 'AgentHub',
                  metadata: { article_id: chunk.article_id, target_keyword: chunk.target_keyword },
                });

                const articleMessage: Message = {
                  id: `msg-article-${Date.now()}`,
                  role: 'assistant',
                  content: `Starting SEO article generation for "${chunk.target_keyword}"...`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  articleData: {
                    article_id: chunk.article_id,
                    topic: chunk.topic,
                    target_keyword: chunk.target_keyword,
                  },
                };

                setMessages((prev) => [...prev, articleMessage]);

                // Open it on the canvas straight away.
                focusCanvas(articleMessage.id);

                if (conversationId) {
                  await saveAndLinkMessage(articleMessage.id, {
                    conversationId,
                    role: 'assistant',
                    content: articleMessage.content,
                    metadata: {
                      agentId: selectedAgent,
                      model: selectedModel,
                      articleData: articleMessage.articleData,
                    },
                  });
                }

                finalResult = {
                  type: 'final_result',
                  text: `Started SEO article pipeline for "${chunk.target_keyword}".`,
                  agentId: selectedAgent,
                  model: selectedModel,
                };
              // Handle inspiration_analysis — design tokens extracted from URL
              } else if (chunk.type === 'inspiration_analysis') {
                const inspirationMsg: Message = {
                  id: `msg-inspiration-${Date.now()}`,
                  role: 'assistant',
                  content: `Analyzed design inspiration from ${chunk.page_title || chunk.source_url}. Found ${chunk.materials?.length || 0} materials, ${chunk.colors?.length || 0} colors, and ${chunk.styles?.length || 0} style keywords.`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  inspirationData: {
                    source_url: chunk.source_url,
                    page_title: chunk.page_title,
                    hero_image: chunk.hero_image,
                    colors: chunk.colors || [],
                    color_hex: chunk.color_hex || [],
                    materials: chunk.materials || [],
                    textures: chunk.textures || [],
                    styles: chunk.styles || [],
                    room_type: chunk.room_type,
                    focus: chunk.focus,
                    products: chunk.products || [],
                    search_query_used: chunk.search_query_used,
                    total_results: chunk.total_results,
                  },
                };
                setMessages(prev => [...prev, inspirationMsg]);
                if (conversationId) {
                  await saveAndLinkMessage(inspirationMsg.id, {
                    conversationId,
                    role: 'assistant',
                    content: inspirationMsg.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, inspirationData: inspirationMsg.inspirationData },
                  });
                }
              // Handle heat_pump_sizing — deterministic capacity estimate
              } else if (chunk.type === 'heat_pump_sizing') {
                const r = chunk.result;
                const heatPumpMsg: Message = {
                  id: `msg-heatpump-${Date.now()}`,
                  role: 'assistant',
                  content: `Estimated heat-pump capacity: ${r?.recommendedRange?.minKW}–${r?.recommendedRange?.maxKW} kW (design load ${r?.totalDesignKW} kW).`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  heatPumpData: { input: chunk.input, result: r },
                };
                setMessages(prev => [...prev, heatPumpMsg]);
                if (conversationId) {
                  await saveAndLinkMessage(heatPumpMsg.id, {
                    conversationId,
                    role: 'assistant',
                    content: heatPumpMsg.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, heatPumpData: heatPumpMsg.heatPumpData },
                  });
                }
              // Handle heating_cost_comparison — annual running-cost comparison
              } else if (chunk.type === 'heating_cost_comparison') {
                const r = chunk.result;
                const cheapest = r?.cheapest;
                const heatingMsg: Message = {
                  id: `msg-heatingcost-${Date.now()}`,
                  role: 'assistant',
                  content: `Cheapest heating method: ${cheapest?.label} at ~€${Math.round(cheapest?.annualCostEur)}/yr.`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  heatingCostData: { input: chunk.input, result: r },
                };
                setMessages(prev => [...prev, heatingMsg]);
                if (conversationId) {
                  await saveAndLinkMessage(heatingMsg.id, {
                    conversationId,
                    role: 'assistant',
                    content: heatingMsg.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, heatingCostData: heatingMsg.heatingCostData },
                  });
                }
              } else if (chunk.type === 'interior_design_cost') {
                const r = chunk.result;
                const interiorMsg: Message = {
                  id: `msg-interiorcost-${Date.now()}`,
                  role: 'assistant',
                  content: r?.selected
                    ? `Interior design, ${r.selected.label} project: from ${r.currency} ${r.selected.total}.`
                    : 'A house or villa interior is quoted individually.',
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  interiorCostData: { input: chunk.input, result: r },
                };
                setMessages(prev => [...prev, interiorMsg]);
                if (conversationId) {
                  await saveAndLinkMessage(interiorMsg.id, {
                    conversationId,
                    role: 'assistant',
                    content: interiorMsg.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, interiorCostData: interiorMsg.interiorCostData },
                  });
                }
              } else if (chunk.type === 'tile_quantity') {
                const r = chunk.result;
                const tileMsg: Message = {
                  id: `msg-tilequantity-${Date.now()}`,
                  role: 'assistant',
                  content: `${r.pieces} tiles to order (${formatNumber(r.orderM2)} m²), with ${r.overagePct}% overage.`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  tileQuantityData: { input: chunk.input, result: r },
                };
                setMessages(prev => [...prev, tileMsg]);
                if (conversationId) {
                  await saveAndLinkMessage(tileMsg.id, {
                    conversationId,
                    role: 'assistant',
                    content: tileMsg.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, tileQuantityData: tileMsg.tileQuantityData },
                  });
                }
              // Handle kitchen_cost — fitted-kitchen price off the live blueprint price list
              } else if (chunk.type === 'kitchen_cost') {
                const r = chunk.result;
                const kitchenMsg: Message = {
                  id: `msg-kitchencost-${Date.now()}`,
                  role: 'assistant',
                  content: `Estimated kitchen cost: ${Math.round(r?.subtotal ?? 0)} ${r?.currency || 'EUR'} excluding VAT.`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  kitchenCostData: { input: chunk.input, result: r },
                };
                setMessages(prev => [...prev, kitchenMsg]);
                if (conversationId) {
                  await saveAndLinkMessage(kitchenMsg.id, {
                    conversationId,
                    role: 'assistant',
                    content: kitchenMsg.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, kitchenCostData: kitchenMsg.kitchenCostData },
                  });
                }
              } else if (chunk.type === 'tile_installation' || chunk.type === 'project_plan_estimate') {
                const r = chunk.result;
                const isTile = chunk.type === 'tile_installation';
                const data = { input: chunk.input, result: r };
                const calcMsg: Message = {
                  id: `msg-${isTile ? 'tileplan' : 'projectplan'}-${Date.now()}`,
                  role: 'assistant',
                  content: isTile
                    ? `Tile order: ${r?.order?.boxes ?? r?.order?.whole_boxes ?? '—'} boxes for ${r?.area_m2 ?? '—'} m².`
                    : `Estimated ${r?.title ?? 'renovation'}: ${Math.round(r?.subtotal ?? 0)} ${r?.currency || 'EUR'} excluding VAT.`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  ...(isTile ? { tileInstallationData: data } : { projectPlanData: data }),
                };
                setMessages(prev => [...prev, calcMsg]);
                if (conversationId) {
                  await saveAndLinkMessage(calcMsg.id, {
                    conversationId,
                    role: 'assistant',
                    content: calcMsg.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, ...(isTile ? { tileInstallationData: data } : { projectPlanData: data }) },
                  });
                }
              // Handle search_spec — explainable search dimensions
              } else if (chunk.type === 'search_spec') {
                // Attach search spec to the NEXT materialData message (store in pending state)
                pendingSearchSpec = {
                  ...chunk.spec,
                  query: chunk.query,
                };
              } else if (chunk.type === 'sheet_created') {
                // Lightweight ack — passive sheets follow up with sheet_pdf_ready,
                // interactive sheets follow up with sheet_canvas_open. We only
                // need to surface a transient note; the dedicated cards below carry
                // the actual UI.
                logger.info(`Sheet created: ${chunk.sheet_type} (${chunk.sheet_id})`, {
                  service: 'AgentHub',
                  metadata: { sheet_id: chunk.sheet_id, sheet_type: chunk.sheet_type, credits_used: chunk.credits_used },
                });
              } else if (chunk.type === 'input_request') {
                // The agent asked for specific values instead of writing three questions in prose.
                // Rendered as a ClarifyCard and picked up by the canvas as a `clarify` artifact.
                awaitingUserRef.current = true;
                const askMsg: Message = {
                  id: `msg-ask-${chunk.request_id || Date.now()}`,
                  role: 'assistant',
                  content: chunk.title || 'I need a couple of details.',
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  inputRequestData: {
                    request_id: chunk.request_id,
                    title: chunk.title || 'Needs your input',
                    prompt: chunk.prompt || '',
                    fields: Array.isArray(chunk.fields) ? chunk.fields : [],
                    submit_label: chunk.submit_label || 'Run it',
                    status: 'pending',
                  },
                };
                setMessages(prev => [...prev, askMsg]);
                if (currentConversationId) {
                  void saveAndLinkMessage(askMsg.id, {
                    conversationId: currentConversationId,
                    role: 'assistant',
                    content: askMsg.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, inputRequestData: askMsg.inputRequestData },
                  });
                }
              } else if (chunk.type === 'action_confirmation') {
                // Human-in-the-loop gate: a sensitive tool previewed instead of mutating.
                // Render an inline Approve/Decline card; Approve re-invokes the tool with confirm:true.
                awaitingUserRef.current = true;
                const item: ActionConfirmationItem = {
                  tool: chunk.tool,
                  input: chunk.input || {},
                  title: chunk.title || 'Confirm action',
                  summary: chunk.summary || '',
                  danger: !!chunk.danger,
                  toolkitId: chunk.toolkit_id,
                  ...(typeof chunk.agent_id === 'string' ? { agentId: chunk.agent_id } : {}),
                };
                const key = confirmItemKey(item);
                const batch = turnConfirmRef.current;
                // An action already waiting on a card (this turn's or an earlier one) is not asked twice.
                const alreadyPending = (batch?.data.items ?? []).some((i) => confirmItemKey(i) === key)
                  || messages.some((m) => m.actionConfirmationData?.status === 'pending'
                    && confirmItems(m.actionConfirmationData).some((i) => confirmItemKey(i) === key));
                if (!alreadyPending && batch) {
                  batch.data = { ...batch.data, items: [...(batch.data.items ?? []), item] };
                  const data = batch.data;
                  const content = `${data.items!.length} actions need your approval`;
                  setMessages(prev => prev.map((m) => (m.id === batch.localId ? { ...m, content, actionConfirmationData: data } : m)));
                  void batch.dbId.then((dbId) => {
                    if (dbId) void agentChatHistoryService.updateMessageMetadata(dbId, { ...batch.baseMetadata, actionConfirmationData: data }, content);
                  });
                }
                if (!alreadyPending && !batch) {
                  const data: NonNullable<Message['actionConfirmationData']> = { ...item, status: 'pending', items: [item] };
                  const confirmMsg: Message = {
                    id: `msg-confirm-${Date.now()}`,
                    role: 'assistant',
                    content: item.title,
                    timestamp: new Date(),
                    agentId: selectedAgent,
                    model: selectedModel,
                    actionConfirmationData: data,
                  };
                  const baseMetadata = { agentId: selectedAgent, model: selectedModel };
                  setMessages(prev => [...prev, confirmMsg]);
                  turnConfirmRef.current = {
                    localId: confirmMsg.id,
                    data,
                    baseMetadata,
                    dbId: conversationId
                      ? saveAndLinkMessage(confirmMsg.id, {
                        conversationId,
                        role: 'assistant',
                        content: confirmMsg.content,
                        metadata: { ...baseMetadata, actionConfirmationData: data },
                      }).then((s) => s?.id).catch(() => undefined)
                      : Promise.resolve(undefined),
                  };
                }
              } else if (chunk.type === 'sheet_canvas_open') {
                const canvasMsg: Message = {
                  id: `msg-sheet-canvas-${Date.now()}`,
                  role: 'assistant',
                  content: `Sheet ready for editing — use the canvas below to ${
                    chunk.sheet_type === 'lighting_plan' ? 'place fixture symbols'
                    : chunk.sheet_type === 'plumbing_plan' ? 'place plumbing symbols'
                    : chunk.sheet_type === 'electrical_plan' ? 'place electrical symbols'
                    : chunk.sheet_type === 'annotated_render' ? 'review and edit callouts'
                    : 'add dimensions and tile callouts'
                  }, then click Render PDF.`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  sheetCanvasData: {
                    sheet_id: chunk.sheet_id,
                    sheet_type: chunk.sheet_type,
                    moodboard_id: chunk.moodboard_id,
                    initial_data: chunk.initial_data || {},
                    title: chunk.title,
                  },
                };
                setMessages(prev => [...prev, canvasMsg]);
                if (conversationId) {
                  await saveAndLinkMessage(canvasMsg.id, {
                    conversationId,
                    role: 'assistant',
                    content: canvasMsg.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, sheetCanvasData: canvasMsg.sheetCanvasData },
                  });
                }
              } else if (chunk.type === 'sheet_pdf_ready') {
                const pdfMsg: Message = {
                  id: `msg-sheet-pdf-${Date.now()}`,
                  role: 'assistant',
                  content: `${chunk.title || 'Tool output'} ready (${chunk.sheet_type.replace(/_/g, ' ')}). ${
                    chunk.page_count != null ? `${chunk.page_count} page${chunk.page_count === 1 ? '' : 's'}.` : ''
                  }`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  sheetPdfData: {
                    sheet_id: chunk.sheet_id,
                    sheet_type: chunk.sheet_type,
                    title: chunk.title || 'Tool output',
                    pdf_url: chunk.pdf_url,
                    page_count: chunk.page_count,
                    credits_used: chunk.credits_used,
                  },
                };
                setMessages(prev => [...prev, pdfMsg]);
                if (conversationId) {
                  await saveAndLinkMessage(pdfMsg.id, {
                    conversationId,
                    role: 'assistant',
                    content: pdfMsg.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, sheetPdfData: pdfMsg.sheetPdfData },
                  });
                }
                finalResult = {
                  type: 'final_result',
                  text: pdfMsg.content,
                  agentId: selectedAgent,
                  model: selectedModel,
                };
              } else if (chunk.type === 'scene_studio_scene') {
                const sc = chunk.scene ?? {};
                if (sc.id) {
                  const intent = sc.intent && typeof sc.intent === 'object' ? sc.intent as NonNullable<NonNullable<Message['sceneData']>['intent']> : undefined;
                  const sceneData = { scene_id: sc.id as string, name: (sc.name as string) || '3D room', source_kind: (sc.source_kind as string) || 'photo', ...(intent ? { intent } : {}) };
                  const opened = intent?.mode === 'plan' ? 'is open as a 2D floor plan: pan, zoom, click to inspect, PDF in the corner.'
                    : intent?.mode === 'walk' ? 'is open in walk mode: WASD or arrows to walk, drag to look.'
                    : intent?.mode === 'tour' ? 'is playing its tour through every space.'
                    : intent?.mode === 'make_3d' ? 'is open with the object selected. Press Make 3D to confirm (10 credits).'
                        : intent?.mode === 'render' ? (intent.from_photo ? `is rendering from the camera of its photo${intent.style ? ` in ${intent.style}` : ''}; the render and the before and after arrive here.` : `is rendering${intent.style ? ` in ${intent.style}` : ''}; the render arrives here.`)
                          : intent?.mode === 'photograph' ? 'is photographing every room; keep this tab in front.'
                          : intent?.mode === 'bake_light' ? 'is baking its light; keep this tab in front.'
                          : intent?.mode === 'record_walkthrough' ? 'is recording its walkthrough video; keep this tab in front.'
                            : intent?.mode === 'drawings' ? (intent.set === 'elevations' ? (intent.render ? 'is rendering each kitchen wall square-on; the sheets are saved when every wall is done.' : 'has its rendered elevations open.') : intent.set === 'assembly' ? (intent.save ? 'is saving its workshop assembly sheets.' : 'has its workshop assembly sheets open.') : intent.save ? 'is saving its drawings to the project.' : 'has its drawings open.')
                              : 'is open on the canvas. Arrange it, then pick a style to render it.';
                  const scMsg: Message = {
                    id: `msg-scene-${Date.now()}`,
                    role: 'assistant',
                    content: sc.extract_status === 'failed' ? 'The 3D room could not be started.' : `${sceneData.name} ${opened}`,
                    timestamp: new Date(),
                    agentId: selectedAgent,
                    model: selectedModel,
                    sceneData,
                  };
                  const known = !intent && (savedSceneIds.current.has(sceneData.scene_id) || messages.some((m) => m.sceneData?.scene_id === sceneData.scene_id));
                  if (!intent) savedSceneIds.current.add(sceneData.scene_id);
                  setMessages((prev) => (!intent && prev.some((m) => m.sceneData?.scene_id === sceneData.scene_id) ? prev : [...prev, scMsg]));
                  if (conversationId && !known) {
                    await saveAndLinkMessage(scMsg.id, { conversationId, role: 'assistant', content: scMsg.content, metadata: { agentId: selectedAgent, model: selectedModel, sceneData } });
                  }
                }
              } else if (chunk.type === 'scene_studio_scenes') {
                const sceneListData = { scenes: Array.isArray(chunk.scenes) ? chunk.scenes : [] };
                const listMsg: Message = {
                  id: `msg-scenes-${Date.now()}`,
                  role: 'assistant',
                  content: sceneListData.scenes.length ? `${sceneListData.scenes.length} 3D ${sceneListData.scenes.length === 1 ? 'room' : 'rooms'} in this workspace.` : 'No 3D rooms yet.',
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  sceneListData,
                };
                setMessages((prev) => [...prev, listMsg]);
                if (conversationId) {
                  await saveAndLinkMessage(listMsg.id, { conversationId, role: 'assistant', content: listMsg.content, metadata: { agentId: selectedAgent, model: selectedModel, sceneListData } });
                }
              } else if (chunk.type === 'quote_created') {
                const quoteData: QuoteCanvasData = {
                  quote_id: chunk.quote_id,
                  quote_number: chunk.quote_number ?? null,
                  name: chunk.name || 'Quote',
                  currency: chunk.currency || 'EUR',
                  subtotal: chunk.subtotal ?? null,
                  cash_discount_pct: chunk.cash_discount_pct ?? null,
                  vat_rate: chunk.vat_rate ?? null,
                  vat_amount: chunk.vat_amount ?? null,
                  grand_total: chunk.grand_total ?? null,
                  item_count: chunk.item_count ?? null,
                  items: chunk.items ?? null,
                  pdf_url: chunk.pdf_url ?? null,
                  pdf_error: chunk.pdf_error ?? null,
                };
                const qMsg: Message = {
                  id: `msg-quote-${Date.now()}`,
                  role: 'assistant',
                  content: `Quote${quoteData.quote_number ? ` ${quoteData.quote_number}` : ''} ready${
                    quoteData.grand_total != null ? ` — total ${quoteData.currency === 'USD' ? '$' : '€'}${Number(quoteData.grand_total).toFixed(2)}` : ''
                  }.`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  quoteData,
                };
                setMessages(prev => [...prev, qMsg]);
                if (conversationId) {
                  await saveAndLinkMessage(qMsg.id, {
                    conversationId,
                    role: 'assistant',
                    content: qMsg.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, quoteData },
                  });
                }
                finalResult = {
                  type: 'final_result',
                  text: qMsg.content,
                  agentId: selectedAgent,
                  model: selectedModel,
                };
              } else if (chunk.type === 'mention_summary') {
                const m: Message = {
                  id: `msg-mention-summary-${Date.now()}`,
                  role: 'assistant',
                  content: `Mention summary (${chunk.days}d): ${chunk.summary?.total_count ?? 0} mentions, ${chunk.summary?.by_sentiment?.negative ?? 0} negative.`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  mentionSummaryData: { product_id: chunk.product_id, days: chunk.days, summary: chunk.summary },
                };
                setMessages(prev => [...prev, m]);
                if (conversationId) {
                  await saveAndLinkMessage(m.id, {
                    conversationId, role: 'assistant', content: m.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, mentionSummaryData: m.mentionSummaryData },
                  });
                }
              } else if (chunk.type === 'sourcing_options') {
                const c = chunk.counts || {};
                const m: Message = {
                  id: `msg-sourcing-options-${Date.now()}`,
                  role: 'assistant',
                  content: `Supply options: ${c.warehouse ?? 0} warehouse · ${c.inbound_po ?? 0} inbound PO · ${c.supplier ?? 0} supplier.`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  sourcingOptionsData: { product_id: chunk.product_id, quantity: chunk.quantity, counts: chunk.counts, result: chunk.result },
                };
                setMessages(prev => [...prev, m]);
                if (conversationId) {
                  await saveAndLinkMessage(m.id, {
                    conversationId, role: 'assistant', content: m.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, sourcingOptionsData: m.sourcingOptionsData },
                  });
                }
              } else if (chunk.type === 'purchase_order_created') {
                const r = chunk.result || {};
                const m: Message = {
                  id: `msg-po-created-${Date.now()}`,
                  role: 'assistant',
                  content: `Committed sourcing: ${countOf(r.allocations_created ?? 0, 'allocation')}, ${countOf(r.purchase_orders_created ?? 0, 'draft purchase order')}.`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  purchaseOrderCreatedData: { allocations_created: r.allocations_created ?? 0, purchase_orders_created: r.purchase_orders_created ?? 0, orders: r.orders ?? [] },
                };
                setMessages(prev => [...prev, m]);
                if (conversationId) {
                  await saveAndLinkMessage(m.id, {
                    conversationId, role: 'assistant', content: m.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, purchaseOrderCreatedData: m.purchaseOrderCreatedData },
                  });
                }
              } else if (chunk.type === 'purchase_order_sent') {
                const m: Message = {
                  id: `msg-po-sent-${Date.now()}`,
                  role: 'assistant',
                  content: chunk.recipient
                    ? `Purchase order ${chunk.order_number} emailed to ${chunk.recipient}.`
                    : `Purchase order ${chunk.order_number} generated.`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  purchaseOrderSentData: { order_id: chunk.order_id, order_number: chunk.order_number, recipient: chunk.recipient, pdf_url: chunk.pdf_url },
                };
                setMessages(prev => [...prev, m]);
                if (conversationId) {
                  await saveAndLinkMessage(m.id, {
                    conversationId, role: 'assistant', content: m.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, purchaseOrderSentData: m.purchaseOrderSentData },
                  });
                }
              } else if (AGENT_RESULT_TITLES[chunk.type] && !isSeoToolkitCard(chunk.type)) {
                // The model's own lookups (reader names, endpoint lists, raw JSON) are its working,
                // not the answer — shown only when no model turn will narrate them.
                if (INTERNAL_RESULT_TYPES.has(chunk.type) && !directRun) continue;
                // Generic structured render for previously-plain-text result chunks
                const { type: _t, timestamp: _ts, ...payload } = chunk as Record<string, any>;
                const title = AGENT_RESULT_TITLES[chunk.type];
                const m: Message = {
                  id: `msg-result-${chunk.type}-${Date.now()}`,
                  role: 'assistant',
                  content: title,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  agentResultData: { title, data: payload, resultType: chunk.type },
                };
                setMessages(prev => [...prev, m]);
                // A card carried the answer this turn — see renderedResultCardRef.
                renderedResultCardRef.current = true;
                if (conversationId) {
                  await saveAndLinkMessage(m.id, {
                    conversationId, role: 'assistant', content: m.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, agentResultData: m.agentResultData },
                  });
                }
              } else if (chunk.type === 'llm_visibility_result') {
                const sov = chunk.snapshot?.share_of_voice ? Math.round(chunk.snapshot.share_of_voice * 100) : 0;
                const m: Message = {
                  id: `msg-llm-vis-${Date.now()}`,
                  role: 'assistant',
                  content: chunk.snapshot?.present
                    ? `LLM visibility: ${sov}% share-of-voice across ${chunk.snapshot.total_probes ?? 0} probes${chunk.snapshot.avg_position ? ` · avg rank #${chunk.snapshot.avg_position.toFixed(1)}` : ''}.`
                    : 'No LLM probes recorded yet.',
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  llmVisibilityData: {
                    subject_label: chunk.subject_label,
                    trend: chunk.trend,
                    product_id: chunk.product_id,
                    snapshot: chunk.snapshot,
                    forced: chunk.forced,
                    credits_used: chunk.credits_used,
                  },
                };
                setMessages(prev => [...prev, m]);
                if (conversationId) {
                  await saveAndLinkMessage(m.id, {
                    conversationId, role: 'assistant', content: m.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, llmVisibilityData: m.llmVisibilityData },
                  });
                }
              } else if (chunk.type === 'mention_feed') {
                const m: Message = {
                  id: `msg-mention-feed-${Date.now()}`,
                  role: 'assistant',
                  content: `Loaded ${chunk.rows?.length ?? 0} mentions${chunk.sentiment_filter ? ` (${chunk.sentiment_filter})` : ''} from the last ${chunk.days}d.`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  mentionFeedData: {
                    product_id: chunk.product_id,
                    days: chunk.days,
                    sentiment_filter: chunk.sentiment_filter,
                    rows: chunk.rows || [],
                  },
                };
                setMessages(prev => [...prev, m]);
                if (conversationId) {
                  await saveAndLinkMessage(m.id, {
                    conversationId, role: 'assistant', content: m.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, mentionFeedData: m.mentionFeedData },
                  });
                }
              } else if (chunk.type === 'job_sites_form_open') {
                // Agent asked us to open the structured form. No new message in the thread —
                // just mount the modal. On submit, the modal posts a follow-up user message
                // that re-invokes manage_job_sites with concrete fields.
                setJobSitesFormState({
                  mode: chunk.mode || 'add',
                  default_site_type: chunk.default_site_type || 'perplexity_domain',
                  prefill: chunk.prefill || undefined,
                });
              } else if (chunk.type === 'job_sites_updated') {
                // A mutation, and only ever reachable through the agent — its text reply
                // summarizes the change. (`job_sites_list` is registered above instead: it
                // IS reachable from a `run:` quick-start, where no prose is ever written.)
                console.debug('[agent-hub] job_sites chunk', chunk);
              } else if (chunk.type === 'flow_created' || chunk.type === 'flow_updated' || chunk.type === 'flow_removed') {
                // Mutations, agent-only (create/pause are deliberately not `run:` quick-starts,
                // per agentToolsCatalog) — the agent's text reply summarizes the change.
                console.debug('[agent-hub] flows chunk', chunk);
              } else if (chunk.type === 'tech_radar_findings') {
                // Pepper's Tech Radar review → render a ring-grouped findings card.
                const m: Message = {
                  id: `msg-techradar-${Date.now()}`,
                  role: 'assistant',
                  content: chunk.summary || 'Tech Radar review complete.',
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  techRadarData: {
                    subject: chunk.subject,
                    summary: chunk.summary,
                    findings: chunk.findings || [],
                    new_count: chunk.new_count,
                    saved: chunk.saved,
                  },
                };
                setMessages(prev => [...prev, m]);
                if (conversationId) {
                  await saveAndLinkMessage(m.id, {
                    conversationId, role: 'assistant', content: m.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, techRadarData: m.techRadarData },
                  });
                }
              } else if (chunk.type === 'tech_radar_form_open') {
                // Vague request → mount the setup modal. No thread message; on submit
                // the modal posts a structured follow-up that re-invokes the radar tools.
                setTechRadarFormState({ prefill: chunk.prefill || undefined });
              } else if (chunk.type === 'mention_tracking_started') {
                const m: Message = {
                  id: `msg-mention-track-${Date.now()}`,
                  role: 'assistant',
                  // Naming a place is LINKING to it. This sentence named the Mentions tab and left
                  // the reader to go find it — and `linkifyDestinations` could not help, because a
                  // per-product tab has no static route to register in `appDestinations`. The id is
                  // right here in the chunk, so the link is written directly, the same href the
                  // mention-summary card already uses.
                  content: `Mention tracking enabled for "${chunk.product_name}". First refresh in progress — [open its Mentions tab](/admin/materials-data?productId=${chunk.product_id}) to view results.`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  mentionTrackingStartedData: {
                    product_id: chunk.product_id,
                    product_name: chunk.product_name,
                    tracked: chunk.tracked,
                  },
                };
                setMessages(prev => [...prev, m]);
                if (conversationId) {
                  await saveAndLinkMessage(m.id, {
                    conversationId, role: 'assistant', content: m.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, mentionTrackingStartedData: m.mentionTrackingStartedData },
                  });
                }
              } else if (isSeoToolkitCard(chunk.type)) {
                // Generic SEO toolkit card — one handler for all 22+ chunk types.
                // The card component picks the right inline mini-renderer based on data.type.
                const m: Message = {
                  id: `msg-seo-${chunk.type}-${Date.now()}`,
                  role: 'assistant',
                  content: `${chunk.type.replace(/_/g, ' ')}: result rendered above.`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  seoGenericData: chunk as SEOGenericCardData,
                };
                setMessages(prev => [...prev, m]);
                // The card carried the answer — see renderedResultCardRef, which is what keeps a
                // direct-run quick-start from printing its stock "Done!" line over the top of it.
                renderedResultCardRef.current = true;
                if (conversationId) {
                  await saveAndLinkMessage(m.id, {
                    conversationId, role: 'assistant', content: m.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, seoGenericData: m.seoGenericData },
                  });
                }
              } else if (chunk.type === 'seo_research_card') {
                const sigCount = chunk.opportunity_count ?? chunk.opportunities?.length ?? 0;
                const m: Message = {
                  id: `msg-seo-research-${Date.now()}`,
                  role: 'assistant',
                  content: `SEO research for "${chunk.keyword}" (${chunk.country} · ${chunk.language}): ${sigCount} signals across ${Object.keys(chunk.summary?.types || {}).length} types.`,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  seoResearchData: {
                    keyword: chunk.keyword,
                    country: chunk.country,
                    language: chunk.language,
                    opportunity_count: sigCount,
                    summary: chunk.summary || {},
                    opportunities: chunk.opportunities || [],
                    errors: chunk.errors,
                    latency_ms: chunk.latency_ms,
                  },
                };
                setMessages(prev => [...prev, m]);
                if (conversationId) {
                  await saveAndLinkMessage(m.id, {
                    conversationId, role: 'assistant', content: m.content,
                    metadata: { agentId: selectedAgent, model: selectedModel, seoResearchData: m.seoResearchData },
                  });
                }
              } else if (chunk.type === 'toolkit_loaded') {
                // The agent called load_toolkit mid-conversation. The tools are
                // ALREADY live for this turn (loaded in-run server-side) — there
                // is no re-send. We only persist the toolkit onto the user's
                // active set so future turns bind it up-front without a reload.
                const newToolkitId = chunk.toolkit_id as string;
                if (newToolkitId && !activeToolkits.includes(newToolkitId)) {
                  updateActiveToolkits([...activeToolkits, newToolkitId]);
                }
              } else if (chunk.type === 'workflow_plan') {
                // Boot the tracker. Chunk shape: { run_id, definition_id, title?, subtitle?, metadata?, step_overrides? }
                // run_id correlation: when bootWorkflowLocally was used (the
                // wizard kicked off without a server round-trip), the local
                // run_id is a UUID generated on the frontend. The server-side
                // tools emit chunks using their natural primary entity ID
                // (catalog_id, sheet_id, tracked_mention_id, etc.).
                const def = getWorkflowDefinition(chunk.definition_id);
                if (def) {
                  const stepOrder = (chunk.step_overrides || def.steps).map((s: any) => s.id);
                  setWorkflows(prev => {
                    // Find a locally-booted run for this workflow_id that
                    // hasn't been migrated yet (still in 'planning' or
                    // 'running' status). If so, migrate it.
                    const localKey = Object.keys(prev).find((k) =>
                      prev[k].definition_id === chunk.definition_id
                      && k !== chunk.run_id
                      && prev[k].metadata?.booted_locally
                      && (prev[k].status === 'planning' || prev[k].status === 'running'),
                    );
                    if (localKey && localKey !== chunk.run_id) {
                      const next = { ...prev };
                      const local = next[localKey];
                      delete next[localKey];
                      next[chunk.run_id] = {
                        ...local,
                        run_id: chunk.run_id,
                        title: chunk.title || local.title,
                        subtitle: chunk.subtitle || local.subtitle,
                        metadata: { ...(local.metadata || {}), ...(chunk.metadata || {}), booted_locally: false, migrated_from: localKey },
                        // Keep local step state (the user already filled the first form)
                        // but reconcile step_order if the server reordered
                        step_order: stepOrder,
                      };
                      return next;
                    }
                    // Otherwise, normal boot — fresh entry
                    const stepsRt: Record<string, any> = {};
                    for (const id of stepOrder) stepsRt[id] = { step_id: id, status: 'pending' };
                    return {
                      ...prev,
                      [chunk.run_id]: {
                        definition_id: chunk.definition_id,
                        run_id: chunk.run_id,
                        title: chunk.title,
                        subtitle: chunk.subtitle,
                        steps: stepsRt,
                        step_order: stepOrder,
                        status: 'planning',
                        metadata: chunk.metadata || {},
                        collapsed: false,
                        awaiting_input_step_id: null,
                      },
                    };
                  });
                }
              } else if (chunk.type === 'workflow_step_progress') {
                setWorkflows(prev => {
                  const wf = prev[chunk.run_id];
                  if (!wf) return prev;
                  const nextSteps = {
                    ...wf.steps,
                    [chunk.step_id]: {
                      ...(wf.steps[chunk.step_id] || { step_id: chunk.step_id, status: 'pending' }),
                      status: chunk.status,
                      status_line: chunk.status_line,
                      input: chunk.input ?? wf.steps[chunk.step_id]?.input,
                      output: chunk.output ?? wf.steps[chunk.step_id]?.output,
                      error_message: chunk.error_message,
                      ...(chunk.status === 'running' && !wf.steps[chunk.step_id]?.started_at ? { started_at: new Date().toISOString() } : {}),
                      ...(chunk.status === 'done' || chunk.status === 'failed' || chunk.status === 'skipped' ? { completed_at: new Date().toISOString() } : {}),
                    },
                  };
                  // Derive overall status
                  const stepStatuses = Object.values(nextSteps).map((s: any) => s.status);
                  let overall: WorkflowRuntimeState['status'] = wf.status;
                  if (stepStatuses.some((s) => s === 'running' || s === 'awaiting_input')) overall = 'running';
                  else if (stepStatuses.some((s) => s === 'failed')) overall = 'failed';
                  else if (stepStatuses.every((s) => s === 'done' || s === 'skipped')) overall = 'done';
                  return { ...prev, [chunk.run_id]: { ...wf, steps: nextSteps, status: overall } };
                });
              } else if (chunk.type === 'workflow_step_input_request') {
                setWorkflows(prev => {
                  const wf = prev[chunk.run_id];
                  if (!wf) return prev;
                  return {
                    ...prev,
                    [chunk.run_id]: {
                      ...wf,
                      awaiting_input_step_id: chunk.step_id,
                      awaiting_input_schema: chunk.schema,
                      awaiting_input_prompt: chunk.prompt,
                      steps: { ...wf.steps, [chunk.step_id]: { ...(wf.steps[chunk.step_id] || { step_id: chunk.step_id, status: 'pending' }), status: 'awaiting_input' } },
                      status: 'running',
                    },
                  };
                });
              } else if (chunk.type === 'workflow_finished') {
                setWorkflows(prev => {
                  const wf = prev[chunk.run_id];
                  if (!wf) return prev;
                  return {
                    ...prev,
                    [chunk.run_id]: {
                      ...wf,
                      status: chunk.status,
                      collapsed: chunk.status === 'done',
                      awaiting_input_step_id: null,
                      awaiting_input_schema: undefined,
                    },
                  };
                });
              } else if (typeof chunk.type === 'string' && chunk.type.startsWith('catalog_')) {
                const event = chunk.type.replace(/^catalog_/, '') as
                  | 'created' | 'pdfs_attached' | 'extraction_candidates' | 'translation_ready'
                  | 'material_added' | 'image_candidates' | 'pdf_ready' | 'published' | 'unpublished';
                let line = '';
                if (event === 'created') {
                  line = `Catalog created — "${chunk.title}" (id: ${chunk.catalog_id}). Open it at /catalogs/${chunk.catalog_id} or keep building from chat.`;
                } else if (event === 'pdfs_attached') {
                  line = `Attached ${chunk.pdf_ids?.length ?? 0} source PDF${chunk.pdf_ids?.length === 1 ? '' : 's'} to the catalog.`;
                } else if (event === 'extraction_candidates') {
                  line = `Found ${chunk.candidates?.length ?? 0} material candidate${chunk.candidates?.length === 1 ? '' : 's'} for "${chunk.query}". Open the catalog to review and approve.`;
                } else if (event === 'translation_ready') {
                  line = `Translated source PDF into ${chunk.sections_count ?? 0} sections / ${chunk.materials_count ?? 0} materials.`;
                } else if (event === 'material_added') {
                  line = `Added "${chunk.name}" to "${chunk.section_title}"${chunk.has_image ? '' : ' — needs image'}.`;
                } else if (event === 'image_candidates') {
                  line = `Found ${chunk.candidates?.length ?? 0} image candidate${chunk.candidates?.length === 1 ? '' : 's'} for "${chunk.material_name}". Open the catalog to pick one.`;
                } else if (event === 'pdf_ready') {
                  line = `Catalog PDF ready — ${chunk.page_count ?? '?'} pages.`;
                } else if (event === 'published') {
                  line = `Published. Public URL: ${chunk.public_url}`;
                } else if (event === 'unpublished') {
                  line = 'Catalog archived (no longer publicly accessible).';
                }
                /** A catalog chunk with no branch renders an EMPTY assistant bubble (#395). */
                if (!line) line = `Catalog updated — ${event.replace(/_/g, ' ')}.`;
                const m: Message = {
                  id: `msg-catalog-${event}-${Date.now()}`,
                  role: 'assistant',
                  content: line,
                  timestamp: new Date(),
                  agentId: selectedAgent,
                  model: selectedModel,
                  catalogData: { event, catalog_id: chunk.catalog_id, payload: chunk },
                };
                if (event === 'extraction_candidates' && Array.isArray(chunk.candidates)) {
                  m.catalogExtractionData = {
                    catalog_id: chunk.catalog_id,
                    query: chunk.query || '',
                    candidates: chunk.candidates,
                  };
                }
                if (event === 'image_candidates' && Array.isArray(chunk.candidates)) {
                  m.catalogImageCandidatesData = {
                    catalog_id: chunk.catalog_id,
                    section_id: chunk.section_id ?? null,
                    material_id: chunk.material_id ?? null,
                    material_name: chunk.material_name || '',
                    candidates: chunk.candidates,
                  };
                }
                setMessages(prev => [...prev, m]);
                if (conversationId) {
                  await saveAndLinkMessage(m.id, {
                    conversationId, role: 'assistant', content: m.content,
                    metadata: {
                      agentId: selectedAgent,
                      model: selectedModel,
                      catalogData: m.catalogData,
                      catalogExtractionData: m.catalogExtractionData,
                      catalogImageCandidatesData: m.catalogImageCandidatesData,
                    },
                  });
                }
              } else if (chunk.type === 'final_result') {
                finalResult = chunk;
              } else if (chunk.type === 'tool_error') {
                logger.error(`Tool ${chunk.tool} failed: ${chunk.error}`, {
                  service: 'AgentHub',
                  metadata: { tool: chunk.tool, error: chunk.error },
                });
              }
            } catch (parseError) {
              console.warn('Parse error:', parseError);
            }
          }
        }

        // Report each failure ONCE. Both throws land in the catch below, which console.errors
        // them, and Sentry captures console.error as an exception -- so a pre-throw report here
        // opened a second issue for the same turn every time. KAI-T1/KAI-T2 and KAI-V9/KAI-VA are
        // two such pairs, and the pair looks like two separate faults in the dashboard.
        if (!finalResult) {
          throw new Error(`No final result received from agent (${selectedAgent})`);
        }

        if (finalResult.error) {
          throw new Error(finalResult.errorMessage || 'Agent execution failed');
        }

        data = finalResult;
        } // End of streaming response handling

      // Parse demo data if this is from DemoAgent
      let demoData = undefined;
      let cleanedText = data.text;

      if (selectedAgent === 'demo' && data.text) {
        try {
          // Look for DEMO_DATA: prefix in the response
          // The format is: DEMO_DATA: {"data":{"command":"cement_tiles"}}
          const demoDataMatch = data.text.match(/DEMO_DATA:\s*\{\"data\":\{\"command\":\"(\w+)\"\}\}/);

          if (demoDataMatch) {
            const command = demoDataMatch[1]; // Extract command directly from regex

            // Remove the DEMO_DATA marker from the text
            cleanedText = data.text.replace(/\n*DEMO_DATA:\s*\{\"data\":\{\"command\":\"\w+\"\}\}\s*/g, '').trim();

            // Load appropriate demo data based on command
            if (command === 'cement_tiles') {
              const cementTilesData = await import('@/data/demo/cement-tiles.json');
              demoData = {
                type: 'product_list',
                data: cementTilesData.default.results || cementTilesData.default,
                message: 'Showing 5 cement-based tiles in grey color',
              };
            } else if (command === 'green_wood') {
              const greenWoodData = await import('@/data/demo/green-wood.json');
              demoData = {
                type: 'product_list',
                data: greenWoodData.default.results || greenWoodData.default,
                message: 'Showing 5 Egger wood materials in green',
              };
            } else if (command === 'heat_pumps') {
              demoData = {
                type: 'heat_pump_table',
                data: {
                  models: [
                    { model: 'EcoHeat Pro 8kW', heating_capacity: '8 kW', cooling_capacity: '6 kW', energy_class: 'A++', noise_level: '42 dB', price_retail: 3499.00, price_wholesale: 2799.00, stock: 45 },
                    { model: 'EcoHeat Pro 12kW', heating_capacity: '12 kW', cooling_capacity: '10 kW', energy_class: 'A+++', noise_level: '45 dB', price_retail: 4299.00, price_wholesale: 3439.00, stock: 32 },
                    { model: 'EcoHeat Pro 16kW', heating_capacity: '16 kW', cooling_capacity: '14 kW', energy_class: 'A+++', noise_level: '48 dB', price_retail: 5199.00, price_wholesale: 4159.00, stock: 18 },
                    { model: 'EcoHeat Pro 20kW', heating_capacity: '20 kW', cooling_capacity: '18 kW', energy_class: 'A++', noise_level: '51 dB', price_retail: 6299.00, price_wholesale: 5039.00, stock: 12 },
                  ],
                  specifications: { refrigerant: 'R32', power_supply: '230V / 50Hz', warranty: '5 years', certifications: ['CE', 'ErP', 'EHPA'] },
                },
                message: 'Heat pump comparison table',
              };
            } else if (command === 'seo_article') {
              demoData = SEO_ARTICLE_DEMO_DATA;
            } else if (command === 'b2b_results') {
              demoData = {
                type: 'b2b_results',
                data: {
                  query: 'Tiles companies in Spain',
                  total_found: 8,
                  market_overview: 'Spain is the world\'s 3rd largest ceramic tile producer (700M m²/year), with the Castellón region housing 85% of production capacity. Key strengths: design innovation, sustainability leadership, and EU market access.',
                  companies: [
                    { name: 'Porcelanosa Group', location: 'Villarreal, Castellón', specialization: 'Premium Ceramic & Porcelain Tiles', annual_revenue: '€1.2B', employees: '4,500+', website: 'porcelanosa.com', contact: 'international@porcelanosa.com', certifications: ['ISO 9001', 'ISO 14001', 'CE Mark', 'LEED Compliant'], min_order: '500 m²', lead_time: '3–5 weeks' },
                    { name: 'Roca Tile', location: 'Alcora, Castellón', specialization: 'Glazed Ceramic Wall & Floor Tiles', annual_revenue: '€380M', employees: '2,100+', website: 'rocatile.com', contact: 'export@rocatile.com', certifications: ['ISO 9001', 'CE Mark', 'GreenGuard'], min_order: '300 m²', lead_time: '4–6 weeks' },
                    { name: 'Vives Cerámica', location: 'Castellón de la Plana', specialization: 'Designer Porcelain & Large Format Slabs', annual_revenue: '€210M', employees: '980+', website: 'vivesceramica.com', contact: 'export@vivesceramica.com', certifications: ['ISO 14001', 'CE Mark', 'Declare Label'], min_order: '200 m²', lead_time: '2–4 weeks' },
                    { name: 'Pamesa Cerámica', location: 'Vila-real, Castellón', specialization: 'Full Range Ceramic & Porcelain', annual_revenue: '€560M', employees: '3,200+', website: 'pamesa.com', contact: 'comercial@pamesa.com', certifications: ['ISO 9001', 'CE Mark', 'EMAS'], min_order: '400 m²', lead_time: '3–5 weeks' },
                    { name: 'STN Cerámica', location: 'Nules, Castellón', specialization: 'Technical Porcelain & Outdoor Tiles', annual_revenue: '€95M', employees: '420+', website: 'stnceramic.com', contact: 'export@stnceramica.com', certifications: ['ISO 9001', 'CE Mark'], min_order: '150 m²', lead_time: '2–3 weeks' },
                  ],
                },
                message: 'B2B manufacturer research: Tiles companies in Spain',
              };
            }
          }
        } catch (e) {
          console.error('Error parsing demo data:', e);
        }
      }

      // ── The reply to a deterministic run ────────────────────────────────────
      // Nothing narrates a direct run: there is no model turn, so agent-chat falls
      // through to a placeholder and the chat said "Done — ran manage_appointments."
      // — an internal tool id, shown to a customer. The quick-start's own `done`
      // copy replaces it.
      if (directRun) {
        const toolResult = Array.isArray(data.tool_results) ? data.tool_results[0]?.result : undefined;
        const failed = toolResult && toolResult.success === false;
        const toolMessage = (cleanedText || '').trim();
        // Two shapes of placeholder: the current bare 'Done.', and the old
        // `Done — ran <tool>.`. Both are matched because the edge function and this
        // bundle do not deploy at the same instant — during that window an old
        // function is talking to a new Studio, and the tool id must not slip
        // through. A tool's OWN message never names the tool.
        const isPlaceholder = !toolMessage
          || toolMessage === 'Done.'
          || toolMessage.includes(directRun.toolName);
        if (failed) {
          // Never announce a failure as "Done!". The tool's own error is the message.
          cleanedText = isPlaceholder
            ? `That didn't go through${toolResult?.error ? ` — ${toolResult.error}` : '.'}`
            : toolMessage;
        } else {
          const body = isPlaceholder ? (directRun.done || 'That\'s taken care of.') : toolMessage;
          // `count: 0` is the shared convention for "ran clean, found nothing" —
          // worth saying out loud, or the card below reads as a failure.
          const emptyResult = toolResult && typeof toolResult.count === 'number' && toolResult.count === 0;
          // A card already answered and the copy is the quick-start's stock line: say nothing
          // rather than restate the card in prose. An "empty" result still speaks up — a card
          // showing no rows reads as a failure unless something says it ran clean.
          cleanedText = (isPlaceholder && renderedResultCardRef.current && !emptyResult)
            ? ''
            : `Done${firstName ? `, ${firstName}` : ''}! ${body}`
              + (emptyResult && isPlaceholder ? ' Nothing came back — it\'s empty right now.' : '');
        }
      }

      // Parse material data from agent responses (for Search Agent, etc.)
      const materialData = data.materialResults ? {
        products: data.materialResults.products || [],
        images: data.materialResults.images || {},
        title: data.materialResults.title || 'Material Results',
      } : undefined;

      // Interior Designer: 3D generation is handled entirely by the agent-chat edge function
      // via the generate_3d tool → MIVAA /api/interior → async job → generation_job_created chunk.
      // The frontend receives data.generation_job when a job was created.

      // Add assistant response to messages
      // If gemini generated an image during this turn, merge it into this single message
      // so the agent's explanation text and the image appear together in one bubble.
      const assistantMessage: Message = {
        id: `msg-${Date.now()}-response`,
        role: 'assistant',
        content: cleanedText || emptyTurnText(directRun),
        timestamp: new Date(),
        agentId: data.agentId || selectedAgent,
        routed: data.routed ?? undefined,
        turnId: data.turn_id ?? streamTurnId ?? undefined,
        model: data.model || selectedModel,
        demoData,
        materialData,
        generation_job: data.generation_job ?? generationJobLocal ?? undefined,
        geminiImageData: pendingGeminiData ?? undefined,
        searchSpec: pendingSearchSpec ?? undefined, // Explainable search spec from material_search
        followUps: directRun?.toolkitId
          ? { toolkitId: directRun.toolkitId, ranLabel: directRun.quickStartLabel }
          : undefined,
        nextSteps: Array.isArray(data.next_steps) && data.next_steps.length > 0
          && !awaitingUserRef.current
          ? data.next_steps
          : undefined,
      };

      setMessages((prev) => [
        ...(generationMessageId ? prev.filter((m) => m.id !== generationMessageId) : prev),
        assistantMessage,
      ]);

      // Save assistant message to database with response metrics
      if (conversationId) {
        const responseTimeMs = elapsedTimeRef.current; // Capture elapsed time before state resets
        await saveAndLinkMessage(assistantMessage.id, {
          conversationId,
          role: 'assistant',
          content: cleanedText || emptyTurnText(directRun),
          metadata: {
            // `data.agentId` is the agent that ACTUALLY ran — the specialist when JARVIS routed.
            // It used to arrive as `orchestrator` on every routed turn, which is why no stored
            // message could say who answered it.
            agentId: data.agentId || selectedAgent,
            requestedAgentId: data.requested_agent_id ?? undefined,
            routed: data.routed ?? undefined,
            model: data.model || selectedModel,
            // The server's id for this turn. It writes the reply itself when nothing has been
            // saved for the turn within ~10s — which is what happens when the tab is closed
            // mid-turn — and this stamp is how it tells its own write from ours.
            turn_id: data.turn_id ?? streamTurnId ?? undefined,
            responseTimeMs, // Time taken to respond
            productsCount: materialData?.products?.length || 0,
            cachedResponse: false,
            demoData, // Save demo data for DemoAgent
            materialData, // Save material data for Search Agent
            generation_job: assistantMessage.generation_job,
            geminiImageData: pendingGeminiData ?? undefined, // Gemini single-image result merged into this message
            searchSpec: pendingSearchSpec ?? undefined, // Explainable search spec
            followUps: assistantMessage.followUps, // fallback chips, re-derived from the catalog on reload
            nextSteps: assistantMessage.nextSteps, // model-written chips — kept verbatim, they were about THIS turn
          },
        });
      }
      // Auto-approve: the turn's one card is approved as if clicked, capped per typed message so a
      // resume that keeps proposing cannot loop unattended.
      const turnBatch = turnConfirmRef.current;
      if (turnBatch && autoApproveRef.current && autoApproveRoundsRef.current < MAX_AUTO_APPROVE_ROUNDS
        && confirmItems(turnBatch.data).every(autoApprovable)) {
        autoApproveRoundsRef.current += 1;
        await turnBatch.dbId;
        setTimeout(() => { void handleActionApprove(turnBatch.localId, turnBatch.data, true); }, 50);
      }
    } catch (error) {
      console.error('Error executing agent:', error);
      const errText = getErrorMessage(error);
      // `looksInsufficientCredits`, not a local regex. This tested `/insufficient credits/i` — with
      // a SPACE — against a body that says `insufficient_credits` with an UNDERSCORE, so it never
      // matched once and the top-up card below has never rendered in its life. What the user got
      // instead was `Error: Agent execution failed: 402 - {"error":"insufficient_credits",...}`.
      const isCreditsError = looksInsufficientCredits(errText);
      // Every OTHER refusal used to print the status and the raw JSON at the user — a 413 for too
      // many attachments read as `Error: Agent execution failed: 413 - {"error":"Too many documents
      // attached: 19 (max 6 per turn)."}` while the function had written that sentence and put it
      // in the body. Prefer the body's own sentence whenever there is one; `null` when there isn't,
      // so nothing is ever lost. NOT a second credits branch: a slug-shaped body is left alone.
      const humanRefusal = isCreditsError ? null : humanEdgeRefusal(errText);
      endRun('failed', isCreditsError ? 'The turn did not run: no credits left.' : (humanRefusal ?? errText));
      const errorMessage: Message = {
        id: `msg-${Date.now()}-error`,
        role: 'assistant',
        content: isCreditsError
          ? 'You have run out of credits, so this turn did not run. Top up and I will pick up where we left off.'
          : (humanRefusal ?? `Error: ${errText}`),
        timestamp: new Date(),
        agentId: selectedAgent,
        insufficientCredits: isCreditsError,
        creditBalance: isCreditsError ? balanceFromCreditsError(errText) : undefined,
      };
      setMessages((prev) => [...prev, errorMessage]);
    } finally {
      setIsLoading(false);
      endRun('done');
      settleWorkflowsAtTurnEnd();
      activeRunIdRef.current = null;
      // The finished message renders from `messages`; leaving the buffer set would flash the
      // previous answer under the next turn's working panel.
      setStreamingText('');
    }
    // `attachedDocuments` belongs here for the same reason `attachedCatalogPdfs` does — it was
    // simply missed when the readable-document path was added. Without it the closure holds the
    // array from the last render that changed one of the others, so attaching a PDF and pressing
    // send WITHOUT typing hits the empty-composer guard above with a stale empty array: the button
    // is enabled, the click does nothing, and nothing is reported. Typing anything first hid it,
    // because `input` is in this list.
  }, [input, selectedAgent, selectedModel, attachedImages, attachedCatalogPdfs, attachedDocuments, userId, currentConversationId, messages, handleActionApprove]);

  return {
    handleSendMessage,
  };
}
