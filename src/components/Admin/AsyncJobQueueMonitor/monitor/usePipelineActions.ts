import type { BackgroundJob } from '@/components/Admin/AsyncJobQueueMonitor/types';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { MIVAA_API_URL } from '@/config/mivaa';
import { useJobMonitorData } from '@/components/Admin/AsyncJobQueueMonitor/monitor/useJobMonitorData';
import { useJobActions } from '@/components/Admin/AsyncJobQueueMonitor/monitor/useJobActions';
import type { JobMonitorState } from '@/components/Admin/AsyncJobQueueMonitor/monitor/useJobMonitorState';

/** Reset, validate and fill in what a document is missing. */
export function usePipelineActions(h: JobMonitorState & ReturnType<typeof useJobMonitorData> & ReturnType<typeof useJobActions>) {
  const {
    setSelectedJob, setPipelineActionLoading, setPipelineValidationResult, fetchQueueData,
  } = h;
  // ============================================================================
  // PIPELINE ACTION HANDLERS
  // ============================================================================


  const callPipelineAction = async (action: string, body: Record<string, any>) => {
    const { data: { session } } = await supabase.auth.getSession();
    const res = await fetch(`${MIVAA_API_URL}/api/internal/${action}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(session ? { Authorization: `Bearer ${session.access_token}` } : {}),
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: res.statusText }));
      throw new Error(err.detail || `HTTP ${res.status}`);
    }
    return res.json();
  };

  const handlePipelineReset = async (job: BackgroundJob | null) => {
    if (!job) return;
    if (!confirm(`Reset job ${job.id.slice(0, 8)}...? This clears the error and puts it back to pending.`)) return;
    setPipelineActionLoading('reset');
    try {
      await callPipelineAction(`reset-job/${job.id}`, {});
      toast.success('Job reset to pending');
      await fetchQueueData();
      setSelectedJob(prev => prev ? { ...prev, status: 'pending', progress: 0, error: null } : null);
    } catch (e: any) {
      toast.error(`Reset failed: ${e.message}`);
    } finally {
      setPipelineActionLoading(null);
    }
  };

  const handlePipelineValidate = async (job: BackgroundJob | null) => {
    if (!job) return;
    setPipelineActionLoading('validate');
    setPipelineValidationResult(null);
    try {
      const result = await callPipelineAction(`validate-pipeline/${job.id}`, {});
      setPipelineValidationResult(result);
    } catch (e: any) {
      toast.error(`Validation failed: ${e.message}`);
    } finally {
      setPipelineActionLoading(null);
    }
  };

  const handleRegenerateTextEmbeddings = async (job: BackgroundJob | null) => {
    if (!job?.document_id) return;
    setPipelineActionLoading('text-embeddings');
    try {
      const result = await callPipelineAction('regenerate-text-embeddings', {
        document_id: job.document_id,
        workspace_id: job.workspace_id,
        force_regenerate: false,
      });
      toast.success(`${result.embeddings_generated} text embeddings generated`);
    } catch (e: any) {
      toast.error(`Failed: ${e.message}`);
    } finally {
      setPipelineActionLoading(null);
    }
  };

  const handleRegenerateImageEmbeddings = async (job: BackgroundJob | null) => {
    if (!job?.document_id) return;
    setPipelineActionLoading('image-embeddings');
    try {
      const result = await callPipelineAction('regenerate-image-embeddings', {
        document_id: job.document_id,
        workspace_id: job.workspace_id,
        force_regenerate: false, // never send this job's id: the backend would write its own progress over the import record
      });
      toast.success(
        `${result.images_processed} images processed, ${result.embeddings_generated} vectors written` +
          (result.errors?.length ? ` (${result.errors.length} errors)` : ''),
      );
      await fetchQueueData();
    } catch (e: any) {
      toast.error(`Failed: ${e.message}`);
    } finally {
      setPipelineActionLoading(null);
    }
  };

  const handleFillAllEmbeddings = async (job: BackgroundJob | null) => {
    if (!job?.document_id) return;
    setPipelineActionLoading('fill-all-embeddings');
    let textOk = false;
    let imageOk = false;
    let textMsg = '';
    let imageMsg = '';
    try {
      try {
        const textResult = await callPipelineAction('regenerate-text-embeddings', {
          document_id: job.document_id,
          workspace_id: job.workspace_id,
          force_regenerate: false,
        });
        textOk = true;
        textMsg = `${textResult.embeddings_generated} text`;
      } catch (te: any) {
        textMsg = `text failed: ${te.message}`;
      }

      try {
        const imageResult = await callPipelineAction('regenerate-image-embeddings', {
          document_id: job.document_id,
          workspace_id: job.workspace_id,
          force_regenerate: false,
        });
        imageOk = true;
        imageMsg =
          `${imageResult.images_processed} images / ` +
          `${imageResult.embeddings_generated} vectors` +
          (imageResult.errors?.length ? ` (${imageResult.errors.length} errors)` : '');
      } catch (ie: any) {
        imageMsg = `images failed: ${ie.message}`;
      }

      const summary = `${textMsg} • ${imageMsg}`;
      if (textOk && imageOk) {
        toast.success(`Fill complete: ${summary}`);
      } else if (textOk || imageOk) {
        toast.warning(`Partial fill: ${summary}`);
      } else {
        toast.error(`Fill failed: ${summary}`);
      }
      await fetchQueueData();
    } finally {
      setPipelineActionLoading(null);
    }
  };

  return {
    handlePipelineReset, handlePipelineValidate, handleRegenerateTextEmbeddings,
    handleRegenerateImageEmbeddings, handleFillAllEmbeddings,
  };
}
