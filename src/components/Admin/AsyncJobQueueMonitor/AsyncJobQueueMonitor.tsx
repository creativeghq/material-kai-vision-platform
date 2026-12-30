import React from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Alert, AlertDescription } from '@/components/core/ui/alert';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/core/ui/tabs';
import { TablePagination, paginate } from '@/components/core/ui/table-pagination';
import { FilterBar } from '@/components/core/filters';
import { TempFileCleanupModal } from '@/components/Admin/TempFileCleanupModal';
import { DocumentHealthPanel } from '@/components/Admin/AsyncJobQueueMonitor/DocumentHealthPanel';
import { HubEmptyState } from '@/components/core/hub/HubEmptyState';
import { EmbeddingBackfillCard } from '@/components/Admin/AsyncJobQueueMonitor/EmbeddingBackfillCard';
import { RefreshCw, AlertTriangle, Clock, Zap, Activity, Trash2, ListChecks } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { PageHeader } from '@/components/shared/PageHeader';
import { PipelineErrorsPanel } from '@/components/Admin/AsyncJobQueueMonitor/components/PipelineErrorsPanel';
import { HubFigures } from '@/components/core/hub';
import { useJobMonitor } from '@/components/Admin/AsyncJobQueueMonitor/monitor/useJobMonitor';
import { JobQueueList } from '@/components/Admin/AsyncJobQueueMonitor/monitor/JobQueueList';
import { JobDetailsHeader } from '@/components/Admin/AsyncJobQueueMonitor/monitor/JobDetailsHeader';
import { JobPipelineProgress } from '@/components/Admin/AsyncJobQueueMonitor/monitor/JobPipelineProgress';
import { JobProductList } from '@/components/Admin/AsyncJobQueueMonitor/monitor/JobProductList';
import { JobLogsTab } from '@/components/Admin/AsyncJobQueueMonitor/monitor/JobLogsTab';
import { JobFacts } from '@/components/Admin/AsyncJobQueueMonitor/monitor/JobFacts';

