import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Users, LayoutDashboard, CalendarDays, Network, Briefcase, ClipboardCheck, FolderOpen, Wallet, Clock, Receipt, Landmark, Package,
  CalendarClock, Timer, UserMinus, Settings, FileText as FileTextIcon, BadgeCheck,
} from 'lucide-react';
import { CustomFieldsManager } from '@/components/business/custom-fields/CustomFieldsManager';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { usePermissions } from '@/hooks/usePermissions';
import { PageHeader } from '@/components/shared/PageHeader';
import { Tabs, TabsContent } from '@/components/core/ui/tabs';
import { HubSectionTabs, HubSubViews, type HubSectionGroup } from '@/components/core/hub';
import { Skeleton } from '@/components/core/ui/skeleton';
import { OverviewSection } from '../components/OverviewSection';
import { InstallerQualityCard } from '../components/InstallerQualityCard';
import { EmployeesSection } from '../components/EmployeesSection';
import { DepartmentsSection } from '../components/DepartmentsSection';
import { TimeOffSection } from '../components/TimeOffSection';
import { AttendanceSection } from '../components/AttendanceSection';
import { SchedulesSection } from '../components/SchedulesSection';
import { OvertimeSection } from '../components/OvertimeSection';
import { SeparationsSection } from '../components/SeparationsSection';
import { ErganiSection } from '../components/ErganiSection';
import { RecruitmentSection } from '../components/RecruitmentSection';
import { OnboardingSection } from '../components/OnboardingSection';
import { DocumentsSection } from '../components/DocumentsSection';
import { PayrollSection } from '../components/PayrollSection';
import { AccountingSection } from '../components/AccountingSection';
import { CompanyAssetsPanel } from '@/components/business/assets/CompanyAssetsPanel';

// Tabs whose data loads DIRECTLY from the DB are PRELOADED a moment after the open tab, so its own
// reads go first and a later click is still instant. Every tab (including the edge-backed
// attendance/ergani/accounting) also stays MOUNTED once visited, so a revisit never re-flashes.
// (Edge-backed tabs aren't preloaded — they'd fire an edge call on open even if never opened.)
const PRELOAD_TABS = ['overview', 'employees', 'departments', 'timeoff', 'recruitment', 'onboarding', 'documents', 'payroll', 'assets'];
const PRELOAD_AFTER_MS = 2_500;

const HR_SECTIONS: HubSectionGroup[] = [
  { items: [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'employees', label: 'Employees', icon: Users },
    { id: 'departments', label: 'Departments', icon: Network },
    { id: 'timeoff', label: 'Time Off', icon: CalendarDays },
    { id: 'attendance', label: 'Attendance', icon: Clock },
    { id: 'schedules', label: 'Schedules', icon: CalendarClock },
    { id: 'overtime', label: 'Overtime', icon: Timer },
  ] },
  { label: 'Recruiting', icon: Briefcase, items: [
    { id: 'recruitment', label: 'Jobs & Applicants', icon: Briefcase },
    { id: 'onboarding', label: 'Onboarding', icon: ClipboardCheck },
  ] },
  { label: 'Records', icon: FolderOpen, items: [
    { id: 'documents', label: 'Documents', icon: FolderOpen },
    { id: 'assets', label: 'Assets', icon: Package },
    { id: 'payroll', label: 'Payroll', icon: Wallet },
    { id: 'accounting', label: 'Accounting', icon: Receipt },
  ] },
  { label: 'Compliance', icon: Landmark, items: [
    { id: 'separations', label: 'Departures', icon: UserMinus },
    { id: 'ergani', label: 'Ergani', icon: Landmark },
  ] },
  { label: 'Setup', icon: Settings, items: [
    { id: 'settings', label: 'Settings', icon: Settings },
  ] },
];

