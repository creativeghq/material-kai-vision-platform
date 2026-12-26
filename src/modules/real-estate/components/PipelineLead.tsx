import React from 'react';

import type { PipelineTotals } from '@/components/business/crm/PipelineBoard';
import { HubLead, type HubFigure } from '@/components/core/hub';
import { count, whole } from './askingTotals';

/** The property pipeline in one line of figures. Every amount is derived by `get_deal_forecast`. */
export const PipelineLead: React.FC<PipelineTotals> = ({ forecast, openCount, forecastFailed }) => {
  const [main, ...others] = [...forecast].sort((a, b) => b.open_value - a.open_value);
  const open: HubFigure = { label: 'Open Deals', value: openCount ?? '—', note: openCount === null ? 'Could not be loaded' : undefined };
  if (forecastFailed) {
    return <HubLead lead={{ label: 'Weighted Pipeline', value: '—', note: 'The forecast could not be loaded.' }} figures={[open]} />;
  }
  if (!main) return <HubLead lead={{ label: 'Open Deals', value: openCount === null ? '—' : String(openCount), note: 'No deal has a value yet.' }} />;
  return (
    <HubLead
      lead={{
        label: 'Weighted Pipeline',
        value: whole(main.weighted_value, main.currency),
        help: 'Each open deal counted at its own chance of closing, then added.',
        note: others.length > 0 ? `Plus ${others.map((f) => whole(f.weighted_value, f.currency)).join(' and ')}.` : undefined,
      }}
      figures={[
        open,
        { label: 'Open Value', value: whole(main.open_value, main.currency) },
        { label: 'Average Chance', value: `${main.avg_probability}%` },
        { label: 'Won', value: whole(main.won_value, main.currency), note: count(main.won_count, 'deal', 'deals') },
        { label: 'Lost', value: main.lost_count },
      ]}
    />
  );
};
