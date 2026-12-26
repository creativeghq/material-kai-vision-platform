import type { BadgeProps } from '@/components/core/ui/badge';

/** The mark beside an invoice or supplier bill status. */
export function moneyStatusVariant(status: string | null | undefined): BadgeProps['variant'] {
  switch (status) {
    case 'paid': case 'credited': return 'success';
    case 'overdue': return 'error';
    case 'partially_paid': case 'partial': return 'warning';
    default: return 'neutral';
  }
}
