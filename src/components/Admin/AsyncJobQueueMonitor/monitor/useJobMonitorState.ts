import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type {
  ProductProgress, BackgroundJob, JobSpendRow, QueueMetrics,
} from '@/components/Admin/AsyncJobQueueMonitor/types';

/** What the screen holds. */
export function useJobMonitorState() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [metrics, setMetrics] = useState<QueueMetrics | null>(null);
  // What the tiles below were actually computed over. `total: null` means the server count could
  // not be read — reported as unknown rather than assumed equal. (#365 AD-8)
  const [jobCoverage, setJobCoverage] = useState<{ fetched: number; total: number | null }>({ fetched: 0, total: null });
  const [jobs, setJobs] = useState<BackgroundJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [selectedJob, setSelectedJob] = useState<BackgroundJob | null>(null);
  const [jobCheckpoints, setJobCheckpoints] = useState<any[]>([]);
  const [loadingCheckpoints, setLoadingCheckpoints] = useState(false);
  const [cancellingJob, setCancellingJob] = useState<string | null>(null);
  const [clearingQueue, setClearingQueue] = useState(false);
  const [deletingJob, setDeletingJob] = useState<string | null>(null);
  const [allPage, setAllPage] = useState(1);
  const [failedPage, setFailedPage] = useState(1);
  const [showDeleteJobModal, setShowDeleteJobModal] = useState(false);
  const [deleteJobId, setDeleteJobId] = useState('');
  const [pipelineActionLoading, setPipelineActionLoading] = useState<string | null>(null);
  const [pipelineValidationResult, setPipelineValidationResult] = useState<any | null>(null);
  const [showTempCleanupModal, setShowTempCleanupModal] = useState(false);
  const [productProgress, setProductProgress] = useState<ProductProgress[]>([]);
  /**
   * Page for the per-product drilldown.
   *
   * The list rendered EVERY product with ~570 lines of JSX each and its source query has no
   * limit, so a catalog job with a few hundred products built a DOM the browser had to lay out in
   * full — on a screen that also re-renders on a 10-second poll. Paginated with the same shared
   * TablePagination this file already uses five times.
   */
  const [productPage, setProductPage] = useState(1);
  const [loadingProducts, setLoadingProducts] = useState(false);
  // Map of product_id → total billed AI cost (USD) for the selected job.
  // Populated alongside fetchProductProgress by summing ai_usage_logs.
  const [productCosts, setProductCosts] = useState<Record<string, number>>({});

  /**
   * Cancel + purge. Two guards, because this deletes products, chunks, images and files and
   * cannot be undone (#365 AD-10).
   */
  const [jobAiSpend, setJobAiSpend] = useState<JobSpendRow[] | null>(null);
  const [jobAiSpendError, setJobAiSpendError] = useState<string | null>(null);

  return {
    navigate, searchParams, setSearchParams, metrics, setMetrics, jobCoverage, setJobCoverage, jobs,
    setJobs, loading, setLoading, error, setError, autoRefresh, setAutoRefresh, selectedJob,
    setSelectedJob, jobCheckpoints, setJobCheckpoints, loadingCheckpoints, setLoadingCheckpoints,
    cancellingJob, setCancellingJob, clearingQueue, setClearingQueue, deletingJob, setDeletingJob,
    allPage, setAllPage, failedPage, setFailedPage, showDeleteJobModal, setShowDeleteJobModal,
    deleteJobId, setDeleteJobId, pipelineActionLoading, setPipelineActionLoading,
    pipelineValidationResult, setPipelineValidationResult, showTempCleanupModal, setShowTempCleanupModal,
    productProgress, setProductProgress, productPage, setProductPage, loadingProducts,
    setLoadingProducts, productCosts, setProductCosts, jobAiSpend, setJobAiSpend, jobAiSpendError,
    setJobAiSpendError,
  };
}

export type JobMonitorState = ReturnType<typeof useJobMonitorState>;
