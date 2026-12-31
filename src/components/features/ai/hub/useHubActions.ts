import { useCallback, useEffect } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { getActiveWorkspaceId } from '@/utils/activeWorkspace';
import { agentChatHistoryService } from '@/services/agents/agentChatHistoryService';
import { deriveAutoFields } from '@/components/features/ai/toolAutoFields';
import type { ActionConfirmationItem } from '@/components/features/ai/ActionConfirmationCard';
import {
  TOOLKITS, ALWAYS_ON_TOOLKIT_IDS, getToolkitOwnerAgents, resolveToolkitAgent, buildToolInput,
  renderPromptTemplate, type ToolkitDefinition, type ToolkitQuickStart,
} from '@/components/features/ai/agentToolsCatalog';
import {
  getWorkflow as getWorkflowDefinition, toolkitForWorkflow,
} from '@/components/features/ai/workflows/workflowRegistry';
import { humanEdgeRefusal } from '@/utils/edgeError';
import type { ConfirmData } from '@/components/features/ai/hub/hubTypes';
import { confirmItems, RESUME_BUBBLE } from '@/components/features/ai/hub/hubShared';
import type { HubState } from '@/components/features/ai/hub/useHubState';

/** Quick-starts, approvals and guided wizards: everything a card or a button in the chat can start. */
export function useHubActions(h: HubState) {
  const {
    setActiveCanvasId, selectedAgent, setSelectedAgent, selectedModel, messages, setMessages,
    messagesRef, setToolkitFormState, pendingDirectRunRef, pendingResumeContextRef, pendingHiddenSendRef,
    pendingToolkitsRef, setInput, attachedImages, setShowGeminiEditModal, setGeminiEditRoomType,
    setGeminiEditStyle, setSheetWizardOpen, setSheetWizardType, currentConversationId, workspaceId,
    setShowNewDesignModal, activeToolkits, setActiveToolkits, setJustEnabledToolkitId, workflows,
    setWorkflows, pendingWorkflowRunIdRef, conversationIdRef, setVirtualStagingImageUrl,
    queueSend,
  } = h;
  /**
   * Universal pre-launch check used by EVERY quick-start click (whether it
   * boots a wizard or fires a prompt). Guarantees the agent has the tools by:
   *   1. Auto-switching the active agent to one that owns the toolkit's tools
   *      (computed dynamically from agentToolsCatalog).
   *   2. Auto-enabling the toolkit in activeToolkits so the agent-chat backend
   *      binds the tools on the next message.
   */
  const ensureAgentAndToolkit = useCallback((toolkit: ToolkitDefinition) => {
    // resolveToolkitAgent keeps the agent the user picked when it owns the toolkit,
    // and prefers the SPECIALIST over the generalist otherwise. Reading `owners[0]`
    // here instead always selected kai, because kai owns every toolkit.
    const target = resolveToolkitAgent(toolkit, selectedAgent);
    if (target !== selectedAgent) {
      setSelectedAgent(target);
    }
    // Force-include this toolkit in the next send regardless of whether the
    // activeToolkits state update below has committed by send time.
    if (!toolkit.alwaysOn && !pendingToolkitsRef.current.includes(toolkit.id)) {
      pendingToolkitsRef.current.push(toolkit.id);
    }
    if (!toolkit.alwaysOn && !activeToolkits.includes(toolkit.id)) {
      // setActiveToolkits inline (avoids the not-yet-declared dep on updateActiveToolkits)
      const merged = new Set<string>([...activeToolkits, toolkit.id, ...ALWAYS_ON_TOOLKIT_IDS]);
      const arr = [...merged];
      setActiveToolkits(arr);
      if (currentConversationId) {
        agentChatHistoryService.updateConversationToolkits(currentConversationId, arr).catch(() => {});
      }
    }
  }, [selectedAgent, activeToolkits, currentConversationId]);

  // Fire a deterministic tool run for a quick-start that carries a `run`
  // descriptor. Used by the formless run quick-starts (e.g. "List my projects")
  // where there's nothing to collect — stash the payload + trigger the same
  // send pipeline in mode:'direct_tool'. Returns true if a run was fired.
  // (Form-bearing run quick-starts go through ToolkitFormModal → onRunTool.)
  const fireDirectRun = useCallback((qs: ToolkitQuickStart, tk: ToolkitDefinition): boolean => {
    if (!qs.run) return false;
    pendingDirectRunRef.current = {
      toolName: qs.run.tool,
      toolInput: buildToolInput(qs.run, {}),
      // Formless run → no collected values, so any `{{placeholder}}` in the prompt
      // is dropped rather than printed raw ("List my {{context}} contracts and
      // their status." → "List my contracts and their status.").
      say: renderPromptTemplate(qs.prompt, {}) || qs.label,
      done: qs.done ?? '',
      toolkitId: tk.id,
      quickStartLabel: qs.label,
    };
    queueSend();
    return true;
  }, []);

  // The best room photo currently in play: a composer attachment first, else the
  // most recent generated/attached image in the conversation. Used to pre-fill the
  // capture form when an interior flow is launched from a composer chip.
  const latestAvailableImage = useCallback((): string | null => {
    if (attachedImages[0]) return attachedImages[0];
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.geminiImageData?.image_url) return m.geminiImageData.image_url;
      if (m.virtualStagingData?.image_url) return m.virtualStagingData.image_url;
      if (m.images?.[0]) return m.images[0];
    }
    return null;
  }, [attachedImages, messages]);

  /** Run ONE approved action with confirm:true. No model turn and no chat messages; the card records the outcome. */
  const runApprovedAction = useCallback(async (item: ActionConfirmationItem, auto = false): Promise<{ ok: boolean; error?: string; result?: unknown }> => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) return { ok: false, error: 'Not signed in.' };
      const supabaseUrl = (supabase as any).supabaseUrl || process.env.SUPABASE_URL;
      const res = await fetch(`${supabaseUrl}/functions/v1/agent-chat`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: [],
          agentId: item.agentId ?? selectedAgent,
          model: selectedModel,
          conversation_id: conversationIdRef.current,
          workspace_id: getActiveWorkspaceId(session.user?.id) ?? workspaceId,
          selected_toolkits: Array.from(new Set([...(activeToolkits || []), ...(item.toolkitId ? [item.toolkitId] : [])])),
          mode: 'direct_tool',
          direct_tool: { name: item.tool, input: { ...item.input, confirm: true }, ...(auto ? { auto_approved: true } : {}) },
          recover_reply: false,
        }),
      });
      if (!res.ok || !res.body) return { ok: false, error: humanEdgeRefusal(await res.text()) ?? `Request failed (${res.status}).` };
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let final: any = null;
      let streamError: string | null = null;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          if (!line.trim()) continue;
          try {
            const chunk = JSON.parse(line);
            if (chunk.type === 'final_result') final = chunk;
            else if (chunk.type === 'error') streamError = chunk.message || chunk.error || 'The action failed.';
          } catch { /* partial line */ }
        }
      }
      const result = Array.isArray(final?.tool_results) ? final.tool_results[0]?.result : undefined;
      if (!final || final.error || streamError || result === undefined) {
        return { ok: false, error: streamError || final?.errorMessage || final?.text || 'The action did not report a result.' };
      }
      if (result && typeof result === 'object' && (result as { success?: boolean }).success === false) {
        return { ok: false, error: (result as { error?: string }).error || 'The action failed.', result };
      }
      // The approved run staged ANOTHER approval instead of acting: nothing happened, so it is not "Done".
      if (result && typeof result === 'object' && (result as { awaiting_confirmation?: boolean }).awaiting_confirmation === true) {
        return { ok: false, error: 'The action asked for approval again and did not run.', result };
      }
      return { ok: true, result };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : 'The action failed.' };
    }
  }, [selectedAgent, selectedModel, workspaceId, activeToolkits]);

  const persistConfirmCard = useCallback((messageId: string, data: ConfirmData) => {
    const m = messagesRef.current.find((x) => x.id === messageId);
    if (!m?.dbId) return;
    void agentChatHistoryService.updateMessageMetadata(m.dbId, {
      agentId: m.agentId, model: m.model, actionConfirmationData: data,
    });
  }, []);

  /**
   * Human-in-the-loop confirmation. Approve runs EVERY action on the card, in order, then hands
   * the results back to the model in ONE hidden turn, so a batch costs one model call, not one per action.
   */
  const handleActionApprove = useCallback(async (messageId: string, data: ConfirmData, auto = false) => {
    const items = confirmItems(data).map((i) => ({ ...i, outcome: undefined }));
    let current: ConfirmData = { ...data, items, status: 'running', autoApproved: auto };
    const write = (next: ConfirmData) => {
      current = next;
      setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, actionConfirmationData: next } : m)));
    };
    write(current);
    const results: string[] = [];
    for (let i = 0; i < items.length; i++) {
      const r = await runApprovedAction(items[i], auto);
      const raw = typeof r.result === 'string' ? r.result : JSON.stringify(r.result ?? null);
      results.push(`${i + 1}. ${items[i].title} (${items[i].tool}): ${r.ok ? 'done' : `FAILED: ${r.error}`}. Result: ${raw.length > 1500 ? `${raw.slice(0, 1500)}… (cut)` : raw}`);
      const nextItems = current.items!.map((it, j) => (j === i ? { ...it, outcome: { ok: r.ok, ...(r.error ? { error: r.error } : {}) } } : it));
      write({ ...current, items: nextItems });
    }
    write({ ...current, status: 'approved' });
    persistConfirmCard(messageId, current);
    // A decided card closes so the composer has focus again; the chip keeps the outcome.
    setActiveCanvasId((open) => (open === messageId ? null : open));

    pendingResumeContextRef.current = `[I approved ${items.length === 1 ? 'the action' : `all ${items.length} actions`} you proposed and they ran:\n`
      + `${results.join('\n')}\n`
      + 'Do not propose or re-check these again. If anything is left of my original request, do it now. '
      + 'Otherwise confirm what was done in one or two sentences, naming any that failed.]';
    pendingHiddenSendRef.current = true;
    setInput(RESUME_BUBBLE);
    queueSend();
  }, [runApprovedAction, persistConfirmCard]);

  /**
   * The user answered the agent's structured question. The answers go back as an ordinary user
   * message — the agent reads "Segment: contract/hospitality" the same way it would read the user
   * typing it, so no resume protocol is needed and a reloaded conversation still makes sense.
   */
  const handleClarifySubmit = useCallback((messageId: string, sentence: string, answers: Record<string, string>) => {
    setMessages(prev => prev.map(m =>
      m.id === messageId && m.inputRequestData
        ? { ...m, inputRequestData: { ...m.inputRequestData, status: 'answered' as const, answers } }
        : m));
    setInput(sentence);
    queueSend();
  }, []);

  /**
   * "Decide for me". Hands the turn back with explicit permission to proceed on defaults, which is
   * what makes the card an offer rather than a gate.
   */
  const handleClarifyDismiss = useCallback((messageId: string, sentence: string) => {
    setMessages(prev => prev.map(m =>
      m.id === messageId && m.inputRequestData
        ? { ...m, inputRequestData: { ...m.inputRequestData, status: 'dismissed' as const } }
        : m));
    setInput(sentence);
    queueSend();
  }, []);

  /**
   * A result card asking the agent for the next step — "Add contact" under a contacts list.
   *
   * Goes back through the AGENT rather than to a create page, so the flow that owns the rules
   * runs: CRM parties get their duplicate search, and the agent replies with a request_input
   * form on the canvas instead of an empty page.
   */
  const handleCardAsk = useCallback((prompt: string) => {
    setInput(prompt);
    queueSend();
  }, []);

  const handleActionDecline = useCallback((messageId: string) => {
    const m = messagesRef.current.find((x) => x.id === messageId);
    if (!m?.actionConfirmationData) return;
    const next: ConfirmData = { ...m.actionConfirmationData, status: 'declined' };
    setMessages(prev => prev.map(x => (x.id === messageId ? { ...x, actionConfirmationData: next } : x)));
    persistConfirmCard(messageId, next);
    setActiveCanvasId((open) => (open === messageId ? null : open));
  }, [persistConfirmCard]);

  /**
   * Single dispatcher for a toolkit quick-start. This is THE launch path now
   * that the separate ✨ prompts surface is gone — the toolkit picker calls it.
   * Order of resolution:
   *   1. switch agent if the quick-start belongs to a different one
   *   2. `form`         → open ToolkitFormModal to collect fields, then auto-send
   *   3.
   */
  const handleQuickStart = useCallback((
    qs: ToolkitQuickStart, tk: ToolkitDefinition, agentId?: string, seed?: Record<string, string>,
  ) => {
    // `getToolkitOwnerAgents(tk)[0]` is ALWAYS the generalist (kai owns every toolkit),
    // so this used to move every quick-start click off the specialist the user had
    // selected — Vision → kai on "Design a room", losing the interior prompt, the Opus
    // pin and forceToolCall with it. resolveToolkitAgent keeps a valid current pick.
    const target = agentId || resolveToolkitAgent(tk, selectedAgent);
    if (target && target !== selectedAgent) setSelectedAgent(target);

    // Guarantee the toolkit is bound on the seeded send (switch agent + queue
    // the toolkit into the next request) — closes the "tools not loaded" race.
    ensureAgentAndToolkit(tk);

    if (deriveAutoFields(qs).length) {
      // Pre-fill the image field with a photo already in play (composer
      // attachment or the latest generated image) so launching from a chip
      // doesn't re-ask for the photo the user already provided.
      let prefill: Record<string, string> | undefined = seed;
      // The LAST image key is the photo being worked on; an earlier one is a reference
      // (a material swatch), which a photo already in play must never be mistaken for.
      const imageKeys = qs.generation?.imageKeys ?? [];
      const imgKey = imageKeys[imageKeys.length - 1];
      if (imgKey) {
        const img = latestAvailableImage();
        if (img) prefill = { ...prefill, [imgKey]: img };
      }
      setToolkitFormState({ quickStart: qs, toolkit: tk, prefill });
      return;
    }
    if (qs.run && fireDirectRun(qs, tk)) return;

    // Presentation-sheet quick-starts open the guided wizard (the moodboard is
    // picked inside it). '' = open at the type picker; a slug pre-selects the type.
    if (qs.opensSheetWizard !== undefined) {
      setSheetWizardType(qs.opensSheetWizard || undefined);
      setSheetWizardOpen(true);
      return;
    }

    if (qs.opensModal === 'new-design') {
      setShowNewDesignModal(true);
      return;
    }
    if (qs.opensModal === 'gemini-edit') {
      // Apply-material / redesign work on a ROOM photo. Open the guided edit
      // canvas in-place when an image is available (attached or just generated);
      // otherwise fall through to the prompt, which asks the user to attach one.
      const hasImage = attachedImages.length > 0
        || messages.some((m) => m.geminiImageData?.image_url || m.virtualStagingData?.image_url || m.images?.[0]);
      if (hasImage) {
        setGeminiEditRoomType(null);
        setGeminiEditStyle(null);
        setShowGeminiEditModal(true);
        return;
      }
      // else fall through to the seeded prompt
    }
    if (qs.opensModal === 'virtual-staging') {
      // Staging needs an image — resolve the latest one; fall back to the
      // prompt (which asks the user to attach a photo) when none is present.
      let imageUrl: string | null = attachedImages[0] || null;
      if (!imageUrl) {
        for (let i = messages.length - 1; i >= 0; i--) {
          const m = messages[i];
          if (m.geminiImageData?.image_url) { imageUrl = m.geminiImageData.image_url; break; }
          if (m.virtualStagingData?.image_url) { imageUrl = m.virtualStagingData.image_url; break; }
          if (m.images?.[0]) { imageUrl = m.images[0]; break; }
        }
      }
      if (imageUrl) { setVirtualStagingImageUrl(imageUrl); return; }
      // else fall through to the prompt
    }

    // Fallback (also covers 'gemini-edit' + image-required prompts): seed +
    // auto-send. The interior agent applies pinned materials / edits the
    // attached photo via the verified generate-interior-gemini image-edit path.
    setInput(qs.prompt);
    queueSend();
  }, [selectedAgent, fireDirectRun, attachedImages, messages, ensureAgentAndToolkit, latestAvailableImage]);

  // Launch an Interior Design quick-start by label from the composer chip row, so
  // those chips run the SAME guided capture-then-send flow as the toolkit picker
  // (photo-first → inputs → generate) instead of setting a mode + canned prompt.
  const launchInteriorQuickStart = useCallback((label: string) => {
    const tk = TOOLKITS.find((t) => t.id === 'generation');
    const qs = tk?.quick_starts?.find((q) => q.label.toLowerCase() === label.toLowerCase());
    if (tk && qs) handleQuickStart(qs, tk);
  }, [handleQuickStart]);

  // Toolkit setter — writes to local state, persists to localStorage (browser
  // default for new chats), and saves to the current conversation's row when
  // one is loaded. Detects "just enabled" toolkits to surface the onboarding
  // card. Declared here so bootWorkflowLocally can reference it.
  const updateActiveToolkits = useCallback((next: string[]) => {
    const merged = new Set<string>([...next, ...ALWAYS_ON_TOOLKIT_IDS]);
    const arr = [...merged];
    setActiveToolkits((prev) => {
      const added = arr.find((id) => !prev.includes(id) && !ALWAYS_ON_TOOLKIT_IDS.includes(id));
      if (added) setJustEnabledToolkitId(added);
      return arr;
    });
    if (currentConversationId) {
      agentChatHistoryService.updateConversationToolkits(currentConversationId, arr).catch((err) => {
        console.warn('[AgentHub] Failed to persist toolkits to conversation:', err);
      });
    }
  }, [currentConversationId]);
  conversationIdRef.current = currentConversationId;

  useEffect(() => {
    setActiveToolkits((prev) => {
      const filtered = prev.filter((id) => {
        const tk = TOOLKITS.find((t) => t.id === id);
        if (!tk) return false;
        if (tk.alwaysOn) return true;
        // JARVIS (orchestrator) auto-routes to whichever specialist owns a
        // tool, so it can carry EVERY toolkit — don't prune on agent switch.
        if (selectedAgent === 'orchestrator') return true;
        return getToolkitOwnerAgents(tk).includes(selectedAgent);
      });
      if (filtered.length === prev.length) return prev;
      const convId = conversationIdRef.current;
      if (convId) {
        agentChatHistoryService.updateConversationToolkits(convId, filtered).catch(() => {});
      }
      return filtered;
    });
  }, [selectedAgent]);

  /**
   * Boot a workflow LOCALLY without round-tripping through the agent. Used by
   * the toolkit quick-starts that carry a `workflow_id` — the user clicks
   * "Build my first catalog" and the wizard renders immediately with the
   * first step's form, no agent latency. Subsequent step advances DO call
   * the agent (the agent runs the step's tool + emits step_progress chunks),
   * but the user sees the wizard the moment they click.
   */
  const bootWorkflowLocally = useCallback((workflowId: string): string | null => {
    const def = getWorkflowDefinition(workflowId);
    if (!def) return null;

    // 1. Switch agent if needed
    const targetAgent = def.agent_id || 'kai';
    if (targetAgent !== selectedAgent) {
      setSelectedAgent(targetAgent);
    }

    // 2. Auto-enable the toolkit that owns this workflow's tools. We map
    // workflow → toolkit by definition_id (catalog-* → catalogs, seo-* →
    // seo-article, b2b-* → b2b, etc.) so the user doesn't get a "tools not
    // available" reply when the agent runs the first step.
    const requiredToolkit = toolkitForWorkflow(workflowId);
    if (requiredToolkit && !activeToolkits.includes(requiredToolkit)) {
      updateActiveToolkits([...activeToolkits, requiredToolkit]);
    }

    const runId = crypto.randomUUID();
    const stepOrder = def.steps.map((s) => s.id);
    const stepsRt: Record<string, any> = {};
    for (const id of stepOrder) stepsRt[id] = { step_id: id, status: 'pending' };
    // Preempt the first step into awaiting_input so the wizard renders its
    // form immediately. The agent will catch up when the user clicks Next.
    const firstStep = def.steps[0];
    if (firstStep && firstStep.input_schema && firstStep.input_schema.length > 0) {
      stepsRt[firstStep.id] = {
        step_id: firstStep.id,
        status: 'awaiting_input',
      };
    }
    setWorkflows((prev) => ({
      ...prev,
      [runId]: {
        definition_id: workflowId,
        run_id: runId,
        title: def.name,
        subtitle: undefined,
        steps: stepsRt,
        step_order: stepOrder,
        status: 'planning',
        metadata: { booted_locally: true },
        collapsed: false,
        awaiting_input_step_id: firstStep?.input_schema?.length ? firstStep.id : null,
        awaiting_input_schema: firstStep?.input_schema,
        awaiting_input_prompt: firstStep ? `Step 1 of ${def.steps.length} — ${firstStep.title}` : undefined,
      },
    }));
    return runId;
  }, [selectedAgent, activeToolkits, updateActiveToolkits]);

  /**
   * Advance a wizard step. Composes a structured continuation message the
   * agent picks up (parsed deterministically by the prompt addendum) OR
   * a free-form custom prompt when the user opted into the override. Sets
   * the step to `running` locally; the real progress comes from the agent
   * via `workflow_step_progress` chunks.
   */
  const handleWizardAdvance = useCallback((args: {
    runId: string;
    stepId: string;
    formValues?: Record<string, any>;
    customPrompt?: string;
  }) => {
    setWorkflows((prev) => {
      const wf = prev[args.runId];
      if (!wf) return prev;
      return {
        ...prev,
        [args.runId]: {
          ...wf,
          awaiting_input_step_id: null,
          awaiting_input_schema: undefined,
          awaiting_input_prompt: undefined,
          status: 'running',
          steps: {
            ...wf.steps,
            [args.stepId]: {
              ...(wf.steps[args.stepId] || { step_id: args.stepId, status: 'pending' }),
              input: args.formValues,
              status: 'running',
            },
          },
        },
      };
    });

    // Compose the message the agent will see. Two shapes:
    //   • Structured continuation — parsed via the prompt addendum to resume
    //     the step with form values, no LLM ambiguity.
    //   • Free-form prose — when the user used the "in your own words" override,
    //     the agent reads it normally and runs the step using its own judgment.
    const wf = workflows[args.runId];
    // The send this triggers is a step of THIS workflow, not a run of its own. Without the
    // binding the canvas would draw two cards for one turn: the pipeline and the tools that
    // execute it.
    pendingWorkflowRunIdRef.current = args.runId;
    const prefix = `[workflow:${wf?.definition_id || 'unknown'}/${args.stepId}:${args.runId}] `;
    const message = args.customPrompt
      ? `${prefix}continue with: ${args.customPrompt}`
      : `${prefix}continue with input: ${JSON.stringify(args.formValues || {})}`;
    setInput(message);
    queueSend();
  }, [workflows]);

  const handleWizardSkip = useCallback((runId: string, stepId: string) => {
    setWorkflows((prev) => {
      const wf = prev[runId];
      if (!wf) return prev;
      // Mark current step skipped, advance awaiting_input to the next step
      // that needs input (if any), so the wizard renders the next form.
      const nextSteps = { ...wf.steps };
      nextSteps[stepId] = {
        ...(nextSteps[stepId] || { step_id: stepId, status: 'pending' }),
        status: 'skipped',
      };
      const def = getWorkflowDefinition(wf.definition_id);
      const currentIdx = wf.step_order.indexOf(stepId);
      let nextAwaiting: string | null = null;
      let nextSchema: any | undefined = undefined;
      if (def && currentIdx >= 0 && currentIdx + 1 < wf.step_order.length) {
        for (let i = currentIdx + 1; i < wf.step_order.length; i++) {
          const candidateId = wf.step_order[i];
          const candidateDef = def.steps.find((s) => s.id === candidateId);
          if (candidateDef?.input_schema?.length) {
            nextAwaiting = candidateId;
            nextSchema = candidateDef.input_schema;
            nextSteps[candidateId] = {
              ...(nextSteps[candidateId] || { step_id: candidateId, status: 'pending' }),
              status: 'awaiting_input',
            };
            break;
          }
        }
      }
      return {
        ...prev,
        [runId]: {
          ...wf,
          steps: nextSteps,
          awaiting_input_step_id: nextAwaiting,
          awaiting_input_schema: nextSchema,
          awaiting_input_prompt: nextAwaiting ? 'Continuing after skip' : undefined,
        },
      };
    });
  }, []);

  /**
   * Re-run / edit-input / skip on a planned step. Lived inline in the chat tracker; the canvas
   * run card offers the same three, so it is one handler rather than a second copy that can
   * come to disagree about what "re-run" does.
   */
  const handleWorkflowStepAction = useCallback((
    runId: string,
    stepId: string,
    action: 'edit_input' | 'rerun' | 'skip',
  ) => {
    if (action === 'skip') {
      setWorkflows((prev) => {
        const wf = prev[runId];
        if (!wf) return prev;
        return {
          ...prev,
          [runId]: {
            ...wf,
            steps: {
              ...wf.steps,
              [stepId]: { ...(wf.steps[stepId] || { step_id: stepId, status: 'pending' }), status: 'skipped' },
            },
            awaiting_input_step_id: wf.awaiting_input_step_id === stepId ? null : wf.awaiting_input_step_id,
          },
        };
      });
      return;
    }
    setWorkflows((prev) => {
      const wf = prev[runId];
      if (!wf) return prev;
      const stepDef = getWorkflowDefinition(wf.definition_id)?.steps.find((st) => st.id === stepId);
      if (!stepDef?.input_schema) return prev;
      return {
        ...prev,
        [runId]: {
          ...wf,
          awaiting_input_step_id: stepId,
          awaiting_input_schema: stepDef.input_schema,
          awaiting_input_prompt: `Edit input for "${stepDef.title}".`,
        },
      };
    });
  }, []);

  const handleWizardDismiss = useCallback((runId: string) => {
    setWorkflows((prev) => {
      const next = { ...prev };
      delete next[runId];
      return next;
    });
  }, []);

  return {
    ensureAgentAndToolkit, fireDirectRun, handleActionApprove, handleClarifySubmit, handleClarifyDismiss,
    handleCardAsk, handleActionDecline, handleQuickStart, launchInteriorQuickStart, updateActiveToolkits,
    bootWorkflowLocally, handleWizardAdvance, handleWizardSkip, handleWorkflowStepAction,
    handleWizardDismiss,
  };
}