export default function HRPage() {
  const { activeWorkspaceId, loading: wsLoading } = useWorkspace();
  const { can } = usePermissions();
  const canManage = can('hr.manage');
  const canConfigure = can('workspace.manage');
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = searchParams.get('tab') || 'overview';

  // Which tab panels are kept in the DOM. A tab is added when it is opened or preloaded, then stays
  // mounted (Radix would otherwise unmount inactive tabs and refetch — re-flashing every revisit).
  const [mountedTabs, setMountedTabs] = useState<Set<string>>(() => new Set([tab]));
  useEffect(() => {
    if (!activeWorkspaceId) return;
    const timer = setTimeout(() => setMountedTabs((prev) => new Set([...prev, ...PRELOAD_TABS])), PRELOAD_AFTER_MS);
    return () => clearTimeout(timer);
  }, [activeWorkspaceId]);
  const fm = (v: string): true | undefined => (mountedTabs.has(v) ? true : undefined);

  const setTab = (v: string, view?: string) => {
    setMountedTabs((prev) => (prev.has(v) ? prev : new Set(prev).add(v)));
    const p = new URLSearchParams(searchParams);
    p.set('tab', v);
    if (view) p.set('view', view); else p.delete('view');
    setSearchParams(p, { replace: true });
  };

  const ws = activeWorkspaceId;
  const sectionProps = { workspaceId: ws, canManage };

  if (wsLoading) return <div className="p-6"><Skeleton className="h-64 w-full" /></div>;

  // The nav link is hidden for non-HR users, but direct navigation would otherwise render the full
  // admin console (which fires PII-laden loads the server then 403s). Gate the page on hr.view.
  if (!can('hr.view')) {
    return (
      <div className="min-h-screen">
        <PageHeader icon={Users} title="HR" subtitle="Human resources" />
        <div className="p-6">
          <div className="dashboard-card p-8 text-center text-sm text-muted-foreground">
            You don’t have access to HR for this workspace. Ask a workspace owner or admin for the HR role.
          </div>
        </div>
      </div>
    );
  }

  const onOverview = tab === 'overview';

  return (
    <Tabs value={tab} onValueChange={(v) => setTab(v)} className={onOverview ? 'page-flush' : 'min-h-screen'}>
      <div className={onOverview ? 'page-gutter pt-3' : 'px-4 pt-3 sm:px-6'}>
        <HubSectionTabs
          aria-label="HR sections"
          groups={canConfigure ? HR_SECTIONS : HR_SECTIONS.filter((g) => g.label !== 'Setup')}
          activeId={tab}
          onSelect={(v) => setTab(v)}
        />
      </div>

      {/* A force-mounted panel is never hidden by Radix, so each one hides itself while inactive. */}
      <TabsContent value="overview" forceMount={fm('overview')} className="mt-0 data-[state=inactive]:hidden"><OverviewSection {...sectionProps} active={onOverview} onTab={setTab} /></TabsContent>

      {!onOverview && <PageHeader icon={Users} title="HR" subtitle="Employees, org, recruiting, onboarding, documents & payroll" />}
      <div className={onOverview ? 'hidden' : 'min-w-0 px-4 pb-8 pt-3 sm:px-6'}>
        <TabsContent value="employees" forceMount={fm('employees')} className="mt-0 space-y-4 data-[state=inactive]:hidden"><EmployeesSection {...sectionProps} /></TabsContent>
        <TabsContent value="departments" forceMount={fm('departments')} className="mt-0 space-y-4 data-[state=inactive]:hidden"><DepartmentsSection {...sectionProps} /></TabsContent>
        <TabsContent value="timeoff" forceMount={fm('timeoff')} className="mt-0 space-y-4 data-[state=inactive]:hidden"><TimeOffSection {...sectionProps} /></TabsContent>
        <TabsContent value="attendance" forceMount={fm('attendance')} className="mt-0 space-y-4 data-[state=inactive]:hidden"><AttendanceSection {...sectionProps} /></TabsContent>
        <TabsContent value="schedules" forceMount={fm('schedules')} className="mt-0 space-y-4 data-[state=inactive]:hidden"><SchedulesSection {...sectionProps} /></TabsContent>
        <TabsContent value="overtime" forceMount={fm('overtime')} className="mt-0 space-y-4 data-[state=inactive]:hidden"><OvertimeSection {...sectionProps} /></TabsContent>
        <TabsContent value="separations" forceMount={fm('separations')} className="mt-0 space-y-4 data-[state=inactive]:hidden"><SeparationsSection {...sectionProps} /></TabsContent>
        <TabsContent value="recruitment" forceMount={fm('recruitment')} className="mt-0 space-y-4 data-[state=inactive]:hidden"><RecruitmentSection {...sectionProps} /></TabsContent>
        <TabsContent value="onboarding" forceMount={fm('onboarding')} className="mt-0 space-y-4 data-[state=inactive]:hidden"><OnboardingSection {...sectionProps} /></TabsContent>
        <TabsContent value="documents" forceMount={fm('documents')} className="mt-0 space-y-4 data-[state=inactive]:hidden">
          <HubSubViews
            aria-label="Document views"
            views={[
              { id: 'files', label: 'Files', icon: FileTextIcon, content: <DocumentsSection {...sectionProps} /> },
              { id: 'quality', label: 'Rework & Certification', icon: BadgeCheck, content: <InstallerQualityCard workspaceId={ws} canManage={canManage} /> },
            ]}
          />
        </TabsContent>
        <TabsContent value="assets" forceMount={fm('assets')} className="mt-0 space-y-4 data-[state=inactive]:hidden"><CompanyAssetsPanel workspaceId={ws} canManage={canManage} context="hr" /></TabsContent>
        <TabsContent value="payroll" forceMount={fm('payroll')} className="mt-0 space-y-4 data-[state=inactive]:hidden"><PayrollSection {...sectionProps} /></TabsContent>
        <TabsContent value="accounting" forceMount={fm('accounting')} className="mt-0 space-y-4 data-[state=inactive]:hidden"><AccountingSection {...sectionProps} /></TabsContent>
        <TabsContent value="ergani" forceMount={fm('ergani')} className="mt-0 space-y-4 data-[state=inactive]:hidden"><ErganiSection {...sectionProps} /></TabsContent>
        {canConfigure && <TabsContent value="settings" className="mt-0 space-y-4"><CustomFieldsManager module="hr" /></TabsContent>}
      </div>
    </Tabs>
  );
}

export interface HrSectionProps { workspaceId: string | null; canManage: boolean; }
