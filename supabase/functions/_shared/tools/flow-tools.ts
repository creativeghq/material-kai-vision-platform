// Flows toolkit. Lets a workspace owner create/list/toggle/remove SIMPLE automations
// through chat (mirrors manage_job_sites), writing real workspace-scoped rows to the flows
// table via the SECURITY DEFINER RPCs create_simple_flow / delete_simple_flow /
// toggle_simple_flow. The tenant-safe trigger/action vocabulary is enforced SERVER-SIDE in
// those RPCs — the UI/tool restriction is not the security line.

// deno-lint-ignore-file no-explicit-any

// `tool` is typed non-generically ON PURPOSE. Inferring it pulls @langchain/core's generic
// graph into every module that defines a tool, and that instantiation — not file size — is what
// makes agent-chat exceed 12 GB and drop out of the edge typecheck gate entirely (inbox-api is a
// comparable 2.8k lines and checks fine). Erasing it here costs the `tool()` config shape, which
// `npm run tools:manifest` + tests/unit/toolkitCoverage.test.ts already enforce from the AST, and
// buys a compiler over the tool bodies, which nothing had before.
const { tool } = await import('npm:@langchain/core@1.2.9/tools') as {
  tool: <S extends { _output: unknown }>(
    fn: (input: S['_output']) => unknown,
    cfg: { name: string; description: string; schema: S; [k: string]: unknown },
  // Return stays `any`: consumers pass these to bindTools()/registerTools(), and narrowing it
  // to `unknown` would break them. The INPUT is what we want typed, and S gives us that.
  ) => any;
};
const { z } = await import('npm:zod@3.25.76');

const MODULE_SLUG = 'flows-toolkit';

// The tenant-safe vocabulary is NOT declared here. It is one source —
// src/services/flows/tenantVocabulary.ts — byte-mirrored across the Vite/Deno boundary by
// `npm run vocab:mirror` (part of gen:all). It used to be four hand-written lists agreeing only
// by memory, and the palette copy had already drifted wider than the SQL enforcer.
import { TENANT_TRIGGERS, TENANT_ACTIONS } from './tenantVocabulary.generated.ts';

import { serviceClient as svcClient } from '../supabase-client.ts';
import { callerDbClient } from '../caller-client.ts';
import { stageApproval } from './approval-gate.ts';

