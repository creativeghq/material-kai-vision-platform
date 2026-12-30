import { useState, useCallback, useRef, useEffect } from 'react';
import { useIsMobile } from '@/hooks/use-mobile';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import {
  agentChatHistoryService, ChatConversation, SaveMessageOptions,
} from '@/services/agents/agentChatHistoryService';
import { useToast } from '@/hooks/use-toast';
import { useRecordLinkAccess } from '@/hooks/useRecordLinkAccess';
import type { JobSitesFormState } from '@/components/features/ai/JobSitesFormModal';
import type { TechRadarFormState } from '@/components/features/ai/TechRadarReviewModal';
import type { ToolkitFormModalState } from '@/components/features/ai/ToolkitFormModal';
import { ALWAYS_ON_TOOLKIT_IDS } from '@/components/features/ai/agentToolsCatalog';
import { getWorkflow as getWorkflowDefinition } from '@/components/features/ai/workflows/workflowRegistry';
import type { WorkflowRuntimeState } from '@/components/features/ai/workflows/types';
import { applyRunChunk, finishRun } from '@/components/features/ai/runs/runDerivation';
import type { AgentRunState } from '@/components/features/ai/runs/runTypes';
import { moodboardAPI } from '@/services/moodboardAPI';
import type { ActiveMoodboard } from '@/contexts/ActiveMoodboardContext';
import type { CreditTopUpRequest } from '@/components/core/CreditTopUpDialog';
import { AGENTS } from '@/components/features/ai/hub/hubAgents';
import type { ConfirmData, Message, AgentHubProps } from '@/components/features/ai/hub/hubTypes';

const AUTO_APPROVE_KEY = 'agentHub.autoApprove';

