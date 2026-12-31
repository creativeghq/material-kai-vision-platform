/** `writer_bench` action (platform operator): freeze a finished article's write inputs, replay them with the current prompts, flag a score drop. */

import { createClient } from '@supabase/supabase-js';
import { jsonResponse } from '../../_shared/http.ts';
import { authenticatePlatformOperator, isPlatformOperator } from '../../_shared/auth.ts';
import { runInBackground } from '../../_shared/background.ts';
import type { DbClient } from '../../_shared/supabase-client.ts';
import { handleWrite } from './write.ts';
import { handleAnalyze } from './analyze.ts';
import { enforceSiteAssets } from './site-pages.ts';
import { citableUrlSet } from './source-candidates.ts';
import { writeStageBody, type ResumeState } from './pipeline.ts';
import { BENCH_REGRESSION_POINTS, benchVerdict } from './bench-verdict.ts';

export async function handleWriterBench(req: Request, body: any): Promise<Response> {
  const auth = await authenticatePlatformOperator(req);
  const supabase = createClient(Deno.env.get('SUPABASE_URL') || '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '');
  // The Agent Ops tools call as the service role on behalf of the operator in the chat; that user is re-checked.
  const userId = auth.level === 'secret' && typeof body.user_id === 'string' ? body.user_id : auth.userId;
  if (!auth.success || !userId || (auth.level === 'secret' && !(await isPlatformOperator(supabase, userId)))) {
    return jsonResponse({ success: false, error: auth.error || 'Platform operator access required' }, 403);
  }
  const op = String(body.op ?? 'list');

  if (op === 'list') {
    const [{ data: cases, error: cErr }, { data: runs, error: rErr }] = await Promise.all([
      supabase.from('seo_writer_bench_cases').select('id, name, source_article_id, language_code, site_url, baseline_run_id, baseline_score, created_at').order('created_at', { ascending: false }),
      supabase.from('seo_writer_bench_runs').select('id, case_id, status, overall_score, word_count, baseline_score, delta, regressed, prompt_versions, credits_used, error, started_at, finished_at')
        .order('started_at', { ascending: false }).limit(200),
    ]);
    if (cErr || rErr) return jsonResponse({ success: false, error: (cErr ?? rErr)!.message }, 500);
    return jsonResponse({ success: true, data: { cases: cases ?? [], runs: runs ?? [], regression_points: BENCH_REGRESSION_POINTS } });
  }

  if (op === 'freeze') {
    const { data: a, error } = await supabase.from('seo_articles')
      .select('id, title, target_keyword, website_id, content_brief, stages_data').eq('id', body.article_id).maybeSingle();
    if (error) return jsonResponse({ success: false, error: error.message }, 500);
    const resume = a?.stages_data?.extra?.resume as ResumeState | undefined;
    if (!a || !resume?.plan || !resume.research) {
      return jsonResponse({ success: false, error: 'That article has no saved write inputs. Only articles written since the review hand-off can be frozen.' }, 409);
    }
    const extra = a.stages_data.extra;
    const { data: row, error: insErr } = await supabase.from('seo_writer_bench_cases').insert({
      name: String(body.name || a.title || a.target_keyword).slice(0, 200),
      source_article_id: a.id,
      language_code: resume.language_code,
      website_id: a.website_id,
      site_url: extra.site_url ?? null,
      write_body: writeStageBody({
        plan: resume.plan, brief: a.content_brief ?? null, sitePages: resume.site_pages ?? [],
        citableSources: resume.citable_sources ?? [], languageCode: resume.language_code, research: resume.research,
        secondaries: (resume.research.recommendedSecondaries ?? []).slice(0, 5),
      }),
      analyze_inputs: {
        protected_terms: resume.protected_terms ?? [],
        serp_signals: resume.research.serpSignals ?? null,
        serp_guidelines: resume.research.rankingContent?.guidelines ?? null,
        citable_source_count: resume.citable_sources?.length ?? 0,
      },
      created_by: userId,
    }).select('id').single();
    if (insErr) return jsonResponse({ success: false, error: insErr.message }, 500);
    return jsonResponse({ success: true, data: { case_id: row.id } });
  }

  if (op === 'run') {
    const { data: c, error } = await supabase.from('seo_writer_bench_cases').select('*').eq('id', body.case_id).maybeSingle();
    if (error) return jsonResponse({ success: false, error: error.message }, 500);
    if (!c) return jsonResponse({ success: false, error: 'Case not found' }, 404);
    const { data: running, error: runningErr } = await supabase.from('seo_writer_bench_runs').select('id').eq('case_id', c.id).eq('status', 'running')
      .gt('started_at', new Date(Date.now() - 15 * 60_000).toISOString()).limit(1);
    if (runningErr) return jsonResponse({ success: false, error: runningErr.message }, 500);
    if (running?.length) return jsonResponse({ success: false, error: 'This case is already running.' }, 409);
    const { data: run, error: runErr } = await supabase.from('seo_writer_bench_runs')
      .insert({ case_id: c.id, started_by: userId, baseline_score: c.baseline_score }).select('id').single();
    if (runErr) return jsonResponse({ success: false, error: runErr.message }, 500);
    await runInBackground(replay(supabase, req, userId, c, run.id), 'writer-bench');
    return jsonResponse({ success: true, data: { run_id: run.id } }, 202);
  }

  if (op === 'set_baseline') {
    const { data: run, error: readErr } = await supabase.from('seo_writer_bench_runs').select('id, case_id, status, overall_score').eq('id', body.run_id).maybeSingle();
    if (readErr) return jsonResponse({ success: false, error: readErr.message }, 500);
    if (!run || run.status !== 'completed' || run.overall_score == null) return jsonResponse({ success: false, error: 'Only a completed run with a score can be the baseline.' }, 409);
    const { error } = await supabase.from('seo_writer_bench_cases').update({ baseline_run_id: run.id, baseline_score: run.overall_score }).eq('id', run.case_id);
    if (error) return jsonResponse({ success: false, error: error.message }, 500);
    const { error: runErr } = await supabase.from('seo_writer_bench_runs')
      .update({ baseline_score: run.overall_score, delta: null, regressed: null }).eq('id', run.id);
    if (runErr) return jsonResponse({ success: false, error: runErr.message }, 500);
    await supabase.rpc('ops_sync_cases');
    return jsonResponse({ success: true, data: { case_id: run.case_id, baseline_score: run.overall_score } });
  }

  if (op === 'delete_case') {
    const { error } = await supabase.from('seo_writer_bench_cases').delete().eq('id', body.case_id);
    if (error) return jsonResponse({ success: false, error: error.message }, 500);
    return jsonResponse({ success: true, data: { case_id: body.case_id } });
  }

  return jsonResponse({ success: false, error: `Unknown op '${op}'. Use list, freeze, run, set_baseline or delete_case.` }, 400);
}

async function stage(handler: (req: Request, body: any) => Promise<Response>, req: Request, body: any, name: string): Promise<any> {
  const res = await handler(req, body);
  const out = await res.json().catch(() => null);
  if (!out?.success) throw new Error(`${name} failed: ${out?.error ?? `HTTP ${res.status}`}`);
  return out.data;
}

/** The write stage exactly as the pipeline runs it, then the analyzer; a run that produces no score is FAILED. */
async function replay(supabase: DbClient, req: Request, userId: string, c: any, runId: string): Promise<void> {
  let credits = 0;
  try {
    const { data: prompts } = await supabase.from('prompts').select('category, version, updated_at')
      .like('category', 'seo_writer%').eq('is_active', true).eq('status', 'active').order('category');
    const written = await stage(handleWrite, req, { ...c.write_body, user_id: userId }, 'write');
    credits += Number(written.credits_used ?? 0);
    const sources = c.write_body.citable_sources ?? [];
    const enforced = await enforceSiteAssets(supabase, c.website_id, c.site_url, written.content_markdown, c.write_body.site_pages ?? [], citableUrlSet({ sources }));
    const scored = await stage(handleAnalyze, req, {
      article_plan: c.write_body.article_plan,
      content_brief: c.write_body.content_brief,
      content_markdown: enforced.markdown,
      site_url: c.site_url,
      user_id: userId,
      ...c.analyze_inputs,
    }, 'analyze');
    credits += Number(scored.credits_used ?? 0);
    const a = scored.analysis;
    const score = Number(a?.overallScore);
    if (!Number.isFinite(score)) throw new Error('the analyzer returned no score');
    const verdict = benchVerdict(score, c.baseline_score == null ? null : Number(c.baseline_score));
    await supabase.from('seo_writer_bench_runs').update({
      status: 'completed', overall_score: score, word_count: scored.word_count ?? written.word_count,
      scores: { readability: a.readabilityScore ?? null, geo: a.geoScore?.overall ?? null, sections: a.sectionScores ?? null, fixes: (a.fixes ?? []).length },
      ...verdict, prompt_versions: prompts ?? [], credits_used: credits, markdown: enforced.markdown, finished_at: new Date().toISOString(),
    }).eq('id', runId);
    if (c.baseline_score == null) {
      await supabase.from('seo_writer_bench_cases').update({ baseline_run_id: runId, baseline_score: score }).eq('id', c.id).is('baseline_score', null);
    }
  } catch (e) {
    await supabase.from('seo_writer_bench_runs').update({
      status: 'failed', error: (e as Error).message.slice(0, 1000), credits_used: credits, finished_at: new Date().toISOString(),
    }).eq('id', runId);
  }
  // A regression opens an Agent Ops case now, and a green run clears it, instead of waiting for the next sync.
  const { error: syncErr } = await supabase.rpc('ops_sync_cases');
  if (syncErr) console.error('[writer-bench] ops_sync_cases failed', syncErr.message);
}
