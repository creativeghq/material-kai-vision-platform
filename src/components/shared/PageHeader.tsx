import React from 'react';
import { Link, useLocation } from 'react-router-dom';

import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/core/ui/breadcrumb';
import { cn } from '@/lib/utils';
import { HubHeaderFigures, type HubFigure } from '@/components/core/hub/HubFigures';

/** Every page under /admin/* is a child of the admin dashboard; give it the way back unless it names its own trail. */
export function useAdminBreadcrumbs(crumbs: PageHeaderCrumb[] | undefined, title: string): PageHeaderCrumb[] | undefined {
  const { pathname } = useLocation();
  if (crumbs && crumbs.length > 0) return crumbs;
  return pathname.startsWith('/admin/') ? [{ label: 'Admin', to: '/admin' }, { label: title }] : crumbs;
}

export interface PageHeaderCrumb {
  label: string;
  /** Omit on the current page — a crumb with no `to` renders as plain text. */
  to?: string;
}

interface PageHeaderProps {
  icon: React.ComponentType<{ className?: string; 'aria-hidden'?: React.AriaAttributes['aria-hidden'] }>;
  /**
   * A picture standing in for the icon — a project's cover, a product's photo. Rendered in the
   * same 32px square so the band keeps its height; the icon stays the fallback while it loads
   * or when there is none. Identity, not decoration: the same picture the list card carried.
   */
  thumbnailUrl?: string | null;
  title: string;
  subtitle?: React.ReactNode;
  /**
   * Ancestor trail, rendered above the title. A deep record page ("this
   * invoice, inside Finance") is otherwise indistinguishable from a top-level
   * one, and the back button is the only way out.
   */
  breadcrumbs?: PageHeaderCrumb[];
  /** The record's status, beside its title. */
  badges?: React.ReactNode;
  figures?: HubFigure[];
  /** Custom action buttons rendered on the right of the title row (e.g. "New MoodBoard") */
  actions?: React.ReactNode;
  /** One short line instead of the tall band, for a page that is a working tool (Inbox). */
  compact?: boolean;
  /** Extra content rendered below the title row (e.g. a tab strip or filter bar) */
  children?: React.ReactNode;
}

/** The shared Breadcrumb primitive: nav[aria-label] > ol > li, aria-current on the leaf. */
export function PageBreadcrumbs({ crumbs }: { crumbs?: PageHeaderCrumb[] }) {
  if (!crumbs || crumbs.length === 0) return null;
  return (
    <>
      {(
        <Breadcrumb>
          <BreadcrumbList className="gap-1 text-sm sm:gap-1.5">
            {crumbs.map((crumb, i) => (
              <React.Fragment key={`${crumb.label}-${i}`}>
                {i > 0 && <BreadcrumbSeparator className="opacity-60" />}
                <BreadcrumbItem className="min-w-0">
                  {crumb.to ? (
                    <BreadcrumbLink asChild className="truncate hover:text-primary hover:underline">
                      <Link to={crumb.to}>{crumb.label}</Link>
                    </BreadcrumbLink>
                  ) : (
                    <BreadcrumbPage className="truncate">{crumb.label}</BreadcrumbPage>
                  )}
                </BreadcrumbItem>
              </React.Fragment>
            ))}
          </BreadcrumbList>
        </Breadcrumb>
      )}
    </>
  );
}

/** PAGE HEADER — the identity band at the top of every page. */
export function PageHeader({
  icon: Icon,
  thumbnailUrl,
  title,
  subtitle,
  breadcrumbs,
  badges,
  figures,
  actions,
  compact = false,
  children,
}: PageHeaderProps) {
  const trail = useAdminBreadcrumbs(breadcrumbs, title);
  const hasTrail = !!trail && trail.length > 0;
  if (compact) {
    return (
      <section className="page-head px-4 pt-4 sm:px-6">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 pb-2">
          <h1 className="flex items-center gap-2 text-xl font-semibold leading-none tracking-tight">
            <Icon className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />{title}
          </h1>
          {badges}
          {actions && <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">{actions}</div>}
        </div>
        {children}
      </section>
    );
  }
  return (
    <section className="page-head px-4 pt-5 sm:px-6 sm:pt-7">
      {/* The title wraps rather than truncating; actions drop under it when there is no room beside it. */}
      <div className={cn('flex flex-wrap items-end justify-between gap-x-7 gap-y-4', children ? 'pb-7' : 'pb-2')}>
        <div className="flex min-w-0 flex-[1_1_min(26rem,100%)] items-start gap-4">
          {thumbnailUrl && (
            <img src={thumbnailUrl} alt="" className="h-14 w-14 shrink-0 rounded-xs bg-tile object-cover sm:h-[4.5rem] sm:w-[4.5rem]" />
          )}
          <div className="min-w-0">
            <div className="mb-2.5 flex items-center gap-2 text-base leading-snug text-muted-foreground">
              <Icon className="h-[18px] w-[18px] shrink-0 text-primary" aria-hidden="true" />
              {hasTrail ? <PageBreadcrumbs crumbs={trail} /> : subtitle && <div className="min-w-0">{subtitle}</div>}
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <h1 className="max-w-[22em] text-balance break-words text-[length:var(--text-page-title)] font-[number:var(--title-weight)] leading-[1.05] tracking-[-0.035em] text-foreground">
              {title}
            </h1>
            {badges && <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">{badges}</div>}
            </div>
            {hasTrail && subtitle && <div className="mt-3 max-w-[34em] text-base leading-[1.4] sm:text-[1.1875rem]">{subtitle}</div>}
          </div>
        </div>

        <div data-header-figures className="empty:hidden">
          {figures && figures.length > 0 && <HubHeaderFigures figures={figures} />}
        </div>

        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>

      {children && <div className="-mb-px">{children}</div>}
    </section>
  );
}
