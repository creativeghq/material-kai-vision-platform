import { useId, useCallback, useEffect, useState } from 'react';
import { useUrlTab } from '@/hooks/useUrlTab';
import { UserCircle, ClipboardCheck, CalendarDays, FolderOpen, Plus, Loader2, Circle, CheckCircle2, Download, Clock, LogIn, LogOut, FileText, History, RefreshCw, Check, Users, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { usePermissions } from '@/hooks/usePermissions';
import { useToast } from '@/hooks/use-toast';
import { PageHeader } from '@/components/shared/PageHeader';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/core/ui/tabs';
import { Badge } from '@/components/core/ui/badge';
import { HubEmptyState, HubLead, HubListRow, HubSection } from '@/components/core/hub';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Textarea } from '@/components/core/ui/textarea';
import { Skeleton } from '@/components/core/ui/skeleton';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogTrigger } from '@/components/core/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import {
  hrService, type SelfProfile, type SelfTask, type SelfAbsence, type SelfDocument, type SelfPunch, type AbsenceType,
  ABSENCE_TYPE_LABELS, EMPLOYMENT_TYPE_LABELS, DOC_TYPE_LABELS,
} from '../services/hrService';
import { EmptyState } from '../components/_shared';
import { statusBadgeVariant } from '@/utils/recordDisplay';
import { formatDate } from '@/utils/datetime';

const SELF_TABS = ['clock', 'profile', 'onboarding', 'timeoff', 'documents'] as const;

