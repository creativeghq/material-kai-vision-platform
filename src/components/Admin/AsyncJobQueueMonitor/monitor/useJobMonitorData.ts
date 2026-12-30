import React, { useEffect, useCallback, useMemo } from 'react';
import { clampPage } from '@/components/core/ui/table-pagination';
import { useFilters } from '@/components/core/filters';
import { supabase } from '@/integrations/supabase/client';
import { mivaaApi } from '@/services/mivaaApiClient';
import { toast } from 'sonner';
import type { BackgroundJob, JobSpendRow } from '@/components/Admin/AsyncJobQueueMonitor/types';
import { PDF_JOB_TYPES, isPdfJobType } from '@/components/Admin/AsyncJobQueueMonitor/constants';
import { buildJobQueueFilters } from '@/components/Admin/AsyncJobQueueMonitor/jobQueueFilters';
import {
  JOB_LIST_COLUMNS, keepIfSame, queueMetrics, refreshOpenJob, toCheckpoints,
} from '@/components/Admin/AsyncJobQueueMonitor/jobRecord';
import { getErrorMessage } from '@/utils/errorText';
import type { JobMonitorState } from '@/components/Admin/AsyncJobQueueMonitor/monitor/useJobMonitorState';

/** Rows pulled per job source. Both sources are merged and filtered client-side, so this is a
 *  hard bound on what every metric on the screen is computed over — disclosed, never silent. */
const JOB_FETCH_CAP = 500;

const QUEUE_REFRESH_MS = 10_000;

