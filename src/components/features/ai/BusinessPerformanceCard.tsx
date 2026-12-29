import React, { Suspense } from 'react';

import { HubStatTile } from '@/components/core/hub/HubStatTile';
import { deltaDirection, formatDelta, statusPresentation, type SeoMetric } from '@/components/core/Profile/seo/seoMetrics';
import { formatDate } from '@/utils/datetime';
import { formatMoney } from '@/utils/decimal';

const TrendChart = React.lazy(() => import('./TrendChart'));

export interface BusinessPerformance {
  window?: { days: number; from: string; to: string };
  website?: string | null;
  metrics?: Array<{ key: string; label: string; source: string; kind: 'count' | 'money'; currency?: string; metric: SeoMetric }>;
  contact_actions?: Array<{ name: string; count: number; people?: number | null }>;
  google_clicks_by_section?: Array<{ section: string; clicks: number }>;
  visit_sources?: Array<{ channel: string; sessions: number }>;
}

const readable = (s: string) => s.replace(/[-_]/g, ' ').replace(/^./, (c) => c.toUpperCase());

/** Shares of one measure, so every bar is the same colour. */
function Bars({ title, rows }: { title: string; rows: Array<{ label: string; value: number }> }) {
  const shown = rows.filter((r) => r.value > 0).slice(0, 5);
  if (shown.length === 0) return null;
  const max = Math.max(...shown.map((r) => r.value));
  return (
    <section aria-label={title} className="min-w-0">
      <h4 className="mb-2 text-sm font-medium text-foreground">{title}</h4>
      <dl className="space-y-2">
        {shown.map((r) => (
          <div key={r.label}>
            <div className="flex justify-between gap-3 text-sm">
              <dt className="truncate text-muted-foreground">{r.label}</dt>
              <dd className="tabular-nums text-foreground">{r.value.toLocaleString('en-US')}</dd>
            </div>
            <div aria-hidden="true" className="mt-1 h-1.5 rounded-[3px] bg-[hsl(var(--track))]">
              <div className="h-full rounded-[3px] bg-[hsl(var(--chart-1))]" style={{ width: `${(r.value / max) * 100}%` }} />
            </div>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** How the business is doing: each measure with its change and its days, drawn in the reply itself. */
export const BusinessPerformanceCard: React.FC<{ data: BusinessPerformance }> = ({ data }) => {
  const w = data.window;
  return (
    <div className="w-full space-y-6">
      {w && (
        <p className="text-sm text-muted-foreground">
          {formatDate(w.from)} to {formatDate(w.to)}, against the {w.days} days before{data.website ? ` · ${data.website}` : ''}
        </p>
      )}
      <div className="grid grid-cols-2 gap-x-5 gap-y-6 sm:grid-cols-3">
        {(data.metrics ?? []).map(({ key, label, source, kind, currency, metric }) => {
          const format = (v: number) => (kind === 'money'
            ? formatMoney(v, currency, { decimals: 0, maxDecimals: 0 })
            : v.toLocaleString('en-US'));
          const present = metric.status === 'ok' && metric.value != null;
          const series = present ? metric.series ?? [] : [];
          const status = statusPresentation(metric.status);
          return (
            <div key={key} className="flex min-w-0 flex-col justify-between gap-2">
              <HubStatTile
                label={label}
                help={`Source: ${source}.`}
                value={present ? format(metric.value as number) : status.placeholder}
                delta={present && metric.delta != null
                  ? { value: formatDelta(metric, 'count'), direction: deltaDirection(metric) }
                  : undefined}
                note={metric.note ?? (present ? undefined : status.explain)}
              />
              {series.length >= 3 && (
                <Suspense fallback={<div className="h-[88px]" />}><TrendChart label={label} points={series} format={format} /></Suspense>
              )}
            </div>
          );
        })}
      </div>
      <div className="grid gap-6 sm:grid-cols-3">
        <Bars title="How People Contacted You" rows={(data.contact_actions ?? []).map((a) => ({ label: readable(a.name), value: a.count }))} />
        <Bars title="Where Google Clicks Land" rows={(data.google_clicks_by_section ?? []).map((s) => ({ label: readable(s.section), value: s.clicks }))} />
        <Bars title="Where Visits Come From" rows={(data.visit_sources ?? []).map((s) => ({ label: s.channel, value: s.sessions }))} />
      </div>
    </div>
  );
};
