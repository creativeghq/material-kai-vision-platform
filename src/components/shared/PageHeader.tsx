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
  icon: React.ComponentType<{ className?: string }>;
  /**
   * A picture standing in for the icon — a project's cover, a product's photo. Rendered in the
   * same 32px square so the band keeps its height; the icon stays the fallback while it loads
   * or when there is none. Identity, not decoration: the same picture the list card carried.
   */
  thumbnailUrl?: string | null;
  title: string;
  /**
   * The title is a RECORD'S OWN NAME (a project, a quote, a property) rather than a page
   * label — so it renders in the UI sans face instead of the brand slab serif. Aleo is
   * latin-only and CSS font matching is per character, so a mixed-script name like
   * "KEROS HELLAS ΕΤΑΙΡΙΑ ΠΕΡΙΟΡΙΣΜΕΝΗΣ ΕΥΘΥΝΗΣ" otherwise splits into two faces mid-line.
   */
  recordTitle?: boolean;
  subtitle?: string;
  /**
   * Ancestor trail, rendered above the title. A deep record page ("this
   * invoice, inside Finance") is otherwise indistinguishable from a top-level
   * one, and the back button is the only way out.
   */
  breadcrumbs?: PageHeaderCrumb[];
  /** Custom action buttons rendered on the right of the title row (e.g. "New MoodBoard") */
  actions?: React.ReactNode;
  /** Extra content rendered below the title row (e.g. a tab strip or filter bar) */
  children?: React.ReactNode;
}

/** The shared Breadcrumb primitive: nav[aria-label] > ol > li, aria-current on the leaf. */
export function PageBreadcrumbs({ crumbs }: { crumbs?: PageHeaderCrumb[] }) {
  if (!crumbs || crumbs.length === 0) return null;
  return (
    <>
      {(
        <Breadcrumb className="mb-1.5">
          <BreadcrumbList className="gap-1 text-xs sm:gap-1.5">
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
  recordTitle = false,
  subtitle,
  breadcrumbs,
  actions,
  children,
}: PageHeaderProps) {
  const trail = useAdminBreadcrumbs(breadcrumbs, title);
  return (
    <section className="border-b border-[color:var(--page-header-rule)] bg-[hsl(var(--page-header))] px-4 pt-3 sm:px-6">
      <PageBreadcrumbs crumbs={trail} />

      {/* On mobile the actions drop to their own row (and may wrap) so a wide
          primary button is never clipped off the right edge; from sm up it sits
          inline on the right. The title truncates rather than pushing actions
          off-screen. */}
      <div className="flex flex-col gap-2 pb-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        {/* Left: page icon + title */}
        <div className="flex min-w-0 items-center gap-2.5">
          {thumbnailUrl ? (
            <img
              src={thumbnailUrl}
              alt=""
              className="h-8 w-8 shrink-0 rounded-sm border border-hairline bg-surface-sunken object-cover"
            />
          ) : (
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-sm bg-primary/10">
              <Icon className="h-4 w-4 text-primary" />
            </div>
          )}
          <div className="min-w-0">
            <h1
              className={`truncate text-[length:var(--text-page-title)] font-[number:var(--title-weight)] leading-tight tracking-tight text-foreground ${
                recordTitle ? 'font-sans' : 'font-display'
              }`}
            >
              {title}
            </h1>
            {subtitle && (
              <p className="mt-0.5 hidden truncate text-xs text-muted-foreground sm:block">{subtitle}</p>
            )}
          </div>
        </div>

        {/* Right: page-scoped action buttons only — profile + notifications live in
            the top nav. Always allowed to wrap so action-heavy headers (e.g. a
            quote with submit / share / email / download) never overflow at narrow
            and mid widths; on wide screens they stay on one line and align right. */}
        {actions && (
          <div className="flex flex-wrap items-center gap-2 sm:justify-end">{actions}</div>
        )}
      </div>

      {/* A tab strip passed as children sits flush with the header's own bottom
          rule, so the two read as one band rather than two stacked borders. */}
      {children && <div className="-mb-px">{children}</div>}
    </section>
  );
}
