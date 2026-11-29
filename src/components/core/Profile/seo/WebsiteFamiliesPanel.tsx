import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, ArrowDown, ArrowUp, Layers, Loader2 } from 'lucide-react';

import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { HubEmptyState, HubSegmented } from '@/components/core/hub';
import { formatDate } from '@/utils/datetime';
import { safeHref } from '@/utils/safeUrl';
import {
  INDEXING_STATES,
  pageFamiliesService,
  sourceStatusNote,
  type FamilyReport,
  type FamilyRow,
} from '@/services/seo/pageFamiliesService';
import { compact } from './seoMetrics';

const DASH = '—';
const n = (v: number | null | undefined) => (v == null ? DASH : compact(Number(v)));
const pct = (v: number | null | undefined, digits = 1) => (v == null ? DASH : `${(Number(v) * 100).toFixed(digits)}%`);

function pathOf(url: string): string {
  try { const u = new URL(url); return `${u.pathname}${u.search}` || '/'; } catch { return url; }
}

function Delta({ now, prev }: { now: number; prev: number }) {
  if (!prev && !now) return null;
  if (!prev) return <span className="ml-1 text-[11px] text-muted-foreground">new</span>;
  const d = (now - prev) / prev;
  if (Math.abs(d) < 0.005) return null;
  const Icon = d > 0 ? ArrowUp : ArrowDown;
  return (
    <span className={`ml-1 inline-flex items-center text-[11px] ${d > 0 ? 'text-[hsl(var(--success))]' : 'text-[hsl(var(--error))]'}`}>
      <Icon className="h-3 w-3" aria-hidden="true" />{Math.round(Math.abs(d) * 100)}%
    </span>
  );
}

function SourceStrip({ report }: { report: FamilyReport }) {
  const rows: { label: string; status: string; extra?: string }[] = [
    { label: 'Search Console', status: report.sources.search.status },
    { label: 'Google Images', status: report.sources.images.status },
    { label: 'Indexing', status: report.sources.indexing.status, extra: `${compact(report.sources.indexing.inspected)} pages inspected` },
    { label: 'Leads (GA4 Key Events)', status: report.sources.leads.status, extra: report.sources.leads.period ? `${formatDate(report.sources.leads.period.start)} – ${formatDate(report.sources.leads.period.end)}` : undefined },
  ];
  return (
    <div className="flex flex-wrap gap-2">
      {rows.map((r) => (
        <Badge key={r.label} variant={r.status === 'ok' ? 'success' : r.status === 'collector_failed' ? 'error' : 'warning'} title={r.status === 'ok' ? r.extra : sourceStatusNote(r.status)}>
          {r.label}: {r.status === 'ok' ? (r.extra ?? 'OK') : sourceStatusNote(r.status)}
        </Badge>
      ))}
    </div>
  );
}

