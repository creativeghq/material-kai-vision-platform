import React from 'react';
import { Check, Circle, PlayCircle } from 'lucide-react';
import { Badge } from '@/components/core/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { formatMoney } from '@/utils/decimal';
import { formatDate } from '@/utils/datetime';
import { quoteProgressStage, deliveryLabel, PAYMENT_STATUS_LABEL, type QuoteProgress } from '@/modules/quotes/utils/quoteProgress';

export type CustomerQuoteProgress = Pick<QuoteProgress,
  'stage' | 'order_number' | 'lines' | 'lines_delivered' | 'last_delivery_on' | 'payment_status' | 'outstanding' | 'currency'>;

/** The customer's view of the order an accepted quote became: stage, delivery, payment. */
export function QuoteOrderProgressCard({ progress }: { progress: CustomerQuoteProgress }) {
  const stage = quoteProgressStage(progress.stage);
  const pay = progress.payment_status ? PAYMENT_STATUS_LABEL[progress.payment_status] : null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          Your Order{progress.order_number ? ` ${progress.order_number}` : ''}
          <Badge variant={stage.tone}>{stage.customerLabel}</Badge>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs text-muted-foreground">Delivery</dt>
            <dd>{deliveryLabel(progress)}{progress.last_delivery_on ? ` · last on ${formatDate(progress.last_delivery_on)}` : ''}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Payment</dt>
            <dd className="tabular-nums">
              {pay ? pay.label : '—'}
              {progress.payment_status !== 'paid' && progress.outstanding != null && progress.outstanding > 0.005
                && ` · ${formatMoney(progress.outstanding, progress.currency ?? 'EUR')} outstanding`}
            </dd>
          </div>
        </dl>
      </CardContent>
    </Card>
  );
}

export interface CustomerTimelineStep {
  name: string;
  description: string | null;
  status: string;
  completed_at: string | null;
  notes: string | null;
  item: string | null;
}

const STEP_STATUS_LABEL: Record<string, string> = { pending: 'Pending', in_progress: 'In Progress', completed: 'Done' };

/** The quote's timeline as the customer sees it — steps the order decides already reflect the order. */
export function QuoteTimelineCard({ steps }: { steps: CustomerTimelineStep[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Progress</CardTitle>
      </CardHeader>
      <CardContent>
        <ol className="space-y-3">
          {steps.map((s, i) => (
            <li key={`${s.name}-${i}`} className="flex items-start gap-3 text-sm">
              {s.status === 'completed' ? <Check className="mt-0.5 h-4 w-4 shrink-0 text-success" />
                : s.status === 'in_progress' ? <PlayCircle className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                : <Circle className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className={s.status === 'pending' ? 'text-muted-foreground' : 'font-medium'}>
                    {s.name}{s.item ? ` · ${s.item}` : ''}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {STEP_STATUS_LABEL[s.status] ?? s.status}
                    {s.completed_at && s.status === 'completed' ? ` · ${formatDate(s.completed_at)}` : ''}
                  </span>
                </div>
                {s.notes && <p className="mt-0.5 text-xs text-muted-foreground">{s.notes}</p>}
              </div>
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}