export default function EmployeeSelfServicePage() {
  const [activeTab, setActiveTab] = useUrlTab(SELF_TABS, 'clock');
  const { activeWorkspaceId, activeWorkspace, loading: wsLoading } = useWorkspace();
  const { toast } = useToast();
  const { can } = usePermissions();
  const [noRecord, setNoRecord] = useState(false);
  const ws = activeWorkspaceId;

  const [profile, setProfile] = useState<SelfProfile | null>(null);
  const [tasks, setTasks] = useState<SelfTask[]>([]);
  const [absences, setAbsences] = useState<SelfAbsence[]>([]);
  const [docs, setDocs] = useState<SelfDocument[]>([]);
  const [punches, setPunches] = useState<SelfPunch[]>([]);
  /**
   * null = we could not read it (#354 HR-13).
   *
   * The punch read was caught into `{ punches: [], clocked_in: false }`, so an employee who IS
   * clocked in saw "You are clocked out" and a Clock-in button — and pressing it inserts a second
   * arrival, which is exactly the out-of-order pair that makes the day's hours wrong. An unknown
   * state offers no action; it offers a retry.
   */
  const [currentlyIn, setCurrentlyIn] = useState<boolean | null>(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!ws) { setLoading(false); return; }
    setLoading(true);
    setNoRecord(false);
    try {
      const [p, o, t, d, pu] = await Promise.all([hrService.selfProfile(ws), hrService.selfOnboarding(ws), hrService.selfTimeoff(ws), hrService.selfDocuments(ws), hrService.selfPunches(ws).catch((err) => {
        console.error('[hr] could not read your punches', err);
        return { punches: [] as SelfPunch[], clocked_in: null as boolean | null };
      })]);
      setProfile(p.profile); setTasks(o.tasks); setAbsences(t.absences); setDocs(d.documents); setPunches(pu.punches); setCurrentlyIn(pu.clocked_in);
    } catch (e) {
      if (/do not have an employee record/i.test((e as Error).message)) setNoRecord(true);
      else toast({ title: 'Could not load your HR info', description: (e as Error).message, variant: 'destructive' });
    }
    finally { setLoading(false); }
  }, [ws, toast]);
  useEffect(() => { void load(); }, [load]);

  const clock = async (punch_type: 'arrival' | 'departure') => {
    if (!ws) return; setBusy('clock');
    try {
      const r = await hrService.selfClock(ws, { punch_type });
      toast({
        title: punch_type === 'arrival' ? 'Clocked in' : 'Clocked out',
        description: r.filed ? `Filed to Ergani · protocol ${r.protocol}` : `Recorded${r.reason ? ` · not filed to Ergani (${r.reason})` : ''}`,
      });
      load();
    } catch (e) { toast({ title: 'Clock failed', description: (e as Error).message, variant: 'destructive' }); }
    finally { setBusy(null); }
  };

  const toggleTask = async (id: string) => {
    if (!ws) return; setBusy(id);
    try { await hrService.toggleSelfOnboarding(ws, id); load(); }
    catch (e) { toast({ title: 'Update failed', description: (e as Error).message, variant: 'destructive' }); }
    finally { setBusy(null); }
  };
  const viewDoc = async (id: string) => {
    if (!ws) return; setBusy(id);
    try { const { url } = await hrService.signSelfDocument(ws, id); window.open(url, '_blank'); }
    catch (e) { toast({ title: 'Could not open', description: (e as Error).message, variant: 'destructive' }); }
    finally { setBusy(null); }
  };

  if (wsLoading || loading) return <div className="p-6"><Skeleton className="h-64 w-full" /></div>;

  if (noRecord) return (
    <div className="min-h-screen">
      <PageHeader icon={UserCircle} title="My HR" subtitle={activeWorkspace?.name ? `Your record at ${activeWorkspace.name}` : 'Your employee self-service'} />
      <div className="px-4 pb-8 sm:px-6">
        <HubEmptyState
          icon={UserCircle}
          title="You have no employee record here"
          description="Employees see their clock, leave and documents on this page. Yours appears once you are added to the team in HR."
          action={can('hr.view') ? <Button asChild><Link to="/hr?tab=employees"><Users className="mr-2 h-4 w-4" />Open HR</Link></Button> : undefined}
        />
      </div>
    </div>
  );

  const name = profile?.contact?.name || 'My HR';
  const done = tasks.filter((t) => t.status === 'done').length;

  return (
    <Tabs value={activeTab} onValueChange={setActiveTab} className="min-h-screen">
      <div className="px-4 pt-3 sm:px-6">
        <TabsList className="page-tabs">
          <TabsTrigger value="clock"><Clock className="h-4 w-4 mr-2" />Clock</TabsTrigger>
          <TabsTrigger value="profile"><UserCircle className="h-4 w-4 mr-2" />Profile</TabsTrigger>
          <TabsTrigger value="onboarding"><ClipboardCheck className="h-4 w-4 mr-2" />Onboarding</TabsTrigger>
          <TabsTrigger value="timeoff"><CalendarDays className="h-4 w-4 mr-2" />Time Off</TabsTrigger>
          <TabsTrigger value="documents"><FolderOpen className="h-4 w-4 mr-2" />Documents</TabsTrigger>
        </TabsList>
      </div>
      <PageHeader icon={UserCircle} title="My HR" subtitle={activeWorkspace?.name ? `Your record at ${activeWorkspace.name}` : 'Your employee self-service'} />

      <div className="px-4 pb-8 sm:px-6">
        <TabsContent value="clock" className="mt-0">
          <div className="columns-ruled lg:grid-cols-2">
            <HubSection icon={Clock} title={currentlyIn === null ? 'Your clock state is unknown' : currentlyIn ? 'You are clocked in' : 'You are clocked out'}>
              <div className="rounded-[1.5rem] border border-hairline bg-card p-[1.625rem]">
                <p className="max-w-prose text-base text-muted-foreground">
                  {currentlyIn === null
                    ? 'We could not read your punches — your clock state is unknown'
                    : 'Records your arrival/departure and files the Digital Work Card to Ergani when your employer has it configured.'}
                </p>
                <div className="mt-5">
                  {currentlyIn === null ? (
                    <Button size="lg" variant="outline" onClick={() => void load()}><RefreshCw className="h-5 w-5" />Try again</Button>
                  ) : (
                    <Button size="lg" variant={currentlyIn ? 'destructive' : 'default'} disabled={busy === 'clock'} onClick={() => clock(currentlyIn ? 'departure' : 'arrival')}>
                      {busy === 'clock' ? <Loader2 className="h-5 w-5 animate-spin" /> : currentlyIn ? <LogOut className="h-5 w-5" /> : <LogIn className="h-5 w-5" />}
                      {currentlyIn ? 'Clock Out' : 'Clock In'}
                    </Button>
                  )}
                </div>
              </div>
            </HubSection>
            <HubSection icon={History} title="Recent Punches">
              {punches.length === 0
                ? <EmptyState icon={Clock} title={currentlyIn === null ? 'Punches could not be loaded' : 'No punches yet'} hint={currentlyIn === null ? 'Try again to read them.' : 'Clock in to start.'} />
                : punches.map((p) => (
                  <HubListRow
                    key={p.id}
                    icon={p.punch_type === 'arrival' ? LogIn : LogOut}
                    title={p.punch_type === 'arrival' ? 'In' : 'Out'}
                    detail={formatDate(p.punched_at, { withTime: true })}
                    end={
                      <Badge variant={p.status === 'submitted' ? 'success' : p.status === 'failed' ? 'error' : 'neutral'} title={p.ergani_protocol ?? ''}>
                        {p.status === 'submitted' ? `Ergani · ${p.ergani_protocol ?? 'filed'}` : p.status === 'failed' ? 'Ergani failed' : 'Recorded'}
                      </Badge>
                    }
                  />
                ))}
            </HubSection>
          </div>
        </TabsContent>

        <TabsContent value="profile" className="mt-0 space-y-7">
          {!profile ? <EmptyState icon={UserCircle} title="No profile found" /> : (
            <>
              <HubLead
                lead={{ label: 'Leave Remaining', value: String(profile.summary?.remaining_leave_days ?? '—'), note: 'days this year', help: 'Your yearly allowance minus the approved vacation working days (Monday to Friday) you have taken in the current calendar year. It resets on 1 January and unused days do not carry over. Other absence types, and pending requests, do not reduce it.' }}
                figures={[
                  { label: 'Leave Allowance', value: profile.summary?.annual_leave_allowance_days ?? profile.annual_leave_allowance_days, note: 'days / year', help: 'The paid leave days you are entitled to each year, as set on your employee record.' },
                  { label: 'Absence Taken', value: profile.summary?.total_absence_days ?? 0, note: 'days this year', help: 'Working days (Monday to Friday) of approved absence of every type on your record in the current calendar year. An absence that crosses 1 January counts only its days inside this year.' },
                  { label: 'Status', value: <span className="capitalize">{profile.status.replace('_', ' ')}</span>, help: 'Your employment status as recorded by HR.' },
                ]}
              />
              <HubSection icon={UserCircle} title={name}>
                <dl className="grid gap-x-14 sm:grid-cols-2">
                  <Field label="Position" value={profile.contact?.position} />
                  <Field label="Department" value={profile.department?.name} />
                  <Field label="Employment" value={profile.employment_type ? EMPLOYMENT_TYPE_LABELS[profile.employment_type] : null} />
                  <Field label="Start Date" value={profile.start_date ? formatDate(profile.start_date) : null} />
                  <Field label="Email" value={profile.contact?.email} />
                  <Field label="Phone" value={profile.contact?.phone || profile.contact?.mobile} />
                </dl>
              </HubSection>
            </>
          )}
        </TabsContent>

        <TabsContent value="onboarding" className="mt-0">
          <HubSection icon={ClipboardCheck} title="Onboarding" note={tasks.length > 0 ? `${done}/${tasks.length} done` : undefined}>
            {tasks.length === 0 ? <EmptyState icon={ClipboardCheck} title="Nothing to onboard" /> : tasks.map((t) => (
              <div key={t.id} className="flex min-h-[3.25rem] items-center gap-3 border-b border-hairline">
                <button type="button" disabled={busy === t.id} onClick={() => toggleTask(t.id)} aria-label={t.status === 'done' ? `Mark ${t.title} not done` : `Mark ${t.title} done`} className="grid h-9 w-9 shrink-0 place-items-center rounded-sm hover:bg-surface-hover">
                  {t.status === 'done' ? <CheckCircle2 className="h-5 w-5 text-primary" /> : <Circle className="h-5 w-5 text-muted-foreground" />}
                </button>
                <span className={`min-w-0 flex-1 text-base ${t.status === 'done' ? 'text-muted-foreground line-through' : ''}`}>{t.title}</span>
                {t.due_date && <span className="shrink-0 text-sm text-muted-foreground">due {formatDate(t.due_date)}</span>}
              </div>
            ))}
          </HubSection>
        </TabsContent>

        <TabsContent value="timeoff" className="mt-0">
          <HubSection icon={CalendarDays} title="Time Off" actions={ws && <RequestTimeOffDialog workspaceId={ws} onDone={load} />}>
            {absences.length === 0 ? <EmptyState icon={CalendarDays} title="No time off yet" hint="Request time off above." /> : absences.map((a) => (
              <HubListRow
                key={a.id}
                icon={CalendarDays}
                title={ABSENCE_TYPE_LABELS[a.absence_type]}
                detail={`${formatDate(a.start_date)} to ${formatDate(a.end_date)} · ${a.working_days ?? '—'}d`}
                end={<Badge variant={statusBadgeVariant(a.status)} className="capitalize">{a.status}</Badge>}
              />
            ))}
          </HubSection>
        </TabsContent>

        <TabsContent value="documents" className="mt-0">
          <HubSection icon={FolderOpen} title="Documents">
            {docs.length === 0 ? <EmptyState icon={FolderOpen} title="No documents" hint="Payslips and contracts your HR shares will appear here." /> : docs.map((d) => (
              <HubListRow
                key={d.id}
                icon={FileText}
                title={d.name}
                detail={DOC_TYPE_LABELS[d.doc_type]}
                end={<Button variant="outline" size="sm" disabled={busy === d.id} onClick={() => viewDoc(d.id)}><Download className="h-4 w-4" />Download</Button>}
              />
            ))}
          </HubSection>
        </TabsContent>
      </div>
    </Tabs>
  );
}

