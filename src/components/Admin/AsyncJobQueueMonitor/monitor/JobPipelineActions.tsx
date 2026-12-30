import React from 'react';
import { Button } from '@/components/core/ui/button';
import { RefreshCw, AlertTriangle, CheckCircle, Zap, FileText, Image as ImageIcon } from 'lucide-react';
import { HubMoreMenu } from '@/components/core/hub/HubMoreMenu';
import { DropdownMenuItem } from '@/components/core/ui/dropdown-menu';
import type { JobMonitor } from '@/components/Admin/AsyncJobQueueMonitor/monitor/useJobMonitor';

/** Repair actions for a finished or stopped job. */
export const JobPipelineActions: React.FC<{ h: JobMonitor }> = ({ h }) => {
  const {
    selectedJob, pipelineActionLoading, pipelineValidationResult, handlePipelineReset,
    handlePipelineValidate, handleRegenerateTextEmbeddings, handleRegenerateImageEmbeddings,
    handleFillAllEmbeddings,
  } = h;
  return (
    <>
      {selectedJob && ['failed', 'interrupted', 'completed', 'initialized', 'cancelled'].includes(selectedJob.status) && (
        <div className="mt-4 p-3 rounded-lg border border-hairline bg-surface-sunken">
          <div className="text-xs font-bold text-muted-foreground mb-2">Pipeline Actions</div>
          <div className="flex flex-wrap gap-2">
            {/* Reset — only for failed/interrupted */}
            {['failed', 'interrupted'].includes(selectedJob.status) && (
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs"
                disabled={pipelineActionLoading !== null}
                onClick={() => handlePipelineReset(selectedJob)}
              >
                {pipelineActionLoading === 'reset' ? (
                  <RefreshCw className="h-3 w-3 mr-1.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3 w-3 mr-1.5" />
                )}
                Reset Job
              </Button>
            )}
            {/* Validate — always when document_id exists */}
            {selectedJob.document_id && (
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs"
                disabled={pipelineActionLoading !== null}
                onClick={() => handlePipelineValidate(selectedJob)}
              >
                {pipelineActionLoading === 'validate' ? (
                  <RefreshCw className="h-3 w-3 mr-1.5 animate-spin" />
                ) : (
                  <CheckCircle className="h-3 w-3 mr-1.5" />
                )}
                Validate Pipeline
              </Button>
            )}
            {/* One-click: fill BOTH text and image embeddings */}
            {selectedJob.document_id && (
              <Button
                size="sm"
                variant="default"
                className="h-7 text-xs"
                disabled={pipelineActionLoading !== null}
                onClick={() => handleFillAllEmbeddings(selectedJob)}
                title="Fill ALL missing embeddings for this document — runs the text regenerator and the image regenerator back-to-back. Use this after a job that finished with partial embeddings."
              >
                {pipelineActionLoading === 'fill-all-embeddings' ? (
                  <RefreshCw className="h-3 w-3 mr-1.5 animate-spin" />
                ) : (
                  <Zap className="h-3 w-3 mr-1.5" />
                )}
                Fill All Embeddings
              </Button>
            )}
            {selectedJob.document_id && (
              <HubMoreMenu busy={pipelineActionLoading === 'text-embeddings' || pipelineActionLoading === 'image-embeddings'}>
                <DropdownMenuItem disabled={pipelineActionLoading !== null} onSelect={() => void handleRegenerateTextEmbeddings(selectedJob)}
                  title="Generate Voyage AI text embeddings for any document chunks that are missing them">
                  <FileText />Fill Text
                </DropdownMenuItem>
                <DropdownMenuItem disabled={pipelineActionLoading !== null} onSelect={() => void handleRegenerateImageEmbeddings(selectedJob)}
                  title="Generate the image embeddings that are missing in this document. Finished images are left alone.">
                  <ImageIcon />Fill Images
                </DropdownMenuItem>
              </HubMoreMenu>
            )}
          </div>
          {/* Validation results */}
          {pipelineValidationResult && (
            <div className="mt-3 text-xs space-y-2">
              <div className="flex flex-wrap gap-2">
                {Object.entries(pipelineValidationResult.stages_complete || {}).map(([k, v]) => (
                  <span key={k} className="px-2 py-0.5 bg-hairline border border-hairline rounded font-mono">
                    {k}: <strong>{String(v)}</strong>
                  </span>
                ))}
              </div>
              {pipelineValidationResult.issues?.length > 0 && (
                <div className="space-y-1">
                  {pipelineValidationResult.issues.map((issue: string, i: number) => (
                    <div key={i} className="flex items-start gap-1.5 text-[hsl(var(--warning))]">
                      <AlertTriangle className="h-3 w-3 mt-0.5 shrink-0" />
                      <span>{issue}</span>
                    </div>
                  ))}
                </div>
              )}
              {pipelineValidationResult.recommendations?.length > 0 && (
                <div className="space-y-1 text-muted-foreground">
                  {pipelineValidationResult.recommendations.map((rec: string, i: number) => (
                    <div key={i} className="flex items-start gap-1.5">
                      <span className="text-primary font-bold shrink-0">→</span>
                      <span>{rec}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </>
  );
};
