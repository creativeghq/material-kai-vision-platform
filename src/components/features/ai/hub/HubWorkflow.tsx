import { WorkflowTracker } from '@/components/features/ai/workflows/WorkflowTracker';
import { WorkflowInlineForm } from '@/components/features/ai/workflows/WorkflowInlineForm';
import type { WorkflowRuntimeState } from '@/components/features/ai/workflows/types';
import type { Hub } from '@/components/features/ai/hub/useAgentHub';

// Suppressed for a run the modal is holding: the same plan twice on one screen.
export const renderWorkflowTracker = (h: Hub, wf: WorkflowRuntimeState) => {
  const {
    setInput, setWorkflows, pendingWorkflowRunIdRef, handleWorkflowStepAction, queueSend,
  } = h;
  const awaitingId = wf.awaiting_input_step_id;
  const showForm = awaitingId && wf.awaiting_input_schema && wf.awaiting_input_schema.length > 0;
  return (
    <WorkflowTracker
      key={wf.run_id}
      runtime={wf}
      onToggleCollapse={() => setWorkflows((prev) => ({
        ...prev,
        [wf.run_id]: { ...prev[wf.run_id], collapsed: !prev[wf.run_id].collapsed },
      }))}
      onStepAction={(stepId, action) => handleWorkflowStepAction(wf.run_id, stepId, action)}
      bottomSlot={showForm && (
        <WorkflowInlineForm
          prompt={wf.awaiting_input_prompt || `Step "${awaitingId}" needs input.`}
          schema={wf.awaiting_input_schema!}
          initialValues={wf.steps[awaitingId!]?.input}
          onSubmit={async (values) => {
            // Structured continuation so the agent prompt addendum parses it deterministically.
            const continuation = `[workflow:${wf.definition_id}/${awaitingId}] continue with input: ${JSON.stringify(values)}`;
            setWorkflows((prev) => ({
              ...prev,
              [wf.run_id]: {
                ...prev[wf.run_id],
                awaiting_input_step_id: null,
                awaiting_input_schema: undefined,
                awaiting_input_prompt: undefined,
                steps: { ...prev[wf.run_id].steps, [awaitingId!]: { ...(prev[wf.run_id].steps[awaitingId!] || { step_id: awaitingId!, status: 'pending' }), input: values, status: 'running' } },
              },
            }));
            // Same binding the wizard sets: this send is a step of THIS workflow.
            pendingWorkflowRunIdRef.current = wf.run_id;
            setInput(continuation);
            queueSend();
          }}
          onCancel={() => setWorkflows((prev) => ({
            ...prev,
            [wf.run_id]: {
              ...prev[wf.run_id],
              awaiting_input_step_id: null,
              awaiting_input_schema: undefined,
              awaiting_input_prompt: undefined,
            },
          }))}
          submitLabel={`Continue → ${wf.steps[awaitingId!]?.status === 'awaiting_input' ? 'Run step' : 'Save'}`}
        />
      )}
    />
  );
};
