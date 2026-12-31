import { usePermissions } from '@/hooks/usePermissions';
import { useCallback, useEffect, useMemo } from 'react';
import { agentChatHistoryService } from '@/services/agents/agentChatHistoryService';
import { primaryListCount } from '@/components/features/ai/AgentResultCard';
import { seoFacts } from '@/components/features/ai/resultFacts';
import { layoutTurns } from '@/components/features/ai/agentTurnShape';
import type { CanvasArtifact, CanvasArtifactGroup } from '@/components/features/ai/CanvasPanel';
import { deriveAutoFields } from '@/components/features/ai/toolAutoFields';
import {
  TOOLKITS, getAgentSignatureToolkits, type ToolkitDefinition, type ToolkitQuickStart,
} from '@/components/features/ai/agentToolsCatalog';
import { toolkitForWorkflow } from '@/components/features/ai/workflows/workflowRegistry';
import type { WorkflowRuntimeState } from '@/components/features/ai/workflows/types';
import { runFromWorkflow, runTabTitle } from '@/components/features/ai/runs/runDerivation';
import type { AgentRunState } from '@/components/features/ai/runs/runTypes';
import { seoCardTitle } from '@/components/features/ai/SEOGenericCard';
import { AGENTS } from '@/components/features/ai/hub/hubAgents';
import { confirmItems } from '@/components/features/ai/hub/hubShared';
import type { Message } from '@/components/features/ai/hub/hubTypes';
import { useHubActions } from '@/components/features/ai/hub/useHubActions';
import { useHubGeneration } from '@/components/features/ai/hub/useHubGeneration';
import { useSendMessage } from '@/components/features/ai/hub/useSendMessage';
import { useHubComposer } from '@/components/features/ai/hub/useHubComposer';
import { useHubConversations } from '@/components/features/ai/hub/useHubConversations';
import type { HubState } from '@/components/features/ai/hub/useHubState';

