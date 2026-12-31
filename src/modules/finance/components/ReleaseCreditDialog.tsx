/** "Release to income": stop holding a customer's leftover on-account money. */
import React from 'react';
import { Coins } from 'lucide-react';
import { financeService, formatMoney } from '@/modules/finance/services/financeService';
import { FigureLine, MoneyToIncomeDialog } from '@/modules/finance/components/MoneyToIncomeDialog';

export const ReleaseCreditDialog: React.FC<{
  workspaceId: string;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  /** Whose credit. Exactly one of these, same rule as the payment counterparty. */
  party: { companyId?: string | null; contactId?: string | null; name?: string | null };
  /** What the account tile shows now. The RPC re-reads the real figure. */
  available: number;
  currency?: string;
  onDone: () => void;
}> = ({ workspaceId, open, onOpenChange, party, available, currency = 'EUR', onDone }) => (
  <MoneyToIncomeDialog
    workspaceId={workspaceId}
    open={open}
    onOpenChange={onOpenChange}
    onDone={onDone}
    title="Release to income"
    description={(
      <>
        Keep {party.name ? <strong>{party.name}</strong> : 'this customer'}&rsquo;s leftover balance as profit. The money
        stays in your account — it simply stops being theirs.
      </>
    )}
    available={available}
    figures={<FigureLine label="On Account Now" value={available} currency={currency} />}
    amountLabel="Amount to Release"
    amountHint="Release part of it and the rest stays on their account."
    categoryLabel="Income Category"
    categoryHint="Where it lands in the P&L."
    notePlaceholder="Why this balance is being kept — for whoever reads the books later."
    overLimit={{
      title: 'More than they have on account',
      description: `Only ${formatMoney(available, currency)} is unallocated.`,
    }}
    failureTitle="Could not release"
    confirmLabel={(amount) => `Release ${amount != null && amount > 0 ? formatMoney(amount, currency) : ''}`.trim()}
    confirmIcon={Coins}
    footnote={(
      <p className="text-xs text-muted-foreground">
        No cash moves, no document is issued and nothing is sent to myDATA. If the customer is owed
        this money back, refund it from their Payments list instead.
      </p>
    )}
    onSave={async (input) => {
      const res = await financeService.releaseCustomerCredit({
        workspaceId,
        companyId: party.companyId ?? null,
        contactId: party.contactId ?? null,
        ...input,
        currency,
      });
      if (res.released <= 0.005) {
        return { title: 'Nothing to release', description: 'That credit has already been applied somewhere else.' };
      }
      return {
        title: `${formatMoney(res.released, currency)} released to income`,
        description: 'The money stays in your account — it is just no longer held for this customer.',
      };
    }}
  />
);

export default ReleaseCreditDialog;
