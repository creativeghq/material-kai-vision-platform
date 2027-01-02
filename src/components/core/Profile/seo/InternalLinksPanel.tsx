import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link2Off, Loader2, Play, Square } from 'lucide-react';

import { HubEmptyState, HubLead, HubSegmented } from '@/components/core/hub';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { useToast } from '@/hooks/use-toast';
import { linkAndMapService, type LinkCheck, type LinkIssue } from '@/services/seo/linkAndMapService';
import { pageFamiliesService } from '@/services/seo/pageFamiliesService';
import { timeAgo } from '@/utils/datetime';
import { formatNumber } from '@/utils/decimal';
import { getErrorMessage } from '@/utils/errorText';
import { safeHref } from '@/utils/safeUrl';

const ISSUES: { value: LinkIssue; label: string }[] = [
  { value: 'no_link', label: 'No Link Found' }, { value: 'deep', label: 'Too Deep' }, { value: 'unreached', label: 'Cut Off' },
];

const pathOf = (url: string) => { try { return decodeURI(new URL(url).pathname); } catch { return url; } };

/** Site Health → Internal Links: pages nothing links to, and pages too many clicks from the homepage. */
export const InternalLinksPanel: React.FC<{ websiteId: string }> = ({ websiteId }) => {
  const { toast } = useToast();
  const [check, setCheck] = useState<LinkCheck | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState<{ read: number; total: number } | null>(null);
  const stop = useRef(false);
  const [issue, setIssue] = useState<LinkIssue>('no_link');

  const load = useCallback(async () => {
    try {
      setCheck(await linkAndMapService.linkCheck(websiteId));
      setError(null);
    } catch (e) {
      setError(getErrorMessage(e));
    }
  }, [websiteId]);
  useEffect(() => { void load(); }, [load]);

  const run = async () => {
    setBusy(true);
    stop.current = false;
    const since = new Date().toISOString();
    try {
      for (;;) {
        const r = await linkAndMapService.runLinkCheck(websiteId);
        if (!r.needs_read) break;
        let left = r.pages_total - r.pages_read;
        setReading({ read: r.pages_read, total: r.pages_total });
        while (left > 0) {
          const batch = await pageFamiliesService.runPageCheck(websiteId, since);
          if (stop.current) return;
          if (!batch.checked) throw new Error(`${formatNumber(left)} pages could not be read, so their links are unknown.`);
          left -= batch.checked;
          setReading({ read: Math.min(r.pages_total - left, r.pages_total), total: r.pages_total });
        }
      }
      await load();
    } catch (e) {
      toast({ title: 'Links not checked', description: getErrorMessage(e), variant: 'destructive' });
    } finally {
      setBusy(false);
      setReading(null);
    }
  };
  const button = reading ? (
    <Button size="sm" variant="outline" onClick={() => { stop.current = true; }}><Square className="mr-1.5 h-4 w-4" />Stop</Button>
  ) : (
    <Button size="sm" onClick={() => void run()} disabled={busy}>
      {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Play className="mr-1.5 h-4 w-4" />}Check Links
    </Button>
  );
  const shown = check?.pages.filter((p) => p.issue === issue) ?? [];
  const total = check?.[issue] ?? 0;

  return (
    <Card className="dashboard-card">
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <CardTitle>Internal Links</CardTitle>
          <CardDescription>
            Pages of your site that no other page links to, or that sit more than three clicks from the homepage. Google finds them late and ranks them low.
            Link to them from a page people already visit. No credits.
            {' '}Every page is read first, straight from the site, so a large site takes a few minutes.
            {check && ` Last check ${timeAgo(check.checked_at)}.`}
          </CardDescription>
        </div>
        {check && button}
      </CardHeader>
      <CardContent className="space-y-3">
        {reading && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
            <Loader2 className="h-4 w-4 animate-spin" />
            {formatNumber(reading.read)} of {formatNumber(reading.total)} pages read. Keep this page open; if you stop, the next check continues from here.
          </p>
        )}
        {error ? <p className="text-sm text-destructive">Could not load the last check: {error}</p>
          : check === undefined ? <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
          : check === null ? <HubEmptyState icon={Link2Off} title="Not checked yet" description="Count the links between your pages." action={button} />
          : (
            <>
              <HubLead
                lead={{ label: 'No Link Found', value: formatNumber(check.no_link), help: 'Pages that no other page, and no homepage menu, links to.' }}
                figures={[
                  { label: 'Too Deep', value: formatNumber(check.deep), help: 'Pages more than three clicks from the homepage.' },
                  { label: 'Cut Off', value: formatNumber(check.unreached), help: 'Pages that have a link, but only from pages the homepage never leads to.' },
                  { label: 'Pages Read', value: `${formatNumber(check.pages_read)} of ${formatNumber(check.pages_total)}`, help: 'Pages whose links were read in the last 30 days. Nothing is judged until nearly all are.' },
                ]}
              />
              <HubSegmented aria-label="Which pages" options={ISSUES} value={issue} onChange={setIssue} />
              {shown.length === 0 ? <p className="text-sm text-muted-foreground">None here.</p> : (
                <div className="table-scroll">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Page</TableHead>
                        <TableHead className="text-right">Clicks Away</TableHead>
                        <TableHead className="text-right">Pages Linking</TableHead>
                        <TableHead className="text-right">Google Impressions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {shown.map((p) => (
                        <TableRow key={p.url}>
                          <TableCell className="max-w-[32rem]">
                            <div className="truncate font-medium">{p.title ?? pathOf(p.url)}</div>
                            <a href={safeHref(p.url)} target="_blank" rel="noopener noreferrer" className="block truncate text-xs text-primary hover:underline">{pathOf(p.url)}</a>
                          </TableCell>
                          <TableCell className="text-right tabular-nums">{p.clicks ?? '—'}</TableCell>
                          <TableCell className="text-right tabular-nums">{formatNumber(p.links_in)}</TableCell>
                          <TableCell className="text-right tabular-nums">{formatNumber(p.impressions)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
              {total > shown.length && <p className="text-xs text-muted-foreground">The {formatNumber(shown.length)} most seen in Google, of {formatNumber(total)}.</p>}
            </>
          )}
      </CardContent>
    </Card>
  );
};
