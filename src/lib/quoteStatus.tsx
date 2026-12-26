/** The one source of a quote status's name and tag. */

import React from 'react';
import { Badge, type BadgeProps } from '@/components/core/ui/badge';

export type QuoteStatus = 'draft' | 'submitted' | 'quoted' | 'accepted' | 'rejected' | 'expired' | 'superseded';

const STATUS: Record<QuoteStatus, { variant: BadgeProps['variant']; label: string }> = {
  draft: { variant: 'neutral', label: 'Draft' },
  submitted: { variant: 'warning', label: 'Submitted' },
  quoted: { variant: 'warning', label: 'Quoted' },
  accepted: { variant: 'success', label: 'Accepted' },
  rejected: { variant: 'error', label: 'Rejected' },
  expired: { variant: 'neutral', label: 'Expired' },
  superseded: { variant: 'neutral', label: 'Superseded' },
};

export function QuoteStatusBadge({ status }: { status: string }) {
  const s = STATUS[status as QuoteStatus] ?? { variant: 'neutral' as const, label: 'Unknown' };
  return <Badge variant={s.variant}>{s.label}</Badge>;
}

/** The same tag under its list-row name. */
export const QuoteStatusWord = QuoteStatusBadge;
