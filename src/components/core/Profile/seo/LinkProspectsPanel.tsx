import React, { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Link2, Loader2, Mail, PenLine, RotateCcw, Save, Search, X } from 'lucide-react';

import { HubEmptyState, HubSegmented } from '@/components/core/hub';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { FormField } from '@/components/core/ui/form-layout';
import { Input } from '@/components/core/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { Textarea } from '@/components/core/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { SOURCE_HOST_KIND_LABELS } from '@/services/seo/citableSources';
import { linkAndMapService, type LinkProspect, type ProspectRun } from '@/services/seo/linkAndMapService';
import { timeAgo } from '@/utils/datetime';
import { formatNumber } from '@/utils/decimal';
import { getErrorMessage } from '@/utils/errorText';
import { safeHref } from '@/utils/safeUrl';

type Filter = 'new' | 'contacted' | 'linked' | 'dismissed';
const FILTERS = [
  { value: 'new', label: 'To Contact' }, { value: 'contacted', label: 'Contacted' },
  { value: 'linked', label: 'Linked' }, { value: 'dismissed', label: 'Dismissed' },
] as const;
const SOURCE_LABEL: Record<keyof ProspectRun['sources'], string> = {
  competitor_links: 'Sites linking to competitors', search: 'Web search', ai_cited: 'Sites AI answers cite',
};

const bucket = (p: LinkProspect): Filter => (p.linked ? 'linked' : p.status);

const evidence = (p: LinkProspect) => [
  p.competitors.length ? `Links to ${p.competitors.join(', ')}` : null,
  p.ai_answers ? `Cited in ${p.ai_answers} AI ${p.ai_answers === 1 ? 'answer' : 'answers'}` : null,
  p.sources.includes('search') ? 'Found in Google' : null,
].filter(Boolean).join(' · ');