export const AsyncJobQueueMonitor: React.FC = () => {
  const h = useJobMonitor();
  const {
    metrics, jobCoverage, loading, error, selectedJob, setSelectedJob, loadingCheckpoints, deletingJob,
    setFailedPage, showDeleteJobModal, setShowDeleteJobModal, deleteJobId, setDeleteJobId,
    showTempCleanupModal, setShowTempCleanupModal, fetchQueueData, filterGroups, filterValues,
    setFilterValues, previewCount, failedJobs, failedPageSafe, formatTime, formatDate,
    handleDeleteJobById,
  } = h;

  if (loading) {
    return (
      <div className="min-h-screen">
        <PageHeader icon={ListChecks} title="Job Queue" subtitle="Processing jobs, their stages and progress, and document health." />
        <div className="p-6">
          <div className="flex items-center justify-center h-64">
            <div className="text-center">
              <RefreshCw className="w-8 h-8 animate-spin mx-auto mb-2" />
              <p>Loading queue data...</p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (error && !metrics) {
    return (
      <div className="min-h-screen">
        <PageHeader icon={ListChecks} title="Job Queue" subtitle="Processing jobs, their stages and progress, and document health." />
        <div className="p-6">
          <Alert className="bg-[hsl(var(--error-bg))] border-[hsl(var(--error)/0.25)]">
            <AlertTriangle className="h-4 w-4 text-[hsl(var(--error))]" />
            <AlertDescription className="text-[hsl(var(--error))]">
              Error: {error}
            </AlertDescription>
          </Alert>
          <Button variant="outline" size="sm" className="mt-3" onClick={() => void fetchQueueData()}>
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" />Try again
          </Button>
        </div>
      </div>
    );
  }

  if (!metrics) {
    return (
      <div className="min-h-screen">
        <PageHeader icon={ListChecks} title="Job Queue" subtitle="Processing jobs, their stages and progress, and document health." />
        <div className="p-4 sm:p-6">
          <HubEmptyState
            icon={ListChecks}
            title="Queue data could not be loaded"
            description="The job metrics did not answer. Refresh to try again."
            action={<Button variant="outline" size="sm" onClick={() => void fetchQueueData()}>Refresh</Button>}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen">
      <PageHeader icon={ListChecks} title="Job Queue" subtitle="Processing jobs, their stages and progress, and document health." />

      <div className="p-4 sm:p-6 space-y-6">
        {error && (
          <Alert className="border-[hsl(var(--warning)/0.25)] bg-[hsl(var(--warning-bg))]">
            <AlertTriangle className="h-4 w-4 text-[hsl(var(--warning))]" />
            <AlertDescription className="text-sm">The last refresh failed, so these figures may be old: {error}</AlertDescription>
          </Alert>
        )}

        {/* Embedding coverage — backfill-agent health at a glance */}
        <EmbeddingBackfillCard />

        {/* The tiles below are reduced client-side over the fetched page, not over the queue.
            Say so whenever those two differ. (#365 AD-8) */}
        {jobCoverage.total !== null && jobCoverage.total > jobCoverage.fetched && (
          <Alert className="border-[hsl(var(--warning)/0.25)] bg-[hsl(var(--warning-bg))]">
            <AlertTriangle className="h-4 w-4 text-[hsl(var(--warning))]" />
            <AlertDescription className="text-sm">
              <span className="font-semibold">
                Counts cover the {jobCoverage.fetched.toLocaleString()} most recent jobs of{' '}
                {jobCoverage.total.toLocaleString()}.
              </span>{' '}
              Totals, success rates and averages below are computed over that page only — they are
              not queue-wide figures.
            </AlertDescription>
          </Alert>
        )}

        {/* Overview Metrics - Compact Design */}
        <HubFigures
          figures={[
            { label: 'Documents', icon: Clock, value: metrics.total_documents },
            {
              label: 'Success Rate',
              icon: Zap,
              value: metrics.all_jobs.success_rate != null ? `${metrics.all_jobs.success_rate.toFixed(1)}%` : '—',
              help: 'Completed ÷ (completed + failed). Pending, running and cancelled jobs are not counted.',
            },
            { label: 'Avg Time', icon: Activity, value: formatTime(metrics.all_jobs.avg_processing_time) },
            { label: 'Total Jobs', icon: Activity, value: metrics.all_jobs.total },
          ]}
        />

      <FilterBar
        groups={filterGroups}
        values={filterValues}
        onChange={setFilterValues}
        previewCount={previewCount}
        title="Filter jobs"
        searchPlaceholder="Search filename, source, job id…"
      />

      <JobQueueList h={h} />

      {/* Error Logs */}
      {failedJobs.length > 0 && (
        <Card className="border-[hsl(var(--error)/0.25)] bg-[hsl(var(--error-bg))] backdrop-blur-sm">
          <CardHeader>
            <CardTitle className="text-[hsl(var(--error))] flex items-center gap-2">
              <AlertTriangle className="h-4 w-4" />
              Failed Jobs
            </CardTitle>
            <CardDescription className="text-[hsl(var(--error))]">
              Jobs that failed after all retry attempts
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {paginate(failedJobs, failedPageSafe)
                .map((job) => (
                  <div
                    key={job.id}
                    className="p-4 bg-[hsl(var(--error-bg))] rounded-lg border border-[hsl(var(--error)/0.25)]"
                  >
                    <div className="flex items-start justify-between">
                      <div className="flex-1">
                        <div className="text-sm font-medium text-[hsl(var(--error))]">
                          {job.metadata?.filename || job.document_id?.slice(0, 8) || 'Unknown'}
                        </div>
                        <div className="text-xs text-[hsl(var(--error))] mt-1">
                          {job.error || 'Unknown error'}
                        </div>
                        <div className="text-xs text-muted-foreground mt-1">
                          Failed: {job.failed_at ? formatDate(job.failed_at) : 'N/A'}
                        </div>
                      </div>
                      {job.metadata?.retry_count && (
                        <Badge variant="error">
                          {job.metadata.retry_count} retries
                        </Badge>
                      )}
                    </div>
                  </div>
                ))}
            </div>
            <TablePagination
              page={failedPageSafe}
              total={failedJobs.length}
              onPageChange={setFailedPage}
              label="failed jobs"
              className="-mx-6 -mb-6 mt-2"
            />
          </CardContent>
        </Card>
      )}

      {/* Job Details Modal */}
      <Dialog open={!!selectedJob} onOpenChange={(open) => {
        if (!open) setSelectedJob(null);
      }}>
        <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
          <JobDetailsHeader h={h} />

          {loadingCheckpoints ? (
            <div className="flex items-center justify-center py-12">
              <RefreshCw className="h-8 w-8 animate-spin text-primary" />
            </div>
          ) : (
            <>
            {/* Pipeline error observability panel — only renders when the
                job has a `failure_summary` aggregate (added 2026-05-02).
                Surfaces failed products, OCR failures, recovery attempts in
                one place above the tabs so operators don't have to dig. */}
            {selectedJob && (selectedJob as any).failure_summary && (
              <div className="mb-4">
                <PipelineErrorsPanel
                  jobId={selectedJob.id}
                  failureSummary={(selectedJob as any).failure_summary}
                />
              </div>
            )}
            <Tabs defaultValue="products" className="w-full">
              <TabsList className={`grid w-full ${selectedJob?.status === 'completed' ? 'grid-cols-3' : 'grid-cols-2'}`}>
                <TabsTrigger value="products">Product Extraction Pipeline</TabsTrigger>
                <TabsTrigger value="logs">Technical Logs</TabsTrigger>
                {selectedJob?.status === 'completed' && (
                  <TabsTrigger value="health">Document Health</TabsTrigger>
                )}
              </TabsList>

              {/* Product Extraction Tab - Enhanced with complete pipeline */}
              <TabsContent value="products" className="space-y-6 mt-6">
                {/* Pipeline Progress Overview */}
                <JobPipelineProgress h={h} />

                {/* Product Processing Pipeline */}
                <JobProductList h={h} />
              </TabsContent>

              {/* Technical Logs Tab */}
              <JobLogsTab h={h} />

              {/* Document Health Tab — shown after the job finishes.
                  Calls /api/internal/document-extraction-status/{document_id}
                  and displays catalog-layout detection results, legend
                  extraction status, global certifications, per-product
                  coverage buckets, and a per-product drilldown with
                  missing critical fields + source breakdown. */}
              {selectedJob?.status === 'completed' && (
                <TabsContent value="health" className="space-y-4 mt-6">
                  {selectedJob?.document_id ? (
                    <DocumentHealthPanel documentId={selectedJob.document_id} />
                  ) : (
                    <Alert>
                      <AlertDescription>
                        This job has no linked document_id, so the extraction
                        health report cannot be displayed.
                      </AlertDescription>
                    </Alert>
                  )}
                </TabsContent>
              )}
            </Tabs>

            {/* Shared Processing Metrics Footer */}
            <JobFacts h={h} />
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Delete Job by ID Modal */}
      <Dialog open={showDeleteJobModal} onOpenChange={setShowDeleteJobModal}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Trash2 className="h-5 w-5 text-[hsl(var(--warning))]" />
              Delete Job by ID
            </DialogTitle>
            <DialogDescription>
              Enter the job ID to delete. This will remove the job and ALL associated data including chunks, embeddings, images, products, and storage files.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <label htmlFor="jobIdToDelete" className="text-sm font-medium">
                Job ID
              </label>
              <input
                id="jobIdToDelete"
                type="text"
                value={deleteJobId}
                onChange={(e) => setDeleteJobId(e.target.value)}
                placeholder="Enter job ID..."
                className="w-full mt-1 px-3 py-2 border border-hairline rounded-sm bg-background"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setShowDeleteJobModal(false)}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                onClick={handleDeleteJobById}
                disabled={!deleteJobId.trim() || deletingJob === deleteJobId}
              >
                {deletingJob === deleteJobId ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    Deleting...
                  </>
                ) : (
                  <>
                    <Trash2 className="w-4 h-4 inline mr-1.5" />
                    Delete Job
                  </>
                )}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Temp File Cleanup Modal */}
      <TempFileCleanupModal
        open={showTempCleanupModal}
        onOpenChange={setShowTempCleanupModal}
      />
      </div>
    </div>
  );
};

export default AsyncJobQueueMonitor;