/** The queue, the open job and how both stay fresh. */
export function useJobMonitorData(h: JobMonitorState) {
  const {
    searchParams, setSearchParams, setMetrics, setJobCoverage, jobs, setJobs, loading, setLoading,
    setError, autoRefresh, selectedJob, setSelectedJob, setJobCheckpoints, setLoadingCheckpoints,
    allPage, setAllPage, failedPage, setFailedPage, setPipelineValidationResult, setProductProgress,
    setProductPage, setLoadingProducts, setProductCosts, setJobAiSpend, setJobAiSpendError,
  } = h;
  // Fetch product progress for a job directly from Supabase.
  // Runs in parallel with a per-product cost aggregation from ai_usage_logs
  // so the per-product table can render a `cost_usd` column. The cost query
  // groups SUM(billed_cost_usd) by product_id for the given job_id; rows
  // without a product_id (job-scoped costs) are excluded so the per-product
  // total doesn't double-count Stage 0 / Stage 1.5 spend.
  const fetchProductProgress = async (jobId: string) => {
    try {
      setLoadingProducts(true);

      const [{ data, error }, { data: costRows, error: costError }] = await Promise.all([
        supabase
          .from('product_processing_status')
          .select('*')
          .eq('job_id', jobId)
          .order('product_index', { ascending: true }),
        supabase.rpc('job_ai_spend_summary' as never, { p_job_id: jobId } as never),
      ]);

      if (error) {
        console.error('Error fetching product progress:', error);
      }
      if (costError) {
        console.error('Error fetching per-product costs:', costError);
      }

      const costMap: Record<string, number> = {};
      const byProduct = (costRows as { by_product?: Record<string, number> } | null)?.by_product ?? {};
      for (const [productId, usd] of Object.entries(byProduct)) costMap[productId] = Number(usd) || 0;
      setProductCosts(costMap);

      // If we have products in the processing status table, use them
      if (data && data.length > 0) {
        // Map the data to match the ProductProgress interface
        const mappedData = data.map(item => ({
          id: item.id,
          job_id: item.job_id,
          product_id: item.product_id,
          product_name: item.product_name,
          product_index: item.product_index,
          status: item.status as 'pending' | 'processing' | 'completed' | 'failed' | 'skipped',
          current_stage: item.current_stage,
          stages_completed: item.stages_completed || [],
          error_message: item.error_message,
          error_stage: item.error_stage,
          metrics: item.metrics || {},
          started_at: item.started_at,
          completed_at: item.completed_at,
          created_at: item.created_at,
          updated_at: item.updated_at,
        }));

        setProductProgress(mappedData);
        return;
      }

      // Fallback: pull the products_detected stage event from
      // background_jobs.stage_history. Useful during Stage 0 when products
      // are discovered but not yet in product_processing_status.
      const { data: jobRow, error: jobErr } = await supabase
        .from('background_jobs')
        .select('stage_history')
        .eq('id', jobId)
        .single();

      if (jobErr || !jobRow?.stage_history) {
        setProductProgress([]);
        return;
      }

      const history = (jobRow.stage_history as Array<{ stage?: string; data?: { product_names?: string[] } }>) || [];
      const detected = [...history].reverse().find(e => e.stage === 'products_detected');
      const productNames = detected?.data?.product_names || [];

      if (productNames.length === 0) {
        setProductProgress([]);
        return;
      }
      const discoveredProducts = productNames.map((name: string, index: number) => ({
        id: `discovered-${jobId}-${index}`,
        job_id: jobId,
        product_id: null,
        product_name: name,
        product_index: index,
        status: 'pending' as const,
        current_stage: 'discovery',
        stages_completed: ['discovery'],
        error_message: null,
        error_stage: null,
        metrics: {},
        started_at: null,
        completed_at: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }));

      setProductProgress(discoveredProducts);
    } catch (error) {
      console.error('Error fetching product progress:', error);
      setProductProgress([]);
    } finally {
      setLoadingProducts(false);
    }
  };
















  const fetchJobAiSpend = async (jobId: string) => {
    setJobAiSpend(null);
    setJobAiSpendError(null);
    const { data, error } = await supabase.rpc('job_ai_spend_summary' as never, { p_job_id: jobId } as never);
    if (error) {
      console.warn('[AsyncJobQueueMonitor] job spend lookup failed:', error);
      setJobAiSpendError(error.message);
      return;
    }
    const rows = ((data as { by_model?: JobSpendRow[] } | null)?.by_model ?? []).map((r) => ({
      model_name: r.model_name,
      calls: Number(r.calls) || 0,
      billed_usd: Number(r.billed_usd) || 0,
      input_tokens: Number(r.input_tokens) || 0,
      output_tokens: Number(r.output_tokens) || 0,
      failed: Number(r.failed) || 0,
    }));
    setJobAiSpend(rows);
  };

  const openJobId = React.useRef<string | null>(null);
  useEffect(() => { openJobId.current = selectedJob?.id ?? null; }, [selectedJob?.id]);

  const fetchJobDetails = async (job: BackgroundJob) => {
    openJobId.current = job.id;
    setSelectedJob(job);
    setPipelineValidationResult(null);
    setJobCheckpoints([]);
    setProductProgress([]);
    void fetchJobAiSpend(job.id);
    try {
      setLoadingCheckpoints(true);

      // PDF jobs read the consolidated MIVAA endpoint; the database answers when it is unreachable.
      let jobData: BackgroundJob | null = null;
      let history: Array<Record<string, unknown>> = [];

      if (isPdfJobType(job.job_type)) {
        try {
          const fullStatus = await mivaaApi.getJobFullStatus(job.id);
          if (fullStatus.success && fullStatus.data) {
            jobData = fullStatus.data.core as unknown as BackgroundJob;
            history = fullStatus.data.stage_history || [];
          }
        } catch (mivaaErr) {
          console.debug('MIVAA full-status unavailable, falling back to Supabase:', mivaaErr);
        }
      }

      if (!jobData) {
        const { data, error: jobError } = await supabase
          .from('background_jobs')
          .select('*')
          .eq('id', job.id)
          .single();
        if (jobError) throw jobError;
        jobData = data as unknown as BackgroundJob;
        history = (data as { stage_history?: Array<Record<string, unknown>> }).stage_history || [];
      }

      if (openJobId.current !== job.id) return;
      setSelectedJob((prev) => refreshOpenJob(prev, jobData as BackgroundJob));
      setJobCheckpoints((prev) => keepIfSame(prev, toCheckpoints(job.id, history)));

      if (isPdfJobType(job.job_type)) {
        await fetchProductProgress(job.id);
      }
    } catch (error) {
      console.error('Error fetching job details:', error);
      toast.error(`Could not load the job details: ${getErrorMessage(error)}`);
    } finally {
      setLoadingCheckpoints(false);
    }
  };

  const fetchQueueData = useCallback(async () => {
    try {
      setError(null);

      // `count` lets the screen say when the figures below cover only the newest rows. (#365 AD-8)
      const { data: bgJobsData, error: bgJobsError, count: bgJobsCount } = await supabase
        .from('background_jobs')
        .select(JOB_LIST_COLUMNS, { count: 'exact' })
        .in('job_type', [...PDF_JOB_TYPES, 'image_embedding_regeneration'])
        .order('created_at', { ascending: false })
        .limit(JOB_FETCH_CAP);

      if (bgJobsError) throw bgJobsError;

      const allJobs = (bgJobsData || []) as unknown as BackgroundJob[];
      setJobCoverage({ fetched: allJobs.length, total: bgJobsCount ?? null });
      setJobs(allJobs);
      setMetrics(queueMetrics(allJobs));
      setLoading(false);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to fetch queue data',
      );
      setLoading(false);
    }
  }, []);

  const filterGroups = useMemo(() => buildJobQueueFilters(jobs), [jobs]);
  const { values: filterValues, setValues: setFilterValues, filtered: filteredJobs, previewCount } =
    useFilters<BackgroundJob>(jobs, filterGroups);


  const failedJobs = useMemo(() => filteredJobs.filter((j) => j.status === 'failed'), [filteredJobs]);

  // Realtime refreshes and deletions shrink these lists constantly; clamping at render
  // keeps a now-out-of-range page from showing an empty table with no way back.
  const allPageSafe = clampPage(allPage, filteredJobs.length);
  const failedPageSafe = clampPage(failedPage, failedJobs.length);

  // A narrowed result set is a different list in every tab — restart them all at page 1.
  useEffect(() => {
    setAllPage(1); setFailedPage(1);
  }, [filterValues]);

  useEffect(() => {
    fetchQueueData();

    if (!autoRefresh) return;
    const interval = setInterval(() => { if (!document.hidden) void fetchQueueData(); }, QUEUE_REFRESH_MS);
    return () => clearInterval(interval);
  }, [fetchQueueData, autoRefresh]);

  // The open job follows its own row until it finishes.
  useEffect(() => {
    if (!selectedJob || ['completed', 'failed', 'cancelled', 'interrupted'].includes(selectedJob.status)) return;
    const { id, job_type: jobType } = selectedJob;

    const refreshSelectedJob = async () => {
      if (document.hidden) return;
      const { data, error: jobError } = await supabase.from('background_jobs').select('*').eq('id', id).single();
      if (jobError || !data || openJobId.current !== id) return;
      const history = (data as { stage_history?: Array<Record<string, unknown>> }).stage_history;
      setSelectedJob((prev) => refreshOpenJob(prev, data as unknown as BackgroundJob));
      setJobCheckpoints((prev) => keepIfSame(prev, toCheckpoints(id, history)));
      if (isPdfJobType(jobType)) await fetchProductProgress(id);
    };

    const interval = setInterval(() => void refreshSelectedJob(), QUEUE_REFRESH_MS);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedJob?.id, selectedJob?.status]);

  useEffect(() => { setProductPage(1); }, [selectedJob?.id]);

  // Handle jobId query parameter - auto-open modal for specific job
  useEffect(() => {
    const jobId = searchParams.get('jobId');
    if (!jobId || selectedJob) return;

    if (loading) return;
    setSearchParams({}, { replace: true });
    const job = jobs.find((j) => j.id === jobId);
    if (job) {
      void fetchJobDetails(job);
      return;
    }
    void supabase.from('background_jobs').select('*').eq('id', jobId).maybeSingle().then(({ data, error: jobError }) => {
      if (data) void fetchJobDetails(data as unknown as BackgroundJob);
      else toast.error(jobError ? `Could not open the job: ${jobError.message}` : 'That job no longer exists.');
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, jobs, selectedJob, loading, setSearchParams]);

  return {
    fetchJobDetails, fetchQueueData, filterGroups, filterValues, setFilterValues, filteredJobs,
    previewCount, failedJobs, allPageSafe, failedPageSafe,
  };
}
