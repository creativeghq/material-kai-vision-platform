import React from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowRight, Landmark, Scale } from 'lucide-react';

import { Badge } from '@/components/core/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { formatMoney } from '@/utils/decimal';
import { todayLocalISO } from '@/utils/datetime';
import { FINANCE_TAB, financeTabUrl } from '@/modules/finance/routes';
import { vatPayableLabel } from '@/modules/finance/vatReturn';
import { byOrigin, byVatTreatment, type ExpenseSegmentRow } from '@/modules/finance/expenseSegments';
import { aadeVerdict, booksVerdict, type PnlVerdict } from '@/modules/finance/pnlStatus';
import type { PnlOverview } from '@/modules/finance/services/financeService';

const TONE_BADGE: Record<PnlVerdict['tone'], 'success' | 'warning' | 'neutral'> = {
  ok: 'success', warn: 'warning', unknown: 'neutral',
};

/**
 * One figure pointing two ways, and which way is the answer the operator came for. It states a
 * direction only when the figure is CERTAIN: over a partial or still-running period both halves
 * are floors, and the difference between two floors has no reliable sign.
 */
const vatLabel = (v: number | null, certain: boolean) =>
  certain ? vatPayableLabel(v) : 'VAT return';

const docCount = (n: number) => `${n.toLocaleString()} document${n === 1 ? '' : 's'}`;

/** `hasFigures` false renders the reason where the number would be. */
const Figure: React.FC<{
  label: string; value: number | null; currency: string; verdict: PnlVerdict;
  sub?: string; emphasis?: boolean; signed?: boolean;
}> = ({ label, value, currency, verdict, sub, emphasis, signed }) => {
  const negative = signed && value != null && value < 0;
  return (
    <div className="min-w-0">
      <div className="text-[11px] font-semibold text-muted-foreground">{label}</div>
      {verdict.hasFigures && value != null ? (
        <div
          className={[
            'mt-0.5 tabular-nums',
            emphasis ? 'text-xl font-semibold' : 'text-lg font-medium',
            negative ? 'text-red-700 dark:text-red-400' : '',
          ].join(' ')}
        >
          {formatMoney(value, currency)}
        </div>
      ) : (
        <div className="mt-0.5 text-sm text-muted-foreground">{verdict.label}</div>
      )}
      {sub && <div className="mt-0.5 text-[11px] text-muted-foreground">{sub}</div>}
    </div>
  );
};

interface Props {
  overview: PnlOverview | null;
  segments?: ExpenseSegmentRow[] | null;
  periodLabel: string;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
}

/**
 * The P&L for a period, with AADE's own answer beside it. The two halves are never merged: the
 * ΑΑΔΕ book CONFIRMS our figures or contradicts them, and folding it in would produce a total no
 * document backs. Where they disagree the difference is stated, not reconciled away.
 */
