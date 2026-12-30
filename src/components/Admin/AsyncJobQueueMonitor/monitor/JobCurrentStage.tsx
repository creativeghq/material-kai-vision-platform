import React from 'react';
import { Badge } from '@/components/core/ui/badge';
import { RefreshCw, AlertTriangle, CheckCircle, Clock, XCircle } from 'lucide-react';
import { jobOutcome, describeFailures } from '@/components/Admin/AsyncJobQueueMonitor/jobOutcome';
import type { JobMonitor } from '@/components/Admin/AsyncJobQueueMonitor/monitor/useJobMonitor';

/** What the job is doing now. */
export const JobCurrentStage: React.FC<{ h: JobMonitor }> = ({ h }) => {
  const {
    selectedJob, jobCheckpoints,
  } = h;
  return (
    <>
      {selectedJob && (() => {
        // Derive current stage from multiple sources:
        // 1. metadata.stage (set by progress tracker during processing)
        // 2. metadata.current_stage (alias)
        // 3. metadata.sub_stage (fine-grained step)
        // 4. Last entry of background_jobs.stage_history
        // 5. Progress percentage as hint
        const metaStage = selectedJob?.metadata?.stage
          || (selectedJob?.metadata as any)?.current_stage
          || null;
        const subStage = (selectedJob?.metadata as any)?.sub_stage || null;
        const lastCheckpointStage = jobCheckpoints.length > 0
          ? jobCheckpoints[jobCheckpoints.length - 1].stage
          : null;

        // Build a descriptive current stage from the best available source
        const currentStage = metaStage || lastCheckpointStage || null;

        const imagesProcessed = selectedJob?.metadata?.images_processed || 0;
        const imagesTotal = selectedJob?.metadata?.images_extracted || selectedJob?.metadata?.total_images_extracted || 0;
        const visionModel = selectedJob?.metadata?.vision_model || 'SigLIP Vision';
        const chunksCreated = selectedJob?.metadata?.chunks_created || 0;
        const embeddingsGenerated = selectedJob?.metadata?.embeddings_generated || 0;
        const productsDiscovered = selectedJob?.metadata?.result?.products_discovered || selectedJob?.metadata?.products_discovered || 0;
        const pagesCompleted = selectedJob?.metadata?.pages_completed || 0;
        const totalPages = selectedJob?.metadata?.total_pages || 0;
        const currentStep = (selectedJob?.metadata as any)?.current_step || null;

        // Status-dependent banner
        if (selectedJob.status === 'failed') {
          const failStage = currentStage
            ? currentStage.replace(/_/g, ' ')
            : 'pipeline execution';
          return (
            <div className="mt-3 flex items-center gap-2 px-3 py-2 rounded-lg bg-[hsl(var(--error-bg))] border border-[hsl(var(--error)/0.25)]">
              <XCircle className="h-4 w-4 text-[hsl(var(--error))] shrink-0" />
              <p className="text-sm text-[hsl(var(--error))] font-medium">
                Failed at stage: <span className="font-bold">{failStage}</span>
                {selectedJob.error && <span className="ml-1 text-[hsl(var(--error))]">— {selectedJob.error.slice(0, 120)}{selectedJob.error.length > 120 ? '...' : ''}</span>}
              </p>
            </div>
          );
        }

        if (selectedJob.status === 'completed') {
          const bannerOutcome = jobOutcome(selectedJob, jobCheckpoints);
          if (bannerOutcome.completedWithFailures) {
            return (
              <div className="mt-3 flex items-center gap-2 px-3 py-2 rounded-lg bg-[hsl(var(--warning-bg))] border border-[hsl(var(--warning)/0.25)]">
                <AlertTriangle className="h-4 w-4 text-[hsl(var(--warning))] shrink-0" />
                <p className="text-sm text-[hsl(var(--warning))] font-medium">
                  {describeFailures(bannerOutcome)} — {productsDiscovered} products discovered, {chunksCreated} chunks created
                </p>
              </div>
            );
          }
          return (
            <div className="mt-3 flex items-center gap-2 px-3 py-2 rounded-lg bg-[hsl(var(--success-bg))] border border-[hsl(var(--success)/0.25)]">
              <CheckCircle className="h-4 w-4 text-[hsl(var(--success))] shrink-0" />
              <p className="text-sm text-[hsl(var(--success))] font-medium">
                Pipeline completed successfully — {productsDiscovered} products discovered, {chunksCreated} chunks created
              </p>
            </div>
          );
        }

        if (selectedJob.status === 'pending' || selectedJob.status === 'initialized') {
          return (
            <div className="mt-3 flex items-center gap-2 px-3 py-2 rounded-lg bg-[hsl(var(--warning-bg))] border border-[hsl(var(--warning)/0.25)]">
              <Clock className="h-4 w-4 text-[hsl(var(--warning))] shrink-0 animate-pulse" />
              <p className="text-sm text-[hsl(var(--warning))] font-medium">
                Waiting in queue — job will start processing shortly
              </p>
            </div>
          );
        }

        if (selectedJob.status === 'processing' || selectedJob.status === 'retrying') {
          // Build status text from the best available data
          let statusText = '';

          if (!currentStage) {
            // No stage set yet — job just started, backend hasn't synced metadata yet
            statusText = 'Initializing pipeline — connecting to AI services...';
          } else if (currentStage.includes('warmup')) {
            const warmupData = jobCheckpoints.find(cp => cp.stage === 'warmup_started')?.checkpoint_data;
            const endpoints = warmupData?.endpoints_to_warmup?.join(', ') || 'SLIG, PaddleOCR';
            statusText = `Warming up AI endpoints: ${endpoints}`;
          } else if (currentStage.includes('image') || currentStage.includes('Image')) {
            statusText = imagesTotal > 0
              ? `Processing ${imagesProcessed}/${imagesTotal} images with ${visionModel}`
              : `Processing images with ${visionModel}`;
          } else if (currentStage.includes('embedding') || currentStage.includes('Embedding')) {
            statusText = chunksCreated > 0
              ? `Generating ${embeddingsGenerated}/${chunksCreated} embeddings with Voyage AI`
              : 'Generating text embeddings with Voyage AI';
          } else if (currentStage.includes('discovery') || currentStage.includes('Discovery') || currentStage.includes('product') || currentStage.includes('analyzing')) {
            statusText = productsDiscovered > 0
              ? `Discovered ${productsDiscovered} products — analyzing with Claude Vision`
              : 'Discovering products with Claude Vision';
          } else if (currentStage.includes('chunk') || currentStage.includes('Chunk')) {
            statusText = chunksCreated > 0
              ? `Created ${chunksCreated} semantic chunks for RAG retrieval`
              : 'Creating semantic chunks from extracted text';
          } else if (currentStage.includes('pdf') || currentStage.includes('extract') || currentStage.includes('download')) {
            statusText = totalPages > 0
              ? `Extracting PDF content — ${pagesCompleted}/${totalPages} pages processed`
              : 'Extracting PDF content — pages, text, and tables';
          } else if (currentStage.includes('relationship') || currentStage.includes('relation')) {
            statusText = 'Creating entity relationships and knowledge graph links';
          } else if (currentStage.includes('metadata') || currentStage.includes('entity') || currentStage.includes('entities')) {
            statusText = 'Extracting document metadata and entities';
          } else if (currentStage.includes('initializ')) {
            statusText = 'Initializing pipeline — preparing document for processing';
          } else {
            // Use the stage name directly, formatted nicely
            statusText = currentStage.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
          }

          // Append sub-stage or current_step if available for more detail
          if (currentStep && !statusText.includes(currentStep)) {
            statusText += ` — ${currentStep}`;
          } else if (subStage && subStage !== currentStage && !statusText.includes(subStage.replace(/_/g, ' '))) {
            statusText += ` — ${subStage.replace(/_/g, ' ')}`;
          }

          // Two-signal liveness check:
          //   1. process-alive  — `last_heartbeat` freshness (the
          //      orchestrator writes this every ~30s as long as it's
          //      running; staleness >2min = process likely dead).
          //   2.
          const now = Date.now();
          const lastHeartbeat = selectedJob.last_heartbeat ? new Date(selectedJob.last_heartbeat).getTime() : 0;
          const heartbeatStaleMin = lastHeartbeat ? Math.floor((now - lastHeartbeat) / 60000) : 0;

          // A stage that DECLARED itself slow is not stuck until it overruns its own
          // ceiling, +2 min grace. This is not a nicety — it is the exact rule
          // `auto-recovery-cron` applies before it restarts anything, and the two must
          // agree or the screen accuses a job the server is deliberately leaving alone.
          // Without it, every legitimate long PaddleOCR pass or SLIG fan-out renders
          // "process may be dead" and invites an operator to kill healthy work. (#365 AD-9)
          const slowOp = selectedJob.current_slow_operation as
            { operation?: string; started_at?: string; expected_max_seconds?: number } | null;
          const slowOpProtected = (() => {
            if (!slowOp?.started_at) return false;
            const ageSec = (now - new Date(slowOp.started_at).getTime()) / 1000;
            const capSec = (slowOp.expected_max_seconds || 300) + 120;
            return ageSec <= capSec;
          })();

          // `last_heartbeat` null means NEVER WRITTEN, which is not "fresh". The old
          // expression made `processDead` false in that case, so the else-branch below
          // rendered "Heartbeat <1m ago · alive" for a job that has never reported at all
          // — a green light for the absence of a signal. The server's fallback for this
          // case is `updated_at`, so use the same one.
          const neverBeat = lastHeartbeat === 0;
          const fallbackTs = selectedJob.updated_at ? new Date(selectedJob.updated_at).getTime() : 0;
          const fallbackStaleMin = fallbackTs ? Math.floor((now - fallbackTs) / 60000) : 0;
          const processDead = !slowOpProtected && (
            neverBeat ? (fallbackTs > 0 && fallbackStaleMin >= 30) : heartbeatStaleMin >= 2
          );

          const latestStageTs = (() => {
            const history = jobCheckpoints || [];
            if (history.length === 0) return 0;
            const last = history[history.length - 1];
            const ts = last?.created_at;
            return ts ? new Date(ts as string).getTime() : 0;
          })();
          const activityStaleMin = latestStageTs ? Math.floor((now - latestStageTs) / 60000) : 0;
          const activityIdle = latestStageTs > 0 && activityStaleMin >= 5;

          // Color severity:
          //   processDead → orange (real problem, intervention may be needed)
          //   activityIdle but processAlive → blue + muted info badge (silent post-processing, normal)
          //   neither → blue (active and emitting)
          const tone = processDead
            ? { bg: 'bg-[hsl(var(--warning-bg))] border border-[hsl(var(--warning)/0.25)]', icon: 'text-[hsl(var(--warning))]', text: 'text-[hsl(var(--warning))]' }
            : { bg: 'bg-[hsl(var(--info-bg))] border border-[hsl(var(--info)/0.25)]',     icon: 'text-[hsl(var(--info))]',   text: 'text-[hsl(var(--info))]' };

          return (
            <div className={`mt-3 flex items-center gap-2 px-3 py-2 rounded-lg ${tone.bg}`}>
              <RefreshCw className={`h-4 w-4 shrink-0 animate-spin ${tone.icon}`} />
              <p className={`text-sm font-medium ${tone.text}`}>
                {statusText}
                {selectedJob.progress > 0 && selectedJob.progress < 100 && (
                  <span className="ml-2 opacity-80">({selectedJob.progress}%)</span>
                )}
              </p>
              <div className="ml-auto flex items-center gap-1.5">
                {processDead ? (
                  <Badge variant="warning" className="text-xs">
                    {neverBeat
                      ? `No heartbeat ever · last change ${fallbackStaleMin}m ago`
                      : `Heartbeat stale ${heartbeatStaleMin}m — process may be dead`}
                  </Badge>
                ) : slowOpProtected ? (
                  // Not "alive" — the heartbeat may well be stale. It says the SERVER is
                  // deliberately not treating this as stuck, which is the thing an operator
                  // about to press Cancel needs to know.
                  <Badge variant="info" className="text-xs">
                    Long stage declared{slowOp?.operation ? ` (${slowOp.operation})` : ''} · not treated as stuck
                  </Badge>
                ) : neverBeat ? (
                  <Badge variant="outline" className="bg-muted text-muted-foreground text-xs">
                    No heartbeat reported yet
                  </Badge>
                ) : (
                  <Badge variant="success" className="text-xs">
                    Heartbeat {heartbeatStaleMin === 0 ? '<1m' : `${heartbeatStaleMin}m`} ago · alive
                  </Badge>
                )}
                {activityIdle && !processDead && (
                  <Badge variant="info" className="text-xs">
                    Last event {activityStaleMin}m ago · silent stage
                  </Badge>
                )}
              </div>
            </div>
          );
        }

        // Interrupted / Cancelled
        return (
          <div className="mt-3 flex items-center gap-2 px-3 py-2 rounded-lg bg-surface-sunken border border-hairline">
            <AlertTriangle className="h-4 w-4 text-muted-foreground shrink-0" />
            <p className="text-sm text-muted-foreground font-medium">
              Job {selectedJob.status}{currentStage ? ` at stage: ${currentStage.replace(/_/g, ' ')}` : ''}
            </p>
          </div>
        );
      })()}
    </>
  );
};
