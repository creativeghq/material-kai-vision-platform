import React from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';

import type { CrmMatch, FactoryPriority, CaseWeight, Measure, QualityCase, QualityKind, WebsiteAgentKind } from '@/services/websiteQualityService';
import { formatDate } from '@/utils/datetime';
import { formatNumber } from '@/utils/decimal';

export const KIND_LABEL: Record<QualityKind | WebsiteAgentKind, string> = { facts: 'Facts', prices: 'Prices', content: 'Content', arrivals: 'New Arrivals' };
export const WEIGHT_LABEL: Record<CaseWeight, string> = { high: 'High', medium: 'Medium', low: 'Low' };
export const WEIGHT_BADGE: Record<CaseWeight, 'error' | 'warning' | 'neutral'> = { high: 'error', medium: 'warning', low: 'neutral' };
export const PRIORITY_LABEL: Record<FactoryPriority, string> = { high: 'High', normal: 'Normal', low: 'Low' };
export const MATCH_LABEL: Record<CrmMatch, string> = {
  matched: 'Linked', confirmed: 'Linked by You', review: 'To Confirm', none: 'No Company Found', not_in_crm: 'Not in the CRM',
};

export const productTypeLabel = (slug: string) => slug.split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');

export type QualityGroup = 'problem' | 'question' | 'gap';
export const GROUP_LABEL: Record<QualityGroup, string> = { problem: 'Problem', question: 'Maker Question', gap: 'Missing Information' };

export const groupOf = (c: Pick<QualityCase, 'is_gap' | 'is_question'> | undefined): QualityGroup => (c?.is_gap ? 'gap' : c?.is_question ? 'question' : 'problem');

export function splitOpen(open: Record<string, number>, cases: ReadonlyMap<string, QualityCase>) {
  const out: Record<QualityGroup, number> = { problem: 0, question: 0, gap: 0 };
  for (const [key, n] of Object.entries(open)) out[groupOf(cases.get(key))] += n;
  return out;
}

export const NotMeasured: React.FC = () => <span className="text-sm text-muted-foreground">Not Measured</span>;

export const Score: React.FC<{ score: number | null | undefined; grade?: string | null; previous?: number | null }> = ({ score, grade, previous }) => {
  if (score === null || score === undefined) return <NotMeasured />;
  const change = previous === null || previous === undefined ? 0 : score - previous;
  return (
    <span className="inline-flex items-baseline gap-1.5 whitespace-nowrap">
      {change !== 0 && (
        <span className="inline-flex items-center text-xs text-muted-foreground" aria-label={`${change > 0 ? 'Up' : 'Down'} ${Math.abs(change)} since the run before`}>
          {change > 0 ? <ArrowUp className="h-3 w-3" aria-hidden="true" /> : <ArrowDown className="h-3 w-3" aria-hidden="true" />}
          {Math.abs(change)}
        </span>
      )}
      <span className="font-medium">{score}</span>
      {grade && <span className="w-3 text-muted-foreground">{grade}</span>}
    </span>
  );
};

export function measureText(m: Measure): string {
  if (m.value === null) return 'Not Measured';
  if (typeof m.value === 'string') return /^\d{4}-\d{2}-\d{2}$/.test(m.value) ? formatDate(m.value) : m.value;
  return m.of === null ? formatNumber(m.value) : `${formatNumber(m.value)} of ${formatNumber(m.of)}`;
}

export function checkText(s: { checked_on: string | null; checked_sample: number | null; checked_wrong: number | null } | undefined) {
  if (!s?.checked_on) return null;
  return { date: formatDate(s.checked_on), result: s.checked_sample === null ? null : `${s.checked_wrong ?? 0} of ${s.checked_sample} wrong` };
}
