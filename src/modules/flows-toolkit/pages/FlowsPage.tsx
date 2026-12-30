/** Automations — the workspace-owner surface for the Flows toolkit. */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Workflow, Play, Pause, Trash2, Sparkles, Zap, Plus, Pencil, ArrowLeft, AlertTriangle, Mail } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import { statusTone } from '@/utils/statusTone';
import { PageHeader } from '@/components/shared/PageHeader';
import { HubEmptyState } from '@/components/core/hub/HubEmptyState';
import { FlowBuilderTab } from '@/components/Admin/FlowsManagement/FlowBuilderTab';
import { flowInWords } from '@/components/Admin/FlowsManagement/utils/flowInWords';
import { flowTag } from '@/components/Admin/FlowsManagement/utils/paletteItems';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { INBOX_MAILBOX, mailRulesApi, type MailRuleMailbox } from '@/services/mailRulesApi';
import { flowService } from '@/services/flows';
import type { FlowRunStats } from '@/services/flows/flowService';
import { usePermissions } from '@/hooks/usePermissions';
import { PlatformDefaultsSection } from '../components/PlatformDefaultsSection';
import { AutomationSuggestions } from '../components/AutomationSuggestions';
import { getErrorMessage } from '@/utils/errorText';

interface WorkspaceFlow {
  id: string;
  name: string;
  trigger_type: string;
  status: string;
  created_at: string;
  graph_definition: { nodes?: Array<{ type?: string; data?: unknown }> } | null;
}

