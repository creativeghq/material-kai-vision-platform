import React from 'react';
import { Link } from 'react-router-dom';
import { CalendarCheck, Layers } from 'lucide-react';

import { HubIconTile, HubMaterialImage, HubSection } from '@/components/core/hub';
import { FINANCE_BASE } from '@/modules/finance/routes';
import { formatDate, fromLocalISODate } from '@/utils/datetime';
import { formatMoney } from '@/utils/decimal';
import type { CompanyOpenOrder, CompanyTrade } from '../hooks/useCompanyTrade';

/** The biggest open order as a slab of its own material, cut into what is paid and what is not. */
export const CompanyOrderSlab: React.FC<{ order: CompanyOpenOrder }> = ({ order }) => {
  const money = (n: number) => formatMoney(n, order.currency, { decimals: 0, maxDecimals: 0 });
  const pieces = [
    { key: 'paid', amount: order.settled, label: 'Paid', note: null as string | null, due: false },
    {
      key: 'due', amount: order.outstanding, label: 'Still to be paid', due: true,
      note: order.expectedPaymentOn ? `Expected ${formatDate(fromLocalISODate(order.expectedPaymentOn))}` : null,
    },
  ].filter((p) => p.amount > 0);
  if (pieces.length === 0) return null;
  return (
    <HubSection icon={Layers} title={`${money(order.total)} on order`} note={[order.number, order.what].filter(Boolean).join(' · ')}>
      <Link
        to={`${FINANCE_BASE}/orders/${order.id}`}
        aria-label={`Open order ${order.number ?? ''}`}
        className="on-photo flex h-[200px] gap-[5px] rounded-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {pieces.map((p) => (
          <span key={p.key} className="relative min-w-[8.5rem] overflow-hidden rounded-xs" style={{ flex: `${p.amount} 1 0` }}>
            <HubMaterialImage src={order.imageUrl} className="absolute inset-0 h-full w-full" />
            <span className="absolute bottom-3.5 left-2 right-2 sm:left-3.5 sm:right-3.5 max-w-[210px] rounded-[3px] bg-[hsl(var(--photo-label))] px-3 py-[13px] text-white sm:px-4">
              <span className={`mb-[3px] block text-xl font-medium sm:text-[28px] leading-[1.1] tracking-[-0.02em] tabular-nums ${p.due ? 'text-[hsl(var(--on-photo-accent))]' : ''}`}>{money(p.amount)}</span>
              <span className="block text-sm">{p.label}</span>
              {p.note && <span className="block text-sm">{p.note}</span>}
            </span>
          </span>
        ))}
      </Link>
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
