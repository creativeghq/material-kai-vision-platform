import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { HubLowerBand } from '@/components/core/hub';
import { Button } from '@/components/core/ui/button';
import { Skeleton } from '@/components/core/ui/skeleton';
import { useToast } from '@/hooks/use-toast';
import { warrantyClaimService, type WorkerCertification } from '@/modules/crm/services/warrantyClaimService';
import {
  hrService, type Absence, type Department, type Employee, type HrAnalytics, type JobPosting, type OnboardingTask, type PayrollRun, type WorkSchedule,
} from '../services/hrService';
import { EmptyState } from './_shared';
import { HrBackOffice } from './today/HrBackOffice';
import { HrToday } from './today/HrToday';
import { buildDays, withoutPattern } from './today/days';

interface Loaded { analytics: HrAnalytics; employees: Employee[]; absences: Absence[]; }
interface Extra { departments: Department[]; tasks: OnboardingTask[]; runs: PayrollRun[]; jobs: JobPosting[]; certs: WorkerCertification[]; failed: boolean }

const NO_EXTRA: Extra = { departments: [], tasks: [], runs: [], jobs: [], certs: [], failed: false };

export function OverviewSection({ workspaceId, canManage, active, onTab }: { workspaceId: string | null; canManage: boolean; active: boolean; onTab: (tab: string, view?: string) => void }) {
  const { toast } = useToast();
  const [core, setCore] = useState<Loaded | null>(null);
  const [extra, setExtra] = useState<Extra>(NO_EXTRA);
  const [schedules, setSchedules] = useState<WorkSchedule[] | null>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const loadCore = useCallback(async () => {
    if (!workspaceId) return;
    const [a, e, t] = await Promise.all([hrService.analytics(workspaceId), hrService.listEmployees(workspaceId), hrService.listAbsences(workspaceId)]);
    setCore({ analytics: a.analytics, employees: e.employees, absences: t.absences });
  }, [workspaceId]);

  const load = useCallback(async () => {
    if (!workspaceId) { setLoading(false); return; }
    try { await loadCore(); }
    catch (e) { setCore(null); toast({ title: 'Failed to load HR analytics', description: (e as Error).message, variant: 'destructive' }); }
    finally { setLoading(false); }
  }, [workspaceId, loadCore, toast]);
  useEffect(() => { if (active) void load(); }, [active, load]);

  useEffect(() => {
    if (!workspaceId || !active) return;
    let live = true;
    let failed = false;
    const or = <T,>(p: Promise<T>, empty: T) => p.catch(() => { failed = true; return empty; });
    void Promise.all([
      or(hrService.listDepartments(workspaceId), { departments: [] }),
      or(hrService.listOnboarding(workspaceId), { tasks: [] }),
      or(hrService.listPayrollRuns(workspaceId), { runs: [] }),
      or(hrService.listJobPostings(workspaceId), { postings: [] }),
      or(warrantyClaimService.certifications(workspaceId), []),
    ]).then(([d, t, r, j, certs]) => {
      if (live) setExtra({ departments: d.departments, tasks: t.tasks, runs: r.runs, jobs: j.postings, certs, failed });
    });
    hrService.listSchedules(workspaceId)
      .then((s) => { if (live) setSchedules(s.schedules ?? []); })
      .catch(() => { if (live) setSchedules(null); });
    return () => { live = false; };
  }, [workspaceId, active]);

  const days = useMemo(() => (core ? buildDays(core.employees, core.absences, schedules ?? []) : []), [core, schedules]);

  const decide = async (id: string, decision: 'approve' | 'reject') => {
    if (!workspaceId) return;
    setBusy(true);
    try {
      await (decision === 'approve' ? hrService.approveAbsence(workspaceId, id) : hrService.rejectAbsence(workspaceId, id));
      toast({ title: decision === 'approve' ? 'Approved' : 'Rejected' });
      await loadCore();
    } catch (e) { toast({ title: 'Action failed', description: (e as Error).message, variant: 'destructive' }); }
    finally { setBusy(false); }
  };

  if (loading) return <div className="page-head page-gutter pb-8 pt-7"><Skeleton className="h-96 w-full" /></div>;
  if (!core) {
    return (
      <div className="page-head page-gutter pb-8 pt-7">
        <EmptyState title="HR could not be loaded" hint="The figures are unknown, not zero." action={<Button variant="outline" size="sm" onClick={() => void load()}><RefreshCw className="h-4 w-4" />Try again</Button>} />
      </div>
    );
  }

  return (
    <>
      <div className="page-gutter pb-8 pt-7">
        <HrToday
          data={core.analytics}
          days={days}
          pending={core.absences.filter((a) => a.status === 'pending').length}
          unplanned={withoutPattern(core.employees, schedules ?? []).length}
          schedulesFailed={schedules === null}
          onTab={onTab}
        />
      </div>
      <HubLowerBand showLabel="Show the back office" hideLabel="Hide the back office" storageKey="mk-hr-back-office">
        <HrBackOffice
          data={core.analytics} employees={core.employees} absences={core.absences} {...extra}
          today={days[0]} canManage={canManage} busy={busy} onDecide={decide} onTab={onTab}
        />
      </HubLowerBand>
    </>
  );
}
