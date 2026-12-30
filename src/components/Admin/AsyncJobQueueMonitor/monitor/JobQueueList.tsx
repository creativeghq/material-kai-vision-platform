import React from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { TablePagination, paginate } from '@/components/core/ui/table-pagination';
import { HubEmptyState } from '@/components/core/hub/HubEmptyState';
import { RefreshCw, AlertTriangle, CheckCircle, Clock, Activity, ChevronRight, XCircle, Trash2 } from 'lucide-react';
import { HubMoreMenu } from '@/components/core/hub/HubMoreMenu';
import { DropdownMenuItem } from '@/components/core/ui/dropdown-menu';
import { LiveTimer } from '@/components/Admin/AsyncJobQueueMonitor/components/LiveTimer';
import { getStatusBadge } from '@/components/Admin/AsyncJobQueueMonitor/components/StatusBadge';
import { onEnterOrSpace } from '@/utils/a11y';
import { HubFigures } from '@/components/core/hub';
import type { JobMonitor } from '@/components/Admin/AsyncJobQueueMonitor/monitor/useJobMonitor';

/** The jobs and their status. */
export const JobQueueList: React.FC<{ h: JobMonitor }> = ({ h }) => {
  const {
    metrics, jobs, autoRefresh, setAutoRefresh, cancellingJob, clearingQueue, deletingJob, setAllPage,
    setShowDeleteJobModal, setShowTempCleanupModal, fetchJobDetails, fetchQueueData, filterValues,
    setFilterValues, filteredJobs, allPageSafe, formatTime, formatDate, handleCancelJob,
    handleClearQueue, handleDeleteJob,
  } = h;
  return (
    <div className="space-y-4">
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <Activity className="h-4 w-4 text-primary" />
                  All Background Jobs
                </CardTitle>
                <CardDescription>
                  {metrics.all_jobs.total} total jobs | Avg processing time:{' '}
                  {formatTime(metrics.all_jobs.avg_processing_time)}
                </CardDescription>
              </div>

              {/* Control Buttons */}
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" className={autoRefresh ? 'border-transparent bg-[hsl(var(--accent-soft))] text-[hsl(var(--accent-text))]' : undefined} size="sm" onClick={() => setAutoRefresh(!autoRefresh)} aria-pressed={autoRefresh}>
                  <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${autoRefresh ? 'animate-spin' : ''}`} />
                  {autoRefresh ? 'Auto-refresh On' : 'Auto-refresh Off'}
                </Button>
                <Button variant="outline" size="sm" onClick={fetchQueueData}>
                  <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
                  Refresh Now
                </Button>
                <HubMoreMenu busy={clearingQueue}>
                  <DropdownMenuItem
                    onSelect={() => void handleClearQueue()}
                    disabled={clearingQueue || jobs.filter(j => j.status === 'pending' || j.status === 'failed').length === 0}
                    title="Cancel all pending and failed jobs"
                  >
                    <XCircle />Clear Queue ({jobs.filter(j => j.status === 'pending' || j.status === 'failed').length})
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setShowDeleteJobModal(true)}><Trash2 />Delete Job by ID</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setShowTempCleanupModal(true)}><Trash2 />Cleanup Temp Files</DropdownMenuItem>
                </HubMoreMenu>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {/* Status Breakdown */}
            <HubFigures
              aria-label="Jobs by status"
              figures={[
                { label: 'Pending', icon: Clock, value: metrics.all_jobs.pending },
                { label: 'Processing', icon: RefreshCw, value: metrics.all_jobs.processing },
                { label: 'Completed', icon: CheckCircle, value: metrics.all_jobs.completed },
                { label: 'Failed', icon: XCircle, value: metrics.all_jobs.failed, tone: metrics.all_jobs.failed > 0 ? 'bad' : 'default' },
                { label: 'Interrupted', icon: AlertTriangle, value: metrics.all_jobs.interrupted, tone: metrics.all_jobs.interrupted > 0 ? 'attention' : 'default' },
                { label: 'Cancelled', icon: XCircle, value: metrics.all_jobs.cancelled, tone: 'muted' },
                { label: 'Retrying', icon: RefreshCw, value: metrics.all_jobs.retrying },
                { label: 'Total', icon: Activity, value: metrics.all_jobs.total },
              ]}
            />

            {/* Recent Jobs List */}
            <div className="mt-6">
              <h4 className="font-semibold mb-3 text-foreground">Recent Jobs</h4>
              <div className="space-y-2 max-h-96 overflow-y-auto">
                {filteredJobs.length === 0 ? (
                  Object.keys(filterValues).some((k) => filterValues[k] != null && filterValues[k] !== '')
                    ? <HubEmptyState variant="filtered" title="No jobs match these filters" action={<Button variant="outline" size="sm" onClick={() => setFilterValues({})}>Clear filters</Button>} />
                    : <HubEmptyState title="No jobs in the queue" description="Jobs appear here when a PDF import starts. Start one from Data Import." />
                ) : (
                  paginate(filteredJobs, allPageSafe).map((job) => (
                    <div
                      key={job.id}
                      className="flex items-center justify-between p-4 bg-surface-sunken rounded-lg border border-hairline hover:bg-hairline transition group"
                    >
                      <div
                        role="button"
                        tabIndex={0}
                        onKeyDown={onEnterOrSpace(() => fetchJobDetails(job))}
                        className="flex-1 cursor-pointer"
                        onClick={() => fetchJobDetails(job)}
                      >
                        <div className="text-sm font-medium text-foreground group-hover:text-primary transition">
                          {job.metadata?.filename || job.document_id?.slice(0, 8) || 'Unknown'}
                        </div>
                        <div className="text-xs text-muted-foreground mt-1 flex items-center gap-2">
                          <span>{formatDate(job.created_at)}</span>
                          <span>•</span>
                          <span>Progress: {job.progress}%</span>
                          <span>•</span>
                          <span className="font-medium">
                            <LiveTimer job={job} />
                          </span>
                          {job.total_ai_cost_usd !== undefined && job.total_ai_cost_usd > 0 && (
                            <>
                              <span>•</span>
                              <span className="font-semibold text-[hsl(var(--success))]">${job.total_ai_cost_usd.toFixed(4)}</span>
                            </>
                          )}
                        </div>
                        {job.metadata?.stage && (
                          <div className="text-xs text-muted-foreground mt-1">
                            Stage: {(job.metadata as any)?.sub_stage || job.metadata.stage}
                            {(job.metadata as any)?.sub_stage && (
                              <span className="ml-1 text-muted-foreground">({job.metadata.stage})</span>
                            )}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        {job.metadata?.retry_count && job.metadata.retry_count > 0 && (
                          <Badge variant="warning">
                            Retry {job.metadata.retry_count}
                          </Badge>
                        )}
                        {getStatusBadge(job.status, job)}
                        {(job.status === 'processing' || job.status === 'pending') && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              handleCancelJob(job.id);
                            }}
                            disabled={cancellingJob === job.id}
                            className="p-1.5 bg-[hsl(var(--error-bg))] hover:bg-[hsl(var(--error)/0.15)] text-[hsl(var(--error))] rounded transition-colors disabled:opacity-50"
                            title="Cancel job"
                          >
                            {cancellingJob === job.id ? (
                              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <XCircle className="h-3.5 w-3.5" />
                            )}
                          </button>
                        )}
                        {(job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled') && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteJob(job.id);
                            }}
                            disabled={deletingJob === job.id}
                            className="p-1.5 bg-hairline hover:bg-surface-hover text-foreground rounded transition-colors disabled:opacity-50"
                            title="Delete job"
                          >
                            {deletingJob === job.id ? (
                              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="h-3.5 w-3.5" />
                            )}
                          </button>
                        )}
                        <ChevronRight
                          className="h-4 w-4 text-muted-foreground group-hover:text-primary transition cursor-pointer"
                          onClick={() => fetchJobDetails(job)}
                        />
                      </div>
                    </div>
                  ))
                )}
              </div>
              <TablePagination
                page={allPageSafe}
                total={filteredJobs.length}
                onPageChange={setAllPage}
                label="jobs"
              />
            </div>
          </CardContent>
        </Card>
    </div>
  );
};
