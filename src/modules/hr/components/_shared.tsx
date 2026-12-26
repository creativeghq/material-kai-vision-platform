// Shared, design-system-compliant building blocks for the HR sections.
import React from 'react';
import type { LucideIcon } from 'lucide-react';
import { SectionHeader as SharedSectionHeader } from '@/components/shared/SectionHeader';
import { HubEmptyState, HubStatTile } from '@/components/core/hub';
import { formatMoney } from '@/utils/decimal';
import { statusBadgeVariant } from '@/utils/recordDisplay';

/**
 * Currency formatter for the HR sections — now a thin adapter over the canonical `formatMoney`
 * rather than a third implementation. It kept its own: browser locale (so the grouping changed with
 * the viewer's language) and a trailing currency CODE, so a payroll figure read "1,234.56 EUR"
 * while the same amount everywhere else read "€1,234.56". The API is unchanged.
 *
 * `minDecimals` defaults to 2 (accounting-style); pass 0 for payroll totals that read cleaner whole.
 * `nullDash` shows "—" for null instead of 0.
 */
export function hrMoney(
  n: number | null | undefined,
  currency: string,
  opts: { minDecimals?: number; nullDash?: boolean } = {},
): string {
  if (n == null && !opts.nullDash) return formatMoney(0, currency, { decimals: opts.minDecimals ?? 2 });
  return formatMoney(n, currency, { decimals: opts.minDecimals ?? 2 });
}

export function HrStat({ label, value, hint, help }: { label: string; value: React.ReactNode; hint?: string; help: string }) {
  return <HubStatTile label={label} value={value} note={hint} help={help} />;
}

export function SectionHeader({ icon, title, subtitle, actions }: { icon: LucideIcon; title: string; subtitle?: string; actions?: React.ReactNode }) {
  return <SharedSectionHeader icon={icon} title={title} subtitle={subtitle} actions={actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>} />;
}

/** Read a File as base64 (no data: prefix) — HR uploads go through hr-api (service role), since the
 *  pdf-documents bucket refuses client writes outside the caller's own uid/ prefix. */
export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(new Error('Could not read file'));
    r.readAsDataURL(file);
  });
}

export const FILING_STATUS_LABELS: Record<string, string> = { draft: 'Draft', submitted: 'Filed', failed: 'Failed' };
/** `submitted` means "filed with the Ministry" here, which is the good outcome. */
export const filingVariant = (status: string) => (status === 'submitted' ? 'success' : statusBadgeVariant(status));

/**
 * HR's empty state — now a thin adapter over the platform `HubEmptyState` rather than a second
 * implementation of one.
 */
export function EmptyState({
  icon,
  title,
  hint,
  action,
  variant,
}: {
  icon?: LucideIcon;
  title: string;
  hint?: string;
  action?: React.ReactNode;
  variant?: 'empty' | 'filtered';
}) {
  return <HubEmptyState icon={icon} title={title} description={hint} action={action} variant={variant} />;
}
