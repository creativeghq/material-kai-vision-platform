import { Badge } from '@/components/core/ui/badge';
import React from 'react';
import { formatLabel } from '@/lib/labelUtils';

// ── Color palette ──────────────────────────────────────────────
export const COLORS = [1, 2, 3, 4, 5].map((n) => `hsl(var(--chart-${n}))`);

// ── Helper functions ───────────────────────────────────────────
export function formatProfType(type: string): string {
  const map: Record<string, string> = {
    interior_designer: 'Interior Designer', architect: 'Architect',
    designer: 'Designer', manufacturer: 'Manufacturer', brand: 'Brand',
    supplier: 'Supplier', sourcing_agent: 'Sourcing Agent',
    consultant: 'Consultant', other: 'Other',
  };
  return map[type] ?? type;
}

export function getMomentum(lastRequested: string | null): string {
  if (!lastRequested) return 'cool';
  const days = (Date.now() - new Date(lastRequested).getTime()) / 86400000;
  return days < 7 ? 'hot' : days < 21 ? 'warm' : 'cool';
}

export function prettifyKey(k: string): string {
  return formatLabel(k);
}

export function getLifecycle(firstRequested: string | null, lastRequested: string | null, mentionCount: number, growthPct?: number): string {
  const now = Date.now();
  const firstDays = firstRequested ? (now - new Date(firstRequested).getTime()) / 86400000 : 999;
  const lastDays = lastRequested ? (now - new Date(lastRequested).getTime()) / 86400000 : 999;
  if (growthPct !== undefined) {
    if (growthPct > 80) return 'emerging';
    if (growthPct > 15) return 'growing';
    if (growthPct < -20) return 'declining';
    return 'established';
  }
  if (firstDays < 28) return 'emerging';
  if (lastDays < 7 && mentionCount > 40) return 'growing';
  if (lastDays > 35) return 'declining';
  return 'established';
}

// ── Analytics Table ───────────────────────────────────────────
/**
 * Column definition for AnalyticsTable.
 * `thClass` defaults to `'text-left pr-4'`.
 * `tdClass` defaults to `'pr-4'`.
 * The component always adds `py-2` to th and td.
 */
export interface AnalyticsCol<T> {
  header: string;
  thClass?: string;
  tdClass?: string;
  render: (row: T, index: number) => React.ReactNode;
}

export function AnalyticsTable<T>({
  columns,
  rows,
  maxH = 320,
}: {
  columns: AnalyticsCol<T>[];
  rows: T[];
  maxH?: number;
}) {
  return (
    <div className="overflow-auto" style={{ maxHeight: maxH }}>
      <table className="w-full text-sm">
        <thead className="sticky top-0 z-10 bg-surface-sunken [&_th]:border-b [&_th]:border-hairline">
          <tr className="text-[11px] font-semibold text-muted-foreground">
            {columns.map((col, i) => (
              <th key={i} className={`py-2 whitespace-nowrap ${col.thClass ?? 'text-left pr-4'}`}>
                {col.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className="border-b border-hairline last:border-0 hover:bg-surface-hover transition-colors">
              {columns.map((col, j) => (
                <td key={j} className={`py-2 ${col.tdClass ?? 'pr-4'}`}>
                  {col.render(row, i)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ── Section Header ────────────────────────────────────────────
export function SectionHeader({ title, desc, icon: Icon }: { title: string; desc?: string; icon: React.ComponentType<{ className?: string }> }) {
  return (
    <div className="mt-14 mb-6">
      <div className="flex items-center gap-2.5 mb-2">
        <Icon className="h-5 w-5 text-primary shrink-0" />
        <h3 className="text-lg font-semibold tracking-tight">{title}</h3>
      </div>
      {desc && <p className="text-sm text-muted-foreground leading-snug">{desc}</p>}
      <div className="mt-4 border-b border-border/50" />
    </div>
  );
}

// ── Empty State ───────────────────────────────────────────────
export function EmptyState({ message = 'No data yet for this period' }: { message?: string }) {
  return <div className="flex items-center justify-center h-full min-h-[80px] text-xs text-muted-foreground italic py-8">{message}</div>;
}

// ── Lifecycle Badge ───────────────────────────────────────────
export function LifecycleBadge({ stage }: { stage: string }) {
  const map: Record<string, { label: string; variant: 'success' | 'info' | 'neutral' | 'error' }> = {
    emerging:    { label: 'Emerging',    variant: 'success' },
    growing:     { label: 'Growing',     variant: 'info' },
    established: { label: 'Established', variant: 'neutral' },
    declining:   { label: 'Declining',   variant: 'error' },
  };
  const { label, variant } = map[stage] ?? map.established;
  return <Badge variant={variant}>{label}</Badge>;
}
