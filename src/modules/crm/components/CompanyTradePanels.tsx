import React from 'react';
import { Link } from 'react-router-dom';
import { CalendarCheck, Layers } from 'lucide-react';

import { HubIconTile, HubSection, HubSplitBar } from '@/components/core/hub';
import { FINANCE_BASE } from '@/modules/finance/routes';
import { formatDate, fromLocalISODate } from '@/utils/datetime';
import { formatMoney } from '@/utils/decimal';
import type { CompanyOpenOrder, CompanyTrade } from '../hooks/useCompanyTrade';

/** The biggest open order, split into what is paid and what is not. */
export const CompanyOpenOrderCard: React.FC<{ order: CompanyOpenOrder }> = ({ order }) => {
  const money = (n: number) => formatMoney(n, order.currency, { decimals: 0, maxDecimals: 0 });
  if (order.settled <= 0 && order.outstanding <= 0) return null;
  return (
    <HubSection
      icon={Layers}
      title={`${money(order.total)} on order`}
      note={(
        <>
          <Link to={`${FINANCE_BASE}/orders/${order.id}`} className="text-[hsl(var(--accent-text))] hover:underline">{order.number ?? 'Open order'}</Link>
          {order.what && ` · ${order.what}`}
          {order.outstanding > 0 && order.expectedPaymentOn && ` · payment expected ${formatDate(fromLocalISODate(order.expectedPaymentOn))}`}
        </>
      )}
    >
      <HubSplitBar
        parts={[
          { label: 'Paid', value: order.settled, display: money(order.settled), tone: 'accent' },
          { label: 'Still to Be Paid', value: order.outstanding, display: money(order.outstanding), tone: 'soft' },
        ]}
      />
    </HubSection>
  );
};

/** One square per settled invoice, dark where it was late. */
export const PaidOnTimeCard: React.FC<{ payments: NonNullable<CompanyTrade['payments']> }> = ({ payments }) => {
  if (payments.length === 0) return null;
  const onTime = payments.filter((p) => p.onTime).length;
  const late = payments.length - onTime;
  return (
    <section className="rounded-[var(--radius-panel)] border border-hairline bg-card px-6 py-[22px]">
      <div className="flex items-center gap-2.5">
        <HubIconTile icon={CalendarCheck} />
        <h3 className="flex-1 text-base font-normal">Paid on Time</h3>
        <span className="text-2xl font-medium tabular-nums">{onTime} of {payments.length}</span>
      </div>
      <div aria-hidden="true" className="mb-2.5 mt-3 flex h-[22px] gap-1">
        {payments.map((p) => (
          <span key={p.id} className={`flex-1 rounded-[2px] ${p.onTime ? 'bg-[hsl(var(--accent-text))]' : 'bg-[hsl(var(--track-strong))]'}`} />
        ))}
      </div>
      <p className="text-sm text-muted-foreground">
        {late === 0 ? 'None of these invoices was late.' : `${late} ${late === 1 ? 'was' : 'were'} paid after the due date.`}
      </p>
    </section>
  );
};