export const PnlOverviewCard: React.FC<Props> = ({ overview, segments, periodLabel, loading, error, onRetry }) => {
  const expenseMix = segments ? byVatTreatment(segments) : null;
  const expenseOrigins = segments ? byOrigin(segments) : null;
  if (error) {
    return (
      <Card>
        <CardHeader className="border-b border-hairline px-5 py-3">
          <CardTitle className="flex items-center gap-2 text-sm"><Scale className="h-4 w-4 text-muted-foreground" /> Profit &amp; loss</CardTitle>
        </CardHeader>
        <CardContent className="flex items-center justify-between gap-3 p-5 text-sm">
          <span className="text-muted-foreground">
            The P&amp;L could not be read — these figures are missing, not zero. <span className="opacity-80">{error}</span>
          </span>
          {onRetry && (
            <button type="button" onClick={onRetry} className="shrink-0 text-sm font-medium text-primary hover:underline">
              Retry
            </button>
          )}
        </CardContent>
      </Card>
    );
  }

  const books = booksVerdict(overview?.books_status);
  const aade = aadeVerdict(overview?.aade_status);
  const ccy = overview?.currency && overview.currency !== 'MIXED' ? overview.currency : 'EUR';
  const gap = overview?.expense_gap_net ?? null;
  // `collector_failed` fires when ANY month failed, and the months that DID read still produce a
  // gap - so without hasFigures the tiles say "unknown" while the strip asserts the shortfall.
  const showGap = gap != null && gap > 0.5 && aade.hasFigures;
  const settle = booksVerdict(overview?.settlement_status);
  // Presentation of two figures SQL already returns, not a money derivation.
  const aadeVatReturn = overview?.aade_income_vat != null && overview?.aade_expense_vat != null
    ? Number(overview.aade_income_vat) - Number(overview.aade_expense_vat)
    : null;
  const periodClosed = overview != null && overview.period_to < todayLocalISO();
  const aadeVatCertain = overview?.aade_status !== 'partial' && periodClosed;
  const settleCcy = overview?.settlement_currency && overview.settlement_currency !== 'MIXED'
    ? overview.settlement_currency
    : ccy;

  const ownerPaid = (overview?.owner_payments ?? 0) !== 0;
  const money = (v: number | null | undefined, c: string, verdict: PnlVerdict, signed = false) =>
    verdict.hasFigures && v != null ? (
      <span className={signed && v < 0 ? 'text-red-700 dark:text-red-400' : undefined}>{formatMoney(v, c)}</span>
    ) : (
      <span className="text-xs text-muted-foreground" title={verdict.detail}>{verdict.label}</span>
    );

  const rows: Array<{ label: string; books: React.ReactNode; aade: React.ReactNode; note: React.ReactNode; strong?: boolean }> = overview ? [
    {
      label: 'Income',
      books: money(overview.books_income, ccy, books),
      aade: money(overview.aade_income_net, 'EUR', aade),
      note: 'What you invoiced, before VAT.' + (overview.aade_income_docs != null ? ` ΑΑΔΕ holds ${docCount(overview.aade_income_docs)}.` : ''),
    },
    {
      label: 'Expenses',
      books: money(overview.books_expenses, ccy, books),
      aade: money(overview.aade_expense_net, 'EUR', aade),
      note: showGap
        ? (overview.unbooked_docs > 0
          ? <span className="text-amber-800 dark:text-amber-300">{docCount(overview.unbooked_docs)} worth {formatMoney(overview.unbooked_total, 'EUR')} filed by suppliers are not booked here yet.</span>
          : <span className="text-amber-800 dark:text-amber-300">ΑΑΔΕ holds {formatMoney(gap, 'EUR')} more expense than your books.</span>)
        : 'Costs before VAT. Supplier documents filed with ΑΑΔΕ, and the ones you booked here.',
    },
    {
      label: 'Profit',
      books: money(overview.books_net, ccy, books, true),
      aade: money(overview.aade_net, 'EUR', aade, true),
      note: showGap
        ? <span className="text-amber-800 dark:text-amber-300">Your books show too much profit until those expenses are booked. ΑΑΔΕ&apos;s figure is the closer one.</span>
        : 'Income less expenses.',
      strong: true,
    },
    {
      label: vatLabel(overview.books_vat_payable ?? null, books.hasFigures && periodClosed),
      books: money(overview.books_vat_payable, ccy, books),
      aade: money(aadeVatReturn, 'EUR', aade),
      note: `VAT charged on sales less VAT paid on purchases${periodClosed ? '' : ', so far this period'}.`
        + (aade.hasFigures && !aadeVatCertain ? ' The ΑΑΔΕ figure is incomplete, so it is not yet a payable or a refund.' : ''),
    },
  ] : [];

  return (
    <Card>
      <CardHeader className="border-b border-hairline px-5 py-3">
        <CardTitle className="flex items-center gap-2 text-sm">
          <Scale className="h-4 w-4 text-muted-foreground" /> Profit &amp; loss
        </CardTitle>
        <p className="pt-1 text-[11px] text-muted-foreground">
          {periodLabel} · your books beside what ΑΑΔΕ holds for your ΑΦΜ. ΑΑΔΕ checks the books; it is never added to them.
        </p>
      </CardHeader>

      <CardContent className="p-0">
        {loading && !overview ? (
          <div className="p-6 text-center text-sm text-muted-foreground">Reading the books…</div>
        ) : (
          <>
            {overview && (
              <div className="table-scroll">
                <table className="w-full text-sm">
                  <thead className="bg-surface-sunken">
                    <tr className="text-[11px] font-semibold text-muted-foreground">
                      <th className="px-5 py-2 text-left font-semibold">Figure</th>
                      <th className="px-4 py-2 text-right font-semibold">
                        Your Books <Badge variant={TONE_BADGE[books.tone]} title={books.detail} className="ml-1">{books.label}</Badge>
                      </th>
                      <th className="px-4 py-2 text-right font-semibold">
                        ΑΑΔΕ <Badge variant={TONE_BADGE[aade.tone]} title={aade.detail} className="ml-1">{aade.label}</Badge>
                      </th>
                      <th className="px-5 py-2 text-left font-semibold">What It Means</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.label} className="border-t border-hairline align-top">
                        <td className={`px-5 py-2.5 ${r.strong ? 'font-semibold' : 'font-medium'}`}>{r.label}</td>
                        <td className={`px-4 py-2.5 text-right tabular-nums ${r.strong ? 'text-base font-semibold' : ''}`}>{r.books}</td>
                        <td className={`px-4 py-2.5 text-right tabular-nums ${r.strong ? 'text-base font-semibold' : ''}`}>{r.aade}</td>
                        <td className="min-w-[16rem] px-5 py-2.5 text-xs text-muted-foreground">{r.note}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {showGap && overview && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-amber-500/40 bg-amber-500/10 px-5 py-2.5">
                <p className="flex items-center gap-2 text-xs text-amber-800 dark:text-amber-300">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  Book the missing supplier documents and the two columns will agree.
                </p>
                <Link to={financeTabUrl(FINANCE_TAB.expenseSuppliers)} className="shrink-0 text-xs font-medium text-amber-800 underline-offset-2 hover:underline dark:text-amber-300">
                  Book them →
                </Link>
              </div>
            )}

            {ownerPaid && (
              <div className="grid grid-cols-2 gap-4 border-t border-hairline px-5 py-4 sm:grid-cols-4">
                <Figure label="Paid to Owners" value={overview?.owner_payments ?? null} currency={ccy} verdict={books} sub="Included in Expenses" />
                <Figure label="Profit Before Owner Payments" value={overview?.net_before_owner_payments ?? null} currency={ccy} verdict={books} signed />
              </div>
            )}

            {expenseMix && expenseMix.length > 0 && (
              <div className="border-t border-hairline px-5 py-4">
                <p className="text-[11px] uppercase tracking-wide text-muted-foreground">What the expenses are made of</p>
                <p className="text-[11px] text-muted-foreground">The supplier documents ΑΑΔΕ holds for this period, grouped by how VAT applies to them.</p>
                <div className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {expenseMix.map((g) => (
                    <div key={g.treatment} title={g.detail}>
                      <p className="text-xs font-medium">{g.label}</p>
                      <p className="mt-0.5 text-base font-semibold tabular-nums">{formatMoney(g.net, 'EUR')}</p>
                      <p className="text-[11px] text-muted-foreground">{docCount(g.docs)}{g.vat > 0 ? ` · ${formatMoney(g.vat, 'EUR')} VAT` : ''}</p>
                    </div>
                  ))}
                  {expenseOrigins && expenseOrigins.length > 1 && expenseOrigins.map((o) => (
                    <div key={o.origin}>
                      <p className="text-xs font-medium">{o.label}</p>
                      <p className="mt-0.5 text-base font-semibold tabular-nums">{formatMoney(o.net, 'EUR')}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {segments === null && (
              <p className="border-t border-hairline px-5 py-3 text-[11px] text-amber-800 dark:text-amber-300">
                The make-up of the expenses could not be read. That is not a statement that every expense carried VAT.
              </p>
            )}

            {overview && (settle.hasFigures ? (
              <div className="border-t border-hairline px-5 py-3">
                <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Supplier bills in your books</p>
                <div className="mt-2 grid grid-cols-2 gap-4 sm:grid-cols-4">
                  <div>
                    <div className="text-[11px] font-semibold text-muted-foreground">Billed to Us — {periodLabel.toLowerCase()}</div>
                    <div className="mt-0.5 text-sm font-medium tabular-nums">{formatMoney(overview.billed_total, settleCcy)}</div>
                    <div className="text-[11px] text-muted-foreground">{overview.bills_issued} bill{overview.bills_issued === 1 ? '' : 's'}</div>
                  </div>
                  <div>
                    <div className="text-[11px] font-semibold text-muted-foreground">Paid on Them</div>
                    <div className="mt-0.5 text-sm font-medium tabular-nums">{formatMoney(overview.paid_total, settleCcy)}</div>
                  </div>
                  <div>
                    <div className="text-[11px] font-semibold text-muted-foreground">Still Owed on Them</div>
                    <div className="mt-0.5 text-sm font-medium tabular-nums">{formatMoney(overview.still_owed, settleCcy)}</div>
                  </div>
                  <div>
                    <div className="text-[11px] font-semibold text-muted-foreground">Owed to Suppliers Today</div>
                    <div className="mt-0.5 flex items-center gap-1.5">
                      <Landmark className="h-3.5 w-3.5 text-muted-foreground" />
                      <span className="text-sm font-medium tabular-nums">{formatMoney(overview.ap_outstanding_now, settleCcy)}</span>
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      all periods · {overview.ap_bills_open} open
                      {(overview.ap_overdue_now ?? 0) > 0 && <> · <span className="text-red-700 dark:text-red-400">{formatMoney(overview.ap_overdue_now, settleCcy)} overdue</span></>}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <p className="border-t border-hairline px-5 py-2 text-[11px] text-muted-foreground">
                Supplier bills: {settle.detail}
              </p>
            ))}

            {overview && overview.excluded_docs > 0 && (
              <p className="border-t border-hairline px-5 py-2 text-[11px] text-muted-foreground">
                <strong>{overview.excluded_docs.toLocaleString()}</strong> cost{overview.excluded_docs === 1 ? '' : 's'} worth{' '}
                <strong>{formatMoney(overview.excluded_total, 'EUR')}</strong> {overview.excluded_docs === 1 ? 'is' : 'are'} marked
                settled outside the books and are NOT in the figures above.
              </p>
            )}

            <p className="flex flex-wrap items-center gap-x-2 border-t border-hairline px-5 py-3 text-[11px] text-muted-foreground">
              <span>ΑΑΔΕ figures are documents filed against your ΑΦΜ, paid or not — not money received or paid.</span>
              <Link to={financeTabUrl(FINANCE_TAB.mydataBook)} className="inline-flex items-center gap-1 font-medium text-primary hover:underline">
                Open the ΑΑΔΕ book <ArrowRight className="h-3 w-3" />
              </Link>
              <Link to={financeTabUrl(FINANCE_TAB.vatReturn)} className="inline-flex items-center gap-1 font-medium text-primary hover:underline">
                Open the VAT return <ArrowRight className="h-3 w-3" />
              </Link>
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
};