const MessageDialog: React.FC<{ websiteId: string; prospect: LinkProspect; onClose: () => void; onChanged: () => Promise<void> }> = ({ websiteId, prospect, onClose, onChanged }) => {
  const { toast } = useToast();
  const [p, setP] = useState(prospect);
  const [busy, setBusy] = useState<'write' | 'save' | 'done' | null>(null);
  const [email, setEmail] = useState(p.contact_email ?? '');
  const [subject, setSubject] = useState(p.draft_subject ?? '');
  const [text, setText] = useState(p.draft_body ?? '');

  const run = async (kind: 'write' | 'save' | 'done', work: () => Promise<void>, failed: string) => {
    setBusy(kind);
    try {
      await work();
      await onChanged();
    } catch (e) {
      toast({ title: failed, description: getErrorMessage(e), variant: 'destructive' });
    } finally {
      setBusy(null);
    }
  };
  const write = () => run('write', async () => {
    const d = await linkAndMapService.writeMessage(websiteId, p.id);
    setP({ ...p, ...d });
    setEmail(d.contact_email ?? '');
    setSubject(d.draft_subject ?? '');
    setText(d.draft_body ?? '');
  }, 'Message not written');
  const edits = { contact_email: email.trim() || null, draft_subject: subject, draft_body: text };
  const save = () => run('save', async () => {
    await linkAndMapService.updateProspect(p.id, edits);
    toast({ title: 'Message saved' });
  }, 'Message not saved');
  const contacted = () => run('done', async () => {
    await linkAndMapService.updateProspect(p.id, { ...edits, status: 'contacted' });
    onClose();
  }, 'Not marked as contacted');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${subject}\n\n${text}`);
      toast({ title: 'Message copied' });
    } catch {
      toast({ title: 'Could not copy', description: 'Select the text and copy it by hand.', variant: 'destructive' });
    }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{p.domain}</DialogTitle>
          <DialogDescription>{p.reason} {p.ask}</DialogDescription>
        </DialogHeader>
        {p.drafted_at ? (
          <div className="space-y-3">
            <FormField
              label="Email"
              htmlFor="prospect-email"
              hint={p.contact_email && p.contact_found_at ? <>Printed on <a className="text-primary underline" href={safeHref(p.contact_found_at)} target="_blank" rel="noopener noreferrer">this page</a>.</>
                : p.contact_found_at ? <>No address is printed on the site. Try its <a className="text-primary underline" href={safeHref(p.contact_found_at)} target="_blank" rel="noopener noreferrer">contact page</a>.</>
                : 'No address is printed on the pages we could read.'}
            >
              <Input id="prospect-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </FormField>
            <FormField label="Subject" htmlFor="prospect-subject"><Input id="prospect-subject" value={subject} onChange={(e) => setSubject(e.target.value)} /></FormField>
            <FormField label="Message" htmlFor="prospect-body"><Textarea id="prospect-body" rows={12} value={text} onChange={(e) => setText(e.target.value)} /></FormField>
            <p className="text-xs text-muted-foreground">Nothing is sent from here. Read it, change what you want, and send it from your own mailbox.</p>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            We read the site, look for an address printed on it and write a first message for you to edit. Charged at the real cost, usually a few credits.
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => void write()} disabled={!!busy}>
            {busy === 'write' ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <PenLine className="mr-1.5 h-4 w-4" />}{p.drafted_at ? 'Write Again' : 'Write the Message'}
          </Button>
          {p.drafted_at && (
            <>
              <Button variant="outline" onClick={() => void copy()}><Copy className="mr-1.5 h-4 w-4" />Copy</Button>
              <Button variant="outline" onClick={() => void save()} disabled={!!busy}>
                {busy === 'save' ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Save className="mr-1.5 h-4 w-4" />}Save
              </Button>
              {email.trim() && (
                <Button variant="outline" asChild>
                  <a href={safeHref(`mailto:${encodeURIComponent(email.trim())}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`)}><Mail className="mr-1.5 h-4 w-4" />Open in Email</a>
                </Button>
              )}
              {p.status !== 'contacted' && (
                <Button onClick={() => void contacted()} disabled={!!busy}>
                  {busy === 'done' ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Check className="mr-1.5 h-4 w-4" />}Mark as Contacted
                </Button>
              )}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

/** Authority → Link Prospects: who could link to this site, why, and the message to send them. */
export const LinkProspectsPanel: React.FC<{ websiteId: string }> = ({ websiteId }) => {
  const { toast } = useToast();
  const [list, setList] = useState<LinkProspect[] | null>(null);
  const [lastRun, setLastRun] = useState<ProspectRun | null>(null);
  const [estimate, setEstimate] = useState<{ competitors: string[]; max_credits: number | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState<Filter>('new');
  const [open, setOpen] = useState<LinkProspect | null>(null);

  const load = useCallback(async () => {
    try {
      const [p, r] = await Promise.all([linkAndMapService.prospects(websiteId), linkAndMapService.lastProspectRun(websiteId)]);
      setList(p);
      setLastRun(r);
      setError(null);
    } catch (e) {
      setError(getErrorMessage(e));
    }
  }, [websiteId]);
  useEffect(() => {
    void load();
    linkAndMapService.estimateProspects(websiteId).then(setEstimate, () => setEstimate(null));
  }, [load, websiteId]);

  const find = async () => {
    setBusy(true);
    try {
      const r = await linkAndMapService.findProspects(websiteId);
      toast({ title: `${r.kept} ${r.kept === 1 ? 'site is' : 'sites are'} worth asking`, description: `${r.considered} sites looked at.` });
      setFilter('new');
    } catch (e) {
      toast({ title: 'Prospects not found', description: getErrorMessage(e), variant: 'destructive' });
    } finally {
      await load();
      setBusy(false);
    }
  };
  const setStatus = async (p: LinkProspect, status: LinkProspect['status']) => {
    try {
      await linkAndMapService.updateProspect(p.id, { status });
      await load();
    } catch (e) {
      toast({ title: 'Not changed', description: getErrorMessage(e), variant: 'destructive' });
    }
  };

  const shown = (list ?? []).filter((p) => bucket(p) === filter);
  const button = (
    <Button size="sm" onClick={() => void find()} disabled={busy}>
      {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Search className="mr-1.5 h-4 w-4" />}{list?.length ? 'Look Again' : 'Find Prospects'}
    </Button>
  );
  const failures = lastRun ? (Object.keys(SOURCE_LABEL) as (keyof ProspectRun['sources'])[]).filter((k) => lastRun.sources[k]?.note) : [];

  return (
    <Card className="dashboard-card">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <CardTitle>Link Prospects</CardTitle>
            <CardDescription>
              Sites that link to your competitors, that AI answers cite, or that list businesses like yours, and do not link to you yet.
              Each one says why it might, and we draft the message. You send it.
            </CardDescription>
            <p className="mt-1 text-xs text-muted-foreground">
              {estimate && `${estimate.competitors.length ? `Looks at who links to ${estimate.competitors.length} tracked ${estimate.competitors.length === 1 ? 'competitor' : 'competitors'}` : 'No competitors are tracked, so only search and AI answers are used'}${estimate.max_credits != null ? `. Up to ${formatNumber(estimate.max_credits)} credits, charged at the real cost` : ''}.`}
              {lastRun && ` Last looked ${timeAgo(lastRun.created_at)}.`}
            </p>
          </div>
          {list && list.length > 0 && button}
        </div>
        {lastRun?.error && <p className="text-xs text-destructive">The last search failed: {lastRun.error}</p>}
        {failures.map((k) => <p key={k} className="text-xs text-muted-foreground">{SOURCE_LABEL[k]}: {lastRun!.sources[k].note}</p>)}
      </CardHeader>
      <CardContent className={list?.length ? 'space-y-3 p-0' : undefined}>
        {error ? <p className="p-4 text-sm text-destructive">Could not load the prospects: {error}</p>
          : list == null ? <Loader2 className="m-4 h-4 w-4 animate-spin text-muted-foreground" />
          : list.length === 0 ? <HubEmptyState icon={Link2} title="No prospects yet" description="Look for sites that could link to you." action={button} />
          : (
            <>
              <div className="px-4">
                <HubSegmented
                  aria-label="Which prospects"
                  options={FILTERS.map((f) => ({ value: f.value, label: `${f.label} (${list.filter((p) => bucket(p) === f.value).length})` }))}
                  value={filter}
                  onChange={setFilter}
                />
              </div>
              {shown.length === 0 ? <p className="p-4 text-sm text-muted-foreground">None here.</p> : (
                <div className="table-scroll">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Site</TableHead>
                        <TableHead>Kind</TableHead>
                        <TableHead className="text-right">Site Rank</TableHead>
                        <TableHead><span className="sr-only">Actions</span></TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {shown.map((p) => (
                        <TableRow key={p.id}>
                          <TableCell className="min-w-[18rem] max-w-[36rem] whitespace-normal">
                            <a href={safeHref(p.page_url)} target="_blank" rel="noopener noreferrer" className="font-medium text-primary hover:underline">{p.domain}</a>
                            <div className="text-sm">{p.reason} {p.ask}</div>
                            <div className="text-xs text-muted-foreground">{evidence(p)}</div>
                          </TableCell>
                          <TableCell><Badge variant="neutral">{p.kind ? SOURCE_HOST_KIND_LABELS[p.kind] : 'Not Labelled'}</Badge></TableCell>
                          <TableCell className="text-right tabular-nums" title="DataForSEO's strength score for the site, 0 to 1,000">{p.domain_rank ?? '—'}</TableCell>
                          <TableCell>
                            <div className="flex justify-end gap-1">
                              {bucket(p) === 'dismissed'
                                ? <Button size="sm" variant="ghost" onClick={() => void setStatus(p, 'new')}><RotateCcw className="mr-1.5 h-4 w-4" />Put Back</Button>
                                : (
                                  <>
                                    {!p.linked && <Button size="sm" variant="outline" onClick={() => setOpen(p)}><PenLine className="mr-1.5 h-4 w-4" />{p.drafted_at ? 'Open Message' : 'Write Message'}</Button>}
                                    {p.status === 'new' && !p.linked && <Button size="icon" variant="ghost" aria-label={`Dismiss ${p.domain}`} onClick={() => void setStatus(p, 'dismissed')}><X className="h-4 w-4" /></Button>}
                                  </>
                                )}
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </>
          )}
      </CardContent>
      {open && <MessageDialog websiteId={websiteId} prospect={open} onClose={() => setOpen(null)} onChanged={load} />}
    </Card>
  );
};
