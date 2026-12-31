/** "Allocate as profit": take what an order made off the order and record it as taken. */
import React from 'react';
import { TrendingUp } from 'lucide-react';
import { financeService, formatMoney, type OrderProfitPosition } from '@/modules/finance/services/financeService';
import { FigureLine, FigureTotal, MoneyToIncomeDialog, ProfitFootnote } from '@/modules/finance/components/MoneyToIncomeDialog';
import { todayLocalISO } from '@/utils/datetime';

export const AllocateProfitDialog: React.FC<{
  workspaceId: string;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  orderId: string;
  orderNumber?: string | null;
  /** The order's position, straight from `get_order_profit_positions`. Never recomputed here. */
  position: OrderProfitPosition | null;
  onDone: () => void;
}> = ({ workspaceId, open, onOpenChange, orderId, orderNumber, position, onDone }) => {
  const available = position?.available ?? 0;
  const currency = position?.currency ?? 'EUR';
  const taken = position?.allocated ?? 0;

  return (
    <MoneyToIncomeDialog
      workspaceId={workspaceId}
      open={open}
      onOpenChange={onOpenChange}
      onDone={onDone}
      title="Allocate as profit"
      description={(
        <>
          Take what {orderNumber ? <strong>{orderNumber}</strong> : 'this order'} made. The money stays in your
          account — the order records that its margin is yours and has been taken.
        </>
      )}
      available={available}
      figures={(
        <>
          <FigureLine label="Revenue (Net)" value={position?.revenue_net ?? 0} currency={currency} />
          <FigureLine label="Cost of Goods" value={position?.cogs ?? 0} currency={currency} minus />
          {taken > 0.005 && <FigureLine label="Already Taken" value={taken} currency={currency} minus />}
          <FigureTotal label="Left to Take" value={available} currency={currency} />
        </>
      )}
      amountHint="Take all of it, or part — whatever is left stays on the order."
      notePlaceholder="Why you are taking it now."
      overLimit={{
        title: 'More than this order made',
        description: `Only ${formatMoney(available, currency)} of margin is left on it.`,
      }}
      failureTitle="Could not allocate"
      confirmLabel={() => 'Allocate as profit'}
      confirmIcon={TrendingUp}
      footnote={(
        <ProfitFootnote>
          The cash does not move and nothing is issued to anyone. The order&rsquo;s revenue and cost are
          already in your P&amp;L and already net to this figure — this records that you have taken it.
          Reversible.
        </ProfitFootnote>
      )}
      onSave={async (input) => {
        const res = await financeService.allocateOrderProfit({ orderId, ...input, allocatedOn: todayLocalISO() });
        if (res.allocated <= 0.005) {
          return { title: 'Nothing left to take', description: 'This order’s margin has already been allocated.' };
        }
        return {
          title: `${formatMoney(res.allocated, currency)} allocated as profit`,
          description: res.available > 0.005
            ? `${formatMoney(res.available, currency)} still left on this order.`
            : 'The money stays in your account — the order’s margin is now recorded as taken.',
        };
      }}
    />
  );
};
