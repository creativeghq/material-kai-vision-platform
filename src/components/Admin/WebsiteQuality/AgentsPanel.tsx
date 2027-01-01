import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Bot, ExternalLink, Github, Loader2, Play, Save } from 'lucide-react';

import { HubCellEmpty, HubDataTable, HubEmptyState, HubLoadFailed, type HubColumn } from '@/components/core/hub';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Switch } from '@/components/core/ui/switch';
import { useToast } from '@/hooks/use-toast';
import { websiteQualityService, type GithubStatus, type WebsiteAgent } from '@/services/websiteQualityService';
import { formatDate } from '@/utils/datetime';
import { parseDecimal } from '@/utils/decimal';
import { getErrorMessage } from '@/utils/errorText';
import { fmtUsd } from '../AgentHarness/harnessFormat';
import { startGithubConnect, takeGithubCode } from './githubConnect';

const EVERY: Record<string, string> = { '0 3 * * 1': 'Every Monday', '0 3 * * 3': 'Every Wednesday', '0 3 * * 5': 'Every Friday' };

const Limit: React.FC<{ agent: WebsiteAgent; onSaved: () => void }> = ({ agent, onSaved }) => {
  const { toast } = useToast();
  const [value, setValue] = useState(String(agent.budget?.limit_usd ?? 0));
  if (!agent.budget) return <span className="text-muted-foreground">No AI Used</span>;
  const next = parseDecimal(value);
  const save = () => {
    if (next === null || next < 0) return;
    websiteQualityService.setAgent(agent.type, { weeklyLimitUsd: next })
      .then(() => { toast({ title: 'Weekly limit saved' }); onSaved(); })
      .catch((e) => toast({ title: 'Not saved', description: getErrorMessage(e), variant: 'destructive' }));
  };
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <span aria-hidden="true">$</span>
        <Input className="h-8 w-20" inputMode="decimal" aria-label={`Weekly limit of ${agent.name} in dollars`} value={value} onChange={(e) => setValue(e.target.value)} />
        {next !== null && next !== agent.budget.limit_usd && <Button size="sm" variant="outline" onClick={save}><Save /> Save</Button>}
      </div>
      <div className="whitespace-nowrap text-sm text-muted-foreground">{fmtUsd(agent.budget.spent_usd)} in the last 7 days</div>
    </div>
  );
};

export const AgentsPanel: React.FC<{ onStarted: () => void }> = ({ onStarted }) => {
  const { toast } = useToast();
  const [params, setParams] = useSearchParams();
  const [agents, setAgents] = useState<WebsiteAgent[] | null>(null);
  const [github, setGithub] = useState<GithubStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const taken = useRef(false);

  const load = useCallback(() => {
    setFailed(false);
    websiteQualityService.agents().then(setAgents).catch(() => setFailed(true));
    websiteQualityService.github().then(setGithub)
      .catch((e) => toast({ title: 'GitHub could not be asked', description: getErrorMessage(e), variant: 'destructive' }));
  }, [toast]);

  useEffect(() => {
    if (taken.current) return;
    taken.current = true;
    const code = takeGithubCode(params);
    if (!code) { load(); return; }
    setParams((prev) => { const next = new URLSearchParams(prev); next.delete('code'); next.delete('state'); return next; }, { replace: true });
    websiteQualityService.connectGithub(code)
      .then((r) => window.location.assign(r.install_url))
      .catch((e) => { toast({ title: 'GitHub is not connected', description: getErrorMessage(e), variant: 'destructive' }); load(); });
  }, [load, params, setParams, toast]);

  const connected = github?.state === 'connected';
  const run = async (a: WebsiteAgent) => {
    setBusy(a.type);
    try {
      await websiteQualityService.runAgent(a.type);
      toast({ title: `${a.name} started`, description: 'It works on GitHub and can take hours. You get a notice when its update is ready.' });
      load();
      onStarted();
    } catch (e) {
      toast({ title: 'Not started', description: getErrorMessage(e), variant: 'destructive' });
    } finally {
      setBusy(null);
    }
  };
  const flip = (a: WebsiteAgent, enabled: boolean) =>
    websiteQualityService.setAgent(a.type, { enabled }).then(load)
      .catch((e) => toast({ title: 'Not saved', description: getErrorMessage(e), variant: 'destructive' }));

  if (failed) return <HubLoadFailed what="Agents" onRetry={load} />;
  const columns: HubColumn<WebsiteAgent>[] = [
    { id: 'name', header: 'Agent', cell: (a) => <div className="min-w-0"><span className="font-medium">{a.name}</span><div className="text-sm text-muted-foreground">{a.description}</div></div> },
    { id: 'when', header: 'Weekly Run', cell: (a) => (
      <label className="flex items-center gap-2 whitespace-nowrap">
        <Switch checked={a.enabled} disabled={!connected && !a.enabled} onCheckedChange={(v) => flip(a, v)} aria-label={`Run ${a.name} every week`} />
        {a.enabled ? EVERY[a.schedule ?? ''] ?? 'On' : 'Off'}
      </label>
    ) },
    { id: 'limit', header: 'Weekly AI Limit', cell: (a) => <Limit key={`${a.type}:${a.budget?.limit_usd}`} agent={a} onSaved={load} /> },
    { id: 'last', header: 'Last Run', hideBelow: 'md', cell: (a) => (a.last_run_at
      ? <div className="whitespace-nowrap">{formatDate(a.last_run_at, { withTime: true })}<div><Badge variant={a.last_run_status === 'completed' ? 'success' : a.last_run_status === 'cancelled' ? 'neutral' : 'error'}>{a.last_run_status === 'completed' ? 'Completed' : a.last_run_status === 'cancelled' ? 'Not Needed' : 'Failed'}</Badge></div></div>
      : <HubCellEmpty />) },
    { id: 'run', header: '', align: 'right', cell: (a) => (
      <Button size="sm" variant="outline" disabled={!connected || a.running || busy !== null} onClick={() => run(a)}>
        {a.running || busy === a.type ? <><Loader2 className="animate-spin" /> Running</> : <><Play /> Run Now</>}
      </Button>
    ) },
  ];
  return (
    <div className="space-y-3">
      {github && !connected && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-sm border border-hairline bg-card p-4">
          <div className="min-w-0">
            <div className="font-medium">GitHub is not connected</div>
            <p className="text-sm text-muted-foreground">
              {github.state === 'not_installed'
                ? 'The connection exists. Install it on the website repository only, then come back.'
                : 'The agents work on GitHub. Press Connect, then Create on GitHub, then install it on the website repository only.'}
            </p>
          </div>
          {github.state === 'not_installed' && github.install_url
            ? <Button asChild><a href={github.install_url}><ExternalLink /> Install</a></Button>
            : <Button onClick={() => startGithubConnect(github)}><Github /> Connect GitHub</Button>}
        </div>
      )}
      <HubDataTable rows={agents ?? []} columns={columns} rowId={(a) => a.type} loading={agents === null}
        empty={<HubEmptyState icon={Bot} title="No agents" description="The website agents are not set up." />} />
    </div>
  );
};
