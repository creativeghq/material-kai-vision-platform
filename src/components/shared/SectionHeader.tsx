import React from 'react';
import { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

interface SectionHeaderProps {
  icon?: LucideIcon;
  title: string;
  subtitle?: React.ReactNode;
  /** Right-aligned actions (buttons, filters). */
  actions?: React.ReactNode;
  className?: string;
}

/**
 * Canonical secondary / content header — the single lead-in for a tab or a page section,
 * sitting BELOW the `PageHeader`. This is the "section" tier of the type scale:
 */
export const SectionHeader: React.FC<SectionHeaderProps> = ({ icon: Icon, title, subtitle, actions, className }) => (
  <div className={cn('mb-4 flex flex-wrap items-start justify-between gap-3', className)}>
    <div className="min-w-0">
      <h2 className="flex items-center gap-2 font-sans text-[length:var(--text-section-title)] font-[number:var(--title-weight)] tracking-tight">
        {Icon && <Icon className="h-[1em] w-[1em] shrink-0 text-[hsl(var(--accent-text))]" />}
        {title}
      </h2>
      {subtitle && <p className="mt-0.5 max-w-2xl text-sm text-muted-foreground">{subtitle}</p>}
    </div>
    {actions && <div className="flex min-w-0 flex-wrap items-center gap-2">{actions}</div>}
  </div>
);

export default SectionHeader;
