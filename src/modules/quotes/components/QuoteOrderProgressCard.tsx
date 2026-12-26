import React from 'react';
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
