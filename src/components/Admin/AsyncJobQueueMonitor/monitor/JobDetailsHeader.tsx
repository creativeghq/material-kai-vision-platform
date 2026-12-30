import React from 'react';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Alert, AlertDescription } from '@/components/core/ui/alert';
import { toast } from 'sonner';
import { AlertTriangle, CheckCircle, Clock, Activity, FileText, XCircle, Copy, Play, PauseCircle } from 'lucide-react';
import { DialogDescription, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { LiveTimer } from '@/components/Admin/AsyncJobQueueMonitor/components/LiveTimer';
import type { JobMonitor } from '@/components/Admin/AsyncJobQueueMonitor/monitor/useJobMonitor';
import { JobCurrentStage } from '@/components/Admin/AsyncJobQueueMonitor/monitor/JobCurrentStage';
import { JobPipelineActions } from '@/components/Admin/AsyncJobQueueMonitor/monitor/JobPipelineActions';

/** The open job: progress, actions and recovery. */
export const JobDetailsHeader: React.FC<{ h: JobMonitor }> = ({ h }) => {
  const {
    selectedJob, formatTime, formatDate, getElapsedTime, handleContinueJob, handleFailJob,
  } = h;
  return (
    <DialogHeader>
      <DialogTitle className="flex items-center gap-2">
        <FileText className="h-5 w-5 text-primary" />
        Processing Document
      </DialogTitle>
      <DialogDescription asChild>
        <div className="space-y-1 text-sm text-muted-foreground">
          <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-foreground">Job ID:</span>
            <code className="px-2 py-0.5 bg-muted rounded text-xs font-mono select-all">
              {selectedJob?.id}
            </code>
          </div>
          {selectedJob?.document_id && (
            <div className="flex items-center gap-2">
              <span className="font-semibold text-foreground">Document ID:</span>
              <code className="px-2 py-0.5 bg-muted rounded text-xs font-mono">
                {selectedJob.document_id.slice(0, 8)}...
              </code>
            </div>
          )}
          {selectedJob?.metadata?.filename && (
            <div className="flex items-center gap-2">
              <span className="font-semibold text-foreground">Filename:</span>
              <span className="text-xs">{selectedJob.metadata.filename}</span>
            </div>
          )}
          {selectedJob?.metadata?.vision_model && (
            <div className="flex items-center gap-2">
              <span className="font-semibold text-foreground">AI Vision:</span>
              <Badge variant="info" className="text-xs py-0 px-1.5 h-auto font-bold">
                {selectedJob.metadata.vision_model}
              </Badge>
            </div>
          )}
          {selectedJob && (
            <div className="flex items-center gap-4 mt-1 pt-1 border-t border-hairline">
              <div className="flex items-center gap-2">
                <Clock className="h-3 w-3 text-muted-foreground" />
                <span className="text-xs font-semibold text-muted-foreground">Queue Wait:</span>
                <span className="text-xs font-bold text-foreground">
                  {(() => {
                    // Terminal jobs without started_at — processed instantly
                    if (['completed', 'failed', 'cancelled'].includes(selectedJob.status) && !selectedJob.started_at) {
                      return '< 1s';
                    }
                    // Still pending — show live elapsed since created
                    if (!selectedJob.started_at && selectedJob.status === 'pending') {
                      return <LiveTimer job={selectedJob} />;
                    }
                    // Processing but backend hasn't set started_at yet — show elapsed from created
                    if (!selectedJob.started_at) {
                      const elapsed = (Date.now() - new Date(selectedJob.created_at).getTime()) / 1000;
                      return formatTime(Math.max(0, elapsed));
                    }
                    const waitMs = new Date(selectedJob.started_at).getTime() - new Date(selectedJob.created_at).getTime();
                    return formatTime(Math.max(0, waitMs / 1000));
                  })()}
                </span>
              </div>
              <div className="flex items-center gap-2 border-l pl-4">
                <Activity className={`h-3 w-3 ${selectedJob.status === 'failed' ? 'text-[hsl(var(--error))]' : selectedJob.status === 'processing' ? 'text-primary' : 'text-muted-foreground'}`} />
                <span className="text-xs font-semibold text-muted-foreground">Total Processing:</span>
                <span className={`text-xs font-bold ${selectedJob.status === 'failed' ? 'text-[hsl(var(--error))]' : 'text-foreground'}`}>
                  {(() => {
                    if (selectedJob.status === 'processing' || selectedJob.status === 'retrying') {
                      return <LiveTimer job={selectedJob} />;
                    }
                    if (selectedJob.status === 'failed') {
                      // Show final time for failed jobs
                      if (selectedJob.started_at && selectedJob.failed_at) {
                        const start = new Date(selectedJob.started_at).getTime();
                        const end = new Date(selectedJob.failed_at).getTime();
                        return formatTime(Math.floor((end - start) / 1000));
                      }
                      if (selectedJob.failed_at) {
                        const start = new Date(selectedJob.created_at).getTime();
                        const end = new Date(selectedJob.failed_at).getTime();
                        return formatTime(Math.floor((end - start) / 1000));
                      }
                      return 'Failed';
                    }
                    // For completed jobs without started_at, calculate from created_at to completed_at
                    if (selectedJob.status === 'completed' && !selectedJob.started_at && selectedJob.completed_at) {
                      const start = new Date(selectedJob.created_at).getTime();
                      const end = new Date(selectedJob.completed_at).getTime();
                      return formatTime(Math.floor((end - start) / 1000));
                    }
                    return getElapsedTime(selectedJob);
                  })()}
                </span>
              </div>
              {/* AI Cost Summary */}
              {(selectedJob.total_ai_cost_usd !== undefined || selectedJob.total_credits_used !== undefined) && (
                <>
                  <div className="flex items-center gap-2 border-l pl-4">
                    <span className="text-xs font-semibold text-muted-foreground">AI Cost:</span>
                    <span className="text-xs font-bold text-[hsl(var(--success))]">
                      ${(selectedJob.total_ai_cost_usd || 0).toFixed(4)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 border-l pl-4">
                    <span className="text-xs font-semibold text-muted-foreground">Credits:</span>
                    <span className="text-xs font-bold text-[hsl(var(--info))]">
                      {(selectedJob.total_credits_used || 0).toFixed(2)}
                    </span>
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        {/* Dynamic Processing Status — shows for ALL active states */}
        <JobCurrentStage h={h} />

        {/* Slow-operation marker (active long-running stage).
            Shown when current_slow_operation is non-null — explains
            why heartbeat may look idle and why auto-recovery is
            intentionally suppressing recovery on this job. */}
        {selectedJob?.current_slow_operation && typeof selectedJob.current_slow_operation === 'object' && (() => {
          const slowOp = selectedJob.current_slow_operation as {
            operation?: string;
            started_at?: string;
            expected_max_seconds?: number;
          };
          const startedAt = slowOp.started_at ? new Date(slowOp.started_at).getTime() : null;
          const elapsedSec = startedAt ? Math.floor((Date.now() - startedAt) / 1000) : null;
          const maxSec = slowOp.expected_max_seconds ?? null;
          const overBudget = elapsedSec !== null && maxSec !== null && elapsedSec > maxSec;
          return (
            <Alert className={`mt-3 ${overBudget ? 'bg-[hsl(var(--warning-bg))] border-[hsl(var(--warning)/0.25)]' : 'bg-[hsl(var(--info-bg))] border-[hsl(var(--info)/0.25)]'}`}>
              <Activity className="h-4 w-4" />
              <AlertDescription className={overBudget ? 'text-[hsl(var(--warning))]' : 'text-[hsl(var(--info))]'}>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-sm">
                    Long-running stage active: <code className="text-xs">{slowOp.operation ?? 'unknown'}</code>
                  </span>
                  <Badge variant="outline" className="text-xs">
                    {elapsedSec !== null ? `${elapsedSec}s` : '?'}
                    {maxSec !== null && ` / ${maxSec}s budget`}
                    {overBudget && ' · over budget'}
                  </Badge>
                </div>
                <p className="text-xs mt-1 opacity-80">
                  Auto-recovery is suppressing stuck-job detection while this is in flight.
                </p>
              </AlertDescription>
            </Alert>
          );
        })()}

        {/* Zero-entities / extract-only / other explicit completion reasons.
            Without this, a "completed" job with 0 products looks identical
            to a normal completion and operators can't distinguish a clean
            no-op from a discovery failure. */}
        {selectedJob?.status === 'completed' && (selectedJob.metadata as any)?.completion_reason && (() => {
          const reason = (selectedJob.metadata as any).completion_reason as string;
          const reasonLabels: Record<string, { label: string; tone: 'warn' | 'info' }> = {
            zero_entities_discovered: {
              label: 'Completed — but discovery returned ZERO entities. PDF text layer may be empty (scanned-only), or the catalog has nothing in the requested categories.',
              tone: 'warn',
            },
            extract_only_mode: {
              label: 'Completed in extract-only mode — Stage 1.5 layout precompute only, no products/chunks/embeddings.',
              tone: 'info',
            },
          };
          const info = reasonLabels[reason] ?? { label: `Completed with reason: ${reason}`, tone: 'info' as const };
          const toneClass = info.tone === 'warn'
            ? 'bg-[hsl(var(--warning-bg))] border-[hsl(var(--warning)/0.25)] text-[hsl(var(--warning))]'
            : 'bg-[hsl(var(--info-bg))] border-[hsl(var(--info)/0.25)] text-[hsl(var(--info))]';
          return (
            <Alert className={`mt-3 ${toneClass}`}>
              <AlertTriangle className="h-4 w-4" />
              <AlertDescription>{info.label}</AlertDescription>
            </Alert>
          );
        })()}

        {/* Failure Diagnostics */}
        {selectedJob?.status === 'failed' && (
          <Alert variant="destructive" className="mt-4 bg-[hsl(var(--error-bg))] border-[hsl(var(--error)/0.25)]">
            <AlertTriangle className="h-4 w-4 text-[hsl(var(--error))]" />
            <AlertDescription className="text-[hsl(var(--error))]">
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between">
                  <span className="font-bold">Extraction Failed</span>
                  <span className="text-xs font-mono opacity-70">
                    {selectedJob.failed_at ? formatDate(selectedJob.failed_at) : 'Just now'}
                  </span>
                </div>
                <p className="text-sm font-medium mt-1">
                  {selectedJob.error || 'An unexpected error occurred during processing.'}
                </p>
                <div className="mt-2 flex items-center gap-4 text-xs font-bold text-[hsl(var(--error))]">
                  <div className="flex items-center gap-1">
                    <Activity className="h-3 w-3" />
                    Stage: {((selectedJob.metadata as any)?.sub_stage || selectedJob.metadata?.stage || 'initializing').replace(/_/g, ' ')}
                    {(selectedJob.metadata as any)?.sub_stage && selectedJob.metadata?.stage && (
                      <span className="ml-1 text-muted-foreground">({(selectedJob.metadata.stage as string).replace(/_/g, ' ')})</span>
                    )}
                  </div>
                  <button
                    onClick={() => {
                      navigator.clipboard.writeText(selectedJob.id);
                      toast.success('Job ID copied to clipboard');
                    }}
                    className="hover:underline flex items-center gap-1"
                  >
                    <Copy className="h-3 w-3" />
                    Copy Job ID for logs
                  </button>
                </div>
              </div>
            </AlertDescription>
          </Alert>
        )}

        {/* Pipeline Actions — shown for failed, interrupted, completed, and initialized jobs */}
        <JobPipelineActions h={h} />

        {/* Interrupted Job Actions */}
        {selectedJob?.status === 'interrupted' && (
          <Alert className="mt-4 bg-[hsl(var(--warning-bg))] border-[hsl(var(--warning)/0.25)]">
            <PauseCircle className="h-4 w-4 text-[hsl(var(--warning))]" />
            <AlertDescription className="text-[hsl(var(--warning))]">
              <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <span className="font-bold">Job Interrupted</span>
                  <span className="text-xs font-mono opacity-70">
                    {selectedJob.interrupted_at ? formatDate(selectedJob.interrupted_at) : 'Just now'}
                  </span>
                </div>
                <p className="text-sm font-medium">
                  {selectedJob.error || 'This job was interrupted and can be resumed or marked as failed.'}
                </p>
                <div className="flex items-center gap-4 text-xs font-bold text-[hsl(var(--warning))] mb-2">
                  <div className="flex items-center gap-1">
                    <Activity className="h-3 w-3" />
                    Stage: {((selectedJob.metadata as any)?.sub_stage || selectedJob.metadata?.stage || 'initializing').replace(/_/g, ' ')}
                    {(selectedJob.metadata as any)?.sub_stage && selectedJob.metadata?.stage && (
                      <span className="ml-1 text-muted-foreground">({(selectedJob.metadata.stage as string).replace(/_/g, ' ')})</span>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    <CheckCircle className="h-3 w-3" />
                    Progress: {selectedJob.progress || 0}%
                  </div>
                </div>
                <div className="flex items-center gap-3 pt-2 border-t border-[hsl(var(--warning)/0.25)]">
                  <Button
                    size="sm"
                    onClick={() => handleContinueJob(selectedJob.id)}
                  >
                    <Play className="h-4 w-4 mr-2" />
                    Continue job
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() => handleFailJob(selectedJob.id)}
                  >
                    <XCircle className="h-4 w-4 mr-2" />
                    Mark as failed
                  </Button>
                  <button
                    onClick={() => {
                      navigator.clipboard.writeText(selectedJob.id);
                      toast.success('Job ID copied to clipboard');
                    }}
                    className="ml-auto text-xs font-bold hover:underline flex items-center gap-1 text-[hsl(var(--warning))]"
                  >
                    <Copy className="h-3 w-3" />
                    Copy Job ID
                  </button>
                </div>
              </div>
            </AlertDescription>
          </Alert>
        )}
        </div>
      </DialogDescription>
    </DialogHeader>
  );
};
