/**
 * Import History Tab
 *
 * Displays past import jobs with status, progress, and details
 */

import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Loader2, FileText } from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { HubEmptyState } from '@/components/core/hub';
import { supabase } from '@/integrations/supabase/client';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { edgeError } from '@/utils/edgeError';
import { useToast } from '@/hooks/use-toast';
import ScheduleImportModal from './ScheduleImportModal';
import { XMLImportJobCard, XMLImportJob } from './XMLImportJobCard';
import { PDF_JOB_TYPES } from '../AsyncJobQueueMonitor/constants';

interface ImportJob {
  id: string;
  import_type: string;
  source_name: string;
  status: string;
  total_products: number;
  processed_products: number;
  failed_products: number | null;
  created_at: string;
  completed_at: string | null;
  error_message: string | null;
  field_mappings: Record<string, string> | null;
  manual_values?: Record<string, string> | null;
  metadata?: Record<string, any> | null;
  workspace_id?: string;
  mapping_template_id: string | null;
  category: string;
  is_scheduled: boolean;
  cron_schedule: string | null;
  last_run_at: string | null;
  next_run_at: string | null;
  source_url: string | null;
}

const ImportHistoryTab: React.FC = () => {
  const navigate = useNavigate();
  const { activeWorkspaceId: workspaceId } = useWorkspace();
  const { toast } = useToast();
  const [jobs, setJobs] = useState<ImportJob[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [selectedJobForSchedule, setSelectedJobForSchedule] = useState<ImportJob | null>(null);
  const [isRerunning, setIsRerunning] = useState<string | null>(null);

  useEffect(() => {
    if (workspaceId) {
      loadImportHistory();

      // Set up real-time subscriptions for import jobs
      const importJobsChannel = supabase
        .channel(`data_import_jobs_${workspaceId}`)
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'data_import_jobs',
            filter: `workspace_id=eq.${workspaceId}`,
          },
          () => {
            console.log('data_import_jobs changed - refreshing data');
            loadImportHistory();
          },
        )
        .subscribe();

      const backgroundJobsChannel = supabase
        .channel(`background_jobs_pdf_${workspaceId}`)
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'background_jobs',
            filter: `workspace_id=eq.${workspaceId}`,
          },
          () => {
            console.log('background_jobs (PDF) changed - refreshing data');
            loadImportHistory();
          },
        )
        .subscribe();

      return () => {
        importJobsChannel.unsubscribe();
        backgroundJobsChannel.unsubscribe();
        supabase.removeChannel(importJobsChannel);
        supabase.removeChannel(backgroundJobsChannel);
      };
    }
  }, [workspaceId]);

  const loadImportHistory = async () => {
    if (!workspaceId) return;

    setIsLoading(true);
    try {
      // Load both XML import jobs and PDF processing jobs
      const [xmlJobsResult, pdfJobsResult] = await Promise.all([
        supabase
          .from('data_import_jobs')
          .select('id, workspace_id, import_type, source_name, status, total_products, processed_products, failed_products, created_at, completed_at, error_message, field_mappings, manual_values, metadata, mapping_template_id, category, is_scheduled, cron_schedule, last_run_at, next_run_at, source_url')
          .eq('workspace_id', workspaceId)
          .order('created_at', { ascending: false })
          .limit(25),
        supabase
          .from('background_jobs')
          .select('*')
          .eq('workspace_id', workspaceId)
          .in('job_type', [...PDF_JOB_TYPES])
          .order('created_at', { ascending: false })
          .limit(25),
      ]);

      if (xmlJobsResult.error) throw xmlJobsResult.error;
      if (pdfJobsResult.error) throw pdfJobsResult.error;
      const xmlJobs = (xmlJobsResult.data || []) as unknown as ImportJob[];
      const pdfJobIds = (pdfJobsResult.data || []).map((job: any) => job.id as string);
      let failedByJob: Map<string, number> | null = new Map();
      if (pdfJobIds.length > 0) {
        for (let from = 0; ; from += 1000) {
          const { data: failedRows, error: failedError } = await supabase
            .from('product_processing_status')
            .select('id, job_id')
            .in('job_id', pdfJobIds)
            .eq('status', 'failed')
            .order('id')
            .range(from, from + 999);
          if (failedError) { failedByJob = null; break; }
          for (const r of failedRows ?? []) failedByJob.set(r.job_id, (failedByJob.get(r.job_id) ?? 0) + 1);
          if (!failedRows || failedRows.length < 1000) break;
        }
      }
      const pdfJobs = (pdfJobsResult.data || []).map((job: any) => ({
        id: job.id,
        import_type: 'pdf',
        source_name: job.metadata?.title || job.metadata?.file_name || 'PDF Processing',
        status: job.status,
        total_products: job.metadata?.products_discovered || 0,
        processed_products: job.metadata?.products_created || 0,
        failed_products: failedByJob ? (failedByJob.get(job.id) ?? 0) : null,
        created_at: job.created_at,
        completed_at: job.completed_at,
        error_message: job.error_message,
        field_mappings: null,
        mapping_template_id: null,
        category: job.metadata?.category || 'products',
        is_scheduled: false,
        cron_schedule: null,
        last_run_at: null,
        next_run_at: null,
        source_url: null,
      }));

      // Combine and sort by created_at
      const allJobs = [...xmlJobs, ...pdfJobs].sort(
        (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
      );

      setJobs(allJobs);
    } catch (error) {
      console.error('Error loading import history:', error);
      toast({ title: 'Error', description: 'Failed to load import history', variant: 'destructive' });
    } finally {
      setIsLoading(false);
    }
  };

  const handleManualRerun = async (jobId: string) => {
    const job = jobs.find(j => j.id === jobId);
    if (!job || !workspaceId) return;
    const { data: stored } = await supabase
      .from('data_import_jobs')
      .select('original_xml_content')
      .eq('id', job.id)
      .eq('workspace_id', workspaceId)
      .maybeSingle();
    const originalXml = (stored as { original_xml_content?: string | null } | null)?.original_xml_content;
    if (!originalXml) {
      toast({
        title: 'Cannot Re-run',
        description: 'Original XML content not available for this import',
        variant: 'destructive',
      });
      return;
    }

    setIsRerunning(job.id);

    try {
      const { data, error } = await supabase.functions.invoke('xml-import-orchestrator', {
        body: {
          workspace_id: workspaceId,
          category: job.category,
          xml_content: originalXml,
          source_name: `${job.source_name} (Re-run)`,
          source_url: job.source_url ?? undefined,
          field_mappings: job.field_mappings,
          manual_values: job.manual_values ?? undefined,
          row_path: job.metadata?.row_path ?? undefined,
          mapping_template_id: job.mapping_template_id,
          parent_job_id: job.id,
        },
      });

      if (error) throw await edgeError(error);

      if (!data.success) {
        throw new Error(data.error || 'Re-run failed');
      }

      toast({
        title: 'Import Re-run Started',
        description: `New import job created: ${data.job_id}`,
      });

      // Reload jobs to show new one
      await loadImportHistory();
    } catch (error: any) {
      console.error('Re-run error:', error);
      toast({
        title: 'Re-run Failed',
        description: error.message || 'Failed to start re-run',
        variant: 'destructive',
      });
    } finally {
      setIsRerunning(null);
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (jobs.length === 0) {
    return (
      <HubEmptyState
        icon={FileText}
        title="No import history yet"
        description="PDF and XML import jobs appear here once you start one."
        action={<Button size="sm" variant="outline" onClick={() => navigate('/admin/data-import')}>Start an import</Button>}
      />
    );
  }

  return (
    <div className="space-y-4">
      {jobs.map((job) => (
        <XMLImportJobCard
          key={job.id}
          job={job as XMLImportJob}
          onRetry={handleManualRerun}
          retrying={isRerunning === job.id}
          onViewDetails={(jobId) => {
            navigate(`/admin/async-queue-monitor?jobId=${jobId}`);
          }}
          onSchedule={job.import_type === 'xml' ? () => setSelectedJobForSchedule(job) : undefined}
        />
      ))}

      {/* Schedule Modal */}
      {selectedJobForSchedule && (
        <ScheduleImportModal
          isOpen={true}
          onClose={() => setSelectedJobForSchedule(null)}
          job={selectedJobForSchedule}
          onScheduled={loadImportHistory}
        />
      )}
    </div>
  );
};

export default ImportHistoryTab;

