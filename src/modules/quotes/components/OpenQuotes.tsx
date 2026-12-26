import React, { useState } from 'react';
import { ArrowRight, CalendarClock, Eye, Lightbulb, Mail } from 'lucide-react';

import { HubMaterialSlabs } from '@/components/core/hub';
import { Button } from '@/components/core/ui/button';
import { QuoteStatusBadge } from '@/lib/quoteStatus';
import type { DeliveryTrail } from '@/services/documentDeliveryService';
import { formatDate } from '@/utils/datetime';
import { formatMoney } from '@/utils/decimal';
import type { QuoteWithItems } from '../services/QuotesService';
import { costStatusNote, type QuoteEconomics } from '../utils/quoteEconomics';

const MAX_SLABS = 6;
const DAY = 86_400_000;

export const wholeMoney = (n: number, currency?: string | null) =>
  formatMoney(n, currency || 'EUR', { decimals: 0, maxDecimals: 0 });

const daysLeft = (q: QuoteWithItems) => (q.expires_at ? (new Date(q.expires_at).getTime() - Date.now()) / DAY : null);

export const isWaiting = (q: QuoteWithItems) =>
  (q.status === 'submitted' || q.status === 'quoted') && (daysLeft(q) ?? 1) > 0;

/** Waiting quotes, the ones that run out first in front, then the newest drafts. */
export function openQuotes(quotes: QuoteWithItems[]): QuoteWithItems[] {
  const waiting = quotes.filter(isWaiting)
    .sort((a, b) => (daysLeft(a) ?? Infinity) - (daysLeft(b) ?? Infinity) || a.id.localeCompare(b.id));
  return [...waiting, ...quotes.filter((q) => q.status === 'draft')].slice(0, MAX_SLABS);
}

const nameOf = (q: QuoteWithItems) => q.customer_name || q.name || 'Untitled Quote';

/** The one thing worth saying about this quote, read off its own record. */
function advice(q: QuoteWithItems, t: DeliveryTrail | undefined): string | null {
  if (q.status === 'draft') return 'Still a draft. The customer has not been asked to decide.';
  if (t?.bouncedAt) return 'The email never arrived. Check the address and send it again.';
  const left = daysLeft(q);
  if (left != null && left <= 3) return left <= 1 ? 'It runs out within a day.' : `It runs out in ${Math.ceil(left)} days.`;
  if (!t) return null;
  if (!t.sentAt && t.viewCount === 0) return 'It has not been emailed, and nobody has opened its page.';
  if (t.viewCount > 1) return `They have opened it ${t.viewCount} times and not decided yet.`;
  return null;
}

const Fact: React.FC<{ icon: typeof Mail; label: string; children: React.ReactNode }> = ({ icon: Icon, label, children }) => (
  <div className="flex items-center justify-between gap-4 border-t border-hairline py-2.5 text-sm">
    <dt className="flex items-center gap-2.5"><Icon className="h-4 w-4" aria-hidden="true" />{label}</dt>
    <dd className="text-right text-muted-foreground">{children}</dd>
  </div>
);

interface OpenQuotesProps {
  quotes: QuoteWithItems[];
  waitingCount: number;
  covers: Record<string, string | null>;
  economics: Map<string, QuoteEconomics>;
  trails: Record<string, DeliveryTrail>;
  onOpen: (id: string) => void;
}

/** Open quotes as slabs of their own material, with the chosen one beside them. */
export const OpenQuotes: React.FC<OpenQuotesProps> = ({ quotes, waitingCount, covers, economics, trails, onOpen }) => {
  const [picked, setPicked] = useState<string | null>(null);
  const chosen = quotes.find((q) => q.id === picked) ?? quotes[0];
  if (!chosen) return null;

  const money = (q: QuoteWithItems) => {
    const e = economics.get(q.id);
    return e?.revenue_net != null
      ? { amount: e.revenue_net, currency: e.currency, label: 'Value (Net)' }
      : { amount: Number(q.grand_total) || null, currency: q.currency, label: 'Total' };
  };
  const m = money(chosen);
  const e = economics.get(chosen.id);
  const t = trails[chosen.id];
  const tip = advice(chosen, t);
  const costNote = e ? costStatusNote(e) : null;
  const shown = quotes.filter(isWaiting).length;

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,2.3fr)_minmax(320px,1fr)] xl:gap-5">
      <section aria-label="Open quotes" className="min-w-0">
        <HubMaterialSlabs
          slabs={quotes.map((q) => {
            const v = money(q);
            const left = daysLeft(q);
            return {
              id: q.id,
              imageUrl: covers[q.id],
              amount: v.amount ?? 0,
              value: v.amount == null ? 'No price' : wholeMoney(v.amount, v.currency),
              title: nameOf(q),
              note: q.status === 'draft' ? 'Draft' : q.expires_at ? formatDate(q.expires_at) : 'No end date',
              attention: q.status !== 'draft' && left != null && left <= 3,
            };
          })}
          selectedId={chosen.id}
          onSelect={setPicked}
          caption={`Taller slabs are worth more. The ones that run out first stand on the left.${waitingCount > shown ? ` Showing ${shown} of ${waitingCount} waiting.` : ''}`}
        />
      </section>

      <section aria-live="polite" aria-label="Chosen quote" className="dashboard-card flex min-w-0 flex-col gap-4 rounded-3xl p-[26px]">
        <div>
          <div className="flex items-center justify-between gap-3 text-sm text-muted-foreground">
            <span className="truncate">{chosen.quote_number || 'No number yet'}</span>
            <QuoteStatusBadge status={chosen.status} />
          </div>
          <h2 className="mt-1 break-words text-[1.5625rem] font-medium leading-[1.15] tracking-[-0.02em]">{nameOf(chosen)}</h2>
          {chosen.customer_name && chosen.name && <p className="text-base text-muted-foreground">{chosen.name}</p>}
        </div>
        <div className="flex flex-wrap gap-x-7 gap-y-3">
          <div>
            <p className="text-3xl font-medium leading-tight tracking-tight tabular-nums">{m.amount == null ? '—' : wholeMoney(m.amount, m.currency)}</p>
            <p className="text-sm text-muted-foreground">{m.label}</p>
          </div>
          {e && (
            <div>
              <p className="text-3xl font-medium leading-tight tracking-tight tabular-nums">{e.margin_pct == null ? '—' : `${e.margin_pct}%`}</p>
              <p className="text-sm text-muted-foreground">Margin{costNote && <span className="block text-xs">{costNote}</span>}</p>
            </div>
          )}
        </div>
        <dl>
          <Fact icon={Mail} label="Emailed">{t ? (t.sentAt ? formatDate(t.sentAt) : 'Not yet') : '—'}</Fact>
          <Fact icon={Eye} label="Opened">
            {t ? (t.viewCount > 0 ? `${t.viewCount === 1 ? 'Once' : `${t.viewCount} times`}, last ${formatDate(t.lastViewedAt)}` : 'Not yet') : '—'}
          </Fact>
          <Fact icon={CalendarClock} label="Expires">{formatDate(chosen.expires_at)}</Fact>
        </dl>
        {tip && (
          <p className="flex gap-2.5 rounded-[14px] bg-[hsl(var(--accent-soft))] px-[18px] py-[15px] text-sm leading-relaxed">
            <Lightbulb className="mt-0.5 h-[18px] w-[18px] shrink-0 text-primary" aria-hidden="true" />
            {tip}
          </p>
        )}
        <Button className="self-start" onClick={() => onOpen(chosen.id)}><ArrowRight className="h-4 w-4" />Open quote</Button>
      </section>
    </div>
  );
};
