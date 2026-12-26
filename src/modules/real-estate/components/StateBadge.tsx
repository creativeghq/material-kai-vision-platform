import React from 'react';

import { Badge } from '@/components/core/ui/badge';

const DONE = new Set(['active', 'sold', 'rented', 'completed', 'confirmed', 'accepted', 'paid', 'passed', 'issued', 'qualified', 'viewing_booked', 'verified', 'good']);
const NEEDS_YOU = new Set(['new', 'offered', 'countered', 'under_offer', 'partial', 'overdue', 'urgent', 'high']);
const FAILED = new Set(['cancelled', 'rejected', 'failed', 'terminated', 'no_show', 'poor']);

/** A stored state as a square mark and its name. */
export const StateBadge: React.FC<{ value: string; className?: string }> = ({ value, className }) => (
  <Badge className={className} variant={DONE.has(value) ? 'success' : NEEDS_YOU.has(value) ? 'warning' : FAILED.has(value) ? 'error' : 'neutral'}>{value}</Badge>
);
