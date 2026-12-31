/** Admin → Website Quality: connect GitHub, start an agent, approve or close a pull request (#722). Operator only. */

import { authenticatePlatformOperator } from '../_shared/auth.ts';
import { corsHeaders } from '../_shared/cors.ts';
import { withApiLogging, HttpError } from '../_shared/api-logger.ts';
import { serviceClient } from '../_shared/supabase-client.ts';
import { AGENT_REGISTRY } from '../_shared/agents/registry.ts';
import { APP_ID, APP_KEY, APP_SLUG, connection, gh, repoOf, repoToken } from '../_shared/website-github.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(withApiLogging('website-quality-admin', async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') throw new HttpError(405, 'POST only');
  const auth = await authenticatePlatformOperator(req);
  if (!auth.success) throw new HttpError(401, auth.error ?? 'Unauthorized');
  const body = await req.json().catch(() => ({})) as { action?: string; code?: string; type?: string; run_id?: string };
  const db = serviceClient();
  const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  const repo = await repoOf(db);

  if (body.action === 'status') {
    const c = await connection(db, repo);
    return json({
      state: c.state, repo, owner: repo.split('/')[0],
      install_url: c.app_slug ? `https://github.com/apps/${encodeURIComponent(c.app_slug)}/installations/new` : null,
    });
  }

  if (body.action === 'connect') {
    if (!/^[A-Za-z0-9_-]{10,200}$/.test(body.code ?? '')) throw new HttpError(400, 'GitHub sent no code');
    const { status, data } = await gh<{ id?: number; pem?: string; slug?: string; owner?: { login?: string } }>(null, `/app-manifests/${body.code}/conversions`, { method: 'POST' });
    if (status !== 201 || !data.id || !data.pem || !data.slug) throw new HttpError(409, 'GitHub did not finish the connection. Start it again.');
    if (data.owner?.login?.toLowerCase() !== repo.split('/')[0].toLowerCase()) throw new HttpError(409, `The app was made in the wrong GitHub account. It belongs in ${repo.split('/')[0]}.`);
    const { error } = await db.from('platform_secrets').upsert([
      { key: APP_ID, value: String(data.id), category: 'platform', is_sensitive: false, description: 'GitHub App of the website repository (Admin, Website Quality).' },
      { key: APP_KEY, value: data.pem, category: 'platform', is_sensitive: true, description: 'Private key of that GitHub App.' },
      { key: APP_SLUG, value: data.slug, category: 'platform', is_sensitive: false, description: 'Name of that GitHub App in its web address.' },
    ], { onConflict: 'key' });
    if (error) throw new Error(`the connection could not be stored: ${error.message}`);
    return json({ state: 'not_installed', install_url: `https://github.com/apps/${encodeURIComponent(data.slug)}/installations/new` });
  }

  if (body.action === 'run') {
    const runner = body.type?.startsWith('website-') ? AGENT_REGISTRY.get(body.type) : undefined;
    if (!runner) throw new HttpError(400, 'Unknown agent');
    // Asked for before the run is opened: without GitHub there is nothing to start.
    await repoToken(db, repo);
    const { data: agent, error } = await db.from('background_agents').select('*').eq('agent_type', body.type).single();
    if (error) throw new Error(`agent lookup failed: ${error.message}`);
    const { data: run, error: runErr } = await db.from('agent_runs')
      .insert({ agent_id: agent.id, status: 'processing', triggered_by: 'manual', input_data: {}, initiated_by_user: auth.userId, started_at: new Date().toISOString(), last_heartbeat: new Date().toISOString(), delegated_to_python: true, python_job_id: `github:${body.type}` })
      .select('*').single();
    if (runErr) throw new Error(`the run could not be opened: ${runErr.message}`);
    const quiet = () => Promise.resolve();
    // deno-lint-ignore no-explicit-any
    const why = await runner.run({ supabase: db, agentConfig: agent, run, input: {}, workspaceId: null, log: quiet, heartbeat: quiet } as any)
      .then((r) => String((r.output as { error?: string }).error ?? 'It did not start'), (e: Error) => (e.name === 'StartedElsewhere' ? null : e.message));
    if (why) {
      await db.rpc('website_quality_finish_run', { p_run: run.id, p_agent: body.type, p_status: 'cancelled', p_output: null, p_error: why });
      throw new HttpError(409, why);
    }
    return json({ run_id: run.id });
  }

  if (body.action === 'approve' || body.action === 'close') {
    if (!UUID.test(body.run_id ?? '')) throw new HttpError(400, 'run_id must be a uuid');
    const { data: u, error } = await db.from('website_quality_updates').select('*').eq('run_id', body.run_id).maybeSingle();
    if (error) throw new Error(`update lookup failed: ${error.message}`);
    if (!u) throw new HttpError(404, 'Not found');
    const pull = `/repos/${repo}/pulls/${u.pr_number}`;

    if (body.action === 'close') {
      if (!['checking', 'ready', 'checks_failed'].includes(u.state)) throw new HttpError(409, 'This update is already decided.');
      const { status, data } = await gh(await repoToken(db, repo), pull, { method: 'PATCH', body: { state: 'closed' } });
      if (status !== 200) throw new HttpError(409, `GitHub did not close it: ${data.message ?? status}`);
      await db.from('website_quality_updates').update({ state: 'closed', finished_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('run_id', u.run_id);
      return json({ state: 'closed' });
    }

    // Claimed first, so two clicks merge once.
    const now = new Date().toISOString();
    const { data: claimed, error: claimErr } = await db.from('website_quality_updates')
      .update({ state: 'approved', approved_by: auth.userId, approved_at: now, updated_at: now }).eq('run_id', u.run_id).eq('state', 'ready').select('run_id');
    if (claimErr) throw new Error(`approval failed: ${claimErr.message}`);
    if (!claimed?.length) throw new HttpError(409, 'Only an update whose checks all passed can be approved.');
    let refused: string | null = null;
    try {
      // `sha` makes GitHub refuse if anything was added after the checks.
      const { status, data } = await gh<{ merged?: boolean }>(await repoToken(db, repo), `${pull}/merge`, {
        method: 'PUT',
        body: { sha: u.head_sha, merge_method: 'squash', commit_title: `${u.title} (#${u.pr_number})`, commit_message: `Approved in Admin → Website Quality.\n\nQuality-Run: ${u.run_id}\nHold-Dates: yes` },
      });
      if (status !== 200 || !data.merged) refused = data.message ?? `GitHub answered ${status}`;
    } catch (e) {
      // No answer is not «not merged»: ask before the claim is given back.
      const after = await gh<{ merged?: boolean }>(await repoToken(db, repo), pull).catch(() => null);
      if (!after) throw new HttpError(502, 'GitHub did not answer. The update stays approved; look at the pull request before trying again.');
      if (!after.data.merged) refused = e instanceof Error ? e.message : String(e);
    }
    if (refused) {
      await db.from('website_quality_updates').update({ state: 'ready', approved_by: null, approved_at: null, note: refused.slice(0, 500), updated_at: new Date().toISOString() }).eq('run_id', u.run_id);
      throw new HttpError(409, `GitHub did not merge it: ${refused}`);
    }
    return json({ state: 'approved' });
  }
  throw new HttpError(400, 'Unknown action');
}));
