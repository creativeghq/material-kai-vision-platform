import React from 'react';
import { ArrowDown, ArrowUp, Minus, type LucideIcon } from 'lucide-react';

import { HubFigures, HubLead, type HubFigure } from '@/components/core/hub/HubFigures';
import { cn } from '@/lib/utils';
import { Sparkline } from './Sparkline';
import {
  deltaDirection, formatDelta, formatMetricValue, isPresent, statusPresentation,
  type SeoMetric, type SeoMetricDescriptor,
} from './seoMetrics';

type MetricFigure = Omit<HubFigure, 'value'> & { value: string };

export interface SeoFigureSource {
  descriptor: SeoMetricDescriptor;
  metric: SeoMetric | null | undefined;
  icon?: LucideIcon;
}

const Delta: React.FC<{ d: SeoMetricDescriptor; m: SeoMetric; caption?: string }> = ({ d, m, caption }) => {
  const direction = deltaDirection(m);
  const Icon = direction === 'up' ? ArrowUp : direction === 'down' ? ArrowDown : Minus;
  const good = d.upIsGood === (direction === 'up');
  return (
    <span className="inline-flex flex-wrap items-center gap-1 tabular-nums">
      <span className={cn('inline-flex items-center gap-1 font-medium', direction !== 'flat' && (good ? 'text-[hsl(var(--delta-good))]' : 'text-[hsl(var(--text-failed))]'))}>
        <Icon className="h-3 w-3" aria-hidden="true" />
        {direction !== 'flat' && <span className="sr-only">{direction === 'up' ? 'Up' : 'Down'}</span>}
        {formatDelta(m, d.format)}
      </span>
      {caption}
    </span>
  );
};

/** A metric as an open figure: its value, or the stated reason there is none. */
export function seoMetricFigure({ descriptor: d, metric, icon }: SeoFigureSource, deltaCaption?: string): MetricFigure {
  if (!isPresent(metric)) {
    const p = statusPresentation(!metric ? 'not_collected' : metric.status === 'ok' ? 'no_data' : metric.status);
    return {
      label: d.label, help: d.help, icon, value: p.placeholder || 'Unknown',
      note: metric?.note || p.explain, tone: p.tone === 'warning' ? 'attention' : 'muted',
    };
  }
  const m = metric!;
  const hasDelta = m.delta != null || m.delta_pct != null;
  return {
    label: d.label, help: d.help, icon,
    value: formatMetricValue(m.value as number, d.format),
    note: hasDelta ? <Delta d={d} m={m} caption={deltaCaption} /> : m.note ?? undefined,
    action: m.series?.length >= 2 ? (
      <Sparkline
        points={m.series.map((p) => p.v)}
        upIsGood={d.upIsGood}
        className="h-7 w-full max-w-[16rem]"
        ariaLabel={`${d.label} across ${m.series.length} captures`}
      />
    ) : undefined,
  };
}

export const SeoMetricFigures: React.FC<{ metrics: SeoFigureSource[]; deltaCaption?: string; 'aria-label'?: string }> = ({
  metrics, deltaCaption, 'aria-label': ariaLabel,
}) => <HubFigures aria-label={ariaLabel} figures={metrics.map((m) => seoMetricFigure(m, deltaCaption))} />;

/** The figure this view is about, then the rest. A lead count is written in full, not as 12.5k. */
export const SeoMetricLead: React.FC<{
  leadKey: string;
  metrics: SeoFigureSource[];
  deltaCaption?: string;
  extra?: HubFigure[];
}> = ({ leadKey, metrics, deltaCaption, extra = [] }) => {
  const source = metrics.find((m) => m.descriptor.key === leadKey) ?? metrics[0];
  if (!source) return null;
  const lead = seoMetricFigure(source, deltaCaption);
  if (isPresent(source.metric) && source.descriptor.format === 'count') {
    lead.value = Math.round(source.metric!.value as number).toLocaleString('en-US');
  }
  return (
    <HubLead
      lead={lead}
      figures={[...metrics.filter((m) => m !== source).map((m) => seoMetricFigure(m, deltaCaption)), ...extra]}
    />
  );
};
