import React from 'react';
import { ArrowRight, Bus, Check, Copy, Package, Plane, Ship, TrainFront } from 'lucide-react';
import { DELIVERY_STEPS, type DeliveryStage, type MailCard, type TripMode } from '@/modules/messaging/mailCards';
import { Badge } from '@/components/core/ui/badge';
import { Card } from '@/components/core/ui/card';
import { useToast } from '@/hooks/use-toast';
import { formatMoney } from '@/utils/decimal';
import { formatDate, localISODateOffset, todayLocalISO } from '@/utils/datetime';

const Copyable: React.FC<{ label: string; value: string }> = ({ label, value }) => {
  const { toast } = useToast();
  return (
    <div className="min-w-0">
      <div className="text-[11px] text-muted-foreground">{label}</div>
      <button type="button" className="inline-flex max-w-full items-center gap-1.5 text-sm font-medium hover:text-primary" title={`Copy ${label.toLowerCase()}`}
        onClick={() => { void navigator.clipboard.writeText(value).then(() => toast({ title: 'Copied' })); }}>
        <span className="truncate tabular-nums">{value}</span><Copy className="w-3 h-3 shrink-0" />
      </button>
    </div>
  );
};

const Fact: React.FC<{ label: string; value?: string | null }> = ({ label, value }) => (value ? (
  <div className="min-w-0">
    <div className="text-[11px] text-muted-foreground">{label}</div>
    <div className="text-sm font-medium break-words">{value}</div>
  </div>
) : null);

const dayWords = (iso: string) => (iso === todayLocalISO() ? 'today' : iso === localISODateOffset(1) ? 'tomorrow' : formatDate(iso));

const STAGE_LABEL: Record<DeliveryStage, string | null> = {
  ordered: 'Ordered', shipped: 'Shipped', out_for_delivery: 'Out for Delivery', delivered: 'Delivered', problem: 'Delivery Problem', unknown: null,
};

const DeliveryCard: React.FC<{ c: MailCard }> = ({ c }) => {
  const stage = c.stage ?? 'unknown';
  const at = DELIVERY_STEPS.findIndex((s) => s.stage === stage);
  const tone = stage === 'problem' ? 'error' : stage === 'delivered' ? 'success' : 'info';
  const headline = stage === 'delivered' ? 'Delivered'
    : c.arrives_on ? `${c.arrives_on < todayLocalISO() ? 'Was expected' : 'Arrives'} ${dayWords(c.arrives_on)}`
    : c.arrives_text ?? STAGE_LABEL[stage] ?? 'Delivery';
  return (
    <Card className="max-w-xl p-4 space-y-4">
      <div className="flex items-center gap-2 text-sm">
        <Package className="w-4 h-4 text-muted-foreground" />
        <span className="flex-1 truncate">{[c.merchant, c.carrier].filter(Boolean).join(' · ') || 'Delivery'}</span>
        {STAGE_LABEL[stage] && <Badge variant={tone}>{STAGE_LABEL[stage]}</Badge>}
      </div>
      <div className="text-xl font-semibold">{headline}</div>
      {at >= 0 && (
        <ol className="grid grid-cols-4 gap-1" aria-label="Delivery progress">
          {DELIVERY_STEPS.map((s, i) => (
            <li key={s.stage} className="min-w-0" aria-current={i === at ? 'step' : undefined}>
              <div className={`h-1 rounded-xs ${i <= at ? 'bg-[hsl(var(--accent-text))]' : 'bg-border'}`} />
              <div className={`mt-1.5 flex items-center gap-1 text-[11px] ${i <= at ? 'text-foreground' : 'text-muted-foreground'}`}>
                {i < at && <Check className="w-3 h-3 shrink-0" />}<span>{s.label}</span>
              </div>
            </li>
          ))}
        </ol>
      )}
      <div className="grid sm:grid-cols-2 gap-3 border-t border-hairline pt-3">
        <Fact label="Delivering To" value={c.destination} />
        {c.tracking_number && <Copyable label="Tracking Number" value={c.tracking_number} />}
        {c.order_number && <Copyable label="Order Number" value={c.order_number} />}
      </div>
    </Card>
  );
};

const TRIP_ICON: Record<TripMode, React.ElementType> = { flight: Plane, train: TrainFront, ferry: Ship, bus: Bus };