/** What the chat holds: the conversation, the composer, the open panels, and the live run. */
export function useHubState({
  userRole = 'member',
  initialPrompt,
  initialConversationId,
  initialMoodboardId,
  initialAgent,
  initialPinnedMaterial,
  initialImages,
  initialGenerationMode,
  initialQuickStart,
  initialToolkitId,
  onConversationChange,
}: AgentHubProps) {
  const { toast } = useToast();
  const [activeMoodboard, setActiveMoodboard] = useState<ActiveMoodboard | null>(null);

  // Resolve the moodboard passed via `?moodboard=<id>` so products added from the
  // agent land back in that moodboard (and we can show a context banner).
  useEffect(() => {
    let cancelled = false;
    if (!initialMoodboardId) {
      setActiveMoodboard(null);
      return;
    }
    moodboardAPI.getMoodBoard(initialMoodboardId).then((mb) => {
      if (!cancelled && mb) setActiveMoodboard({ id: mb.id, title: mb.title });
    }).catch(() => { /* non-fatal — fall back to no context */ });
    return () => { cancelled = true; };
  }, [initialMoodboardId]);
  const [convManagerOpen, setConvManagerOpen] = useState(false);
  // Who is reading, for the result cards' record links: which kinds this persona may open, and
  // the two role facts the destination routes branch on. Resolved once here — the card takes it
  // as a prop so it stays renderable outside every provider.
  const recordLinkAccess = useRecordLinkAccess();
  const isMobile = useIsMobile();
  /**
   * The artifact currently OPEN, or null for "the conversation is all you see".
   *
   * The canvas used to be a docked pane, which made the chat a 400px rail for the whole
   * conversation and gave every turn a tab whether it produced anything or not. It is a modal
   * now: one full-width chat, an artifact is a chip in the stream, and this id is the one thing
   * that decides whether something is over it. `canvasHidden` / `chatCollapsed` / `railMode` are
   * gone with the pane — there is nothing to dock, collapse or size against.
   */
  const [activeCanvasId, setActiveCanvasId] = useState<string | null>(null);
  /**
   * The top-up offer, when a turn was refused for credits. A dialog rather than a route: the
   * refusal always lands mid-task, and navigating to /billing throws away the conversation you
   * were buying the credits to finish.
   */
  const [topUpRequest, setTopUpRequest] = useState<CreditTopUpRequest | null>(null);
  const [selectedAgent, setSelectedAgent] = useState<string>(initialAgent || 'orchestrator');
  /**
   * The specialist JARVIS picked for the turn IN FLIGHT. Deliberately NOT `setSelectedAgent`:
   * `selectedAgent` is what the next turn is sent as, so repointing it would pin the conversation
   * to this specialist and stop the orchestrator routing the follow-up — a design question about
   * a room would then go to Pepper. This is a per-turn indicator; the picker still says JARVIS.
   */
  const [routingTo, setRoutingTo] = useState<{ id: string; name: string } | null>(null);
  /**
   * Did a result CARD already render this turn?
   *
   * "List my flows" produced TWO assistant messages: the card ("Workspace flows", with the rows),
   * then two seconds later "Done! I've pulled up the automations this workspace has built." — the
   * quick-start's `done` copy, as its own bubble, restating what the card had already shown. One
   * action should leave one answer.
   */
  const renderedResultCardRef = useRef(false);
  // Initialize with JARVIS (orchestrator) default model
  const [selectedModel, setSelectedModel] = useState<string>(
    AGENTS.find(a => a.id === 'orchestrator')?.defaultModel || 'anthropic/claude-opus-5-5',
  );
  const savedSceneIds = useRef(new Set<string>());
  const [messages, setMessages] = useState<Message[]>([]);
  const messagesRef = useRef<Message[]>(messages);
  messagesRef.current = messages;
  /**
   * Artifacts the user closed from this conversation's view (the canvas tab menu's
   * "Close in chat"). View state only — the message stays saved and comes back on
   * reload, which is the whole difference from "Delete entry" next to it.
   */
  const [hiddenArtifactIds, setHiddenArtifactIds] = useState<string[]>([]);
  // v0.3.2 — modal form triggered by manage_job_sites agent tool when user is vague
  const [jobSitesFormState, setJobSitesFormState] = useState<JobSitesFormState>(null);
  const [techRadarFormState, setTechRadarFormState] = useState<TechRadarFormState>(null);
  // Generic collect-then-send form for toolkit quick-starts that declare a `form`.
  const [toolkitFormState, setToolkitFormState] = useState<ToolkitFormModalState>(null);
  // Pending deterministic tool run (mode:'direct_tool'). Set by a quick-start
  // with a `run` descriptor, consumed once by handleSendMessage on the next tick.
  const pendingDirectRunRef = useRef<{
    toolName: string;
    toolInput: Record<string, unknown>;
    /**
     * What the USER's chat bubble says — a sentence, not the button caption that
     * launched it. Every quick-start already carries the sentence in `prompt` /
     * `promptTemplate`; a direct run just never sends it to a model, so it is
     * free to show. Passing `qs.label` here is what produced bubbles like
     * "▶ This week" — fine as a chip under the Appointments card in the App
     * menu, meaningless on its own in a conversation.
     */
    say: string;
    /**
     * What the AGENT says back, first person and past tense — the quick-start's
     * `done` copy. Empty for a run with no quick-start behind it (approving a
     * confirmation card), which falls back to a neutral confirmation.
     */
    done: string;
    toolkitId: string;
    /** Which quick-start ran, so the reply can offer its siblings and not itself. */
    quickStartLabel?: string;
  } | null>(null);
  // Model-only context for the NEXT send (never shown in the bubble): an approved run's result.
  const pendingResumeContextRef = useRef<string | null>(null);
  // The next send is an approval's resume: its bubble is hidden and it does not reset the auto-approve budget.
  const pendingHiddenSendRef = useRef(false);
  // This turn's ONE approval card; later confirmations in the same turn join it.
  const turnConfirmRef = useRef<{
    localId: string;
    data: ConfirmData;
    baseMetadata: Record<string, unknown>;
    dbId: Promise<string | undefined>;
  } | null>(null);
  const [autoApprove, setAutoApprove] = useState<boolean>(() => {
    try { return localStorage.getItem(AUTO_APPROVE_KEY) === '1'; } catch { return false; }
  });
  const autoApproveRef = useRef(autoApprove);
  useEffect(() => {
    autoApproveRef.current = autoApprove;
    try { localStorage.setItem(AUTO_APPROVE_KEY, autoApprove ? '1' : '0'); } catch { /* private mode */ }
  }, [autoApprove]);
  const autoApproveRoundsRef = useRef(0);
  // This turn ended on an Approve card or a form: suggested next steps would race the user's answer.
  const awaitingUserRef = useRef(false);
  // Toolkit IDs to force-include in the NEXT send's selected_toolkits, regardless
  // of whether the activeToolkits state update has committed yet. Set by quick-start
  // launchers (via ensureAgentAndToolkit) so a seeded prompt always sends with its
  // toolkit bound — closes the setState-vs-setTimeout race. Consumed once by
  // handleSendMessage. (The server-side in-run loader is the backstop if missed.)
  const pendingToolkitsRef = useRef<string[]>([]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [attachedImages, setAttachedImages] = useState<string[]>([]);
  // Catalog source PDFs attached via the paperclip. Held as chips (id + filename)
  // instead of dumping a machine instruction into the composer; the agent
  // instruction (with the source_pdf_id it needs for attach_catalog_pdfs) is
  // assembled at send-time in handleSendMessage.
  const [attachedCatalogPdfs, setAttachedCatalogPdfs] = useState<{ id: string; filename: string }[]>([]);
  // Readable PDFs (quotes / invoices / specs) attached via the paperclip. Held as
  // { name, dataUrl } chips and sent to agent-chat as base64 `documents` so Opus reads
  // them natively — the "rebuild this quote / summarize this invoice" path. Distinct
  // from attachedCatalogPdfs (which upload a catalog_source_pdfs row for extraction).
  const [attachedDocuments, setAttachedDocuments] = useState<{ name: string; dataUrl: string }[]>([]);
  const [selectedGenerationMode, setSelectedGenerationMode] = useState<string | null>(null);
  const [imageDragOverIndex, setImageDragOverIndex] = useState<number | null>(null);
  const imageDragIndexRef = useRef<number | null>(null);
  // Which image the single-image editor holds, and where it came from — the title and the owner
  // lookups follow the kind rather than a scan of every message.
  const [geminiModalImage, setGeminiModalImage] = useState<{ url: string; kind: 'generated' | 'uploaded' } | null>(null);
  const [showGeminiEditModal, setShowGeminiEditModal] = useState(false);
  const [geminiEditRoomType, setGeminiEditRoomType] = useState<string | null>(null);
  const [geminiEditStyle, setGeminiEditStyle] = useState<string | null>(null);
  const [regionEditImageUrl, setRegionEditImageUrl] = useState<string | null>(null);
  // Guided presentation-sheet wizard (launched from the Sheets toolkit quick-starts).
  const [sheetWizardOpen, setSheetWizardOpen] = useState(false);
  const [sheetWizardType, setSheetWizardType] = useState<string | undefined>(undefined);
  const [currentConversationId, setCurrentConversationId] = useState<string | null>(null);
  const [conversations, setConversations] = useState<ChatConversation[]>([]);
  const [userId, setUserId] = useState<string | null>(null);
  const { activeWorkspaceId } = useWorkspace();
  const workspaceId = activeWorkspaceId ?? undefined;
  // First name for the agent's confirmations ("Done, Maria!"). Empty when the
  // profile has no name — the greeting drops the comma rather than addressing
  // anyone as "there". `user_profiles.full_name` can be null (the owner account
  // has NULL email there too), so auth metadata is the fallback.
  const [firstName, setFirstName] = useState('');
  // showPromptLibrary removed — Interior-only legacy duplicate. Prompts now in PromptBuilderModal "Prompt Library" tab.
  const [showInspirationModal, setShowInspirationModal] = useState(false);
  const [showNewDesignModal, setShowNewDesignModal] = useState(false);
  // showStarterPrompts removed — merged into showPromptBuilder modal
  const [showToolkitPicker, setShowToolkitPicker] = useState(false);
  // Active toolkits belong to ONE conversation (convo.toolkits); a new chat starts with only the
  // always-on set. A browser-wide default made every toolkit any past chat loaded ride on every
  // later turn — each bound tool is re-sent on every model call, so that was cost and latency.
  const [activeToolkits, setActiveToolkits] = useState<string[]>(() => [...ALWAYS_ON_TOOLKIT_IDS]);
  // The toolkit that was JUST enabled — drives the ToolkitOnboardingCard.
  // Cleared when the user clicks a quick-start, dismisses the card, or sends
  // any message.
  const [justEnabledToolkitId, setJustEnabledToolkitId] = useState<string | null>(null);
  // Workflow runtime — keyed by run_id. Mutated by workflow_* chunks. The
  // WorkflowTracker renders one card per active run at the top of the chat.
  const [workflows, setWorkflows] = useState<Record<string, WorkflowRuntimeState>>({});

  /**
   * Every unit of work this conversation has started — one per send, keyed by run id.
   *
   * The canvas renders these (RunCanvas), which is what makes a turn VISIBLE while it is
   * happening instead of only once it produces an artifact. Eight toolkits had a hand-written
   * pipeline and the other forty had nothing at all; a run is derived from the stream, so all
   * forty-eight get the same surface without anyone authoring one per toolkit.
   */
  const [runs, setRuns] = useState<Record<string, AgentRunState>>({});
  /** The run the in-flight turn is feeding. Read inside the stream loop. */
  const activeRunIdRef = useRef<string | null>(null);
  /** Set by the wizard immediately before it sends: this turn belongs to that workflow run. */
  const pendingWorkflowRunIdRef = useRef<string | null>(null);
  /** The conversation a first send just created, so the reset effect leaves its live run alone. */
  const adoptedConversationIdRef = useRef<string | null>(null);

  /**
   * Fold one stream chunk into the active run.
   *
   * Called for EVERY chunk, before the branches below pick the ones they care about — the
   * run is the surface that says what the turn is doing, so it cannot depend on some other
   * branch happening to handle the chunk first.
   */
  const feedRunChunk = useCallback((chunk: Record<string, unknown>) => {
    const runId = activeRunIdRef.current;
    if (!runId) return;
    setRuns((prev) => {
      const run = prev[runId];
      if (!run) return prev;
      const next = applyRunChunk(run, chunk);
      return next === run ? prev : { ...prev, [runId]: next };
    });
  }, []);

  /**
   * Close the active run. A step still open when the turn ends is marked `unreported`, not
   * `done` — see finishRun. Only a run still marked running is touched, so the failure path
   * (which closes it first, with the message) wins over the finally that follows it.
   */
  const endRun = useCallback((status: 'done' | 'failed' | 'aborted', errorMessage?: string) => {
    const runId = activeRunIdRef.current;
    if (!runId) return;
    setRuns((prev) => {
      const run = prev[runId];
      if (!run || run.status !== 'running') return prev;
      return { ...prev, [runId]: finishRun(run, status, errorMessage) };
    });
  }, []);

  /**
   * No workflow stays "running" once its turn has ended. A step still open is FAILED (it never
   * reported), only a step waiting on the user keeps the run live, and a later step chunk
   * re-opens a settled run because the overall status is re-derived from its steps.
   */
  const settleWorkflowsAtTurnEnd = useCallback(() => {
    setWorkflows((prev) => {
      let changed = false;
      const next: Record<string, WorkflowRuntimeState> = {};
      for (const [id, wf] of Object.entries(prev)) {
        const terminal = wf.status === 'done' || wf.status === 'failed' || wf.status === 'aborted';
        if (terminal || wf.awaiting_input_step_id) { next[id] = wf; continue; }
        const steps = { ...wf.steps };
        for (const [sid, s] of Object.entries(steps)) {
          if (s.status === 'running') {
            steps[sid] = { ...s, status: 'failed', error_message: s.error_message || 'The turn ended before this step reported a result.', completed_at: new Date().toISOString() };
          }
        }
        const statuses = Object.values(steps).map((s) => s.status);
        // A wizard whose next step takes a form is WAITING ON THE USER, not finished.
        const nextId = wf.step_order.find((sid) => (steps[sid]?.status ?? 'pending') === 'pending');
        const nextSchema = nextId
          ? getWorkflowDefinition(wf.definition_id)?.steps.find((s) => s.id === nextId)?.input_schema
          : undefined;
        if (nextId && nextSchema?.length && !statuses.includes('failed')) {
          next[id] = {
            ...wf,
            steps: { ...steps, [nextId]: { ...(steps[nextId] || { step_id: nextId }), status: 'awaiting_input' } },
            status: 'running',
            awaiting_input_step_id: nextId,
            awaiting_input_schema: nextSchema,
            collapsed: false,
          };
          changed = true;
          continue;
        }
        const status: WorkflowRuntimeState['status'] = statuses.includes('failed') ? 'failed'
          : statuses.includes('done') ? 'done'
          : 'failed';
        next[id] = { ...wf, steps, status, collapsed: status === 'done' };
        changed = true;
      }
      return changed ? next : prev;
    });
  }, []);

  /**
   * Drop all live work: a different agent or a new chat must start blank. `keepFreshWizards`
   * spares a wizard booted locally that has not run a step — booting one can itself switch agent.
   */
  const clearLiveWork = useCallback((opts?: { keepFreshWizards?: boolean }) => {
    setRuns({});
    setWorkflows((prev) => {
      if (!opts?.keepFreshWizards) return Object.keys(prev).length ? {} : prev;
      const kept = Object.fromEntries(Object.entries(prev).filter(([, wf]) =>
        wf.metadata?.booted_locally && !Object.values(wf.steps).some((s) => s.status === 'done' || s.status === 'failed')));
      return Object.keys(kept).length === Object.keys(prev).length ? prev : kept;
    });
    activeRunIdRef.current = null;
    if (!opts?.keepFreshWizards) pendingWorkflowRunIdRef.current = null;
  }, []);

  /**
   * Persist a message AND link the saved row id back onto the local one.
   *
   * Every save site goes through this rather than calling the service directly: a
   * message created in this session carries a client-minted `msg-…` id, so without
   * the link the canvas tab menu's "Delete entry" has no row to address and would
   * quietly delete nothing until the conversation was reloaded.
   */
  const saveAndLinkMessage = useCallback(async (localId: string, options: SaveMessageOptions) => {
    const saved = await agentChatHistoryService.saveMessage(options);
    if (saved?.id) {
      setMessages((prev) => prev.map((m) => (m.id === localId ? { ...m, dbId: saved.id } : m)));
    }
    return saved;
  }, []);

  const conversationIdRef = useRef(currentConversationId);
  // Command palette — opens when the user types `/` at the start of an empty input
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState('');

  const [virtualStagingImageUrl, setVirtualStagingImageUrl] = useState<string | null>(null);
  // Elapsed time tracked by ThinkingTimer component; ref avoids re-renders in parent
  const elapsedTimeRef = useRef(0);
  const [messageRatings, setMessageRatings] = useState<Record<string, 'up' | 'down' | null>>({});
  // The optional "what was wrong?" after a thumbs-down; the answer is what the agent learns from.
  const [ratingAsk, setRatingAsk] = useState<{ messageId: string; rowId: string; metadata: Record<string, unknown> } | null>(null);
  const [ratingReason, setRatingReason] = useState('');

  // Text the model is writing RIGHT NOW, appended delta by delta. The edge function streams
  // the completion instead of resolving it in one lump, so this is what turns a 10-80s blank
  // wait into words appearing about a second in.
  const [streamingText, setStreamingText] = useState('');
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploadingCatalogPdf, setUploadingCatalogPdf] = useState(false);

  // Track previous agent to detect actual agent switches
  const previousAgentRef = useRef<string | null>(null);
  /**
   * The agent selected BECAUSE a conversation of its own was opened.
   *
   * The list effect below reads any agent change as "the user switched agents" and
   * clears the thread — which, for an adoption, would throw away the very thread the
   * click was for. Cleared as soon as it is read, so it can never excuse a real switch.
   */
  const adoptedConversationAgentRef = useRef<string | null>(null);
  /** The `?conversation=` id already honoured — see the deep-link effect below. */
  const loadedConversationParamRef = useRef<string | null>(null);
  // Ref to latest handleSendMessage for use in effects (avoids stale closures)
  const handleSendMessageRef = useRef<() => Promise<void>>(() => Promise.resolve());
  // "Fill the box, then send" goes through queueSend: the send runs after the render that holds the text.
  const [queuedSends, setQueuedSends] = useState(0);
  const queueSend = useCallback(() => setQueuedSends((n) => n + 1), []);
  // A material attached as the REFERENCE slot; alone it would be sent as the room and edited.
  const referenceOnlyRef = useRef<string | null>(null);
  // WHICH prompt was auto-sent, not merely whether one was. A boolean latch never reset meant the
  // SECOND notification carrying `?q=…` changed the URL and did nothing at all — the page is not
  // remounted on a query-param change, so there was no other signal that the click had landed.
  const initialPromptSent = useRef<string | null>(null);

  // Pending material replacement — set by "Replace in Image" on ProductStrip cards
  const [pendingReplacement, setPendingReplacement] = useState<{ id: string; name: string; imageUrl?: string } | null>(null);

  // Pinned materials tray — catalog products pinned for Gemini multi-reference generation
  const [pinnedMaterials, setPinnedMaterials] = useState<{ id: string; name: string; imageUrl?: string }[]>(
    initialPinnedMaterial ? [initialPinnedMaterial] : [],
  );

  // Material Modal State
  // Image Lightbox State (full-size view of a generated image)
  const [lightboxImage, setLightboxImage] = useState<{ url: string; name?: string } | null>(null);

  const [openingIn3D, setOpeningIn3D] = useState(false);

  // Deep-link: preload image attachment(s) + generation mode once, so a flow or
  // prompt from another page acts on them (e.g. "edit this room photo").
  const deepLinkSeeded = useRef(false);

  // Deep-link: deterministically launch a guided flow by toolkit + label, using
  // the SAME handleQuickStart dispatcher as the in-app UI — so any flow (interior
  // capture, sheet wizard, SEO run, …) is reachable from another page, fully
  // preloaded. Waits for any requested image to land first so a generation
  // form's image field pre-fills from it.
  const deepLinkLaunched = useRef(false);

  // Deep-link: arrived via `?capability=` with no specific action → enable that capability's
  // toolkit + surface its quick-starts (onboarding card) so the user sees what they can do
  // instead of a blank chat. Skipped when a quick-start is firing.
  const toolkitOnboardLaunched = useRef(false);
  const [transcribingVoice, setTranscribingVoice] = useState(false);

  /** PRODUCING something opens it. Starting a turn does not. */
  const yieldedRunsRef = useRef<Set<string>>(new Set());

  // Open an artifact over the conversation (from a chat chip, a run line, or the header list).
  const focusCanvas = useCallback((id: string) => {
    setActiveCanvasId(id);
  }, []);

  return {
    userRole, initialPrompt, initialConversationId, initialImages, initialGenerationMode,
    initialQuickStart, initialToolkitId, onConversationChange, toast, activeMoodboard,
    setActiveMoodboard, convManagerOpen, setConvManagerOpen, recordLinkAccess, isMobile, activeCanvasId,
    setActiveCanvasId, topUpRequest, setTopUpRequest, selectedAgent, setSelectedAgent, routingTo,
    setRoutingTo, renderedResultCardRef, selectedModel, setSelectedModel, savedSceneIds, messages,
    setMessages, messagesRef, hiddenArtifactIds, setHiddenArtifactIds,
    jobSitesFormState, setJobSitesFormState, techRadarFormState, setTechRadarFormState, toolkitFormState,
    setToolkitFormState, pendingDirectRunRef, pendingResumeContextRef, pendingHiddenSendRef,
    turnConfirmRef, autoApprove, setAutoApprove, autoApproveRef, autoApproveRoundsRef, awaitingUserRef,
    pendingToolkitsRef, input, setInput, isLoading, setIsLoading, attachedImages, setAttachedImages,
    attachedCatalogPdfs, setAttachedCatalogPdfs, attachedDocuments, setAttachedDocuments,
    selectedGenerationMode, setSelectedGenerationMode, imageDragOverIndex, setImageDragOverIndex,
    imageDragIndexRef, geminiModalImage, setGeminiModalImage, showGeminiEditModal,
    setShowGeminiEditModal, geminiEditRoomType, setGeminiEditRoomType, geminiEditStyle,
    setGeminiEditStyle, regionEditImageUrl, setRegionEditImageUrl, sheetWizardOpen, setSheetWizardOpen,
    sheetWizardType, setSheetWizardType, currentConversationId, setCurrentConversationId, conversations,
    setConversations, userId, setUserId, workspaceId, firstName, setFirstName, showInspirationModal,
    setShowInspirationModal, showNewDesignModal, setShowNewDesignModal, showToolkitPicker,
    setShowToolkitPicker, activeToolkits, setActiveToolkits, justEnabledToolkitId,
    setJustEnabledToolkitId, workflows, setWorkflows, runs, setRuns, activeRunIdRef,
    pendingWorkflowRunIdRef, adoptedConversationIdRef, feedRunChunk, endRun, settleWorkflowsAtTurnEnd,
    clearLiveWork, saveAndLinkMessage, conversationIdRef, paletteOpen, setPaletteOpen, paletteQuery,
    setPaletteQuery, virtualStagingImageUrl, setVirtualStagingImageUrl,
    elapsedTimeRef, messageRatings, setMessageRatings, ratingAsk, setRatingAsk, ratingReason,
    setRatingReason, streamingText, setStreamingText, messagesEndRef, fileInputRef, uploadingCatalogPdf,
    setUploadingCatalogPdf, previousAgentRef, adoptedConversationAgentRef, loadedConversationParamRef,
    handleSendMessageRef, queuedSends, queueSend, referenceOnlyRef, initialPromptSent, pendingReplacement, setPendingReplacement,
    pinnedMaterials, setPinnedMaterials, lightboxImage, setLightboxImage, openingIn3D,
    setOpeningIn3D, deepLinkSeeded, deepLinkLaunched, toolkitOnboardLaunched, transcribingVoice,
    setTranscribingVoice, yieldedRunsRef, focusCanvas,
  };
}

export type HubState = ReturnType<typeof useHubState>;
