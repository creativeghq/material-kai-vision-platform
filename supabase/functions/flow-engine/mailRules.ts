/** Email rules: a flow that runs when a matching email arrives, by itself or after a person approves. */
import { userHasWorkspaceCapability } from '../_shared/auth.ts';
import { jsonResponse } from '../_shared/http.ts';
import type { DbClient } from '../_shared/supabase-client.ts';
import { isUuid, type Fields } from './lib/types.ts';
import { handleExecuteFlow } from './runs.ts';

/** Run one matched email. The claim (`awaiting` → `running`) is the caller's; this records how it ended. */
async function runMailMatch(supabase: DbClient, matchId: string, flowId: string, data: Fields): Promise<{ ok: boolean; error?: string }> {
  const res = await handleExecuteFlow(supabase, { flow_id: flowId, trigger_data: data }, false, 'system');
  const out = await res.json().catch(() => ({})) as { success?: boolean; error?: string; data?: { id?: string; run_id?: string } };
  const runId = out.data?.id ?? out.data?.run_id ?? null;
  let problem = res.ok && out.success !== false ? null : String(out.error ?? `http_${res.status}`);
  if (!problem && runId) {
    const { data: skipped } = await supabase.from('flow_run_steps').select('node_label, output_data')
      .eq('flow_run_id', runId).eq('status', 'skipped').limit(1).maybeSingle();
    if (skipped) problem = `${skipped.node_label}: ${String((skipped.output_data as { reason?: string } | null)?.reason ?? 'skipped')}`;
  }
  const { error } = await supabase.from('mail_rule_matches')
    .update({ status: problem ? 'failed' : 'done', error: problem, run_id: runId }).eq('id', matchId);
  if (error) console.error('[flow-engine] email rule outcome not recorded', matchId, error.message);
  return problem ? { ok: false, error: problem } : { ok: true };
}

/** One row per rule and email: it stops a second run, and holds the ones a person decides. */
export async function handleMailArrived(supabase: DbClient, workspaceId: string, raw: Fields): Promise<Response> {
  const { rule_matches, ...data } = raw;
  const matches = (Array.isArray(rule_matches) ? rule_matches : []) as Array<{ flow_id: string; match: string; reason?: string; leave_out?: string[] }>;
  const key = String(data.message_key ?? '');
  if (!matches.length || !key) return jsonResponse({ success: true, data: { triggered: 0 } });
  const { data: flows, error } = await supabase.from('flows').select('id, private_to, trigger_config')
    .in('id', matches.map((m) => m.flow_id)).eq('workspace_id', workspaceId).eq('trigger_type', 'mail.arrived').eq('status', 'active');
  if (error) return jsonResponse({ success: false, error: error.message }, 500);
  const privateTo = typeof data.private_to === 'string' ? data.private_to : null;
  let succeeded = 0, failed = 0, waiting = 0;
  for (const f of flows ?? []) {
    if (privateTo && f.private_to !== privateTo) continue;
    const m = matches.find((x) => x.flow_id === f.id)!;
    const eventData = m.leave_out?.length ? { ...data, leave_out: m.leave_out } : data;
    const ask = m.match !== 'yes' || (f.trigger_config as { rule?: { ask_first?: boolean } } | null)?.rule?.ask_first === true;
    const { data: row, error: claimErr } = await supabase.from('mail_rule_matches').insert({
      flow_id: f.id, workspace_id: workspaceId, private_to: f.private_to, message_key: key, status: ask ? 'awaiting' : 'running',
      reason: m.reason ?? null, title: String(data.subject || '(no subject)').slice(0, 300),
      from_label: String(data.from_name || data.from_address || '').slice(0, 200) || null, event_data: eventData,
    }).select('id').single();
    if (claimErr) {
      if (claimErr.code !== '23505') { failed++; console.error('[flow-engine] email rule match not recorded', f.id, claimErr.message); }
      continue;
    }
    if (ask) { waiting++; continue; }
    if ((await runMailMatch(supabase, row.id, f.id, eventData)).ok) succeeded++; else failed++;
  }
  return jsonResponse({ success: true, data: { triggered: succeeded + failed, succeeded, failed, waiting } });
}

export async function handleDecideMatch(supabase: DbClient, body: { match_id?: string; approve?: boolean }, userId: string): Promise<Response> {
  const notFound = () => jsonResponse({ success: false, error: 'That email is no longer waiting.' }, 404);
  const matchId = String(body.match_id ?? '');
  if (!isUuid(matchId)) return notFound();
  const { data: m } = await supabase.from('mail_rule_matches').select('id, flow_id, workspace_id, private_to, event_data').eq('id', matchId).maybeSingle();
  if (!m || (m.private_to && m.private_to !== userId)) return notFound();
  if (!(await userHasWorkspaceCapability(supabase, userId, m.workspace_id, 'workspace.manage'))) return notFound();
  const { data: claimed, error } = await supabase.from('mail_rule_matches')
    .update({ status: body.approve === true ? 'running' : 'dismissed', decided_by: userId, decided_at: new Date().toISOString() })
    .eq('id', matchId).eq('status', 'awaiting').select('id');
  if (error) return jsonResponse({ success: false, error: error.message }, 500);
  if (!claimed?.length) return notFound();
  if (body.approve !== true) return jsonResponse({ success: true, data: { status: 'dismissed' } });
  const r = await runMailMatch(supabase, matchId, m.flow_id, m.event_data as Fields);
  return jsonResponse({ success: r.ok, error: r.error, data: { status: r.ok ? 'done' : 'failed' } });
}
