import { countOf } from '@/utils/countOf';
import React from 'react';
import { formatDate as formatDateValue } from '@/utils/datetime';
import { formatDistanceToNow } from 'date-fns';
import { supabase } from '@/integrations/supabase/client';
import { mivaaApi } from '@/services/mivaaApiClient';
import { toast } from 'sonner';
import { logger } from '@/services/logger.service';
import type { BackgroundJob } from '@/components/Admin/AsyncJobQueueMonitor/types';
import { refreshOpenJob } from '@/components/Admin/AsyncJobQueueMonitor/jobRecord';
import { getErrorMessage } from '@/utils/errorText';
import { useJobMonitorData } from '@/components/Admin/AsyncJobQueueMonitor/monitor/useJobMonitorData';
import type { JobMonitorState } from '@/components/Admin/AsyncJobQueueMonitor/monitor/useJobMonitorState';

/** Continue, cancel, delete and clear. */
export function useJobActions(h: JobMonitorState & ReturnType<typeof useJobMonitorData>) {
  const {
    jobs, selectedJob, setSelectedJob, setCancellingJob, setClearingQueue, setDeletingJob,
    setShowDeleteJobModal, deleteJobId, setDeleteJobId, fetchQueueData,
  } = h;
  const formatTime = (seconds: number | null) => {
    if (seconds == null) return '—';
    if (seconds < 60) return `${seconds.toFixed(1)}s`;
    if (seconds < 3600) return `${(seconds / 60).toFixed(1)}m`;
    return `${(seconds / 3600).toFixed(1)}h`;
  };

  // Was `toLocaleString()` — browser-locale, so a job's timestamp read differently per viewer.
  const formatDate = (dateString: string) => formatDateValue(dateString, { withTime: true });

  // Helper function to calculate elapsed time for a job
  // Backend often doesn't set started_at, so fall back to created_at
  const getStartTime = (job: BackgroundJob): number =>
    job.started_at ? new Date(job.started_at).getTime() : new Date(job.created_at).getTime();

  const getElapsedTime = (job: BackgroundJob): string => {
    const start = getStartTime(job);

    if (job.status === 'completed' && job.completed_at) {
      return formatTime(Math.floor((new Date(job.completed_at).getTime() - start) / 1000));
    }
    if (job.status === 'failed' && job.failed_at) {
      return formatTime(Math.floor((new Date(job.failed_at).getTime() - start) / 1000));
    }
    if (job.status === 'interrupted' && job.interrupted_at) {
      return formatTime(Math.floor((new Date(job.interrupted_at).getTime() - start) / 1000));
    }
    if (job.status === 'processing' || job.status === 'retrying') {
      return formatTime(Math.floor((Date.now() - start) / 1000));
    }
    if (job.status === 'pending') {
      return formatDistanceToNow(new Date(job.created_at), { addSuffix: true });
    }
    return 'N/A';
  };


  /** Delete a job and EVERYTHING tied to it via the backend cleanup service. */
  const deleteJobWithAllData = async (jobId: string): Promise<{ success: boolean; stats: Record<string, number> }> => {
    const res = await mivaaApi.deleteJob(jobId);
    const body = res.data as { success?: boolean; stats?: Record<string, unknown> } | undefined;
    if (!res.success || !body?.success) {
      throw new Error(res.error || 'MIVAA did not confirm the deletion');
    }
    const stats: Record<string, number> = {};
    if (body.stats && typeof body.stats === 'object') {
      for (const [k, v] of Object.entries(body.stats)) {
        if (typeof v === 'number') stats[k] = v;
      }
    }
    return { success: true, stats };
  };

  /** Continue an interrupted job: MIVAA resumes it from its last checkpoint. */
  const handleContinueJob = async (jobId: string) => {
    try {
      const res = await mivaaApi.resumeJob(jobId);
      if (!res.success) {
        throw new Error(res.error || 'MIVAA refused the resume');
      }

      await fetchQueueData();

      if (selectedJob?.id === jobId) {
        setSelectedJob(null);
      }

      toast.success('Job resumed from its last checkpoint.');
    } catch (error) {
      console.error('Error continuing job:', error);
      toast.error(`Failed to continue job: ${getErrorMessage(error)}`);
    }
  };

  /**
   * Fail an interrupted job - marks it as failed so it can be deleted
   */
  const handleFailJob = async (jobId: string) => {
    if (!confirm('Are you sure you want to mark this job as failed? You will then be able to delete it and all its associated data.')) {
      return;
    }

    try {
      const { data: marked, error } = await supabase
        .from('background_jobs')
        .update({
          status: 'failed',
          error: 'Manually marked as failed by administrator',
          failed_at: new Date().toISOString(),
        })
        .eq('id', jobId)
        .eq('status', 'interrupted')
        .select('*');
      if (error) throw new Error(error.message);
      if (!marked?.length) {
        toast.error('The job is no longer interrupted, so nothing was changed.');
        await fetchQueueData();
        return;
      }

      setSelectedJob((prev) => refreshOpenJob(prev, marked[0] as unknown as BackgroundJob));
      await fetchQueueData();

      toast.success('Job marked as failed. You can now delete it.');
    } catch (error) {
      console.error('Error failing job:', error);
      toast.error(`Failed to mark job as failed: ${getErrorMessage(error)}`);
    }
  };
  const cancelInFlight = React.useRef<Set<string>>(new Set());
  const deleteInFlight = React.useRef<Set<string>>(new Set());

  const handleCancelJob = async (jobId: string) => {
    if (cancelInFlight.current.has(jobId)) return;
    cancelInFlight.current.add(jobId);
    try {
      if (!confirm('Are you sure you want to cancel this job? All partial data (chunks, embeddings, images, products, files) will be deleted. This action cannot be undone.')) {
        return;
      }

      setCancellingJob(jobId);
      // Conditional transition — this IS the lock. Only a job that is still running can be
      // cancelled, and the row count tells us whether we won the race.
      const CANCELLABLE = ['pending', 'processing', 'retrying', 'interrupted', 'awaiting_review'];
      const { data: claimed, error: claimError } = await supabase
        .from('background_jobs')
        .update({ status: 'cancelled', error: 'Job cancelled by user' })
        .eq('id', jobId)
        .in('status', CANCELLABLE)
        .select('id, status');

      if (claimError) throw claimError;
      if (!claimed || claimed.length === 0) {
        // Nothing was cancelled, so nothing may be deleted. Reporting success here and purging
        // anyway is how a finished job loses its output.
        toast.error('Job is no longer running — it finished or was already cancelled. Nothing was deleted.');
        await fetchQueueData();
        return;
      }

      // Delete all related data using comprehensive cleanup
      const { stats } = await deleteJobWithAllData(jobId);


      await fetchQueueData();

      // Close the dialog if this was the selected job
      if (selectedJob?.id === jobId) {
        setSelectedJob(null);
      }

      toast.success(`Job cancelled successfully. Cleaned up: ${stats.products_deleted ?? 0} products, ${stats.chunks_deleted ?? 0} chunks, ${stats.images_deleted ?? 0} images`);
    } catch (error) {
      console.error('Error cancelling job:', error);
      logger.error('Error cancelling job', error, { jobId });
      toast.error(`Failed to cancel job: ${getErrorMessage(error)}`);
    } finally {
      setCancellingJob(null);
      cancelInFlight.current.delete(jobId);
    }
  };

  const handleClearQueue = async () => {
    // Include ALL jobs that can be cleared: pending, failed, interrupted, AND processing
    const jobsToClear = jobs.filter(
      (job) => job.status === 'pending' || job.status === 'failed' || job.status === 'interrupted' || job.status === 'processing' || job.status === 'retrying',
    );

    if (jobsToClear.length === 0) {
      toast.info('No jobs to clear');
      return;
    }

    // Count jobs by status for confirmation message
    const statusCounts = {
      pending: jobsToClear.filter(j => j.status === 'pending').length,
      processing: jobsToClear.filter(j => j.status === 'processing' || j.status === 'retrying').length,
      failed: jobsToClear.filter(j => j.status === 'failed').length,
      interrupted: jobsToClear.filter(j => j.status === 'interrupted').length,
    };

    const statusMessage = [
      statusCounts.processing > 0 && `${statusCounts.processing} processing (will be cancelled)`,
      statusCounts.pending > 0 && `${statusCounts.pending} pending`,
      statusCounts.failed > 0 && `${statusCounts.failed} failed`,
      statusCounts.interrupted > 0 && `${statusCounts.interrupted} interrupted`,
    ].filter(Boolean).join(', ');

    if (
      !confirm(
        `Are you sure you want to clear ALL ${jobsToClear.length} jobs (${statusMessage})?\n\nThis will:\n• Interrupt all processing jobs\n• Delete all job data (chunks, embeddings, images, products)\n\nThis action cannot be undone.`,
      )
    ) {
      return;
    }

    setClearingQueue(true);
    let successCount = 0;
    let failCount = 0;
    let cancelledCount = 0;

    try {
      // Workers stop on 'cancelled'; 'interrupted' is a resumable state they ignore.
      const activeJobs = jobsToClear.filter(j => j.status === 'processing' || j.status === 'retrying' || j.status === 'pending');
      if (activeJobs.length > 0) {
        toast.info(`Cancelling ${countOf(activeJobs.length, 'active job')}...`);
        const { data: cancelled, error: cancelError } = await supabase
          .from('background_jobs')
          .update({ status: 'cancelled', error: 'Job cancelled by user via Clear Queue' })
          .in('id', activeJobs.map(j => j.id))
          .in('status', ['pending', 'processing', 'retrying'])
          .select('id');
        if (cancelError) {
          console.error('Failed to cancel active jobs:', cancelError);
        }
        cancelledCount = cancelled?.length ?? 0;

        await new Promise(resolve => setTimeout(resolve, 2000));
      }

      for (const job of jobsToClear) {
        try {
          await deleteJobWithAllData(job.id);
          successCount++;
        } catch (error) {
          console.error(`Failed to delete job ${job.id}:`, error);
          logger.error(`Failed to delete job ${job.id}`, error);
          failCount++;
        }
      }

      // Refresh the job list
      await fetchQueueData();

      const resultMessage = [
        cancelledCount > 0 && `${cancelledCount} cancelled`,
        successCount > 0 && `${successCount} deleted`,
        failCount > 0 && `${failCount} failed`,
      ].filter(Boolean).join(', ');

      // A janitor that reports success after partial failure is the documented reaper hazard:
      // the operator reads "cleared", the rows are still there, and nothing ever revisits it.
      // (#365 AD-29, same shape as the cron)
      if (failCount > 0) {
        toast.error(`Queue partially cleared: ${resultMessage}. ${countOf(failCount, 'job')} could NOT be deleted — their data is still present.`);
      } else {
        toast.success(`Queue cleared: ${resultMessage}`);
      }
    } catch (error) {
      console.error('Error clearing queue:', error);
      toast.error(`Failed to clear queue: ${getErrorMessage(error)}`);
    } finally {
      setClearingQueue(false);
    }
  };

  /** Latched before the prompt, so a double click cannot purge twice. Answers whether the job was deleted. */
  const handleDeleteJob = async (jobId: string): Promise<boolean> => {
    if (deleteInFlight.current.has(jobId)) return false;
    deleteInFlight.current.add(jobId);
    try {
      if (!confirm(`Permanently delete job ${jobId} and ALL its related data (products, chunks, images, etc.)? This action cannot be undone.`)) {
        return false;
      }
      setDeletingJob(jobId);
      const { stats } = await deleteJobWithAllData(jobId);
      await fetchQueueData();
      if (selectedJob?.id === jobId) setSelectedJob(null);
      toast.success(`Job deleted. Cleaned up: ${stats.products_deleted ?? 0} products, ${stats.chunks_deleted ?? 0} chunks, ${stats.images_deleted ?? 0} images`);
      return true;
    } catch (error) {
      logger.error('Error deleting job', error, { jobId });
      toast.error(`Failed to delete job: ${getErrorMessage(error)}`);
      return false;
    } finally {
      setDeletingJob(null);
      deleteInFlight.current.delete(jobId);
    }
  };

  const handleDeleteJobById = async () => {
    const jobId = deleteJobId.trim();
    if (!jobId) {
      toast.error('Please enter a job ID');
      return;
    }
    if (await handleDeleteJob(jobId)) {
      setShowDeleteJobModal(false);
      setDeleteJobId('');
    }
  };

  return {
    formatTime, formatDate, getElapsedTime, handleContinueJob, handleFailJob, handleCancelJob,
    handleClearQueue, handleDeleteJobById, handleDeleteJob,
  };
}
