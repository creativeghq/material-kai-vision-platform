import React, { useEffect, useState } from 'react';

import { HubFigures } from '@/components/core/hub/HubFigures';
import { formatMoney } from '@/utils/decimal';
import { quotesService } from '../services/QuotesService';
import { costStatusNote, type QuoteEconomics } from '../utils/quoteEconomics';

/** One quote's revenue, cost and profit as derived by `get_quote_economics`. Renders nothing for a viewer with no cost access. */
export const QuoteEconomicsTiles: React.FC<{ quoteId: string; refreshKey?: unknown }> = ({ quoteId, refreshKey }) => {
  const [e, setE] = useState<QuoteEconomics | null>(null);

  useEffect(() => {
    let cancelled = false;
    void quotesService.getQuoteEconomics([quoteId]).then((m) => { if (!cancelled) setE(m.get(quoteId) ?? null); });
    return () => { cancelled = true; };
  }, [quoteId, refreshKey]);

  if (!e) return null;
  const note = costStatusNote(e);
  const basis = e.cost_basis === 'snapshot' ? 'Buy prices frozen at acceptance' : e.cost_basis === 'live' ? 'Current buy prices' : e.cost_basis === 'mixed' ? 'Frozen and current buy prices' : undefined;

  return (
    <HubFigures figures={[
      { label: 'Revenue (Net)', value: formatMoney(e.revenue_net, e.currency), help: 'After the cash discount and accepted extras, before VAT.' },
      {
        label: 'Cost',
        value: formatMoney(e.cost, e.currency),
        note: [basis, e.uncosted_revenue > 0 && e.cost != null && `${formatMoney(e.uncosted_revenue, e.currency)} of revenue has no buy price`].filter(Boolean).join('. ') || undefined,
        help: 'Quantity × buy price for every line that has one.',
      },
      {
        label: 'Gross Profit',
        value: formatMoney(e.gross_profit, e.currency),
        tone: e.gross_profit != null && e.gross_profit < 0 ? 'bad' : undefined,
        note: note ? <span className="text-primary">{note}</span> : undefined,
        help: 'Revenue minus cost, over the lines that have a buy price. Lines without one are left out, never counted at zero cost.',
      },
      { label: 'Margin', value: e.margin_pct == null ? '—' : `${e.margin_pct}%`, help: 'Gross profit ÷ revenue of the costed lines.' },
    ]} />
  );
};
