import React, { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Loader2, TrendingUp } from 'lucide-react';

import { Badge } from '@/components/core/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { HubEmptyState, HubSegmented } from '@/components/core/hub';
import { formatDate } from '@/utils/datetime';
import { safeHref } from '@/utils/safeUrl';
import { INDEXING_STATES, pageFamiliesService, sourceStatusNote } from '@/services/seo/pageFamiliesService';
import {
  POSITION_BANDS,
  positionReportService,
  type PageIndexing,
  type PositionMover,
  type PositionReport,
  type TopTenEvent,
} from '@/services/seo/positionReportService';
import { compact } from './seoMetrics';

const DASH = '—';
const ALL = '__all__';
const pos = (v: number | null | undefined) => (v == null ? DASH : Number(v).toFixed(1));
const num = (v: number | null | undefined) => (v == null ? DASH : compact(Number(v)));

function pathOf(url: string): string {
  try { const u = new URL(url); return `${u.pathname}${u.search}` || '/'; } catch { return url; }
}

function PageLink({ url }: { url: string }) {
  return <a href={safeHref(url)} target="_blank" rel="noopener noreferrer" className="block max-w-[26rem] truncate text-sm text-primary hover:underline">{pathOf(url)}</a>;
}

function FamilyPicker({ families, value, onChange }: { families: { name: string; pages?: number }[]; value: string | null; onChange: (v: string | null) => void }) {
  return (
    <Select value={value ?? ALL} onValueChange={(v) => onChange(v === ALL ? null : v)}>
      <SelectTrigger className="w-56" aria-label="Page family"><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>All Families</SelectItem>
        {families.map((f) => <SelectItem key={f.name} value={f.name}>{f.pages == null ? f.name : `${f.name} (${compact(f.pages)})`}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

function MoverTable({ rows, empty }: { rows: PositionMover[]; empty: string }) {
  if (!rows.length) return <p className="px-6 pb-4 text-sm text-muted-foreground">{empty}</p>;
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Page</TableHead>
          <TableHead>Family</TableHead>
          <TableHead className="text-right">Position</TableHead>
          <TableHead className="text-right">Impressions</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.page}>
            <TableCell><PageLink url={r.page} /></TableCell>
            <TableCell className="text-xs">{r.family}</TableCell>
            <TableCell className="text-right tabular-nums">{pos(r.pos_first)} → {pos(r.pos_last)}</TableCell>
            <TableCell className="text-right tabular-nums">{num(r.impr_first)} → {num(r.impr_last)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function EventTable({ rows, kind, empty }: { rows: TopTenEvent[]; kind: 'left' | 'entered'; empty: string }) {
  if (!rows.length) return <p className="px-6 pb-4 text-sm text-muted-foreground">{empty}</p>;
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Page</TableHead>
          <TableHead>Family</TableHead>
          <TableHead className="text-right">Week Ending</TableHead>
          <TableHead className="text-right">Position</TableHead>
          <TableHead className="text-right">Impressions</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={`${r.page}:${r.week_end}`}>
            <TableCell><PageLink url={r.page} /></TableCell>
            <TableCell className="text-xs">{r.family}</TableCell>
            <TableCell className="text-right tabular-nums">{formatDate(r.week_end)}</TableCell>
            <TableCell className="text-right tabular-nums">
              {r.pos_from == null ? 'not shown' : pos(r.pos_from)} → {r.pos_to == null ? 'not shown' : pos(r.pos_to)}
            </TableCell>
            <TableCell className="text-right tabular-nums">{num(kind === 'left' ? r.impr_from : r.impr_to)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

const WEEKS = [{ value: '4', label: '4 weeks' }, { value: '8', label: '8 weeks' }, { value: '12', label: '12 weeks' }] as const;

/** Search performance → Positions: weekly position bands, cohorts and top-10 entries and exits, per page family. */
export const WebsitePositionPanel: React.FC<{ websiteId: string }> = ({ websiteId }) => {
  const [weeks, setWeeks] = useState<'4' | '8' | '12'>('4');
  const [family, setFamily] = useState<string | null>(null);
  const [report, setReport] = useState<PositionReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    positionReportService.report(websiteId, Number(weeks), family)
      .then((r) => { if (live) setReport(r); })
      .catch((e: Error) => { if (live) setError(e.message); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [websiteId, weeks, family]);

  if (error) return <p className="text-sm text-[hsl(var(--error))]">Could not build the position report: {error}</p>;
  if (!report) return <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Reading Search Console history…</div>;
  if (report.status !== 'ok') {
    return <HubEmptyState icon={TrendingUp} title="No position history yet" description={sourceStatusNote(report.status)} />;
  }

  const wk = report.weeks ?? [];
  const c = report.cohorts;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <FamilyPicker families={report.families ?? []} value={family} onChange={setFamily} />
        <div className="flex items-center gap-2">
          {loading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-hidden="true" />}
          <HubSegmented value={weeks} onChange={setWeeks} options={WEEKS} aria-label="Weeks" />
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Impressions by Position Band</CardTitle>
          <CardDescription>
            Weeks of 7 days ending {report.period ? formatDate(report.period.end) : ''}, from the daily Search Console snapshots. {report.band_rule}
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Band</TableHead>
                {wk.map((w) => <TableHead key={w.week_end} className="text-right">{formatDate(w.week_end)}</TableHead>)}
              </TableRow>
            </TableHeader>
            <TableBody>
              {POSITION_BANDS.map((b) => (
                <TableRow key={b}>
                  <TableCell className="font-medium">{b}</TableCell>
                  {wk.map((w) => <TableCell key={w.week_end} className="text-right tabular-nums">{num(w.bands[b])}</TableCell>)}
                </TableRow>
              ))}
              <TableRow>
                <TableCell className="font-medium">Average Position</TableCell>
                {wk.map((w) => <TableCell key={w.week_end} className="text-right tabular-nums">{pos(w.avg_position)}</TableCell>)}
              </TableRow>
              <TableRow>
                <TableCell className="font-medium">Pages Shown</TableCell>
                {wk.map((w) => <TableCell key={w.week_end} className="text-right tabular-nums">{num(w.pages_shown)}</TableCell>)}
              </TableRow>
              <TableRow>
                <TableCell className="font-medium">Clicks</TableCell>
                {wk.map((w) => <TableCell key={w.week_end} className="text-right tabular-nums">{num(w.clicks)}</TableCell>)}
              </TableRow>
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Who Moved</CardTitle>
          <CardDescription>
            {c
              ? `${formatDate(c.first_week_end)} against ${formatDate(c.last_week_end)}. A page counts as shown in a week only with ${report.min_impressions}+ impressions, so one stray impression is not read as a ranking.`
              : 'Needs at least two weeks of history for this selection.'}
          </CardDescription>
        </CardHeader>
        {c && (
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Group</TableHead>
                  <TableHead className="text-right">Pages</TableHead>
                  <TableHead className="text-right">Position</TableHead>
                  <TableHead className="text-right">Impressions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow>
                  <TableCell className="font-medium">Shown in both</TableCell>
                  <TableCell className="text-right tabular-nums">{num(c.both.pages)}</TableCell>
                  <TableCell className="text-right tabular-nums">{pos(c.both.pos_first)} → {pos(c.both.pos_last)}</TableCell>
                  <TableCell className="text-right tabular-nums">{num(c.both.impr_first)} → {num(c.both.impr_last)}</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell className="font-medium">Dropped out</TableCell>
                  <TableCell className="text-right tabular-nums">{num(c.dropped.pages)}</TableCell>
                  <TableCell className="text-right tabular-nums">was {pos(c.dropped.pos)}</TableCell>
                  <TableCell className="text-right tabular-nums">was {num(c.dropped.impr)}</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell className="font-medium">New</TableCell>
                  <TableCell className="text-right tabular-nums">{num(c.new.pages)}</TableCell>
                  <TableCell className="text-right tabular-nums">now {pos(c.new.pos)}</TableCell>
                  <TableCell className="text-right tabular-nums">now {num(c.new.impr)}</TableCell>
                </TableRow>
              </TableBody>
            </Table>
            <p className="flex flex-wrap gap-3 px-6 py-3 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1"><ArrowUp className="h-3 w-3 text-[hsl(var(--success))]" aria-hidden="true" />{c.both.up} up more than one position</span>
              <span className="inline-flex items-center gap-1"><ArrowDown className="h-3 w-3 text-[hsl(var(--error))]" aria-hidden="true" />{c.both.down} down</span>
              <span>{c.both.flat} within one</span>
            </p>
          </CardContent>
        )}
      </Card>

      {c && (
        <div className="grid gap-4 xl:grid-cols-2">
          <Card>
            <CardHeader><CardTitle className="text-base">Biggest Fallers</CardTitle><CardDescription>Pages in both weeks, largest drop in position.</CardDescription></CardHeader>
            <CardContent className="p-0"><MoverTable rows={report.fallers ?? []} empty="None." /></CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle className="text-base">Biggest Risers</CardTitle><CardDescription>Pages in both weeks, largest gain in position.</CardDescription></CardHeader>
            <CardContent className="p-0"><MoverTable rows={report.risers ?? []} empty="None." /></CardContent>
          </Card>
          <Card className="xl:col-span-2">
            <CardHeader><CardTitle className="text-base">Biggest New Entrants</CardTitle><CardDescription>Shown in the latest week, not in the first.</CardDescription></CardHeader>
            <CardContent className="p-0">
              {(report.entrants ?? []).length === 0 ? <p className="px-6 pb-4 text-sm text-muted-foreground">None.</p> : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Page</TableHead><TableHead>Family</TableHead>
                      <TableHead className="text-right">Position</TableHead><TableHead className="text-right">Impressions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(report.entrants ?? []).map((r) => (
                      <TableRow key={r.page}>
                        <TableCell><PageLink url={r.page} /></TableCell>
                        <TableCell className="text-xs">{r.family}</TableCell>
                        <TableCell className="text-right tabular-nums">{pos(r.pos_last)}</TableCell>
                        <TableCell className="text-right tabular-nums">{num(r.impr_last)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Fell Out of the Top 10</CardTitle>
            <CardDescription>Week-over-week, with the week the change was first seen. “Not shown” means Search Console listed nothing that week — unknown, not position 100.</CardDescription>
          </CardHeader>
          <CardContent className="p-0"><EventTable rows={report.left_top10 ?? []} kind="left" empty="No page left the top 10." /></CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Entered the Top 10</CardTitle>
            <CardDescription>Pages that reached position 10 or better, with the week it happened.</CardDescription>
          </CardHeader>
          <CardContent className="p-0"><EventTable rows={report.entered_top10 ?? []} kind="entered" empty="No page entered the top 10." /></CardContent>
        </Card>
      </div>
    </div>
  );
};

const STATE_LABEL: Record<string, string> = {
  ...Object.fromEntries(INDEXING_STATES.map((s) => [s.key, s.label])),
  unknown: 'No Verdict Yet',
};
const stateVariant = (s: string) => (s === 'indexed' ? 'success' : s === 'fetch_error' || s === 'blocked' ? 'error' : s === 'unknown' ? 'neutral' : 'warning');

/** Search performance → Indexing: Google's verdict per page, so an unindexed page is not read as a ranking problem. */
export const WebsitePageIndexingPanel: React.FC<{ websiteId: string }> = ({ websiteId }) => {
  const [families, setFamilies] = useState<{ name: string }[]>([]);
  useEffect(() => {
    let live = true;
    pageFamiliesService.list(websiteId).then((r) => { if (live) setFamilies([...r.map((f) => ({ name: f.name })), { name: 'Other' }]); }).catch(() => undefined);
    return () => { live = false; };
  }, [websiteId]);
  const [family, setFamily] = useState<string | null>(null);
  const [state, setState] = useState<string | null>(null);
  const [data, setData] = useState<PageIndexing | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setError(null);
    positionReportService.indexing(websiteId, family, state)
      .then((r) => { if (live) setData(r); })
      .catch((e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [websiteId, family, state]);

  if (error) return <p className="text-sm text-[hsl(var(--error))]">Could not read indexing: {error}</p>;
  if (!data) return <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Reading URL Inspection…</div>;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <FamilyPicker families={families} value={family} onChange={setFamily} />
        <Select value={state ?? ALL} onValueChange={(v) => setState(v === ALL ? null : v)}>
          <SelectTrigger className="w-56" aria-label="Indexing state"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All States</SelectItem>
            {Object.keys(STATE_LABEL).map((k) => <SelectItem key={k} value={k}>{STATE_LABEL[k]} ({compact(data.summary[k] ?? 0)})</SelectItem>)}
          </SelectContent>
        </Select>
        <span className="text-xs text-muted-foreground">
          {compact(data.inspected)} pages inspected · {compact(data.shown_not_inspected)} shown in Google but never inspected
        </span>
      </div>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Indexing by Page</CardTitle>
          <CardDescription>Google's own verdict from URL Inspection. Pages not indexed are listed first; impressions and position are the last 28 days.</CardDescription>
        </CardHeader>
        <CardContent className={data.pages.length ? 'p-0' : undefined}>
          {data.pages.length === 0 ? <p className="text-sm text-muted-foreground">No inspected pages match.</p> : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Page</TableHead><TableHead>Family</TableHead><TableHead>State</TableHead>
                  <TableHead className="text-right">Last Crawl</TableHead><TableHead className="text-right">Position</TableHead>
                  <TableHead className="text-right">Impressions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.pages.map((p) => (
                  <TableRow key={p.url}>
                    <TableCell><PageLink url={p.url} /></TableCell>
                    <TableCell className="text-xs">{p.family}</TableCell>
                    <TableCell><Badge variant={stateVariant(p.state)}>{STATE_LABEL[p.state] ?? p.state}</Badge></TableCell>
                    <TableCell className="text-right tabular-nums">{p.last_crawl_time ? formatDate(p.last_crawl_time) : DASH}</TableCell>
                    <TableCell className="text-right tabular-nums">{pos(p.position)}</TableCell>
                    <TableCell className="text-right tabular-nums">{num(p.impressions)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
};
