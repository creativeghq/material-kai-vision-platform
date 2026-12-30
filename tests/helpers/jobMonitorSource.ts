const DIR = 'src/components/Admin/AsyncJobQueueMonitor/';

export const JOB_MONITOR_FILES = [
  'jobRecord.ts', 'monitor/useJobMonitorState.ts', 'monitor/useJobMonitorData.ts', 'monitor/useJobActions.ts',
  'monitor/usePipelineActions.ts', 'monitor/useJobMonitor.ts', 'AsyncJobQueueMonitor.tsx', 'monitor/JobQueueList.tsx',
  'monitor/JobDetailsHeader.tsx', 'monitor/JobCurrentStage.tsx', 'monitor/JobPipelineActions.tsx',
  'monitor/JobPipelineProgress.tsx', 'monitor/JobProductList.tsx', 'monitor/JobLogsTab.tsx', 'monitor/JobFacts.tsx',
].map((f) => DIR + f);

export const jobMonitorSource = (read: (path: string) => string): string => JOB_MONITOR_FILES.map(read).join('\n');
