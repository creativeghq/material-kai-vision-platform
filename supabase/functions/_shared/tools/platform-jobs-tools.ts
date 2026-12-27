const { tool } = await import('npm:@langchain/core@1.2.9/tools') as {
  tool: <S extends { _output: unknown }>(
    fn: (input: S['_output']) => unknown,
    cfg: { name: string; description: string; schema: S; [k: string]: unknown },
  ) => any;
};
const { z } = await import('npm:zod@3.25.76');

import { serviceClient } from '../supabase-client.ts';
import { wrapUntrusted } from '../untrusted.ts';

interface JobRow {
  key: string; name: string; description: string; area: string; risk: string; kind: string; schedule: string | null; enabled: boolean;
  next_run_at: string | null; state: string; last_run_at: string | null; duration_ms: number | null; result: string | null;
  runs_7d: number; failures_7d: number; credits_7d: number | null;
}

const STATE_LABEL: Record<string, string> = {
  succeeded: 'Worked', failed: 'Failed', no_answer: 'No Answer', interrupted: 'Stopped Halfway', running: 'Running', waiting: 'Not Run Yet', off: 'Off',
};
const BAD = ['failed', 'interrupted', 'no_answer'];
const fail = (error: string) => JSON.stringify({ success: false, error });

export const createPlatformJobsTool = (onChunk?: (chunk: unknown) => void) => tool(
  async ({ action, show, search, job_key, product_id, confirm }) => {
    const db = serviceClient();
    const ask = (input: Record<string, unknown>, title: string, summary: string) => {
      onChunk?.({ type: 'action_confirmation', tool: 'platform_jobs', input, title, summary, danger: false, toolkit_id: 'ops-desk', timestamp: Date.now() });
      return JSON.stringify({ success: true, awaiting_confirmation: true, message: 'Awaiting the user\'s approval. Do not retry.' });
    };

    if (action === 'products_3d') {
      const { data, error } = await db.rpc('product_3d_overview');
      return error ? fail(error.message) : wrapUntrusted('products to 3D', JSON.stringify({ success: true, ...(data as Record<string, unknown>) }));
    }

    const { data, error } = await db.rpc('admin_platform_jobs');
    if (error) return fail(error.message);
    const board = data as { engine_last_tick: string | null; jobs: JobRow[] };

    if (action === 'list') {
      const q = search?.trim().toLowerCase();
      const rows = board.jobs
        .filter((j) => (show === 'failing' ? BAD.includes(j.state) || j.failures_7d > 0 : show === 'agents' ? j.kind === 'agent' : true))
        .filter((j) => !q || `${j.name} ${j.key} ${j.description} ${j.area}`.toLowerCase().includes(q))
        .sort((a, b) => Number(BAD.includes(b.state)) - Number(BAD.includes(a.state)) || b.failures_7d - a.failures_7d);
      onChunk?.({
        type: 'platform_jobs_board',
        jobs: rows.map((j) => ({
          job: j.name, area: j.area, result: STATE_LABEL[j.state] ?? 'Unknown', last_run: j.last_run_at ?? '—', next_run: j.next_run_at ?? '—', failed_7d: j.failures_7d,
        })),
      });
      return wrapUntrusted('platform jobs', JSON.stringify({
        success: true, engine_last_tick: board.engine_last_tick, now: new Date().toISOString(), total: board.jobs.length, shown: rows.length, jobs: rows,
        note: 'state is the real answer of the last run. no_answer = it took longer than its time limit and may still have finished. waiting = no run recorded yet. Times are UTC.',
      }));
    }

    if (action === 'use_photo') {
      if (!product_id) return fail('product_id is required: take it from products_3d.');
      const { data: overview, error: e } = await db.rpc('product_3d_overview');
      if (e) return fail(e.message);
      const item = ((overview as { to_check?: Array<{ product_id: string; name: string; reason: string | null }> }).to_check ?? []).find((p) => p.product_id === product_id);
      if (!item) return fail('That product is not waiting for a person.');
      if (confirm !== true) return ask({ action, product_id }, `Use this photo of ${item.name}?`, `It was refused because: ${item.reason ?? 'no reason recorded'}. The next nightly run makes the 3D model from it anyway.`);
      const { data: ok, error: e2 } = await db.rpc('product_3d_use_photo', { p_product_id: product_id });
      return e2 || !ok ? fail(e2?.message ?? 'The product is no longer waiting.') : JSON.stringify({ success: true, message: `${item.name} is made in 3D on the next nightly run.` });
    }

    const job = board.jobs.find((j) => j.key === job_key);
    if (!job) return fail('job_key is required and must be a key from list.');

    if (action === 'history') {
      const { data: runs, error: e } = await db.rpc('admin_platform_job_runs', { p_key: job.key, p_limit: 20 });
      return e ? fail(e.message) : wrapUntrusted('job history', JSON.stringify({ success: true, job, runs }));
    }

    if (job.kind !== 'agent') {
      return fail(`${job.name} is a scheduled job, not a background agent: it runs on its own schedule and cannot be switched or started by hand.`);
    }
    const agentId = job.key.slice('agent:'.length);

    if (action === 'switch_on' || action === 'switch_off') {
      const on = action === 'switch_on';
      if (job.enabled === on) return JSON.stringify({ success: true, message: `${job.name} is already ${on ? 'on' : 'off'}.` });
      if (confirm !== true) return ask({ action, job_key: job.key }, `Switch ${job.name} ${on ? 'on' : 'off'}?`, job.description);
      const { error: switchErr } = await db.from('background_agents').update({ enabled: on, updated_at: new Date().toISOString() }).eq('id', agentId);
      return switchErr ? fail(switchErr.message) : JSON.stringify({ success: true, message: `${job.name} is ${on ? 'on' : 'off'}.` });
    }

    if (!job.enabled) return fail(`${job.name} is off. Switch it on first.`);
    if (job.state === 'running') return fail(`${job.name} is already running.`);
    if (confirm !== true) return ask({ action, job_key: job.key }, `Run ${job.name} now?`, job.description);
    const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    const started = fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/background-agent-runner`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({ agent_id: agentId, triggered_by: 'manual' }),
    }).then(async (r) => (r.ok ? null : `It did not start: ${r.status} ${(await r.text()).slice(0, 200)}`), (e) => `It did not start: ${(e as Error).message}`);
    const refused = await Promise.race([started, new Promise<null>((r) => setTimeout(() => r(null), 8000))]);
    return refused ? fail(refused) : JSON.stringify({ success: true, message: `${job.name} started. Its result appears in the job history.` });
  },
  {
    name: 'platform_jobs',
    description: 'The platform\'s background jobs: every scheduled job and background agent, what it does, whether its last run really worked, and when it runs next. list = the board (show failing for what is broken); history = one job\'s recent runs with the reason of each failure; switch_on / switch_off / run_now = background agents only; products_3d = products waiting for a 3D model and why; use_photo = make the 3D model from a photo the check refused. Every change asks the user to Approve/Decline first. Money and legal jobs cannot be switched off or started here.',
    schema: z.object({
      action: z.enum(['list', 'history', 'switch_on', 'switch_off', 'run_now', 'products_3d', 'use_photo']).describe('What to do.'),
      show: z.enum(['all', 'failing', 'agents']).optional().describe('For list: which jobs. Default all.'),
      search: z.string().max(80).optional().describe('For list: words from the job\'s name, area or description.'),
      job_key: z.string().max(100).optional().describe('For history, switch_on, switch_off, run_now: the key from list.'),
      product_id: z.string().uuid().optional().describe('For use_photo: a product_id from products_3d to_check.'),
      confirm: z.boolean().optional().describe('Do NOT set: the Approve/Decline card sets confirm:true on approval.'),
    }),
  },
);
