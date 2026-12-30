import React from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Badge } from '@/components/core/ui/badge';
import {
  RefreshCw, AlertTriangle, CheckCircle, Zap, FileText, Image as ImageIcon, Package, XCircle, Download,
  Rocket, Link2, Globe, Search, Flame, Cog,
} from 'lucide-react';
import { getPipelineForJobType } from '@/components/Admin/AsyncJobQueueMonitor/constants';
import {
  latestStageStatuses, completedStages, failedStages, jobOutcome, describeFailures,
} from '@/components/Admin/AsyncJobQueueMonitor/jobOutcome';
import { HubFigures } from '@/components/core/hub';
import type { JobMonitor } from '@/components/Admin/AsyncJobQueueMonitor/monitor/useJobMonitor';

/** The stages, in order. */
export const JobPipelineProgress: React.FC<{ h: JobMonitor }> = ({ h }) => {
  const {
    selectedJob, jobCheckpoints, productProgress,
  } = h;
  return (
    <>
      {(() => {
        // Get job-type-specific pipeline stages
        const jobType = selectedJob?.job_type || 'product_discovery_upload';
        const jobSpecificPipeline = getPipelineForJobType(jobType);

        const pipelineStages = jobSpecificPipeline.map(stage => ({
          id: stage.id,
          name: stage.name,
          checkpoint: stage.checkpoint,
          icon: stage.id === 'initialized' ? Rocket :
                stage.id === 'completed' ? CheckCircle :
                stage.id.includes('image') ? ImageIcon :
                stage.id.includes('product') ? Package :
                stage.id.includes('chunk') ? FileText :
                stage.id.includes('clip') ? Zap :
                stage.id.includes('embed') ? Link2 :
                stage.id.includes('download') ? Download :
                stage.id.includes('scrape') ? Globe :
                stage.id.includes('discover') ? Search :
                stage.id.includes('warmup') ? Flame :
                Cog,
        }));

        // Get completed checkpoints. A stage counts as completed only
        // when its LATEST stage_history entry is not still `in_progress`
        // — otherwise a running stage (e.g. the PaddleOCR structural pass,
        // which emits an in_progress event before completed) renders as
        // done and the "current stage" indicator jumps ahead to the
        // next stage.
        const latestStatusByStage = latestStageStatuses(jobCheckpoints);
        const completedCheckpoints = completedStages(latestStatusByStage);
        const failedCheckpoints = failedStages(latestStatusByStage);
        const outcome = jobOutcome(selectedJob, jobCheckpoints);

        // Determine current stage by finding the NEXT pipeline stage that hasn't been checkpointed yet
        const getCurrentStage = () => {
          if (selectedJob?.status === 'completed') return 'completed';
          if (selectedJob?.status === 'failed') return 'failed';
          if (completedCheckpoints.includes('completed')) return 'completed';

          // Use current_stage from background_jobs metadata (for XML/Web Scraping)
          const currentStageFromJob = (selectedJob?.metadata as any)?.current_stage ||
            (selectedJob as any)?.current_stage;
          if (currentStageFromJob && pipelineStages.some(s => s.id === currentStageFromJob || s.checkpoint === currentStageFromJob)) {
            // Return the pipeline stage id, not the checkpoint name
            const match = pipelineStages.find(s => s.id === currentStageFromJob || s.checkpoint === currentStageFromJob);
            if (match) return match.id;
          }

          // Walk the pipeline in order — find the first stage whose checkpoint is NOT completed
          // That stage is the "current" one (currently in progress)
          for (const stage of pipelineStages) {
            if (stage.checkpoint && !completedCheckpoints.includes(stage.checkpoint)) {
              // Check if we also need to handle warmup_started (in-progress but not complete)
              if (stage.id === 'warmup' && completedCheckpoints.includes('warmup_started')) {
                return 'warmup'; // Warmup is in progress
              }
              return stage.id;
            }
          }

          // If metadata.stage exists, use it as a hint for what's happening
          const metaStage = selectedJob?.metadata?.stage;
          if (metaStage) {
            const mapped = pipelineStages.find(s => s.checkpoint === metaStage || s.id === metaStage);
            if (mapped) return mapped.id;
          }

          return pipelineStages[0]?.id || 'initialized';
        };

        const currentStage = getCurrentStage();
        const isJobCompleted = selectedJob?.status === 'completed' || currentStage === 'completed';
        const isJobFailed = selectedJob?.status === 'failed';

        // Get metrics from various sources
        const productsDiscovered = selectedJob?.metadata?.result?.products_discovered ||
          jobCheckpoints.find(cp => cp.stage === 'products_detected')?.checkpoint_data?.products_detected ||
          productProgress.length || 0;

        const pagesAnalyzed = selectedJob?.metadata?.result?.pages_processed ||
          jobCheckpoints.find(cp => cp.stage === 'products_detected')?.checkpoint_data?.total_pages || 0;

        const chunksCreated = selectedJob?.metadata?.result?.chunks_created ||
          selectedJob?.metadata?.chunks_created || 0;

        const imagesProcessed = selectedJob?.metadata?.result?.images_processed ||
          selectedJob?.metadata?.images_extracted || 0;

        const productsCreated = selectedJob?.metadata?.result?.products_created ||
          productProgress.filter(p => p.status === 'completed').length || 0;

        return (
          <Card className={`border-2 ${isJobCompleted && outcome.completedWithFailures ? 'border-[hsl(var(--warning)/0.25)] bg-[hsl(var(--warning-bg))]' : isJobCompleted ? 'border-[hsl(var(--success)/0.25)] bg-[hsl(var(--success-bg))]' : isJobFailed ? 'border-[hsl(var(--error)/0.25)] bg-[hsl(var(--error-bg))]' : 'border-primary/20 bg-primary/5'}`}>
            <CardHeader className="pb-4">
              <div className="flex items-center justify-between">
                <CardTitle className="flex items-center gap-2">
                  {isJobCompleted && outcome.completedWithFailures ? (
                    <>
                      <AlertTriangle className="h-4 w-4 text-[hsl(var(--warning))]" />
                      Completed with failures
                    </>
                  ) : isJobCompleted ? (
                    <>
                      <CheckCircle className="h-4 w-4 text-[hsl(var(--success))]" />
                      Pipeline Complete
                    </>
                  ) : isJobFailed ? (
                    <>
                      <XCircle className="h-4 w-4 text-[hsl(var(--error))]" />
                      Pipeline Failed
                    </>
                  ) : (
                    <>
                      <RefreshCw className="h-4 w-4 text-primary animate-spin" />
                      Processing Pipeline
                    </>
                  )}
                </CardTitle>
                <Badge className={isJobCompleted ? 'bg-[hsl(var(--success-bg))] text-[hsl(var(--success))] border-[hsl(var(--success)/0.25)]' : isJobFailed ? 'bg-[hsl(var(--error-bg))] text-[hsl(var(--error))] border-[hsl(var(--error)/0.25)]' : 'bg-[hsl(var(--info-bg))] text-[hsl(var(--info))] border-[hsl(var(--info)/0.25)]'}>
                  {isJobCompleted ? '100% Complete' : isJobFailed ? 'Failed' : `${selectedJob?.progress || 0}%`}
                </Badge>
              </div>
              <CardDescription>
                {isJobCompleted && outcome.completedWithFailures
                  ? describeFailures(outcome)
                  : isJobCompleted
                  ? 'All extraction stages completed successfully'
                  : isJobFailed
                  ? selectedJob?.error || 'An error occurred during processing'
                  : selectedJob?.metadata?.stage
                  ? `Stage: ${(selectedJob.metadata.stage as string).replace(/_/g, ' ')}${selectedJob?.metadata?.sub_stage ? ` → ${(selectedJob.metadata.sub_stage as string).replace(/_/g, ' ')}` : ''}`
                  : 'AI-powered document analysis and product extraction'}
              </CardDescription>
              {/* Progress bar */}
              {!isJobCompleted && !isJobFailed && (selectedJob?.progress || 0) > 0 && (
                <div className="mt-2 h-1.5 w-full bg-hairline rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[hsl(var(--accent-text))] rounded-full transition-all duration-500"
                    style={{ width: `${selectedJob?.progress || 0}%` }}
                  />
                </div>
              )}
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                {/* Pipeline Stage Flow */}
                <div className="flex items-center justify-between gap-2">
                  {pipelineStages.map((stage, index) => {
                    const recordedFailure = !!stage.checkpoint && failedCheckpoints.includes(stage.checkpoint);
                    const isComplete = !recordedFailure && (
                      (stage.checkpoint && completedCheckpoints.includes(stage.checkpoint)) ||
                      (stage.id === 'completed' && isJobCompleted));
                    const isCurrent = currentStage === stage.id && !isJobCompleted && !isJobFailed;
                    // When job failed, mark the stage where it failed
                    const isFailedStage = recordedFailure || (isJobFailed && !isComplete && !isCurrent && (() => {
                      // The failed stage is the first non-completed stage (where it stopped)
                      const failedStageFromMeta = selectedJob?.metadata?.stage;
                      if (failedStageFromMeta) {
                        return stage.id === failedStageFromMeta || stage.checkpoint === failedStageFromMeta;
                      }
                      // Fallback: first non-completed stage in the pipeline
                      const prevStageIndex = index > 0 ? index - 1 : 0;
                      const prevComplete = index === 0 ||
                        (pipelineStages[prevStageIndex].checkpoint && completedCheckpoints.includes(pipelineStages[prevStageIndex].checkpoint));
                      return prevComplete && !isComplete;
                    })());
                    const isPending = !isComplete && !isCurrent && !isFailedStage;

                    return (
                      <React.Fragment key={stage.id}>
                        <div className={`flex flex-col items-center flex-1 ${isPending ? 'opacity-40' : ''}`}>
                          <div className={`w-10 h-10 rounded-full flex items-center justify-center text-lg mb-1 ${
                            isComplete ? 'bg-[hsl(var(--success-bg))]' :
                            isFailedStage ? 'bg-[hsl(var(--error-bg))] ring-2 ring-[hsl(var(--error)/0.4)] ring-offset-1 ring-offset-background' :
                            isCurrent ? 'bg-[hsl(var(--info-bg))] ring-2 ring-[hsl(var(--info)/0.4)] ring-offset-1 ring-offset-background' :
                            'bg-hairline'
                          }`}>
                            {isCurrent ? (
                              <RefreshCw className="h-5 w-5 text-[hsl(var(--info))] animate-spin" />
                            ) : isFailedStage ? (
                              <XCircle className="h-5 w-5 text-[hsl(var(--error))]" />
                            ) : (
                              <stage.icon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                            )}
                          </div>
                          <span className={`text-xs font-medium text-center leading-tight ${
                            isComplete ? 'text-[hsl(var(--success))]' :
                            isFailedStage ? 'text-[hsl(var(--error))]' :
                            isCurrent ? 'text-[hsl(var(--info))]' :
                            'text-muted-foreground'
                          }`}>
                            {stage.name}
                          </span>
                        </div>
                        {index < pipelineStages.length - 1 && (
                          <div className={`h-0.5 flex-1 max-w-8 ${isComplete ? 'bg-[hsl(var(--success)/0.4)]' : isFailedStage ? 'bg-[hsl(var(--error)/0.4)]' : 'bg-hairline'}`} />
                        )}
                      </React.Fragment>
                    );
                  })}
                </div>

                {/* Summary Metrics */}
                <HubFigures
                  figures={[
                    { label: 'Products Found', value: productsDiscovered },
                    { label: 'Pages Analyzed', value: pagesAnalyzed },
                    { label: 'Text Chunks', value: chunksCreated },
                    { label: 'Images', value: imagesProcessed },
                    { label: 'Products Created', value: productsCreated },
                  ]}
                />

                {/* AI Models Used */}
                {jobCheckpoints.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-3 border-t border-hairline">
                    <span className="text-xs text-muted-foreground font-medium">AI Models:</span>
                    {completedCheckpoints.includes('warmup_complete') && (
                      <>
                        <Badge variant="info" className="text-xs">SigLIP Vision</Badge>
                        <Badge variant="info" className="text-xs">PaddleOCR-VL (Layout + OCR)</Badge>
                      </>
                    )}
                    {completedCheckpoints.includes('products_detected') && (
                      <Badge variant="success" className="text-xs">Claude Vision</Badge>
                    )}
                    <Badge variant="info" className="text-xs">Voyage Embeddings</Badge>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        );
      })()}
    </>
  );
};
