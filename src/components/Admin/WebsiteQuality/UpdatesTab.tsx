import React, { useCallback, useEffect, useState } from 'react';
import { Check, ExternalLink, GitPullRequest, Loader2, X } from 'lucide-react';

import { HubCellEmpty, HubDataTable, HubEmptyState, HubLoadFailed, type HubColumn } from '@/components/core/hub';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { websiteQualityService, type UpdateState, type WebsiteUpdate } from '@/services/websiteQualityService';
import { countOf } from '@/utils/countOf';
import { formatDate } from '@/utils/datetime';
import { getErrorMessage } from '@/utils/errorText';
import { fmtUsd } from '../AgentHarness/harnessFormat';
import { KIND_LABEL, productTypeLabel } from './qualityFormat';

const STATE: Record<UpdateState, { label: string; variant: 'success' | 'error' | 'warning' | 'info' | 'neutral' }> = {
  checking: { label: 'Checks Running', variant: 'info' }, ready: { label: 'Ready to Approve', variant: 'warning' },
  checks_failed: { label: 'Checks Failed', variant: 'error' }, approved: { label: 'Going Live', variant: 'info' },
  live: { label: 'Live', variant: 'success' }, reverted: { label: 'Taken Back', variant: 'error' },
  closed: { label: 'Closed', variant: 'neutral' }, replaced: { label: 'Replaced by a Newer One', variant: 'neutral' },
};
const OPEN: UpdateState[] = ['checking', 'ready', 'checks_failed'];

const ARRIVAL: Record<string, string> = { series: 'New Series', colour: 'New Colour', decor: 'New Decor', style: 'New Style', catalogue: 'New Catalogue' };

const euro = (n: number | null) => (n === null ? '—' : `€${n.toFixed(2)}`);
export function updateText(u: WebsiteUpdate): string {
  const s = u.summary;
  const parts = u.kind === 'prices'
    ? [`${s.up ?? 0} prices up`, `${s.down ?? 0} down`, `${s.estimates_moved ?? 0} estimates moved`]
    : u.kind === 'arrivals' ? [countOf(s.arrivals?.length ?? 0, 'new item') + ' at the makers']
    : [`${countOf(s.checked ?? 0, 'series', 'series')} read`, countOf(s.corrected ?? 0, 'correction'), `${s.refused ?? 0} not confirmed`];
  if (s.pages_changed !== null && s.pages_changed !== undefined) parts.push(`${countOf(s.pages_changed, 'page')} changed`);
  return parts.join(', ');
}

const Block: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <section className="space-y-2"><h3 className="text-sm font-semibold">{title}</h3>{children}</section>
);

