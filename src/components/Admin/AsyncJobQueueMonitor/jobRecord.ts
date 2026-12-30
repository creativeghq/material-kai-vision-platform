import type { BackgroundJob, QueueMetrics } from './types';

/** What the queue list reads. The stage and recovery histories are the heavy half of a row and only the details need them. */
export const JOB_LIST_COLUMNS =
  'id, workspace_id, document_id, job_type, status, progress, created_at, started_at, completed_at, failed_at, '
  + 'interrupted_at, updated_at, last_heartbeat, error, total_ai_cost_usd, total_credits_used, user_id, '
  + 'failure_summary, current_slow_operation, metadata';

/** `status` tells apart the started, completed and failed events of one stage. */
export function toCheckpoints(jobId: string, history: ReadonlyArray<Record<string, unknown>> | null | undefined) {
  return (history ?? []).map((entry, idx) => ({
    id: `${jobId}-${idx}`,
    job_id: jobId,
    stage: entry.stage,
    status: entry.status,
    checkpoint_data: entry.data || {},
    metadata: entry.metadata || {},
    created_at: entry.completed_at || entry.started_at,
  }));
}

/** The previous reference when nothing changed, so an open window does not blink. The heartbeat counts as a change. */
export function keepIfSame<T>(prev: T, next: T): T {
  return JSON.stringify(prev) === JSON.stringify(next) ? prev : next;
}

/** A late answer about one job must not replace, or reopen, another. */
export function refreshOpenJob(open: BackgroundJob | null, fresh: BackgroundJob): BackgroundJob | null {
  return open?.id === fresh.id ? keepIfSame(open, { ...open, ...fresh }) : open;
}

/** The figures over the jobs the list holds. */
export function queueMetrics(jobs: readonly BackgroundJob[]): QueueMetrics {
  const n = (status: BackgroundJob['status']) => jobs.filter((j) => j.status === status).length;
  const completed = n('completed');
  const failed = n('failed');
  const durations = jobs
    .filter((j) => j.status === 'completed' && j.started_at && j.completed_at)
    .map((j) => (new Date(j.completed_at!).getTime() - new Date(j.started_at!).getTime()) / 1000);
  return {
    all_jobs: {
      pending: n('pending'),
      processing: n('processing'),
      completed,
      failed,
      retrying: n('retrying'),
      interrupted: n('interrupted'),
      cancelled: n('cancelled'),
      total: jobs.length,
      success_rate: completed + failed > 0 ? (completed / (completed + failed)) * 100 : null,
      avg_processing_time: durations.length > 0 ? durations.reduce((a, b) => a + b, 0) / durations.length : null,
    },
    total_documents: new Set(jobs.map((j) => j.document_id).filter(Boolean)).size,
  };
}