const TripEnd: React.FC<{ code?: string; name?: string; time?: string; right?: boolean }> = ({ code, name, time, right }) => (
  <div className={`min-w-0 ${right ? 'text-right' : ''}`}>
    <div className="text-2xl font-semibold truncate">{code ?? name ?? '—'}</div>
    {code && name && <div className="text-xs text-muted-foreground truncate">{name}</div>}
    {time && <div className="text-sm font-medium tabular-nums">{time}</div>}
  </div>
);

const TripCard: React.FC<{ c: MailCard }> = ({ c }) => {
  const Icon = TRIP_ICON[c.mode ?? 'flight'];
  return (
    <Card className="max-w-xl overflow-hidden">
      <div className="flex items-center gap-2 px-4 pt-4 text-sm">
        <Icon className="w-4 h-4 text-muted-foreground" />
        <span className="flex-1 truncate">{[c.carrier, c.trip_number].filter(Boolean).join(' · ') || 'Trip'}</span>
        {c.departs_on && <span className="text-muted-foreground">{formatDate(c.departs_on)}</span>}
      </div>
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 px-4 py-3">
        <TripEnd code={c.from_code} name={c.from_name} time={c.departs_at} />
        <ArrowRight className="w-5 h-5 text-muted-foreground" />
        <TripEnd code={c.to_code} name={c.to_name} time={c.arrives_at} right />
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 border-t border-hairline bg-surface-sunken px-4 py-3">
        <Fact label="Boarding" value={c.boarding_at} />
        <Fact label="Terminal" value={c.terminal} />
        <Fact label="Gate" value={c.gate} />
        <Fact label="Seat" value={c.seat} />
        <Fact label="Class" value={c.travel_class} />
        <Fact label="Passenger" value={c.passenger} />
        {c.booking_reference && <Copyable label="Booking Reference" value={c.booking_reference} />}
      </div>
    </Card>
  );
};

const ReceiptCard: React.FC<{ c: MailCard }> = ({ c }) => {
  const currency = c.currency ?? 'EUR';
  const row = (label: string, n: number | undefined, strong = false) => typeof n === 'number' && (
    <div className={`flex justify-between ${strong ? 'font-semibold' : 'text-muted-foreground'}`}><span>{label}</span><span className="tabular-nums">{formatMoney(n, currency)}</span></div>
  );
  return (
    <Card className="max-w-xl p-4 space-y-3">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="text-base font-semibold truncate">{c.merchant ?? 'Receipt'}</div>
          <div className="text-xs text-muted-foreground">
            {[c.purchased_on ? formatDate(c.purchased_on) : null, c.order_number ? `no. ${c.order_number}` : null].filter(Boolean).join(' · ')}
          </div>
        </div>
        {c.is_paid && <Badge variant="success">Paid</Badge>}
      </div>
      {typeof c.total === 'number' && <div className="text-2xl font-semibold tabular-nums">{formatMoney(c.total, currency)}</div>}
      {!!c.lines?.length && (
        <div className="border-t border-hairline pt-2 text-sm">
          {c.lines.map((l, i) => (
            <div key={i} className="flex items-baseline gap-3 py-1">
              <span className="min-w-0 flex-1 break-words">{l.quantity && l.quantity !== 1 ? `${l.quantity} × ` : ''}{l.description}</span>
              <span className="tabular-nums shrink-0">{typeof l.amount === 'number' ? formatMoney(l.amount, currency) : '—'}</span>
            </div>
          ))}
        </div>
      )}
      <div className="border-t border-hairline pt-2 text-sm space-y-0.5">
        {row('Subtotal', c.subtotal)}{row('Tax', c.tax)}{row('Total', c.total, true)}
        {c.payment_method && <div className="flex justify-between text-muted-foreground"><span>Paid With</span><span>{c.payment_method}</span></div>}
      </div>
    </Card>
  );
};

/** The parcel, trip or receipt an email's own text holds. */
export const MailCardView: React.FC<{ card: MailCard }> = ({ card }) => (
  card.type === 'delivery' ? <DeliveryCard c={card} /> : card.type === 'trip' ? <TripCard c={card} /> : card.type === 'receipt' ? <ReceiptCard c={card} /> : null
);