/** What the turns produced and which piece of it is open. */
export function useHubCanvas(h: HubState & ReturnType<typeof useHubActions> & ReturnType<typeof useHubGeneration> & ReturnType<typeof useSendMessage> & ReturnType<typeof useHubComposer> & ReturnType<typeof useHubConversations>) {
  const {
    userRole, toast, activeCanvasId, setActiveCanvasId, selectedAgent, messages, setMessages,
    hiddenArtifactIds, setHiddenArtifactIds, setToolkitFormState, setInput, isLoading,
    currentConversationId, conversations, activeToolkits, setJustEnabledToolkitId, workflows, runs,
    adoptedConversationIdRef, clearLiveWork, ensureAgentAndToolkit, fireDirectRun, handleQuickStart,
    bootWorkflowLocally, enabledModulesArray, yieldedRunsRef, queueSend,
  } = h;
  // Which messages carry a canvas-eligible artifact (the P2 pilot set).
  const getCanvasArtifact = useCallback((m: Message): CanvasArtifact | null => {
    if (m.role !== 'assistant') return null;
    // What the card says it HOLDS, before it is opened. Counts only — anything needing a
    // sentence belongs inside the artifact.
    const count = (n: number | undefined, one: string, many = `${one}s`) =>
      (typeof n === 'number' ? [`${n} ${n === 1 ? one : many}`] : undefined);
    if (m.demoData) return { id: m.id, kind: 'demo', title: 'Demo results', meta: count(Array.isArray(m.demoData.data) ? m.demoData.data.length : undefined, 'item') };
    if (m.heatPumpData) return { id: m.id, kind: 'calc', title: 'Heat-pump sizing' };
    if (m.heatingCostData) return { id: m.id, kind: 'calc', title: 'Heating Cost Comparison' };
    if (m.interiorCostData) return { id: m.id, kind: 'calc', title: 'Interior Design Cost' };
    if (m.tileQuantityData) return { id: m.id, kind: 'calc', title: 'Tile Quantity' };
    // The third calculator. `renderCanvasArtifact` has drawn a KitchenCostResultCard since the day
    // the canvas shipped, and nothing could ever reach it: the canvas only renders a message that
    // got a TAB here, and this branch was missing. Two registries, and the complete-looking one
    // was the decorative one.
    if (m.kitchenCostData) return { id: m.id, kind: 'calc', title: 'Kitchen cost' };
    if (m.tileInstallationData) return { id: m.id, kind: 'calc', title: 'Tile floor plan' };
    if (m.projectPlanData) return { id: m.id, kind: 'calc', title: m.projectPlanData.result?.title || 'Renovation estimate' };
    if (m.sheetPdfData) return { id: m.id, kind: 'sheet', title: m.sheetPdfData.title || 'Presentation sheet' };
    if (m.sheetCanvasData) return { id: m.id, kind: 'sheet', title: m.sheetCanvasData.title || 'Presentation sheet' };
    if (m.sceneData) return { id: m.id, kind: 'scene', title: m.sceneData.name || '3D room' };
    if (m.sceneListData) return { id: m.id, kind: 'scene', title: '3D rooms', meta: count(m.sceneListData.scenes.length, 'room') };
    if (m.quoteData) return { id: m.id, kind: 'quote', title: m.quoteData.quote_number ? `Quote ${m.quoteData.quote_number}` : (m.quoteData.name || 'Quote') };
    if (m.virtualStagingData) return { id: m.id, kind: 'staging', title: 'Virtual staging', preview: m.virtualStagingData.image_url };
    if (m.visualizerData) return { id: m.id, kind: 'render', title: `Surface preview · ${m.visualizerData.product_name}` };
    if (m.materialData?.products && m.materialData.products.length > 0) {
      const lead = m.materialData.products[0];
      const leadImage = lead?.images?.find((img: { isPrimary?: boolean }) => img.isPrimary) || lead?.images?.[0];
      return {
        id: m.id, kind: 'products', preview: leadImage?.url,
        title: m.materialData.title || `${m.materialData.products.length} products`,
        meta: count(m.materialData.products.length, 'product'),
      };
    }
    if (m.generation_job) return { id: m.id, kind: 'render', title: m.generation_job.room_type ? `Room · ${m.generation_job.room_type}` : 'Room generation' };
    if (m.materialsBoardData) return { id: m.id, kind: 'board', title: 'Materials board', preview: m.materialsBoardData.image_url };
    // Video WINS when a message carries both. `renderCanvasArtifact` draws a `<video>` for a
    // gemini message that also has `videoData` — the image was animated — so naming it
    // "Generated image" put a still-image chip on a clip. The deleted inline branch handled
    // that pairing explicitly; the derivation has to.
    if (m.geminiImageData && !m.videoData) return { id: m.id, kind: 'image', title: 'Generated image', preview: m.geminiImageData.image_url };
    if (m.videoData) return { id: m.id, kind: 'video', title: 'Generated video' };
    if (m.inspirationData) return { id: m.id, kind: 'inspiration', title: m.inspirationData.page_title || 'Inspiration board', preview: m.inspirationData.hero_image };
    if (m.techRadarData) return { id: m.id, kind: 'radar', title: 'Tech Radar' };
    if (m.agentResultData) {
      // `primaryListCount` is AgentResultCard's own answer to "which list is this result
      // about" — imported so the card and the table cannot disagree on the number.
      const rows = primaryListCount(m.agentResultData.data);
      return { id: m.id, kind: 'result', title: m.agentResultData.title || 'Result', meta: count(rows, 'row') };
    }
    if (m.jobFindingsData) return { id: m.id, kind: 'jobs', title: m.jobFindingsData.tracked_job_label ? `Jobs · ${m.jobFindingsData.tracked_job_label}` : 'Job findings', meta: count(m.jobFindingsData.listings?.length, 'match', 'matches') };
    if (m.sourcingOptionsData) return { id: m.id, kind: 'sourcing', title: 'Supply options' };
    if (m.purchaseOrderCreatedData) return { id: m.id, kind: 'order', title: 'Purchase orders created' };
    if (m.purchaseOrderSentData) return { id: m.id, kind: 'order', title: m.purchaseOrderSentData.order_number ? `PO ${m.purchaseOrderSentData.order_number}` : 'Purchase order sent' };
    if (m.mentionSummaryData) return { id: m.id, kind: 'mentions', title: 'Mention summary' };
    if (m.llmVisibilityData) return { id: m.id, kind: 'llm', title: 'LLM visibility' };
    if (m.mentionFeedData) return { id: m.id, kind: 'mentions', title: 'Mention feed' };
    if (m.seoResearchData) return { id: m.id, kind: 'seo', title: 'SEO research' };
    // A turn producing three SEO cards used to give the strip three tabs labelled "SEO".
    if (m.seoGenericData) {
      return { id: m.id, kind: 'seo', title: seoCardTitle(m.seoGenericData.type), meta: seoFacts(m.seoGenericData) };
    }
    if (m.articleData) return { id: m.id, kind: 'seo', title: 'SEO article' };
    if (m.catalogExtractionData) return { id: m.id, kind: 'catalog', title: 'Catalog candidates', meta: count(m.catalogExtractionData.candidates?.length, 'candidate') };
    if (m.catalogImageCandidatesData) return { id: m.id, kind: 'catalog', title: m.catalogImageCandidatesData.material_name ? `Images · ${m.catalogImageCandidatesData.material_name}` : 'Catalog images', meta: count(m.catalogImageCandidatesData.candidates?.length, 'image') };
    // A pending question is an artifact. Every branch above is a FINISHED result, which is why a
    // follow-up had nowhere to go but the chat stream (#370, Class D).
    if (m.inputRequestData) return { id: m.id, kind: 'clarify', title: m.inputRequestData.title || 'Needs your input', meta: count(m.inputRequestData.fields?.length, 'question') };
    // …and so is a pending APPROVAL. This one blocks the turn until it is answered, so leaving it
    // in the chat stream alone meant that on a phone — where `canvasPaneVisible` unmounts the chat
    // — the gate the user has to act on was the one thing they could not see.
    if (m.actionConfirmationData) {
      const d = m.actionConfirmationData;
      const items = confirmItems(d);
      const n = items.length;
      // Answered = no longer waiting on the user, so it stops looking like a question.
      if (d.status === 'approved' || d.status === 'declined') {
        const failed = items.filter((i) => i.outcome && !i.outcome.ok).length;
        const title = d.status === 'declined' ? 'Declined'
          : failed > 0 ? `${n - failed} of ${n} done, ${failed} failed`
            : `${d.autoApproved ? 'Auto-approved' : 'Approved'}: ${n > 1 ? `${n} actions` : (d.title || 'action')}`;
        return { id: m.id, kind: 'result', title };
      }
      return { id: m.id, kind: 'confirm', title: n > 1 ? `${n} actions to approve` : (d.title || 'Needs your approval') };
    }
    return null;
  }, []);

  /**
   * What the conversation shows. A closed artifact drops out of BOTH the canvas
   * tab strip and the chat stream — the chip in the stream is the same object as
   * the tab, so closing one and leaving the other is not "closed".
   */
  const visibleMessages = useMemo(
    () => messages.filter((m) => !m.hidden && !hiddenArtifactIds.includes(m.id)),
    [messages, hiddenArtifactIds],
  );

  /**
   * A turn reads as ONE reply. When the agent answered in prose, the result cards its tools
   * produced on the way are attached under that reply instead of standing as rows of their own.
   * A pending approval or question stays in place: it is waiting on the user.
   */
  const turnLayout = useMemo(
    () => layoutTurns(visibleMessages, (m) => getCanvasArtifact(m)?.title ?? null),
    [visibleMessages, getCanvasArtifact],
  );

  /**
   * The runs the canvas draws, oldest first.
   *
   * A workflow run is drawn from its own runtime — its steps are PLANNED, so the user sees
   * what is coming before it happens — and the tool run bound to it is suppressed, or one
   * turn would put two cards on screen: the pipeline, and the tools executing it. A run whose
   * workflow has since been dismissed is drawn normally rather than vanishing with it.
   */
  const displayRuns = useMemo<AgentRunState[]>(() => {
    const fromWorkflows = Object.values(workflows)
      .filter((wf) => wf.status !== 'aborted')
      .map((wf) => {
        const bound = Object.values(runs).find((r) => r.workflow_run_id === wf.run_id);
        return runFromWorkflow(wf, {
          userMessageId: bound?.user_message_id,
          toolkitId: bound?.toolkit_id ?? toolkitForWorkflow(wf.definition_id),
          startedAt: bound?.started_at,
        });
      });
    // Suppress a tool run only when the workflow it belongs to is actually ON SCREEN. Keyed
    // on "the workflow exists", an ABORTED one — filtered out just above — hid its own card
    // AND the tool run underneath it, so the turn had no page at all.
    const drawn = new Set(fromWorkflows.map((r) => r.run_id));
    const standalone = Object.values(runs)
      .filter((r) => !(r.workflow_run_id && drawn.has(r.workflow_run_id)));
    return [...fromWorkflows, ...standalone].sort((a, b) => a.started_at - b.started_at);
  }, [runs, workflows]);

  const runsByUserMessage = useMemo(() => {
    const map = new Map<string, AgentRunState>();
    for (const run of displayRuns) if (run.user_message_id) map.set(run.user_message_id, run);
    return map;
  }, [displayRuns]);

  /** The run the working panel is showing; its own line waits until the turn is over. */
  const liveRun = useMemo(() => {
    if (!isLoading) return undefined;
    const asked = visibleMessages.filter((m) => m.role === 'user').pop();
    const run = asked && runsByUserMessage.get(asked.id);
    return run?.status === 'running' ? run : undefined;
  }, [isLoading, visibleMessages, runsByUserMessage]);

  /** The canvas tab strip, one entry per TURN rather than per message. */
  const canvasGroups = useMemo(() => {
    const groups: CanvasArtifactGroup[] = [];
    let members: CanvasArtifact[] | null = null;
    for (const m of visibleMessages) {
      if (m.role === 'user') {
        members = null;
        // The turn's RUN opens its page: how the work happened, with whatever it produced
        // behind it. A turn that produced nothing still gets a page, which is the whole
        // point — 21 direct-run quick-starts finish with a cheerful "done" over an empty
        // canvas, and that is now a page saying what ran and what it returned.
        const run = runsByUserMessage.get(m.id);
        if (run) {
          const member: CanvasArtifact = { id: `run:${run.run_id}`, kind: 'run', title: runTabTitle(run) };
          members = [member];
          groups.push({ id: member.id, kind: member.kind, title: member.title, members });
        }
        continue;
      }
      const artifact = getCanvasArtifact(m);
      if (!artifact) continue;
      if (!members) {
        members = [];
        groups.push({ id: artifact.id, kind: artifact.kind, title: artifact.title, members });
      }
      members.push(artifact);
    }
    // A run with no user message of its own — a wizard booted from a quick-start, which
    // renders its first form before anything is sent — is still a page.
    for (const run of displayRuns) {
      if (run.user_message_id && runsByUserMessage.get(run.user_message_id) === run
          && visibleMessages.some((m) => m.id === run.user_message_id)) continue;
      const member: CanvasArtifact = { id: `run:${run.run_id}`, kind: 'run', title: runTabTitle(run) };
      groups.push({ id: member.id, kind: member.kind, title: member.title, members: [member] });
    }
    return groups.map((g) => {
      const lead = g.members[g.members.length - 1];
      return { ...g, id: lead.id, kind: lead.kind, title: lead.title };
    });
  }, [visibleMessages, getCanvasArtifact, runsByUserMessage, displayRuns]);

  /**
   * Every page the strip can show, flattened. Includes run pages — the tab-validity effect
   * below reads this list, so a run missing from it would be a tab you cannot land on.
   */
  const canvasArtifacts = useMemo(
    () => canvasGroups.flatMap((g) => g.members),
    [canvasGroups],
  );

  /**
   * What the conversation has actually PRODUCED — runs excluded.
   *
   * `canvasArtifacts` carries a `run:` member for every turn, because the modal has to be able
   * to land on one. Counting those as artifacts made a conversation of pure prose announce
   * "Artifacts 3" and offer a menu of "How it ran" entries — the exact state the header control
   * exists to stay out of. A run is reached from its line in the stream, not from this list.
   */
  const producedArtifacts = useMemo(
    () => canvasArtifacts.filter((a) => a.kind !== 'run'),
    [canvasArtifacts],
  );
  const producedGroups = useMemo(
    () => canvasGroups.filter((g) => g.members.some((m) => m.kind !== 'run')),
    [canvasGroups],
  );

  // Close an artifact from this conversation's view. The saved entry is untouched.
  const handleCloseArtifact = useCallback((id: string) => {
    setHiddenArtifactIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
    toast({
      title: 'Closed in chat',
      description: 'Still saved — it comes back when you reload this conversation.',
    });
  }, [toast]);

  /**
   * Delete the entry behind a canvas tab for good.
   *
   * The row is the thing being deleted, so it is deleted FIRST and the view follows —
   * dropping it locally on a failed delete would show the operator a conversation the
   * next reload contradicts.
   */
  const handleDeleteArtifact = useCallback(async (id: string) => {
    const message = messages.find((m) => m.id === id);
    if (!message) return;
    const confirmed = window.confirm('Delete this entry permanently? It will be removed from this conversation for good.');
    if (!confirmed) return;

    // No row: this artifact was never persisted (no conversation yet, or the save
    // failed), so dropping it from the thread IS the whole delete.
    if (message.dbId) {
      const result = await agentChatHistoryService.deleteMessage(message.dbId);
      if (result === 'error') {
        toast({
          title: 'Could not delete',
          description: 'The entry is still saved. Try again.',
          variant: 'destructive',
        });
        return;
      }
    }

    setMessages((prev) => prev.filter((m) => m.id !== id));
    setHiddenArtifactIds((prev) => prev.filter((x) => x !== id));
    toast({ title: 'Entry deleted' });
  }, [messages, toast]);

  // Reset the canvas when switching conversations.
  useEffect(() => {
    // The first send of a new chat ADOPTS the id it just created: same thread, and wiping here
    // would drop the run that send is feeding mid-stream.
    if (currentConversationId && adoptedConversationIdRef.current === currentConversationId) {
      adoptedConversationIdRef.current = null;
      return;
    }
    setActiveCanvasId(null);
    setHiddenArtifactIds([]);
    // Runs and workflows are live state for THIS thread's turns; a reloaded conversation
    // replays its messages, not its streams.
    clearLiveWork();
    yieldedRunsRef.current = new Set();
  }, [currentConversationId, clearLiveWork]);
  useEffect(() => {
    for (const run of displayRuns) {
      // WAIT FOR THE TURN TO FINISH. Opening on the first artifact a stream emits gets two
      // things wrong at once: "generate an SEO article" would open on the research card and,
      // being once-per-run, never advance to the article — and a Radix dialog makes what is
      // behind it inert, so a modal thrown up mid-turn hides every later message, silences the
      // composer, and covers an approve/decline gate for the rest of the run.
      if (run.status === 'running') continue;
      if (yieldedRunsRef.current.has(run.run_id)) continue;
      const group = canvasGroups.find((g) => g.members.some((m) => m.id === `run:${run.run_id}`));
      const produced = group?.members.filter((m) => m.kind !== 'run') ?? [];
      if (produced.length === 0) continue;
      yieldedRunsRef.current.add(run.run_id);
      // A record card the reply already summarises stays a chip: the modal would take the
      // composer's focus, so the user's next Enter lands on the dialog instead of sending.
      if (produced[produced.length - 1].kind === 'result') continue;
      setActiveCanvasId(produced[produced.length - 1].id);
    }
  }, [canvasGroups, displayRuns]);

  /**
   * Keep the open artifact valid — and CLOSE when it goes.
   *
   * Deliberately not "fall back to the newest": that is what the tab strip did, and a strip
   * always has something selected. A modal that re-points itself at an unrelated artifact when
   * you delete the one you were reading is a modal that opened itself.
   */
  useEffect(() => {
    setActiveCanvasId((prev) => (prev && canvasArtifacts.some((a) => a.id === prev) ? prev : null));
  }, [canvasArtifacts]);

  // Attach a temporary catalog source PDF straight from chat. Reuses the exact
  // same upload path as the admin builder (catalogsService.uploadSourcePdf →
  // catalog_source_pdfs row), then prefills an instruction so the agent attaches
  // it (attach_catalog_pdfs) and extracts — keeping the admin and agent flows
  // identical. The PDF is NOT digested into the product DB.

  const currentAgent = AGENTS.find((a) => a.id === selectedAgent);

  /** Which agent actually produced a message. */
  const agentForMessage = useCallback(
    (m: Message) => AGENTS.find((a) => a.id === m.agentId) ?? currentAgent,
    [currentAgent],
  );

  /** True when this message was answered by a specialist the orchestrator picked. */
  const wasRoutedMessage = useCallback((m: Message) => {
    if (m.role !== 'assistant') return false;
    if (typeof m.routed === 'boolean') return m.routed;
    // Older messages predate the `routed` flag: infer it from the ids.
    const a = AGENTS.find((x) => x.id === m.agentId);
    return !!a && a.name !== 'JARVIS' && a.id !== selectedAgent;
  }, [selectedAgent]);
  const currentConversationTitle = conversations.find((c) => c.id === currentConversationId)?.title;

  // Shared quick-start launcher for the toolkit onboarding starters — used from
  // both the canvas empty state and the (canvas-hidden) chat empty state so the
  // dispatch behaviour is identical wherever the starters are shown.
  const launchQuickStartFromOnboarding = (prompt: string, qs: ToolkitQuickStart, tk: ToolkitDefinition) => {
    // NOT cleared here. Clicking a starter that opens a FORM or a guided modal has launched
    // nothing yet — the user can still cancel it, and on `?capability=seo-research` that cancel
    // dropped the canvas from "SEO Research loaded" back to the generic all-toolkits card, whose
    // first group is Core: the user came in on Edith and Cancel handed them JARVIS. The focus is
    // released where the turn actually commits (handleSendMessage) or where a wizard boots below.
    ensureAgentAndToolkit(tk);
    if (deriveAutoFields(qs).length) {
      setToolkitFormState({ quickStart: qs, toolkit: tk });
      return;
    }
    if (qs.run && fireDirectRun(qs, tk)) return;
    if (qs.opensModal || qs.opensSheetWizard !== undefined) {
      handleQuickStart(qs, tk);
      return;
    }
    if (qs.workflow_id) {
      setJustEnabledToolkitId(null);
      bootWorkflowLocally(qs.workflow_id);
    } else {
      setInput(prompt);
      queueSend();
    }
  };

  /**
   * The starters the canvas empty state offers — the SELECTED agent's own clusters first,
   * then whatever is actually loaded.
   */
  const { can } = usePermissions();
  const starterToolkits = useMemo(() => {
    const active = activeToolkits
      .map((id) => TOOLKITS.find((t) => t.id === id))
      .filter((tk): tk is ToolkitDefinition => !!tk)
      // An always-on toolkit is BOUND on every agent; that does not make its starters
      // relevant on every agent. `starterAgents` narrows the offer where the maths is
      // domain-specific — see the field's comment on `calculators`, which is why Edith
      // opened with "Size a heat pump". Omitted = universal, so `core` and `web-research`
      // are untouched, and nothing here changes what any agent can DO.
      .filter((tk) => !tk.starterAgents || tk.starterAgents.includes(selectedAgent));
    const signature = getAgentSignatureToolkits(selectedAgent, userRole, enabledModulesArray, can)
      .filter((tk) => !activeToolkits.includes(tk.id));
    return [...signature, ...active].filter((tk) => (tk.quick_starts?.length || 0) > 0);
  }, [activeToolkits, selectedAgent, userRole, enabledModulesArray, can]);

  const activeCanvasMessage = activeCanvasId ? visibleMessages.find((m) => m.id === activeCanvasId) : undefined;
  // A run page is addressed `run:<run_id>` — the only canvas id that is not a message id.
  const activeRun = activeCanvasId?.startsWith('run:')
    ? displayRuns.find((r) => `run:${r.run_id}` === activeCanvasId)
    : undefined;
  // Whatever the run's own turn produced, so the card can hand the reader its results.
  const activeRunResults = activeRun
    ? (canvasGroups
        .find((g) => g.members.some((m) => m.id === `run:${activeRun.run_id}`))
        ?.members.filter((m) => m.kind !== 'run') ?? [])
    : [];
  const activeRunWorkflow = activeRun?.workflow_run_id ? workflows[activeRun.workflow_run_id] : undefined;
  /**
   * Re-ask exactly what was asked. Offered only when we still hold the sentence — a run whose
   * user message has been closed has nothing to re-send, and a button that guesses at it would
   * send something the user never wrote.
   */
  const activeRunRetryText = activeRun?.user_message_id
    ? visibleMessages.find((m) => m.id === activeRun.user_message_id)?.content?.replace(/^▶\s*/, '')
    : undefined;
  /**
   * The turn the open artifact belongs to — the modal draws its sub-tabs from this, so the
   * steps behind a result stay reachable without a conversation-wide tab strip.
   */
  const activeCanvasGroup = activeCanvasId
    ? canvasGroups.find((g) => g.members.some((m) => m.id === activeCanvasId)) ?? null
    : null;
  const isLiveWorkflow = (wf: WorkflowRuntimeState) =>
    wf.status === 'planning' || wf.status === 'running' || !!wf.awaiting_input_step_id;
  const visibleMessageIds = new Set(visibleMessages.map((m) => m.id));
  const turnBoundRunIds = new Set(
    displayRuns.filter((r) => r.user_message_id && visibleMessageIds.has(r.user_message_id)).map((r) => r.run_id),
  );
  const orphanWorkflows = Object.values(workflows)
    .filter((wf) => isLiveWorkflow(wf) && !turnBoundRunIds.has(wf.run_id))
    .filter((wf) => activeCanvasId !== `run:${wf.run_id}`);

  return {
    getCanvasArtifact, visibleMessages, turnLayout, displayRuns, runsByUserMessage, liveRun,
    producedArtifacts, producedGroups, handleCloseArtifact, handleDeleteArtifact, currentAgent,
    agentForMessage, wasRoutedMessage, currentConversationTitle, launchQuickStartFromOnboarding,
    starterToolkits, activeCanvasMessage, activeRun, activeRunResults, activeRunWorkflow,
    activeRunRetryText, activeCanvasGroup, isLiveWorkflow, turnBoundRunIds, orphanWorkflows,
  };
}
