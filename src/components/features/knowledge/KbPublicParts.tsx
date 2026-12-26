import React from 'react';
import { Link } from 'react-router-dom';
import { LayoutDashboard, Tag } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { PageBreadcrumbs, type PageHeaderCrumb } from '@/components/shared/PageHeader';

/** The one bar above every public knowledge base and brand page: where you are, and the ways out. */
export const KbPublicBar: React.FC<{ crumbs: PageHeaderCrumb[] }> = ({ crumbs }) => (
  <header className="sticky top-0 z-40 border-b border-hairline bg-background">
    <div className="mx-auto flex min-h-14 max-w-[1380px] items-center justify-between gap-4 px-4 py-2 sm:px-6">
      <div className="min-w-0 text-sm text-muted-foreground"><PageBreadcrumbs crumbs={crumbs} /></div>
      <div className="flex shrink-0 items-center gap-1">
        {!crumbs.some((c) => c.label === 'Brands') && <Button asChild variant="ghost" size="sm"><Link to="/brands"><Tag />Brands</Link></Button>}
        <Button asChild variant="outline" size="sm">
          <Link to="/" aria-label="Back to platform"><LayoutDashboard /><span className="hidden sm:inline">Back to platform</span></Link>
        </Button>
      </div>
    </div>
  </header>
);

/** An article in a list: its title, what it covers, and one quiet fact on the right. */
export const KbArticleRow: React.FC<{ to: string; title: string; summary?: string | null; note?: React.ReactNode; meta?: React.ReactNode }> = ({
  to, title, summary, note, meta,
}) => (
  <Link to={to} className="group flex items-start justify-between gap-5 py-3.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
    <span className="min-w-0">
      <span className="block break-words text-base font-medium leading-snug group-hover:underline">{title}</span>
      {summary && <span className="mt-1 line-clamp-2 text-sm text-muted-foreground">{summary}</span>}
      {note && <span className="mt-1 block text-sm text-muted-foreground">{note}</span>}
    </span>
    {meta && <span className="shrink-0 pt-0.5 text-sm tabular-nums text-muted-foreground">{meta}</span>}
  </Link>
);
