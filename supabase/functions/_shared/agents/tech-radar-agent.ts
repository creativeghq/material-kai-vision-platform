/** Background Agent: Tech Radar */

import type { AgentRunner, AgentRunContext, AgentRunResult } from './types.ts';
import { svcClient, runRadarForSubject, meteredRadarReview } from '../tools/tech-radar-tools.ts';

export class TechRadarAgent implements AgentRunner {
  readonly agentType    = 'tech-radar';
  readonly name         = 'Tech Radar';
  readonly description  = 'Watches the tech landscape for a tracked solution and surfaces new, ring-scored improvement ideas (adopt/trial/assess/hold).';
  readonly defaultTools = ['web_search'];
  readonly defaultModel = 'claude-sonnet-5-5';

  async run(ctx: AgentRunContext): Promise<AgentRunResult> {
    const { agentConfig, run, input, log, heartbeat } = ctx;
    const cfg = { ...agentConfig.config, ...input } as Record<string, unknown>;

    const subjectId = String(cfg.subject_id ?? '');
    const force = Boolean(cfg.force ?? false);

    if (!subjectId) {
      await log('error', 'tech-radar agent has no subject_id in config');
      return { success: false, output: { error: 'no subject_id configured' }, inputTokens: 0, outputTokens: 0, creditsDebited: 0 };
    }

    const sb = svcClient();
    const { data: subject, error } = await sb.from('tech_radar_subjects').select('*').eq('id', subjectId).maybeSingle();
    if (error || !subject) {
      await log('error', 'subject not found', { subject_id: subjectId, error: error?.message });
      return { success: false, output: { error: 'subject not found' }, inputTokens: 0, outputTokens: 0, creditsDebited: 0 };
    }

    if (!subject.is_active) {
      await log('info', 'subject inactive — skipping', { subject_id: subjectId });
      return { success: true, output: { skipped: 'inactive' }, inputTokens: 0, outputTokens: 0, creditsDebited: 0 };
    }

    // Respect the per-subject cadence unless forced. The cron tick is coarse
    // (daily/weekly) and next_review_at is the fine-grained gate.
    if (!force && subject.next_review_at && new Date(subject.next_review_at).getTime() > Date.now()) {
      await log('info', 'not due yet — skipping', { subject_id: subjectId, next_review_at: subject.next_review_at });
      return { success: true, output: { skipped: 'not_due', next_review_at: subject.next_review_at }, inputTokens: 0, outputTokens: 0, creditsDebited: 0 };
    }

    await log('info', `Tech-radar review starting for "${subject.title}"`, { subject_id: subjectId });
    await heartbeat();

    if (agentConfig.workspace_id && subject.workspace_id !== agentConfig.workspace_id) {
      await log('error', 'subject belongs to a different workspace than this agent', { subject_id: subjectId });
      return { success: false, output: { error: 'subject not found' }, inputTokens: 0, outputTokens: 0, creditsDebited: 0 };
    }

    try {
      const metered = await meteredRadarReview(
        sb, agentConfig.created_by, subject.workspace_id,
        { subject_id: subjectId, title: subject.title, run_id: run.id, scheduled: true },
        () => runRadarForSubject(sb, subject, { runId: run.id, userId: agentConfig.created_by }),
      );
      if (!metered.ok) {
        await log('error', 'tech-radar review not run or failed', { subject_id: subjectId, error: metered.error });
        return { success: false, output: { error: metered.error }, inputTokens: 0, outputTokens: 0, creditsDebited: 0 };
      }
      const result = metered.result;
      await heartbeat();

      await log('info', `Tech-radar review complete: ${result.newCount} new of ${result.total} findings`, {
        subject_id: subjectId,
        new_count: result.newCount,
        total: result.total,
        cost_usd: result.rawCostUsd,
        billed_cost_usd: result.billedCostUsd,
      });

      // Chain only when there's a fresh model-category 'adopt'/'trial' worth a
      // liveness check. The chained agent (e.g. model-health-check) receives
      // this output as its input.
      const hasModelCandidate = result.rows.some(
        (r: any) => r.is_new && r.category === 'models' && (r.ring === 'adopt' || r.ring === 'trial'),
      );

      return {
        success: true,
        output: {
          subject_id: subjectId,
          title: subject.title,
          summary: result.summary,
          new_count: result.newCount,
          total: result.total,
          new_findings: result.rows.filter((r: any) => r.is_new).map((r: any) => ({ title: r.title, ring: r.ring, category: r.category })),
        },
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        creditsDebited: metered.credits,
        triggerChain: hasModelCandidate,
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await log('error', 'tech-radar review failed', { subject_id: subjectId, error: msg });
      return { success: false, output: { error: msg }, inputTokens: 0, outputTokens: 0, creditsDebited: 0 };
    }
  }
}
