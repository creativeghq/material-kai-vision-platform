import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Workflow, PencilRuler, LayoutGrid, History } from 'lucide-react';
import { HubFiguresInHeader } from '@/components/core/hub';
import { HqTabbedPage } from '@/components/Admin/HQ/HqTabbedPage';
import { MyFlowsTab } from './MyFlowsTab';
import { FlowBuilderTab } from './FlowBuilderTab';
import { RunHistoryTab } from './RunHistoryTab';
import { SystemAreasTab } from './SystemAreasTab';
import { useFlowBuilder } from './hooks/useFlowBuilder';
import { flowService } from '@/services/flows';
import type { Flow, FlowRunStats } from '@/services/flows';
import { useToast } from '@/hooks/use-toast';
import { formatNumber } from '@/utils/decimal';

/** Operator Flows: the global (platform-default) automations. Tenants manage theirs at /automations. */
export const FlowsManagement: React.FC = () => {
  const [params, setParams] = useSearchParams();
  const [loading, setLoading] = useState(true);
  const [flows, setFlows] = useState<Flow[]>([]);
  const [stats, setStats] = useState<Map<string, FlowRunStats>>(new Map());
  const [statsError, setStatsError] = useState(false);
  const { toast } = useToast();
  const selectedFlowId = params.get('flow');

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      const [allFlows, runStats] = await Promise.all([
        flowService.listFlows(),
        flowService.getFlowRunStats().catch(() => null),
      ]);
      setFlows(allFlows);
      setStats(runStats ?? new Map());
      setStatsError(runStats === null);
    } catch (error) {
      toast({ title: 'Could not load flows', description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => { void loadData(); }, [loadData]);

  const openBuilder = useCallback((flowId: string | null) => {
    const builder = useFlowBuilder.getState();
    if (builder.isDirty && builder.flowId && builder.flowId !== flowId
      && !window.confirm(`"${builder.flowName}" has unsaved changes. Leave without saving?`)) return;
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('tab', 'builder');
      if (flowId) next.set('flow', flowId); else next.delete('flow');
      return next;
    });
  }, [setParams]);

  const totals = useMemo(() => {
    let runs = 0;
    let failed = 0;
    let failing = 0;
    for (const s of stats.values()) {
      runs += s.runs30d;
      failed += s.failed7d;
      if (s.failed7d > 0) failing++;
    }
    return { active: flows.filter((f) => f.status === 'active').length, runs, failed, failing };
  }, [flows, stats]);

  const unknown = statsError ? '—' : null;

  return (
    <HqTabbedPage
      icon={Workflow}
      title="Flows"
      subtitle="Platform notification and automation flows: what triggers them, what they do, and whether they are working. Workspaces manage their own under Automations."
      tabs={[
        {
          id: 'my-flows',
          label: 'My Flows',
          icon: Workflow,
          count: totals.failing || undefined,
          render: () => (
            <>
              <HubFiguresInHeader figures={[
                {
                  label: 'Flows',
                  value: formatNumber(flows.length),
                  note: `${formatNumber(totals.active)} active`,
                  help: 'Every flow you can see, in any status: platform defaults and workspace flows. Active is the subset currently switched on.',
                },
                {
                  label: 'Runs (30 Days)',
                  value: unknown ?? formatNumber(totals.runs),
                  note: statsError ? 'Run history could not be read' : 'Real runs, tests excluded',
                  help: 'Flow runs started in the last 30 days, across all flows. Test runs from the builder are excluded.',
                },
                {
                  label: 'Failed Runs (7 Days)',
                  value: unknown ?? formatNumber(totals.failed),
                  note: 'Runs that ended failed',
                  help: 'Flow runs started in the last 7 days that ended with status failed. Test runs are excluded.',
                },
                {
                  label: 'Flows Failing',
                  value: unknown ?? formatNumber(totals.failing),
                  note: 'At least one failure in 7 days',
                  help: 'Flows with at least one failed real run in the last 7 days.',
                },
              ]} />
              <MyFlowsTab flows={flows} loading={loading} stats={stats} onRefresh={() => void loadData()} onOpenBuilder={openBuilder} />
            </>
          ),
        },
        {
          id: 'builder',
          label: 'Flow Builder',
          icon: PencilRuler,
          render: () => <FlowBuilderTab flowId={selectedFlowId} flows={flows} onSelectFlow={openBuilder} onSaved={() => void loadData()} />,
        },
        { id: 'areas', label: 'System Areas', icon: LayoutGrid, render: () => <SystemAreasTab flows={flows} onRefresh={() => void loadData()} onOpenBuilder={openBuilder} /> },
        { id: 'history', label: 'Run History', icon: History, render: () => <RunHistoryTab flows={flows} /> },
      ]}
    />
  );
};
