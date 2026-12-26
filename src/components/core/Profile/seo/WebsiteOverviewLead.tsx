import React from 'react';
import { ArrowRight, Bot, CircleAlert, Search } from 'lucide-react';

import { HubEmptyState } from '@/components/core/hub/HubEmptyState';
import { HubNotice } from '@/components/core/hub/HubNotice';
import { HubSection } from '@/components/core/hub/HubSection';
import { Button } from '@/components/core/ui/button';
import { InfoHint } from '@/components/core/ui/info-hint';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import type { AiVisibility, GaSummary, GscSummary, SeoGscSummary } from '@/services/userWebsitesService';
import { modelLabel } from './aiCitations';
import { compact, formatMetricValue, isPresent, metricDescriptor, statusPresentation, type SeoMetric } from './seoMetrics';

export interface LeadRead<T> { data: T | null; error: string | null; loading: boolean }

/** The figure as a sentence, or null when nothing trustworthy can be said. */
export function websiteHeadline(ga: GaSummary | null, gsc: SeoGscSummary | null): string | null {
  const sessions = ga?.metrics?.sessions as SeoMetric | undefined;
  const clicks = gsc?.metrics?.clicks as SeoMetric | undefined;
  const pick = isPresent(sessions)
    ? { m: sessions!, one: 'visit', many: 'visits', days: ga!.window_days }
    : isPresent(clicks) ? { m: clicks!, one: 'click from Google', many: 'clicks from Google', days: gsc!.window_days } : null;
  if (!pick || !pick.days) return null;
  const say = (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? pick.one : pick.many}`;
  const { value, previous } = pick.m;
  if (previous == null) return `${say(value as number)} in ${pick.days} days.`;
  const change = (value as number) - previous;
  if (change === 0) return `${say(value as number)}, the same as before.`;
  const perDay = Math.round(Math.abs(change) / pick.days);
  const n = perDay >= 1 ? perDay : Math.abs(change);
  const [amount, ...noun] = say(n).split(' ');
  return `${amount} ${change > 0 ? 'more' : 'fewer'} ${noun.join(' ')}${perDay >= 1 ? ' a day' : ''} than the ${pick.days} days before.`;
}

/** One of the two figures beside the headline: a value, or the reason there is none. */
export const LeadFigure: React.FC<{
  icon: React.ComponentType<{ className?: string }>;
  metricKey: 'sessions' | 'clicks';
  label: string;
  metric: SeoMetric | null | undefined;
  error: string | null;
  loading: boolean;
}> = ({ icon: Icon, metricKey, label, metric, error, loading }) => {
  const d = metricDescriptor(metricKey);
  const p = statusPresentation(error ? 'collector_failed' : metric?.status ?? 'not_collected');
  const present = !error && isPresent(metric);
  return (
    <div className="min-w-0">
      <div className={present || loading ? 'text-[2.125rem] font-medium leading-[1.1] tracking-tight tabular-nums' : 'text-xl font-medium leading-[1.9] tracking-tight text-muted-foreground'}>
        {loading ? '…' : present ? formatMetricValue(metric!.value as number, d.format) : p.placeholder || 'Unknown'}
      </div>
      <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <Icon className="h-4 w-4" /> {label}
        <InfoHint text={present || loading ? d.help : `${error ? `Could not load: ${error}` : metric?.note || p.explain} ${d.help}`} label={label} />
      </div>
    </div>
  );
};

const MAX_SQUARES = 40;

/** How often AI assistants named the site, drawn as squares. A failed assistant says so, never 0. */
export const AiNamedNotice: React.FC<{ ai: AiVisibility | null; error?: string; onOpen?: () => void; className?: string }> = ({ ai, error, onOpen, className }) => {
  const { answered = 0, mentioned = 0 } = ai?.totals ?? {};
  const squares = Math.min(answered, MAX_SQUARES);
  const filled = answered <= MAX_SQUARES
    ? mentioned
    : mentioned === 0 ? 0 : Math.max(1, Math.round((mentioned / answered) * squares));
  const presentation = statusPresentation(ai ? ai.status : error ? 'collector_failed' : 'not_collected');
  return (
    <HubNotice
      icon={Bot}
      label={`AI Assistants, Last ${ai?.window_days ?? 90} Days`}
      title={answered > 0
        ? `Named you in ${mentioned.toLocaleString('en-US')} of ${answered.toLocaleString('en-US')} answers`
        : presentation.placeholder || 'No answers yet'}
      className={className}
      action={onOpen && <Button variant="outline" size="sm" className="border-white/20 bg-transparent text-white hover:bg-white/10 hover:text-white" onClick={onOpen}><ArrowRight className="h-4 w-4" />Full report</Button>}
    >
      {answered > 0 ? (
        <>
          <div role="img" aria-label={`${mentioned} of ${answered} answers`} className="mt-1 grid max-w-[26rem] grid-cols-10 gap-[5px]">
            {Array.from({ length: squares }, (_, i) => (
              <span key={i} className={`aspect-square rounded-[2px] ${i < filled ? 'bg-[hsl(var(--on-photo-accent))]' : 'bg-[hsl(var(--on-photo-track))]'}`} />
            ))}
          </div>
          {answered > MAX_SQUARES && <p className="mt-2 text-white/80">Each square is about {Math.round(answered / MAX_SQUARES).toLocaleString('en-US')} answers.</p>}
          <div className="mt-4">
            {ai!.models.map((m) => (
              <div key={m.model} className="flex items-center justify-between gap-3 border-t border-white/20 py-2.5 text-base">
                <span className="flex min-w-0 items-center gap-2.5">
                  {m.answered > 0 ? <Bot className="h-[18px] w-[18px] shrink-0" /> : <CircleAlert className="h-[18px] w-[18px] shrink-0" />}
                  <span className="truncate">{modelLabel(m.model)}</span>
                </span>
                <span className="shrink-0 tabular-nums text-white/90">
                  {m.answered > 0 ? `${m.mentioned} of ${m.answered}` : m.failed > 0 ? 'No answer, check failed' : 'Not asked'}
                </span>
              </div>
            ))}
          </div>
        </>
      ) : (
        <p>{error ? `Could not load: ${error}` : ai?.note || presentation.explain}</p>
      )}
    </HubNotice>
  );
};

/** Top Search Console queries with the average place and clicks of the window. */
export const SearchesThatFindYou: React.FC<{ read: LeadRead<GscSummary>; onOpen?: () => void }> = ({ read, onOpen }) => {
  const rows = (read.data?.top_queries ?? []).slice(0, 8);
  const status = read.error ? 'collector_failed' : read.data?.status ?? (read.data ? 'ok' : 'not_collected');
  const p = statusPresentation(status);
  const open = onOpen && <Button variant="outline" size="sm" onClick={onOpen}><Search className="h-4 w-4" />All searches</Button>;
  return (
    <HubSection icon={Search} title="Searches That Find You" actions={rows.length > 0 && open}>
      {read.loading ? (
        <div className="h-56 animate-pulse rounded-[var(--radius-panel)] bg-card" />
      ) : rows.length === 0 ? (
        <div className="rounded-[var(--radius-panel)] border border-hairline bg-card">
          <HubEmptyState
            icon={Search}
            title={p.placeholder || 'No searches yet'}
            description={read.error ? `Could not load: ${read.error}` : read.data?.note || p.explain || 'Google has not reported a search for this period.'}
            action={onOpen && <Button variant="outline" onClick={onOpen}><Search className="h-4 w-4" />Open Search Console</Button>}
          />
        </div>
      ) : (
        <div className="overflow-hidden rounded-[var(--radius-panel)] border border-hairline bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Search</TableHead>
                <TableHead className="text-right">Avg. Place</TableHead>
                <TableHead className="hidden text-right sm:table-cell">Times Shown</TableHead>
                <TableHead className="text-right">Clicks</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.query}>
                  <TableCell className="max-w-[20rem] truncate" title={r.query}>{r.query}</TableCell>
                  <TableCell className="text-right font-medium tabular-nums">{r.position == null ? '—' : r.position.toFixed(1)}</TableCell>
                  <TableCell className="hidden text-right tabular-nums text-muted-foreground sm:table-cell">{r.impressions == null ? '—' : compact(r.impressions)}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.clicks == null ? '—' : compact(r.clicks)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </HubSection>
  );
};
