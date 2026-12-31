/** An event happened: queue the tenant's webhooks and run every flow that listens for it. */
import { isCronAuthorized, userCanAccessWorkspace, type AuthResult } from '../_shared/auth.ts';
import { jsonResponse } from '../_shared/http.ts';
import type { DbClient } from '../_shared/supabase-client.ts';
import { isActiveWorkspaceMember } from './lib/access.ts';
import { matchesConfig } from './lib/config.ts';
import { SERVER_ONLY_EVENTS } from './lib/serverOnlyEvents.ts';
import { isUuid, type Fields } from './lib/types.ts';
import { handleMailArrived } from './mailRules.ts';
import { handleExecuteFlow } from './runs.ts';

interface MatchedFlow { id: string; workspace_id: string | null; is_global: boolean; trigger_config: Fields | null }

/** One delivery per active tenant endpoint that asked for this type (#330). Never fails the event it reports. */
async function enqueueTenantWebhooks(supabase: DbClient, workspaceId: string, eventType: string, data: Fields): Promise<void> {
  try {
    const { data: hooks, error } = await supabase
      .from('workspace_webhooks').select('id')
      .eq('workspace_id', workspaceId).eq('is_active', true).contains('event_types', [eventType]);
    if (error) throw error;
    if (!hooks?.length) return;
    const { error: queueErr } = await supabase.from('workspace_webhook_deliveries').insert(
      hooks.map((h) => ({
        webhook_id: h.id,
        workspace_id: workspaceId,
        event_type: eventType,
        payload: { type: eventType, workspace_id: workspaceId, data },
      })),
    );
    if (queueErr) throw queueErr;
  } catch (err) {
    console.error('[flow-engine] webhook enqueue failed', { workspaceId, eventType, err });
  }
}

/** What this workspace switched off on the operator's global flows. */
async function workspaceOverrides(supabase: DbClient, workspaceId: string | null, flows: MatchedFlow[]) {
  const disabled = new Set<string>();
  const muted = new Map<string, string[]>();
  const globalIds = flows.filter((f) => f.is_global === true).map((f) => f.id);
  if (!workspaceId || !globalIds.length) return { disabled, muted };
  const { data, error } = await supabase
    .from('workspace_flow_preferences').select('flow_id, enabled, muted_actions')
    .eq('workspace_id', workspaceId).in('flow_id', globalIds);
  if (error) console.error('[flow-engine] workspace preferences unreadable, delivering the defaults', workspaceId, error.message);
  for (const p of (data ?? []) as Array<{ flow_id: string; enabled: boolean; muted_actions: string[] | null }>) {
    if (p.enabled === false) disabled.add(p.flow_id);
    else if (p.muted_actions?.length) muted.set(p.flow_id, p.muted_actions);
  }
  return { disabled, muted };
}

export async function handleTriggerEvent(
  supabase: DbClient, { event_type, data }: { event_type: string; data: Fields }, auth: AuthResult, req: Request,
): Promise<Response> {
  const trustedServer = auth.level === 'secret' || isCronAuthorized(req);
  if (!trustedServer && SERVER_ONLY_EVENTS.has(event_type)) {
    return jsonResponse({ success: false, error: 'This event can only be emitted by the server.' }, 403);
  }

  // Only our own servers may name a workspace freely; a person may name one they belong to. With none
  // established, global flows run and no tenant's do.
  const named = isUuid(data?.workspace_id) ? data.workspace_id : null;
  const workspaceId = named && (trustedServer || (auth.userId && await userCanAccessWorkspace(supabase, auth.userId, named))) ? named : null;

  // Unscoped social events (follow, review, booking) legitimately notify another account.
  if (!trustedServer && workspaceId && data.user_id != null && data.user_id !== '') {
    const target = String(data.user_id);
    if (target !== auth.userId && !(await isActiveWorkspaceMember(supabase, target, workspaceId))) {
      return jsonResponse({ success: false, error: 'user_id is not a member of this workspace' }, 403);
    }
  }

  if (event_type === 'mail.arrived') {
    return workspaceId ? handleMailArrived(supabase, workspaceId, data) : jsonResponse({ success: true, data: { triggered: 0 } });
  }
  // Before the flow lookup: most events match no flow, and a webhook is owed all the same.
  if (workspaceId) await enqueueTenantWebhooks(supabase, workspaceId, event_type, data);

  const query = supabase
    .from('flows').select('id, workspace_id, is_global, trigger_config').eq('trigger_type', event_type).eq('status', 'active');
  const { data: listening, error } = await (workspaceId
    ? query.or(`is_global.eq.true,and(is_global.eq.false,workspace_id.eq.${workspaceId})`)
    : query.eq('is_global', true));
  if (error) return jsonResponse({ success: false, error: error.message }, 500);

  const matched = ((listening ?? []) as MatchedFlow[]).filter((f) => matchesConfig(f.trigger_config, data));
  const { disabled, muted } = await workspaceOverrides(supabase, workspaceId, matched);
  const flows = matched.filter((f) => !disabled.has(f.id));
  if (!flows.length) return jsonResponse({ success: true, data: { triggered: 0 } });

  const outcomes = await Promise.all(flows.map(async (flow): Promise<'succeeded' | 'failed' | 'refused'> => {
    try {
      const res = await handleExecuteFlow(supabase, { flow_id: flow.id, trigger_data: data }, false, 'system', undefined, muted.get(flow.id));
      const payload = await res.json().catch(() => ({})) as { success?: boolean; error?: string; data?: { run_id?: string } };
      if (res.ok && payload.success !== false) return 'succeeded';
      if (res.status !== 429 && res.status !== 402) return 'failed';
      // A 402 already wrote its run row; a 429 is refused before one exists, so record it here.
      if (!payload.data?.run_id) {
        const now = new Date().toISOString();
        const { error: recErr } = await supabase.from('flow_runs').insert({
          flow_id: flow.id, status: 'cancelled', trigger_type: event_type, trigger_event_data: data,
          initiated_by: 'system', is_test_run: false, workspace_id: flow.workspace_id ?? workspaceId,
          error_message: `refused: ${payload.error ?? `http_${res.status}`}`, started_at: now, completed_at: now, duration_ms: 0,
        });
        if (recErr) console.error('[flow-engine] refused run could not be recorded', flow.id, recErr.message);
      }
      return 'refused';
    } catch (e) {
      console.error('[flow-engine] flow crashed', flow.id, e);
      return 'failed';
    }
  }));
  const having = (o: string) => outcomes.filter((x) => x === o).length;
  return jsonResponse({
    success: true, data: { triggered: flows.length, succeeded: having('succeeded'), failed: having('failed'), refused: having('refused') },
  });
}
