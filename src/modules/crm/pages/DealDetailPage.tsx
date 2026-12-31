/** Deal record page (#311 Phase 2) — `/crm/deals/:id`. */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { inboxComposeEmailUrl } from '@/pages/Inbox/composeLink';
import { Mail, Clock, Kanban, Loader2, RotateCcw, Trophy, XCircle, Building2, User, Home, FolderKanban, Percent, CalendarClock, FileText, Bell, Users, ListChecks, StickyNote, RefreshCw } from 'lucide-react';
import { HubPanel, HubPropertyList, HubStageBar } from '@/components/core/hub';
import { CustomFieldsPanel } from '@/components/business/custom-fields/CustomFieldsPanel';
import { formatMoney } from '@/utils/decimal';
import { formatDate } from '@/utils/datetime';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Badge } from '@/components/core/ui/badge';
import { CrmRecordPage } from '../components/CrmRecordPage';
import { RecordSections } from '../components/RecordSections';
import { useToast } from '@/hooks/use-toast';
import { getErrorMessage } from '@/core/errors/utils';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { CrmRecordActivity } from '@/components/business/crm/CrmRecordActivity';
import { CreateProjectModal } from '@/modules/projects/components/CreateProjectModal';
import { usePermissions } from '@/hooks/usePermissions';
import { useEntitlements } from '@/hooks/useEntitlements';
import { DealTeamCard } from '@/components/business/crm/DealTeamCard';
import { DealDocumentsCard } from '@/modules/crm/components/DealDocumentsCard';
import {
  dealsService, getDeal, type Deal, type DealStage, type DealType,
} from '@/services/dealsService';
import { LostReasonDialog } from '@/components/business/crm/LostReasonDialog';
import { FollowUpsCard } from '@/components/business/crm/FollowUpsCard';
import { CustomFieldsGateNotice } from '@/components/business/custom-fields/CustomFieldsGateNotice';
import { RelatedPartyFields } from '@/components/business/custom-fields/RelatedPartyFields';