const UpdateDialog: React.FC<{ update: WebsiteUpdate; onClose: () => void; onChanged: () => void }> = ({ update: u, onClose, onChanged }) => {
  const { toast } = useToast();
  const [busy, setBusy] = useState<'approve' | 'close' | null>(null);
  const s = u.summary;
  const act = async (what: 'approve' | 'close') => {
    setBusy(what);
    try {
      await websiteQualityService.decideUpdate(u.run_id, what);
      toast(what === 'approve'
        ? { title: 'Approved', description: 'It is going live now. This takes about five minutes, and the pages are read again afterwards.' }
        : { title: 'Closed', description: 'Nothing was changed on the website.' });
      onChanged();
      onClose();
    } catch (e) {
      toast({ title: what === 'approve' ? 'Not approved' : 'Not closed', description: getErrorMessage(e), variant: 'destructive' });
      setBusy(null);
      onChanged();
    }
  };
  const moves = (list: WebsiteUpdate['summary']['moves']) => (
    <HubDataTable
      rows={list ?? []} rowId={(m) => m.slug}
      empty={<HubEmptyState title="No price moved" description="" />}
      columns={[
        { id: 'name', header: 'Series', cell: (m) => m.name },
        { id: 'from', header: 'Was', align: 'right', cell: (m) => euro(m.from) },
        { id: 'to', header: 'Now', align: 'right', cell: (m) => euro(m.to) },
        { id: 'pct', header: 'Change', align: 'right', cell: (m) => (m.pct === null ? '—' : `${m.pct > 0 ? '+' : ''}${m.pct}%`) },
      ]}
    />
  );
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{u.title}</DialogTitle>
          <DialogDescription>{updateText(u)}. {STATE[u.state].label}.{u.note ? ` ${u.note}` : ''}</DialogDescription>
        </DialogHeader>
        <div className="space-y-5">
          {!!s.moves?.length && <Block title="Largest Price Changes">{moves(s.moves)}</Block>}
          {!!s.lost?.length && (
            <Block title="No Shop Sells These Any More">
              <HubDataTable
                rows={s.lost} rowId={(m) => m.slug} empty={null}
                columns={[
                  { id: 'name', header: 'Series', cell: (m) => m.name },
                  { id: 'from', header: 'Shop Price Was', align: 'right', cell: (m) => euro(m.from) },
                  { id: 'to', header: 'The Page Now Shows', align: 'right', cell: (m) => (m.to === null ? 'No price' : `About ${euro(m.to)}`) },
                ]}
              />
            </Block>
          )}
          {!!s.arrivals?.length && (
            <Block title="New at the Makers">
              <HubDataTable
                rows={s.arrivals} rowId={(a) => `${a.what}:${a.maker}:${a.url ?? ''}:${a.name}`} empty={null}
                columns={[
                  { id: 'what', header: 'What', cell: (a) => ARRIVAL[a.what] ?? a.what },
                  { id: 'name', header: 'Name', cell: (a) => <div className="min-w-0">{a.url ? <a className="text-[hsl(var(--accent-text))] underline" href={a.url} target="_blank" rel="noreferrer">{a.name}</a> : a.name}{a.detail && <div className="text-sm text-muted-foreground">{a.detail}</div>}</div> },
                  { id: 'maker', header: 'Maker', cell: (a) => a.maker },
                ]}
              />
            </Block>
          )}
          {!!s.corrections?.length && (
            <Block title="Corrected Facts">
              <HubDataTable
                rows={s.corrections} rowId={(c) => `${c.slug}:${c.field}`} empty={null}
                columns={[
                  { id: 'name', header: 'Series', cell: (c) => <div className="min-w-0">{c.name}<div className="text-sm text-muted-foreground">{c.field}</div></div> },
                  { id: 'was', header: 'Was', cell: (c) => c.was ?? 'Empty' },
                  { id: 'now', header: 'Now', cell: (c) => c.now ?? '—' },
                  { id: 'quote', header: 'The Maker Says', cell: (c) => (c.url ? <a className="text-[hsl(var(--accent-text))] underline" href={c.url} target="_blank" rel="noreferrer">{c.quote}</a> : c.quote) },
                ]}
              />
            </Block>
          )}
          {!!s.estimate_moves?.length && <Block title="Estimates That Moved with Them">{moves(s.estimate_moves)}</Block>}
          {!!s.guides?.length && (
            <Block title="Guides That Quote a Changed Price">
              <ul className="space-y-1 text-sm">{s.guides.map((g) => <li key={g.file}>{g.file.split('/').pop()?.replace('.ts', '')}: {g.tiles.join(', ')}</li>)}</ul>
            </Block>
          )}
          {!!s.examples?.length && (
            <Block title="Pages to Look At">
              <ul className="space-y-1 text-sm">{s.examples.map((url) => <li key={url}><a className="text-[hsl(var(--accent-text))] underline" href={url} target="_blank" rel="noreferrer">{url.split('/').pop()}</a></li>)}</ul>
            </Block>
          )}
          {!!s.sources?.length && (
            <Block title="Sources">
              <ul className="space-y-1 text-sm">{s.sources.map((x) => <li key={x.name}>{x.name}: {x.state === 'read' ? 'read' : x.note ?? x.state}</li>)}</ul>
            </Block>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" asChild><a href={u.pr_url} target="_blank" rel="noreferrer"><ExternalLink /> Open on GitHub</a></Button>
          {OPEN.includes(u.state) && <Button variant="outline" disabled={busy !== null} onClick={() => act('close')}>{busy === 'close' ? <Loader2 className="animate-spin" /> : <X />} Close without Changes</Button>}
          {u.state === 'ready' && <Button disabled={busy !== null} onClick={() => act('approve')}>{busy === 'approve' ? <Loader2 className="animate-spin" /> : <Check />} Approve and Put Live</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export const UpdatesTab: React.FC<{ onOpenRuns: () => void }> = ({ onOpenRuns }) => {
  const [updates, setUpdates] = useState<WebsiteUpdate[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(() => {
    setFailed(false);
    websiteQualityService.updates().then(setUpdates).catch(() => setFailed(true));
  }, []);
  useEffect(load, [load]);
  if (failed) return <HubLoadFailed what="Updates" onRetry={load} />;
  const columns: HubColumn<WebsiteUpdate>[] = [
    { id: 'title', header: 'Update', cell: (u) => <div className="min-w-0"><span className="font-medium">{u.title}</span><div className="text-sm text-muted-foreground">{updateText(u)}</div></div> },
    { id: 'kind', header: 'Kind', hideBelow: 'md', cell: (u) => `${KIND_LABEL[u.kind]}, ${productTypeLabel(u.product_type)}` },
    { id: 'state', header: 'Status', cell: (u) => <Badge variant={STATE[u.state].variant}>{STATE[u.state].label}</Badge> },
    { id: 'made', header: 'Prepared', hideBelow: 'sm', cell: (u) => <span className="whitespace-nowrap">{formatDate(u.created_at, { withTime: true })}</span> },
    { id: 'cost', header: 'AI Cost', align: 'right', hideBelow: 'md', cell: (u) => (u.cost_usd === null ? <HubCellEmpty /> : fmtUsd(u.cost_usd)) },
  ];
  const chosen = updates?.find((u) => u.run_id === open);
  return (
    <>
      <HubDataTable
        rows={updates ?? []} columns={columns} rowId={(u) => u.run_id} loading={updates === null} onRowClick={(u) => setOpen(u.run_id)}
        empty={<HubEmptyState icon={GitPullRequest} title="No updates yet" description="A website agent prepares one update per week. It waits here for your approval." action={<Button variant="outline" size="sm" onClick={onOpenRuns}><ExternalLink /> See the Agents</Button>} />}
      />
      {chosen && <UpdateDialog update={chosen} onClose={() => setOpen(null)} onChanged={load} />}
    </>
  );
};