function Field({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div className="flex min-h-[3.25rem] items-center justify-between gap-4 border-b border-hairline text-base">
      <dt className="text-muted-foreground">{label}</dt><dd className="min-w-0 truncate text-right">{value || '—'}</dd>
    </div>
  );
}

function RequestTimeOffDialog({ workspaceId, onDone }: { workspaceId: string; onDone: () => void }) {
  const uid = useId();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [f, setF] = useState({ type: 'vacation' as AbsenceType, start: '', end: '', note: '' });
  const upd = (k: string, v: string) => setF((p) => ({ ...p, [k]: v }));

  const submit = async () => {
    if (!f.start || !f.end) { toast({ title: 'Dates are required', variant: 'destructive' }); return; }
    if (f.end < f.start) { toast({ title: 'End must be after start', variant: 'destructive' }); return; }
    setSaving(true);
    try { await hrService.requestSelfTimeoff(workspaceId, { absence_type: f.type, start_date: f.start, end_date: f.end, note: f.note.trim() || undefined }); toast({ title: 'Request submitted', description: 'Pending approval from HR.' }); setOpen(false); setF({ type: 'vacation', start: '', end: '', note: '' }); onDone(); }
    catch (e) { toast({ title: 'Could not submit', description: (e as Error).message, variant: 'destructive' }); }
    finally { setSaving(false); }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button size="sm"><Plus className="h-4 w-4" />Request time off</Button></DialogTrigger>
      <DialogContent>
        <DialogHeader><DialogTitle>Request Time Off</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor={`${uid}-type`}>Type</Label>
            <Select value={f.type} onValueChange={(v) => upd('type', v)}>
              <SelectTrigger id={`${uid}-type`}><SelectValue /></SelectTrigger>
              <SelectContent>{(Object.keys(ABSENCE_TYPE_LABELS) as AbsenceType[]).map((t) => <SelectItem key={t} value={t}>{ABSENCE_TYPE_LABELS[t]}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1"><Label htmlFor={`${uid}-start`}>From *</Label><Input id={`${uid}-start`} type="date" value={f.start} onChange={(e) => upd('start', e.target.value)} /></div>
            <div className="space-y-1"><Label htmlFor={`${uid}-end`}>To *</Label><Input id={`${uid}-end`} type="date" value={f.end} onChange={(e) => upd('end', e.target.value)} /></div>
          </div>
          <div className="space-y-1"><Label htmlFor={`${uid}-note`}>Note</Label><Textarea id={`${uid}-note`} rows={2} value={f.note} onChange={(e) => upd('note', e.target.value)} /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={saving}><X className="h-4 w-4" />Cancel</Button>
          <Button onClick={submit} disabled={saving}>{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}Submit</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