/** The families report as stored in a report run or read live — one renderer for both. */
export function FamilyReportView({ report, onOpenRules }: { report: FamilyReport; onOpenRules?: () => void }) {
  const searchOk = report.sources.search.status === 'ok';
  const imagesOk = report.sources.images.status === 'ok';
  const leadsOk = report.sources.leads.status === 'ok' || report.sources.leads.status === 'no_data';
  const fams = report.families;
  const withLeads = fams.filter((f) => f.leads > 0);
  const inspected = fams.filter((f) => f.inspected > 0);

  if (!report.has_families) {
    return (
      <HubEmptyState
        icon={Layers}
        title="No page families yet"
        description="Group this site's pages (product types, articles, locations) to see search, indexing and leads per group."
        action={onOpenRules ? <Button size="sm" onClick={onOpenRules}>Set up families</Button> : undefined}
      />
    );
  }

  return (
    <div className="space-y-4">
      <SourceStrip report={report} />
      {report.sources.leads.status === 'collector_failed' && report.sources.leads.note && (
        <p className="flex items-start gap-1.5 text-xs text-amber-800 dark:text-amber-300">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" /> {report.sources.leads.note}
        </p>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">By Family</CardTitle>
          <CardDescription>
            Google web search {formatDate(report.period.start)} – {formatDate(report.period.end)} ({report.period.days} days), change vs the {report.period.days} days before.
            Pages are the site's live pages; Search Console is per page with no query split, so nothing is anonymised away.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Family</TableHead>
                <TableHead className="text-right">Pages</TableHead>
                <TableHead className="text-right">Shown in Google</TableHead>
                <TableHead className="text-right">Clicked</TableHead>
                <TableHead className="text-right">Clicks</TableHead>
                <TableHead className="text-right">Impressions</TableHead>
                <TableHead className="text-right">Avg Position</TableHead>
                <TableHead className="text-right">Top-10 Click Rate</TableHead>
                <TableHead className="text-right">Title Candidates</TableHead>
                <TableHead className="text-right">Image Impressions</TableHead>
                <TableHead className="text-right">Leads</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {fams.map((f: FamilyRow) => (
                <TableRow key={f.name}>
                  <TableCell className="font-medium">{f.name}</TableCell>
                  <TableCell className="text-right tabular-nums">{n(f.pages)}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {searchOk ? <>{n(f.pages_shown)}{f.pages > 0 && <span className="ml-1 text-[11px] text-muted-foreground">{Math.round((Math.min(f.pages_shown, f.pages) / f.pages) * 100)}%</span>}</> : DASH}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{searchOk ? n(f.pages_clicked) : DASH}</TableCell>
                  <TableCell className="text-right tabular-nums">{searchOk ? <>{n(f.clicks)}<Delta now={f.clicks} prev={f.clicks_prev} /></> : DASH}</TableCell>
                  <TableCell className="text-right tabular-nums">{searchOk ? <>{n(f.impressions)}<Delta now={f.impressions} prev={f.impressions_prev} /></> : DASH}</TableCell>
                  <TableCell className="text-right tabular-nums">{searchOk && f.position != null ? f.position.toFixed(1) : DASH}</TableCell>
                  <TableCell className="text-right tabular-nums">{searchOk && f.top10_pages > 0 ? pct(f.top10_ctr) : DASH}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {searchOk ? (f.title_candidates ? <>{f.title_candidates}<span className="ml-1 text-[11px] text-muted-foreground">{compact(f.title_candidate_impressions)} impr.</span></> : '0') : DASH}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{imagesOk ? n(f.image_impressions) : DASH}</TableCell>
                  <TableCell className="text-right tabular-nums">{leadsOk ? n(f.leads) : DASH}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {leadsOk && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Leads by Landing Family and Source</CardTitle>
            <CardDescription>GA4 key events, counted for the family the session LANDED on — a tile visitor who writes from the contact page counts for tiles.</CardDescription>
          </CardHeader>
          <CardContent className={withLeads.length ? 'p-0' : undefined}>
            {withLeads.length === 0 ? (
              <p className="text-sm text-muted-foreground">No key events in the period. If calls, WhatsApp taps or form sends are tracked, mark them as key events in Google Analytics → Admin → Key events.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Family</TableHead>
                    <TableHead className="text-right">Leads</TableHead>
                    <TableHead>By Source</TableHead>
                    <TableHead>By Event</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {withLeads.map((f) => (
                    <TableRow key={f.name}>
                      <TableCell className="font-medium">{f.name}</TableCell>
                      <TableCell className="text-right tabular-nums">{compact(f.leads)}</TableCell>
                      <TableCell className="text-xs">{Object.entries(f.leads_by_source).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${compact(v)}`).join(' · ')}</TableCell>
                      <TableCell className="text-xs">{Object.entries(f.leads_by_event).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${compact(v)}`).join(' · ')}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      )}

      {inspected.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Indexing by Family</CardTitle>
            <CardDescription>Google's own verdict from URL Inspection, latest per live page. Inspection walks the site a few thousand URLs a day, so "Inspected" is the sample size.</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Family</TableHead>
                  <TableHead className="text-right">Inspected</TableHead>
                  {INDEXING_STATES.map((s) => <TableHead key={s.key} className="text-right">{s.label}</TableHead>)}
                </TableRow>
              </TableHeader>
              <TableBody>
                {inspected.map((f) => (
                  <TableRow key={f.name}>
                    <TableCell className="font-medium">{f.name}</TableCell>
                    <TableCell className="text-right tabular-nums">{compact(f.inspected)}<span className="ml-1 text-[11px] text-muted-foreground">of {compact(f.pages)}</span></TableCell>
                    {INDEXING_STATES.map((s) => (
                      <TableCell key={s.key} className="text-right tabular-nums">{f.indexing[s.key] ? compact(f.indexing[s.key]) : DASH}</TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {searchOk && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Title Candidates</CardTitle>
            <CardDescription>
              Pages ranking in the top 10 with {report.thresholds.title_min_impressions}+ impressions and a click rate under {pct(report.thresholds.title_max_ctr, 0)}: Google shows them and people do not click, so the title and description are the lever.
            </CardDescription>
          </CardHeader>
          <CardContent className={report.title_candidates.length ? 'p-0' : undefined}>
            {report.title_candidates.length === 0 ? (
              <p className="text-sm text-muted-foreground">None in this period.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Page</TableHead>
                    <TableHead>Family</TableHead>
                    <TableHead className="text-right">Impressions</TableHead>
                    <TableHead className="text-right">Clicks</TableHead>
                    <TableHead className="text-right">Click Rate</TableHead>
                    <TableHead className="text-right">Position</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {report.title_candidates.map((c) => (
                    <TableRow key={c.page}>
                      <TableCell className="max-w-[28rem]">
                        <a href={safeHref(c.page)} target="_blank" rel="noopener noreferrer" className="block truncate text-sm text-primary hover:underline">{pathOf(c.page)}</a>
                        {c.title && <span className="block truncate text-[11px] text-muted-foreground">{c.title}</span>}
                      </TableCell>
                      <TableCell className="text-xs">{c.family}</TableCell>
                      <TableCell className="text-right tabular-nums">{compact(c.impressions)}</TableCell>
                      <TableCell className="text-right tabular-nums">{compact(c.clicks)}</TableCell>
                      <TableCell className="text-right tabular-nums">{pct(c.ctr)}</TableCell>
                      <TableCell className="text-right tabular-nums">{c.position.toFixed(1)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

const WINDOWS = [{ value: '28', label: '28 days' }, { value: '90', label: '90 days' }] as const;
type WindowDays = typeof WINDOWS[number]['value'];

/** Websites → Page Families → Report. */
export const WebsiteFamiliesPanel: React.FC<{ websiteId: string; onOpenRules: () => void }> = ({ websiteId, onOpenRules }) => {
  const [days, setDays] = useState<WindowDays>('28');
  const [report, setReport] = useState<FamilyReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try { setReport(await pageFamiliesService.report(websiteId, Number(days))); } catch (e: any) { setError(e.message); } finally { setLoading(false); }
  }, [websiteId, days]);

  useEffect(() => { void load(); }, [load]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <HubSegmented value={days} onChange={setDays} options={WINDOWS} aria-label="Period" />
        <Button size="sm" variant="outline" onClick={onOpenRules}>Edit families</Button>
      </div>
      {loading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Building the report…</div>
      ) : error ? (
        <p className="text-sm text-[hsl(var(--error))]">Could not build the report: {error}</p>
      ) : report ? (
        <FamilyReportView report={report} onOpenRules={onOpenRules} />
      ) : null}
    </div>
  );
};

export default WebsiteFamiliesPanel;
