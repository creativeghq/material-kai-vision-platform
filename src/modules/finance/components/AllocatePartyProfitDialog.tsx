/** "Allocate as profit" from the party screen: take margin across everything this customer has bought. */
import React, { useEffect, useState } from 'react';
import { TrendingUp } from 'lucide-react';
import { financeService, formatMoney, type PartyProfitPosition } from '@/modules/finance/services/financeService';
import { FigureLine, FigureTotal, MoneyToIncomeDialog, ProfitFootnote } from '@/modules/finance/components/MoneyToIncomeDialog';
import { todayLocalISO } from '@/utils/datetime';

const orderLabel = (o: { order_id: string; order_number: string | null }) => o.order_number ?? o.order_id.slice(0, 8);

export const AllocatePartyProfitDialog: React.FC<{
  workspaceId: string;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  party: { companyId?: string | null; contactId?: string | null; name?: string | null };
  onDone: () => void;
}> = ({ workspaceId, open, onOpenChange, party, onDone }) => {
  const [position, setPosition] = useState<PartyProfitPosition | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const available = position?.available ?? 0;
  const currency = position?.currency ?? 'EUR';
  const taken = position?.allocated ?? 0;

  // Re-read on open: margin can have been taken from an order since the card was rendered.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setPosition(null);
    financeService.getPartyProfitPosition(workspaceId, party)
      .then((pos) => { if (!cancelled) setPosition(pos); })
      .catch((e: unknown) => {
        // A failed read is not "nothing to take": the multi-currency refusal arrives this way.
        if (!cancelled) setLoadError(e instanceof Error ? e.message : 'Could not read what is left to take.');
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [open, workspaceId, party.companyId, party.contactId]);

  return (
    <MoneyToIncomeDialog
      workspaceId={workspaceId}
      open={open}
      onOpenChange={onOpenChange}
      onDone={onDone}
      title="Allocate as profit"
      description={(
        <>
          Take the margin earned on {party.name ? <strong>{party.name}</strong> : 'this party'}&rsquo;s orders. The money
          stays in your account — the orders record that their margin is yours and has been taken.
        </>
      )}
      available={available}
      loading={loading}
      loadError={loadError}
      figures={(
        <>
          <FigureLine label="Margin on Their Orders" value={position?.margin ?? 0} currency={currency} />
          {taken > 0.005 && <FigureLine label="Already Taken" value={taken} currency={currency} minus />}
          <FigureTotal label="Left to Take" value={available} currency={currency} />
          {/* The orders it comes off, in the order they are filled. */}
          {position && position.orders.length > 0 && (
            <div className="border-t border-hairline pt-1 space-y-0.5">
              {position.orders.map((o) => (
                <div key={o.order_id} className="flex items-center justify-between text-xs text-muted-foreground">
                  <span className="truncate">{orderLabel(o)}</span>
                  <span className="tabular-nums">{formatMoney(o.available, currency)}</span>
                </div>
              ))}
            </div>
          )}
        </>
      )}
      amountHint="Taken off the oldest order first. Whatever is left stays on the orders."
      notePlaceholder="Why you are taking it now."
      overLimit={{
        title: 'More than their orders made',
        description: `Only ${formatMoney(available, currency)} of margin is left across them.`,
      }}
      failureTitle="Could not allocate"
      confirmLabel={() => 'Allocate as profit'}
      confirmIcon={TrendingUp}
      footnote={(
        <ProfitFootnote>
          The cash does not move and nothing is issued to anyone. The orders&rsquo; revenue and cost are
          already in your P&amp;L and already net to this figure — this records that you have taken it.
          Each order&rsquo;s share is reversible on its own.
        </ProfitFootnote>
      )}
      onSave={async (input) => {
        const res = await financeService.allocatePartyProfit({
          workspaceId,
          companyId: party.companyId ?? null,
          contactId: party.contactId ?? null,
          ...input,
          allocatedOn: todayLocalISO(),
        });
        if (res.allocated <= 0.005) {
          return { title: 'Nothing left to take', description: 'Every order of theirs has already been allocated.' };
        }
        const spread = res.orders.map((o) => `${orderLabel(o)} ${formatMoney(o.amount, res.currency)}`).join(', ');
        return {
          title: `${formatMoney(res.allocated, res.currency)} allocated as profit`,
          description: `${res.orders.length === 1 ? 'From' : `Spread across ${res.orders.length} orders:`} ${spread}.`
            + (res.available > 0.005 ? ` ${formatMoney(res.available, res.currency)} still left.` : ''),
        };
      }}
    />
  );
};
