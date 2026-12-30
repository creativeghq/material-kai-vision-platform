import { useJobMonitorState } from '@/components/Admin/AsyncJobQueueMonitor/monitor/useJobMonitorState';
import { useJobMonitorData } from '@/components/Admin/AsyncJobQueueMonitor/monitor/useJobMonitorData';
import { useJobActions } from '@/components/Admin/AsyncJobQueueMonitor/monitor/useJobActions';
import { usePipelineActions } from '@/components/Admin/AsyncJobQueueMonitor/monitor/usePipelineActions';

/** Everything the job queue screen works with. Each step reads what the steps before it returned. */
export function useJobMonitor() {
  const s1 = useJobMonitorState();
  const s2 = { ...s1, ...useJobMonitorData(s1) };
  const s3 = { ...s2, ...useJobActions(s2) };
  return { ...s3, ...usePipelineActions(s3) };
}

export type JobMonitor = ReturnType<typeof useJobMonitor>;