export default function FlowsPage() {
  const { activeWorkspaceId } = useWorkspace();
  const { toast } = useToast();
  const navigate = useNavigate();
  // Mirrors the server: changing or running an automation needs workspace.manage.
  const { can } = usePermissions();
  const canManage = can('workspace.manage');

  const [flows, setFlows] = useState<WorkspaceFlow[]>([]);
  const [mailboxes, setMailboxes] = useState<MailRuleMailbox[]>([INBOX_MAILBOX]);
  const [tag, setTag] = useState('all');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  // ?flow=<id> = the builder open on that flow; absent = list view. In the URL so a menu can link it.
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const builderFlowId = params.get('flow');
  const setBuilderFlowId = useCallback((id: string | null) => {
    setParams((prev) => {
      const p = new URLSearchParams(prev);
      if (id) p.set('flow', id); else p.delete('flow');
      p.delete('new');
      return p;
    });
  }, [setParams]);
  // flow_id → last run { status, error_message } so we can surface WHY a flow failed.
  const [lastRuns, setLastRuns] = useState<Record<string, { status: string; error: string | null }>>({});
  const [runStats, setRunStats] = useState<Map<string, FlowRunStats>>(new Map());
  // Bumped when the builder closes. A fork edited (or emptied) in there changes what the Platform
  // defaults section should say about it, and that section reads a different RPC than this list.
  const [refreshTick, setRefreshTick] = useState(0);

  const load = useCallback(async () => {
    if (!activeWorkspaceId) { setLoading(false); return; }
    setLoading(true);
    const { data, error } = await supabase
      .from('flows')
      .select('id, name, trigger_type, status, created_at, graph_definition')
      .eq('workspace_id', activeWorkspaceId)
      .eq('is_global', false)
      .order('created_at', { ascending: false });
    if (error) {
      toast({ title: 'Could not load automations', description: error.message, variant: 'destructive' });
      setLoading(false);
      return;
    }
    const rows = (data ?? []) as unknown as WorkspaceFlow[];
    setFlows(rows);
    if (rows.some((f) => f.trigger_type === 'mail.arrived')) {
      mailRulesApi.mailboxes(activeWorkspaceId).then(setMailboxes, (e: Error) => console.error('[automations] mailboxes', e.message));
    }

    // Latest run per flow → surface the last failure reason inline.
    const ids = rows.map((f) => f.id);
    if (ids.length) {
      const { data: runs } = await supabase
        .from('flow_runs')
        .select('flow_id, status, error_message, created_at')
        .in('flow_id', ids)
        .order('created_at', { ascending: false })
        .limit(300);
      const map: Record<string, { status: string; error: string | null }> = {};
      for (const r of (runs ?? []) as Array<{ flow_id: string; status: string; error_message: string | null }>) {
        if (!map[r.flow_id]) map[r.flow_id] = { status: r.status, error: r.error_message };
      }
      setLastRuns(map);
      setRunStats(await flowService.getFlowRunStats().catch(() => new Map<string, FlowRunStats>()));
    } else {
      setLastRuns({});
      setRunStats(new Map());
    }
    setLoading(false);
  }, [activeWorkspaceId, toast]);

  useEffect(() => { void load(); }, [load]);

  const toggle = async (flow: WorkspaceFlow) => {
    if (!activeWorkspaceId) return;
    setBusy(flow.id);
    const { error } = await supabase.rpc('toggle_simple_flow', {
      p_workspace_id: activeWorkspaceId,
      p_flow_id: flow.id,
      p_active: flow.status !== 'active',
    });
    setBusy(null);
    if (error) { toast({ title: 'Error', description: error.message, variant: 'destructive' }); return; }
    void load();
  };

  const remove = async (flow: WorkspaceFlow) => {
    if (!activeWorkspaceId) return;
    if (!confirm(`Delete the automation "${flow.name}"? This cannot be undone.`)) return;
    setBusy(flow.id);
    const { data, error } = await supabase.rpc('delete_simple_flow', {
      p_workspace_id: activeWorkspaceId,
      p_flow_id: flow.id,
    });
    setBusy(null);
    if (error) { toast({ title: 'Error', description: error.message, variant: 'destructive' }); return; }
    if (data !== true) { toast({ title: 'Not deleted', description: 'This automation could not be removed.', variant: 'destructive' }); return; }
    toast({ title: 'Deleted', description: `"${flow.name}" was removed.` });
    void load();
  };

  const createNew = async () => {
    if (!activeWorkspaceId) return;
    const name = (window.prompt('Name your automation', 'New automation') || '').trim();
    if (name === '') return; // cancelled
    try {
      const flow = await flowService.createFlowForWorkspace(name, activeWorkspaceId);
      setBuilderFlowId(flow.id);
    } catch (e) {
      toast({ title: 'Could not create', description: getErrorMessage(e), variant: 'destructive' });
    }
  };

  const newHandled = useRef(false);
  useEffect(() => {
    if (newHandled.current || params.get('new') !== 'automation' || !canManage || !activeWorkspaceId) return;
    newHandled.current = true;
    setBuilderFlowId(null);
    void createNew();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params, canManage, activeWorkspaceId]);

  useEffect(() => {
    if (loading || builderFlowId || location.hash !== '#platform-defaults') return;
    document.getElementById('platform-defaults')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [loading, builderFlowId, location.hash]);

  const closeBuilder = () => { setBuilderFlowId(null); setRefreshTick((n) => n + 1); void load(); };

  const createViaAgent = () => {
    navigate('/agent-hub?agent=kai&prompt=' + encodeURIComponent('Set up a new automation for my workspace'));
  };

  // ── Builder view ────────────────────────────────────────────────────────
  if (builderFlowId) {
    return (
      <div className="min-h-screen">
        <PageHeader
          icon={Workflow}
          title="Edit Automation"
          subtitle="Drag triggers and actions onto the canvas, connect them, then Save"
          actions={
            <Button variant="outline" onClick={closeBuilder} className="gap-2">
              <ArrowLeft className="h-4 w-4" />
              Back to automations
            </Button>
          }
        />
        <div className="p-4 sm:p-6">
          <FlowBuilderTab flowId={builderFlowId} tenantMode />
        </div>
      </div>
    );
  }

  const tags = [...new Set(flows.map((f) => flowTag(f.trigger_type)))].sort();
  const shown = flows.filter((f) => !tags.includes(tag) || flowTag(f.trigger_type) === tag);

  // ── List view ───────────────────────────────────────────────────────────
  return (
    <div className="min-h-screen">
      <PageHeader
        icon={Workflow}
        title="Automations"
        subtitle="Run an action automatically when something happens in your workspace"
        actions={canManage ? (
          <>
            <Button variant="outline" onClick={createViaAgent} className="gap-2">
              <Sparkles className="h-4 w-4" />
              Create with AI
            </Button>
            <Button onClick={createNew} className="gap-2">
              <Plus className="h-4 w-4" />
              New automation
            </Button>
          </>
        ) : undefined}
      />

      <div className="p-4 sm:p-6 space-y-6">
        {/* The workspace's OWN automations. The platform defaults below are a separate thing and
            are labelled as such: one is built here and billed here, the other ships switched on. */}
        <div className="space-y-4">
          <div>
            <h2 className="text-sm font-semibold">Your automations</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Each run costs 20 credits ($0.20) from your workspace pool, plus any per-action cost.
            </p>
            {!canManage && (
              <p className="mt-1 text-xs text-muted-foreground">
                Only workspace owners and admins can create or change automations.
              </p>
            )}
          </div>

        {loading ? (
          <div className="flex items-center justify-center py-16 text-muted-foreground">
            <span className="h-5 w-5 animate-spin rounded-full border-2 border-current border-t-transparent" />
          </div>
        ) : flows.length === 0 ? (
          <HubEmptyState
            icon={Zap}
            title="No automations yet"
            description={canManage
              ? 'Build one in the visual editor, or ask the assistant — e.g. “email the customer when their invoice is paid”.'
              : 'Ask a workspace owner or admin to set one up.'}
            action={canManage ? (
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button onClick={createNew} className="gap-2">
                  <Plus className="h-4 w-4" />
                  New automation
                </Button>
                <Button variant="outline" onClick={createViaAgent} className="gap-2">
                  <Sparkles className="h-4 w-4" />
                  Create with AI
                </Button>
              </div>
            ) : undefined}
          />
        ) : (
          <div className="space-y-3">
            {tags.length > 1 && (
              <Select value={tags.includes(tag) ? tag : 'all'} onValueChange={setTag}>
                <SelectTrigger className="h-9 w-full sm:w-56" aria-label="Show"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Every Automation</SelectItem>
                  {tags.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
                </SelectContent>
              </Select>
            )}
            <div className="dashboard-card !p-0 divide-y divide-hairline overflow-hidden">
            {shown.map((flow) => {
              const said = flowInWords(flow.graph_definition?.nodes ?? [], mailboxes, flow.trigger_type);
              const run = lastRuns[flow.id];
              const runs30d = runStats.get(flow.id)?.runs30d ?? 0;
              const failed = run?.status === 'failed';
              const rawErr = run?.error || '';
              const isEmailNotConfigured = /email_sender_not_configured/i.test(rawErr);
              // Strip the machine prefix for display.
              const errText = rawErr.replace(/^email_sender_not_configured:\s*/i, '').trim();
              return (
                <div
                  key={flow.id}
                  className="px-5 py-4 transition-colors hover:bg-[hsl(var(--accent-soft))]"
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <h3 className="font-medium truncate">{flow.name}</h3>
                        <Badge variant="info">{flowTag(flow.trigger_type)}</Badge>
                        <span className={`text-xs capitalize ${statusTone(flow.status)}`}>{flow.status}</span>
                        {failed && (
                          <Badge variant="outline" className="gap-1 bg-destructive/10 text-[hsl(var(--text-failed))]">
                            <AlertTriangle className="h-3 w-3" />
                            Last run failed
                          </Badge>
                        )}
                      </div>
                      <p className="mt-1 text-sm break-words">
                        <span className="text-muted-foreground">When:</span> {said.when}{said.where ? ` (${said.where})` : ''}{'. '}
                        <span className="text-muted-foreground">Then:</span> {said.then.length ? said.then.join(', then ') : 'nothing yet'}
                      </p>
                      <div className="flex flex-wrap items-center gap-3 mt-1 text-xs text-muted-foreground">
                        {flow.trigger_type === 'mail.arrived' && <Link to="/inbox?settings=rules" className="text-primary hover:underline">Open in Inbox Settings</Link>}
                        <span>{runs30d === 1 ? '1 run' : `${runs30d} runs`} in the last 30 days</span>
                      </div>
                    </div>
                    {canManage && <div className="flex items-center gap-2 shrink-0">
                      <Button size="sm" variant="outline" className="gap-1" onClick={() => setBuilderFlowId(flow.id)}>
                        <Pencil className="h-3.5 w-3.5" />
                        Edit
                      </Button>
                      <Button size="sm" variant="outline" className="gap-1" disabled={busy === flow.id} onClick={() => toggle(flow)}>
                        {flow.status === 'active' ? <><Pause className="h-3.5 w-3.5" />Pause</> : <><Play className="h-3.5 w-3.5" />Resume</>}
                      </Button>
                      <Button aria-label="Delete" size="sm" variant="ghost" className="text-destructive" disabled={busy === flow.id} onClick={() => remove(flow)}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>}
                  </div>

                  {failed && errText && (
                    <div className="mt-3 flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-[hsl(var(--text-failed))]">
                      <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                      <div className="min-w-0 flex-1">
                        <p className="leading-snug">{errText}</p>
                        {isEmailNotConfigured && (
                          <Button
                            size="sm" variant="outline"
                            className="mt-2 h-7 gap-1 border-destructive/40 text-[hsl(var(--text-failed))] hover:bg-destructive/10"
                            onClick={() => navigate('/profile?tab=keys')}
                          >
                            <Mail className="h-3.5 w-3.5" />
                            Connect your email
                          </Button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
            </div>
          </div>
        )}
        </div>

        {/* What to automate, argued from what this user actually did — each suggestion carries the
            count it rests on. Sits above the defaults because it is the answer to the question an
            empty automations list leaves you holding. */}
        {canManage && <AutomationSuggestions
          onOpenFlow={(id) => setBuilderFlowId(id)}
          onChanged={() => {
            setRefreshTick((t) => t + 1);
            void load();
          }}
        />}

        {/* Notifications this workspace gets from the platform's own seeded flows. Rendered even
            when the list above is empty — an owner drowning in inbox email arrives here looking
            for the off switch, and "No automations yet" was the whole page before. */}
        <div id="platform-defaults" className="scroll-mt-20">
          <PlatformDefaultsSection
            canEdit={canManage}
            onOpenFlow={(id) => setBuilderFlowId(id)}
            refreshTick={refreshTick}
          />
        </div>
      </div>
    </div>
  );
}
