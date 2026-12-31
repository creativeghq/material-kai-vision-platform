import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, TrendingUp } from 'lucide-react';

import { FinanceSheet } from '@/modules/finance/components/FinanceSheet';
import { HubFigures } from '@/components/core/hub';
import { NoneYet } from '@/components/core/hub/NoneYet';
import { formatMoney } from '@/utils/decimal';
import { FINANCE_TAB, financeTabUrl } from '@/modules/finance/routes';
import type { RevenuePipeline } from '@/modules/finance/services/financeService';

const MIN_DECIDED = 5;

const Note: React.FC<{ children: React.ReactNode; tone?: 'muted' | 'warning' }> = ({ children, tone = 'muted' }) => (
  <p className={tone === 'warning' ? 'text-xs text-primary' : 'text-xs text-muted-foreground'}>{children}</p>
);

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const opps = (n: number) => `${n} ${n === 1 ? 'opportunity' : 'opportunities'}`;

interface Props {
  pipeline: RevenuePipeline | null;
  periodLabel: string;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
}

/** Revenue not yet booked: open quotes and deals, what they should bring, and what was won or lost in the period. Derived by `get_revenue_pipeline`. */
export const RevenuePipelineCard: React.FC<Props> = ({ pipeline, periodLabel, loading, error, onRetry }) => {
  const sheet = (body: React.ReactNode) => (
    <FinanceSheet
      title={<span className="flex items-center gap-2"><TrendingUp className="h-4 w-4 text-muted-foreground" /> Pipeline</span>}
      note={<>Revenue not yet in the P&amp;L — open quotes and deals, net of VAT. A deal with a quote counts once, through the quote.</>}
      actions={(
        <Link to={financeTabUrl(FINANCE_TAB.reports)} className="flex shrink-0 items-center gap-1 text-xs font-medium text-primary hover:underline">
          Lost revenue <ArrowRight className="h-3 w-3" />
        </Link>
      )}
    >
      {body}
    </FinanceSheet>
  );

  if (error) {
    return sheet(
        <div className="flex items-center justify-between gap-3 text-sm">
          <span className="text-muted-foreground">
            The pipeline could not be read — these figures are missing, not zero. <span className="opacity-80">{error}</span>
          </span>
          {onRetry && (
            <button type="button" onClick={onRetry} className="shrink-0 text-sm font-medium text-primary hover:underline">Retry</button>
          )}
        </div>,
    );
  }

  if (!pipeline) {
    return sheet(<p className="py-6 text-center text-sm text-muted-foreground">{loading ? 'Reading the pipeline…' : <NoneYet>No pipeline figures.</NoneYet>}</p>);
  }

  const ccy = pipeline.currency || 'EUR';
  const enoughHistory = pipeline.win_rate_status === 'ok';
  const openParts = [
    pipeline.open_quote_count > 0 ? `${plural(pipeline.open_quote_count, 'quote')} ${formatMoney(pipeline.open_quote_value, ccy)}` : null,
    pipeline.open_deal_count > 0 ? `${plural(pipeline.open_deal_count, 'deal')} ${formatMoney(pipeline.open_deal_value, ccy)}` : null,
  ].filter(Boolean).join(' · ');

  return sheet(
    <div className="space-y-3">
      <HubFigures
        aria-label="Pipeline"
        figures={[
          {
            label: 'Open Pipeline',
            value: formatMoney(pipeline.open_value, ccy),
            help: 'Quotes sent and not expired, plus open deals that have no quote yet. Drafts are not counted.',
            note: (
              <>
                <Note>{opps(pipeline.open_count)}</Note>
                {openParts && <Note>{openParts}</Note>}
                {pipeline.draft_count > 0 && <Note>{formatMoney(pipeline.draft_value, ccy)} more in {plural(pipeline.draft_count, 'draft')}</Note>}
              </>
            ),
          },
          {
            label: 'Expected Revenue',
            value: pipeline.expected_value != null ? formatMoney(pipeline.expected_value, ccy) : 'No verdict',
            help: `Open quotes × win rate by value over the last 12 months, plus each open deal × its stage probability. The win rate needs ${MIN_DECIDED} won or lost opportunities.`,
            note: (
              <>
                {enoughHistory && <Note>quotes at {pipeline.win_rate_value_pct}% win rate</Note>}
                {pipeline.expected_value == null
                  ? <Note>Needs {MIN_DECIDED} decided quotes or deals — {pipeline.decided_count} so far</Note>
                  : !enoughHistory && pipeline.open_deal_count > 0 ? <Note>Deals only, weighted by stage</Note> : null}
              </>
            ),
          },
          {
            label: 'Profit On Open Quotes',
            value: pipeline.open_quote_profit != null ? formatMoney(pipeline.open_quote_profit, ccy) : '—',
            help: 'Sell price minus buy price on open quote lines that have a buy price. Deals carry no cost, so they are not in this figure.',
            note: pipeline.open_quote_count > 0 && pipeline.open_quote_profit == null ? <Note tone="warning"><NoneYet>No buy prices yet — profit unknown</NoneYet></Note> : undefined,
          },
          {
            label: 'Won',
            value: formatMoney(pipeline.won_value, ccy),
            help: 'Quotes accepted and deals marked won in the period. Revenue reaches the P&L when it is invoiced.',
            note: `${opps(pipeline.won_count)} · ${periodLabel}`,
          },
          {
            label: 'Lost',
            value: formatMoney(pipeline.lost_value, ccy),
            help: 'Quotes rejected or expired, and deals marked lost, in the period. A quote on a lost deal is lost with it.',
            note: `${opps(pipeline.lost_count)} · ${periodLabel}`,
          },
        ]}
      />
      {pipeline.other_currency_count > 0 && (
        <Note>{opps(pipeline.other_currency_count)} in another currency than {ccy} are not included.</Note>
      )}
    </div>,
  );
};
