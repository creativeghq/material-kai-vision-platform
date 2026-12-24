import { financeService } from '@/modules/finance/services/financeService';
import type { PaymentSaveResult } from '@/modules/finance/components/RecordPaymentDialog';

export interface SettlementNotice {
  title: string;
  description: string;
  variant?: 'destructive';
}

/**
 * Close a planned payment after RecordPaymentDialog saved. A transfer only SENT (or a Revolut
 * draft) has no payment row yet, so the plan stays open rather than claiming a settlement.
 */
export async function settlePlanAfterPayment(
  plan: { id: string; title: string },
  result?: PaymentSaveResult,
): Promise<SettlementNotice> {
  if (!result?.paymentId) {
    if (result?.duplicate) return { title: 'Already sent', description: `Revolut recognised this as a repeat. "${plan.title}" is unchanged.` };
    if (result?.draft) return { title: 'Draft created — nothing has left yet', description: `Approve it in the Revolut app. "${plan.title}" stays open until then.` };
    if (result?.sent) {
      return {
        title: 'Sent — still open until the bank shows it',
        description: `There is no payment record until the bank feed picks the transfer up. Close "${plan.title}" with Mark paid once it lands.`,
      };
    }
    return { title: 'Nothing was recorded', description: 'The plan is unchanged.' };
  }
  try {
    const res = await financeService.settlePlannedPayment(plan.id, { existingPaymentId: result.paymentId });
    // already_paid: something else closed the plan, so this payment is NOT attached to it.
    return res.outcome === 'already_paid'
      ? {
        title: 'The plan was already settled',
        description: `The payment you just recorded is NOT attached to "${plan.title}" — check Payments for a duplicate.`,
        variant: 'destructive',
      }
      : { title: 'Paid', description: `${plan.title} is settled and closed.` };
  } catch (err) {
    return {
      title: 'Payment recorded — the plan is still open',
      description: `Close "${plan.title}" by hand: ${(err as Error)?.message ?? 'the plan could not be updated'}`,
      variant: 'destructive',
    };
  }
}