export const createManageFlowsTool = (
  userId: string,
  workspaceId: string | undefined,
  jwt: string | undefined,
  onChunk?: (chunk: any) => void,
) => {
  async function moduleReady(): Promise<{ ok: boolean; error?: string }> {
    try {
      const svc = svcClient();
      const { data: mod } = await svc.from('modules').select('enabled').eq('slug', MODULE_SLUG).maybeSingle();
      if (!mod?.enabled) return { ok: false, error: 'The Flows toolkit is not enabled on this platform.' };
      if (!workspaceId) return { ok: false, error: 'No active workspace for the current user.' };
      const { data: entitled } = await svc.rpc('is_workspace_entitled', {
        p_workspace_id: workspaceId, p_module_slug: MODULE_SLUG,
      });
      if (entitled !== true) {
        return { ok: false, error: 'This workspace has not activated the Flows toolkit. Activate it under Profile → Modules.' };
      }
      return { ok: true };
    } catch (e) {
      return { ok: false, error: `Flows availability check failed: ${(e as Error).message}` };
    }
  }

  return tool(
    async ({ action, name, trigger_type, trigger_config, actions, flow_id, active, activate, confirm }: any) => {
      const gate = await moduleReady();
      if (!gate.ok) return JSON.stringify({ success: false, error: gate.error });
      // Under the service role assert_workspace_member is a no-op, so a turn with no caller identity is refused.
      if (!jwt) return JSON.stringify({ success: false, error: 'Flows are managed as you, and this session carries no sign-in.' });

      const db = callerDbClient(jwt, userId, workspaceId);
      const ws = workspaceId!;

      if (action === 'list') {
        // TENANT SURFACE — workspace flows ONLY, never the global/operator set.
        const { data, error } = await db
          .from('flows')
          .select('id, name, trigger_type, status, created_at')
          .eq('workspace_id', ws)
          .eq('is_global', false)
          .order('created_at', { ascending: false })
          .limit(200);
        if (error) return JSON.stringify({ success: false, error: error.message });
        const flows = data ?? [];
        // `count: 0` is the shared "ran clean, found nothing" convention the AgentHub direct-run
        // path reads to say so out loud, instead of rendering an empty card as if it were data.
        onChunk?.({ type: 'flows_list', flows, timestamp: Date.now() });
        return JSON.stringify({ success: true, count: flows.length, flows });
      }

      if (action === 'suggestions') {
        const { data, error } = await db.rpc('get_flow_suggestions', { p_workspace_id: ws });
        if (error) return JSON.stringify({ success: false, error: error.message });
        const suggestions = data ?? [];
        onChunk?.({ type: 'flow_suggestions', suggestions, timestamp: Date.now() });
        return JSON.stringify({ success: true, count: suggestions.length, suggestions });
      }

      if (action === 'create') {
        // Missing the essentials → ask for them in chat (the visual builder is the other path).
        if (!name || !trigger_type || !Array.isArray(actions) || actions.length === 0) {
          return JSON.stringify({
            success: false,
            error: 'To create an automation I need: a name, a trigger_type, and at least one action. Ask the user for whatever is missing, then call create again. (They can also build it visually on the Automations page.)',
          });
        }
        if (confirm !== true) {
          const live = activate !== false;
          return stageApproval(onChunk, {
            tool: 'manage_flows', toolkit_id: 'flows-toolkit', danger: live,
            input: { action, name, trigger_type, trigger_config, actions, activate },
            title: `${live ? 'Create and switch on' : 'Save as a draft'}: "${name}"?`,
            summary: `When ${trigger_type} fires: ${actions.map((a: any) => a.label || a.action_type).join(', ')}.${live ? ' It starts running immediately, and every run costs workspace credits.' : ''}`,
          });
        }
        const { data, error } = await db.rpc('create_simple_flow', {
          p_workspace_id: ws,
          p_name: name,
          p_trigger_type: trigger_type,
          p_trigger_config: trigger_config ?? {},
          p_actions: actions,
          p_activate: activate !== false,
        });
        if (error) return JSON.stringify({ success: false, error: error.message });
        const flow = Array.isArray(data) ? data[0] : data;
        onChunk?.({ type: 'flow_created', flow, timestamp: Date.now() });
        return JSON.stringify({ success: true, flow });
      }

      if (action === 'toggle') {
        if (!flow_id) return JSON.stringify({ success: false, error: 'flow_id is required to toggle a flow' });
        const { data, error } = await db.rpc('toggle_simple_flow', {
          p_workspace_id: ws, p_flow_id: flow_id, p_active: active !== false,
        });
        if (error) return JSON.stringify({ success: false, error: error.message });
        const flow = Array.isArray(data) ? data[0] : data;
        onChunk?.({ type: 'flow_updated', flow, timestamp: Date.now() });
        return JSON.stringify({ success: true, flow });
      }

      if (action === 'remove') {
        if (!flow_id) return JSON.stringify({ success: false, error: 'flow_id is required to remove a flow' });
        if (confirm !== true) {
          const { data: f, error: fErr } = await db.from('flows').select('name').eq('id', flow_id)
            .eq('workspace_id', ws).eq('is_global', false).maybeSingle();
          if (fErr) return JSON.stringify({ success: false, error: fErr.message });
          if (!f) return JSON.stringify({ success: false, error: 'Flow not found in this workspace.' });
          return stageApproval(onChunk, {
            tool: 'manage_flows', toolkit_id: 'flows-toolkit', input: { action, flow_id },
            title: `Delete the automation "${f.name}"?`,
            summary: 'It stops running and is removed from Automations.',
          });
        }
        const { data, error } = await db.rpc('delete_simple_flow', { p_workspace_id: ws, p_flow_id: flow_id });
        if (error) return JSON.stringify({ success: false, error: error.message });
        if (data !== true) return JSON.stringify({ success: false, error: 'Flow not found, locked, or not owned by your workspace.' });
        onChunk?.({ type: 'flow_removed', flow_id, timestamp: Date.now() });
        return JSON.stringify({ success: true });
      }

      return JSON.stringify({ success: false, error: `unknown action: ${action}` });
    },
    {
      name: 'manage_flows',
      description: [
        'Create and manage SIMPLE workspace automations ("Flows") for the current user\'s workspace.',
        'A flow = one TRIGGER (an event) + one or more ACTIONS that run when it fires. Scoped to this workspace only.',
        '',
        'Allowed triggers: scheduled (cron), quote_approved, invoice_paid, payment_received, payment_sent,',
        '  inbox.message_received.',
        'Allowed actions: send_email, send_whatsapp, create_notification, send_agent_message,',
        '  send_campaign (dispatch an Email-Marketing campaign by campaign_id).',
        'Action config may use {{trigger.data.FIELD}} templates (e.g. {{trigger.data.user_id}}).',
        'Cost: each time a flow RUNS it costs 20 credits ($0.20) from the workspace credit pool,',
        'plus any per-action cost (e.g. WhatsApp). Creating/listing/toggling a flow is free.',
        '',
        'Actions:',
        '  list   → show this workspace\'s flows.',
        '  suggestions → automations this workspace would benefit from, derived from the last 30 days of',
        '           notifications (received vs opened), each with a ready prefill for create and, when it',
        '           cannot be built, the reason. Offer them; never create one without the user saying so.',
        '  create → build a flow. Requires name + trigger_type + a non-empty actions array. If the',
        '           user is vague, ASK for the missing details in chat, then call create. (They can',
        '           also build it visually on the Automations page.)',
        '  toggle → pause/resume a flow (flow_id + active).',
        '  remove → delete a flow (flow_id).',
        '',
        'Examples:',
        '  "notify me every morning at 9" → action=create, trigger_type=scheduled, trigger_config={cron:"0 9 * * *"}, actions=[{action_type:"create_notification",...}]',
        '  "list my automations" → action=list',
        '  "turn off flow X" → action=toggle, active=false',
      ].join('\n'),
      schema: z.object({
        action: z.enum(['list', 'suggestions', 'create', 'toggle', 'remove']).default('list'),
        name: z.string().optional().describe('Human name for the flow (create).'),
        trigger_type: z.enum(TENANT_TRIGGERS as unknown as [string, ...string[]]).optional()
          .describe('The event that starts the flow.'),
        trigger_config: z.record(z.any()).optional()
          .describe('Trigger config. For scheduled: {cron, timezone?}. Others: {} (payload rides in trigger.data).'),
        actions: z.array(z.object({
          action_type: z.enum(TENANT_ACTIONS as unknown as [string, ...string[]]),
          label: z.string().optional(),
          config: z.record(z.any()).optional().describe('Action config; values may use {{trigger.data.*}} templates.'),
        })).optional().describe('Ordered actions to run when the trigger fires (create).'),
        flow_id: z.string().uuid().optional().describe('Target flow (toggle/remove).'),
        active: z.boolean().optional().describe('toggle: true=resume/active, false=pause.'),
        activate: z.boolean().optional().describe('create: activate immediately (default true) vs save as draft.'),
        confirm: z.boolean().optional().describe('Do NOT set — the Approve/Decline card sets confirm:true on approval.'),
      }),
    },
  );
};