export const DealDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { toast } = useToast();
  const { activeWorkspaceId } = useWorkspace();

  const [deal, setDeal] = useState<Deal | null | 'missing'>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [stages, setStages] = useState<DealStage[]>([]);
  const [type, setType] = useState<DealType | null>(null);
  const [busy, setBusy] = useState(false);
  const [losing, setLosing] = useState<{ stage: DealStage | null } | null>(null);
  const [activityKey, setActivityKey] = useState(0);
  const [creatingProject, setCreatingProject] = useState(false);
  const { can } = usePermissions();
  const { isModuleAvailable } = useEntitlements();
  const canUseProjects = can('projects.use') && isModuleAvailable('projects');

  const load = useCallback(async () => {
    if (!id) return;
    let d: Deal | null;
    try {
      d = await getDeal(id);
      setLoadError(null);
    } catch (e) {
      setLoadError(getErrorMessage(e));
      return;
    }
    if (!d) { setDeal('missing'); return; }
    setDeal(d);
    try {
      const [s, types] = await Promise.all([
        dealsService.listStages(d.deal_type_id),
        activeWorkspaceId ? dealsService.listTypes(activeWorkspaceId) : Promise.resolve([] as DealType[]),
      ]);
      setStages(s);
      setType(types.find((t) => t.id === d.deal_type_id) ?? null);
    } catch (e) {
      toast({ title: 'Could not load the pipeline stages', description: getErrorMessage(e), variant: 'destructive' });
    }
  }, [id, activeWorkspaceId, toast]);

  useEffect(() => { void load(); }, [load]);

  const label = useMemo(() => {
    if (!deal || deal === 'missing') return 'Deal';
    return deal.title?.trim() || deal.property?.title || deal.company?.name || deal.contact?.name || 'Deal';
  }, [deal]);

  if (loadError && (deal === null || deal === 'missing')) {
    return (
      <div className="mx-auto max-w-md py-24 text-center">
        <h1 className="font-display text-lg">Could not load this deal</h1>
        <p className="mt-1 text-sm text-muted-foreground">{loadError}</p>
        <Button variant="outline" className="mt-4" onClick={() => void load()}><RefreshCw />Try Again</Button>
      </div>
    );
  }

  if (deal === null) return <div className="flex justify-center py-24"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>;

  // 404 rather than 403 — a deal you may not see is a deal that does not exist (invariant 1).
  if (deal === 'missing') {
    return (
      <div className="mx-auto max-w-md py-24 text-center">
        <h1 className="font-display text-lg">Deal not found</h1>
        <p className="mt-1 text-sm text-muted-foreground">It may have been deleted, or belong to a listing you cannot see.</p>
        <Button variant="ghost" className="mt-4" onClick={() => navigate('/crm?tab=pipeline')}>Back to the Pipeline</Button>
      </div>
    );
  }

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try { await fn(); await load(); setActivityKey((k) => k + 1); }
    catch (e) { toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' }); }
    finally { setBusy(false); }
  };

  const money = (n: number | null) => formatMoney(n, deal.currency || 'EUR', { decimals: 0, fallback: '—' });
  const ladder = stages.filter((s) => !s.is_lost);
  const stageLabel = stages.find((s) => s.key === deal.stage)?.label ?? deal.stage;

  const wonStage = stages.find((s) => s.is_won) ?? null;
  const actions = deal.status === 'open' ? (
    <>
      <Select
        value={deal.stage}
        disabled={busy}
        onValueChange={(v) => {
          const s = stages.find((x) => x.key === v);
          if (s?.is_lost) setLosing({ stage: s });
          else if (s) void act(() => dealsService.moveToStage(deal.id, s));
        }}
      >
        <SelectTrigger className="w-[220px]" aria-label="Stage"><SelectValue /></SelectTrigger>
        <SelectContent>{stages.map((s) => <SelectItem key={s.id} value={s.key}>{s.label}</SelectItem>)}</SelectContent>
      </Select>
      {wonStage && (
        <Button variant="outline" disabled={busy} onClick={() => void act(() => dealsService.moveToStage(deal.id, wonStage))}><Trophy />Mark Won</Button>
      )}
      <Button variant="outline" disabled={busy} onClick={() => setLosing({ stage: null })}><XCircle />Mark Lost</Button>
    </>
  ) : (
    <>
      {deal.status === 'won' && !deal.project_id && canUseProjects && (
        <Button disabled={busy} onClick={() => setCreatingProject(true)}><FolderKanban />Create Project</Button>
      )}
      <Button variant="outline" disabled={busy} onClick={() => void act(() => dealsService.updateDeal(deal.id, { status: 'open', lost_reason: null }))}>
        <RotateCcw />Reopen
      </Button>
    </>
  );

  const subtitle = [
    type?.label,
    deal.status === 'lost' && deal.lost_reason ? `Lost: ${deal.lost_reason}` : null,
  ].filter(Boolean).join(', ');

  return (
    <CrmRecordPage
      icon={Kanban}
      title={label}
      subtitle={subtitle || undefined}
      logoPath={deal.company?.logo_path}
      badges={<Badge variant={deal.status === 'lost' ? 'error' : 'neutral'}>{deal.status === 'won' ? 'Won' : deal.status === 'lost' ? 'Lost' : stageLabel}</Badge>}
      actions={actions}
      overlays={creatingProject ? (
        <CreateProjectModal
          open
          onClose={() => setCreatingProject(false)}
          initialName={deal.title ?? undefined}
          initialClient={deal.company_id || deal.contact_id ? {
            client_company_id: deal.company_id,
            client_contact_id: deal.company_id ? null : deal.contact_id,
            name: deal.company?.name ?? deal.contact?.name,
          } : undefined}
          onSuccess={(projectId) => void act(() => dealsService.updateDeal(deal.id, { project_id: projectId }))}
        />
      ) : losing && (
        <LostReasonDialog subject="deal" onClose={() => setLosing(null)}
          onConfirm={(reason) => {
            const stage = losing.stage;
            setLosing(null);
            void act(async () => {
              if (!stage) { await dealsService.markLost(deal.id, reason); return; }
              await dealsService.moveToStage(deal.id, stage);
              await dealsService.updateDeal(deal.id, { lost_reason: reason });
            });
          }} />
      )}
      facts={[
        { icon: Building2, text: deal.company?.name },
        { icon: User, text: deal.contact?.name },
        { icon: Mail, text: deal.contact?.email, href: deal.contact?.email ? inboxComposeEmailUrl({ to: deal.contact.email, contactId: deal.contact.id }) : undefined },
      ]}
      figures={[
        { label: 'Value', value: money(deal.value) },
        { label: 'Probability', value: deal.probability != null ? `${deal.probability}%` : '—', note: deal.probability != null ? undefined : 'Taken from the stage' },
        { label: 'Expected Close', value: deal.expected_close_date ? formatDate(deal.expected_close_date) : '—' },
      ]}
      breadcrumbs={[{ label: 'CRM', to: '/crm' }, { label: 'Pipeline', to: '/crm?tab=pipeline' }, { label }]}
    >
      <div className="space-y-7">
          <Card>
            <CardHeader>
              <CardTitle>Stage</CardTitle>
            </CardHeader>
            <CardContent>
              <HubStageBar stages={ladder.map((s) => s.label)} done={deal.status === 'lost' ? 0 : ladder.findIndex((s) => s.key === deal.stage) + 1} />
            </CardContent>
          </Card>

          <RecordSections
            aria-label="Deal sections"
            aside={<>
          <HubPanel title="Details">
            <HubPropertyList>
              <Row icon={User} label="Contact" value={deal.contact?.name}
                onClick={deal.contact_id ? () => navigate(`/crm/contacts/${deal.contact_id}`) : undefined} />
              <Row icon={Building2} label="Company" value={deal.company?.name}
                onClick={deal.company_id ? () => navigate(`/crm/companies/${deal.company_id}`) : undefined} />
              {deal.property_id && (
                <Row icon={Home} label="Property" value={deal.property?.title ?? 'Listing'}
                  onClick={() => navigate(`/properties/${deal.property_id}`)} />
              )}
              {deal.project_id && (
                <Row icon={FolderKanban} label="Project" value={deal.project?.name ?? 'Project'}
                  onClick={() => navigate(`/projects/${deal.project_id}`)} />
              )}
              <Row label="Value" value={money(deal.value)} />
              <Row icon={Percent} label="Probability" value={deal.probability != null ? `${deal.probability}%` : 'From stage'} />
              <Row icon={CalendarClock} label="Expected Close" value={deal.expected_close_date ? formatDate(deal.expected_close_date) : '—'} />
            </HubPropertyList>
          </HubPanel>
          <CustomFieldsGateNotice recordType="deal" recordId={deal.id} watch={[deal.status, deal.stage]} />
            </>}
            views={[
              { id: 'activity', label: 'Activity', icon: Clock, content: (<>
          {activeWorkspaceId && (
            <CrmRecordActivity
              target={{ kind: 'deal', id: deal.id }}
              workspaceId={activeWorkspaceId}
              // Typed against TimelinePerson rather than cast: the cast hid whether the shape
              // was right at all, and `kind` is what decides who can be a meeting attendee.
              people={deal.contact?.id
                ? [{ id: deal.contact.id, name: deal.contact.name ?? 'Contact', email: deal.contact.email ?? null, kind: 'contact' as const }]
                : deal.company?.id
                  ? [{ id: deal.company.id, name: deal.company.name ?? 'Company', kind: 'company' as const }]
                  : []}
              recordLabel={label}
              refreshKey={activityKey}
              onComposeEmail={deal.contact?.email
                ? () => navigate(inboxComposeEmailUrl({ to: deal.contact!.email!, contactId: deal.contact!.id }))
                : undefined}
            />
          )}
              </>) },
              { id: 'documents', label: 'Documents', icon: FileText, content: (
                <DealDocumentsCard
                  dealId={deal.id}
                  workspaceId={activeWorkspaceId}
                  companyId={deal.company_id ?? null}
                  contactId={deal.contact_id ?? null}
                />
              ) },
              { id: 'followups', label: 'Follow-Ups', icon: Bell, content: <FollowUpsCard dealId={deal.id} /> },
              { id: 'team', label: 'Team', icon: Users, content: <DealTeamCard dealId={deal.id} workspaceId={activeWorkspaceId} /> },
              { id: 'fields', label: 'Fields', icon: ListChecks, content: (<>
                <RelatedPartyFields companyId={deal.company_id} contactId={deal.contact_id} />
                <CustomFieldsPanel recordType="deal" recordId={deal.id} record={deal as unknown as Record<string, unknown>} placement="all" asCard />
              </>) },
              { id: 'notes', label: 'Notes', icon: StickyNote, hidden: !deal.notes, content: (
                <Card>
                  <CardContent className="p-4 text-sm whitespace-pre-wrap">{deal.notes}</CardContent>
                </Card>
              ) },
            ]}
          />
      </div>
    </CrmRecordPage>
  );
};

const Row: React.FC<{ icon?: React.ElementType; label: string; value?: string | null; onClick?: () => void }> = ({ icon: Icon, label, value, onClick }) => (
  <div className="flex items-center gap-2.5 py-2.5 text-sm">
    {Icon ? <Icon className="h-4 w-4 shrink-0 text-muted-foreground" /> : <span className="w-4 shrink-0" />}
    <dt className="w-28 shrink-0 text-muted-foreground">{label}</dt>
    <dd className="min-w-0 flex-1 truncate text-right">
      {onClick && value ? (
        <button type="button" onClick={onClick} className="max-w-full truncate text-primary hover:underline">{value}</button>
      ) : (value || '—')}
    </dd>
  </div>
);

export default DealDetailPage;
