import React from 'react';

import { HubLead } from '@/components/core/hub/HubFigures';
import { NoneYet } from '@/components/core/hub/NoneYet';
import { formatMoney } from '@/utils/decimal';
import { EMPTY_BUCKET, type QuotePipelineSummary } from '../utils/quoteEconomics';

const MIN_DECIDED = 5;

const Note: React.FC<{ children: React.ReactNode; tone?: 'muted' | 'warning' }> = ({ children, tone = 'muted' }) => (
  <span className={tone === 'warning' ? 'text-sm text-primary' : 'text-sm text-muted-foreground'}>{children}</span>
);

/** Money the quotes represent: open pipeline, expected wins, profit and win rate — all derived by `get_quote_pipeline_summary`. */
export const QuotePipelineSummaryPanel: React.FC<{ summary: QuotePipelineSummary | null | undefined }> = ({ summary }) => {
  if (summary === null) {
    return <Note tone="warning">Could not load quote money figures — refresh to retry.</Note>;
  }
  if (!summary || summary.status !== 'ok') return null;

  const cur = summary.currency || 'EUR';
  const open = summary.buckets?.open ?? EMPTY_BUCKET;
  const won = summary.buckets?.won ?? EMPTY_BUCKET;
  const draft = summary.buckets?.draft ?? EMPTY_BUCKET;
  const months = Math.round((summary.window_days ?? 365) / 30.4);
  const windowLabel = months >= 12 && months % 12 === 0 ? `last ${months / 12 === 1 ? '12 months' : `${months / 12} years`}` : `last ${months} months`;
  const enoughHistory = summary.win_rate_status === 'ok';
  const scopeNote = summary.scope === 'own' ? 'Your quotes only.' : 'All quotes in this workspace.';

  const marginNote = (b: typeof open) => {
    if (b.count === 0) return null;
    if (b.profit == null) return <Note tone="warning"><NoneYet>No buy prices yet — profit unknown</NoneYet></Note>;
    return (
      <Note tone={b.uncosted_value > 0 ? 'warning' : 'muted'}>
        {b.margin_pct != null ? `${b.margin_pct}% margin` : 'Margin unknown'}
        {b.uncosted_value > 0 ? ` · ${formatMoney(b.uncosted_value, cur)} has no buy price` : ''}
      </Note>
    );
  };

  return (
    <div className="space-y-2">
      <HubLead
        lead={{
          label: 'Open Pipeline',
          value: formatMoney(open.value, cur, { decimals: 0, maxDecimals: 0 }),
          note: `${open.count} open quote${open.count === 1 ? '' : 's'}${draft.count > 0 ? `, and ${formatMoney(draft.value, cur)} more in ${draft.count} draft${draft.count === 1 ? '' : 's'}` : ''}`,
          help: `Net value (after discount, before VAT) of quotes sent or submitted and not yet expired. ${scopeNote}`,
        }}
        figures={[
          {
            label: 'Expected To Win',
            value: enoughHistory ? formatMoney(summary.expected_value, cur) : 'No verdict',
            tone: enoughHistory ? undefined : 'muted',
            note: enoughHistory ? `At ${summary.win_rate_value_pct}% win rate` : `Needs ${MIN_DECIDED} decided quotes, ${summary.decided_count ?? 0} so far`,
            help: `Open pipeline × your win rate by value over the ${windowLabel}. Needs at least ${MIN_DECIDED} accepted or lost quotes.`,
          },
          {
            label: 'Profit On Open Quotes',
            value: formatMoney(open.profit, cur),
            note: marginNote(open),
            help: 'Sell price minus buy price, over the lines that have a buy price. Lines without one are left out and named, never counted at zero cost.',
          },
          {
            label: 'Won',
            value: formatMoney(won.value, cur),
            note: (
              <>
                {won.count} accepted, {windowLabel}
                {won.count > 0 && <span className="block">{won.profit != null ? `${formatMoney(won.profit, cur)} profit${won.margin_pct != null ? `, ${won.margin_pct}%` : ''}` : marginNote(won)}</span>}
              </>
            ),
            help: `Net value of accepted quotes over the ${windowLabel}. Profit uses the buy price frozen when the quote was accepted.`,
          },
          {
            label: 'Win Rate',
            value: enoughHistory && summary.win_rate_value_pct != null ? `${summary.win_rate_value_pct}%` : 'No verdict',
            tone: enoughHistory ? undefined : 'muted',
            note: !enoughHistory ? `${summary.decided_count ?? 0} of ${MIN_DECIDED} decided quotes needed` : summary.win_rate_count_pct != null ? `By value, ${summary.win_rate_count_pct}% by count` : undefined,
            help: `Accepted ÷ (accepted + rejected + expired) over the ${windowLabel}.`,
          },
        ]}
      />
      {(summary.other_currency_count ?? 0) > 0 && (
        <Note>{summary.other_currency_count} quote{summary.other_currency_count === 1 ? '' : 's'} in another currency than {cur} are not included in these totals.</Note>
      )}
    </div>
  );
};
