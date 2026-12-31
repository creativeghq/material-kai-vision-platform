/** PROJECT CARD — one project on the /projects grid. */
import React from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Building2,
  Calendar,
  Clock,
  FileText,
  Palette,
  User as UserIcon,
} from 'lucide-react';

import { Badge } from '@/components/core/ui/badge';
import { Progress } from '@/components/core/ui/progress';
import { cn } from '@/lib/utils';
import { formatMoney } from '@/utils/decimal';
import { timeAgo } from '@/utils/datetime';
import { getOptimizedImageUrl, type ImagePreset } from '@/utils/imageUrl';
import type { ProjectWithClient } from '../services/projectsService';
import { PROJECT_STATUS_BADGE, PROJECT_STATUS_LABELS } from '../projectStatus';
import type { ResolvedProjectCover } from '../utils/projectCover';
import {
  DEADLINE_TONE_CLASS,
  budgetFigures,
  describeDeadline,
  projectClientLabel,
} from '../utils/projectPresentation';

interface ProjectCardProps {
  project: ProjectWithClient;
  cover: ResolvedProjectCover;
}

/** Library covers are static app assets; only storage URLs go through the image proxy. */
export function projectCoverSrc(cover: ResolvedProjectCover, size: ImagePreset): string {
  return cover.source === 'library' ? cover.src : getOptimizedImageUrl(cover.src, size);
}

export const ProjectCard: React.FC<ProjectCardProps> = ({ project: p, cover }) => {
  const client = projectClientLabel(p);
  const deadline = describeDeadline(p.deadline);
  const { budget, actual, pct, overBudget } = budgetFigures(p);
  const shared = p.is_mine === false;

  return (
    <Link
      to={`/projects/${p.id}`}
      className="group block h-full rounded-[var(--radius-panel)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background"
    >
      <article className="dashboard-card panel-interactive flex p-0 h-full flex-col overflow-hidden">
        {/* Cover */}
        <div className="relative aspect-[16/9] w-full overflow-hidden bg-surface-sunken">
          <img
            src={projectCoverSrc(cover, 'preview')}
            alt=""
            loading="lazy"
            decoding="async"
            className="h-full w-full object-cover"
          />
        </div>

        {/* Body */}
        <div className="flex flex-1 flex-col gap-1.5 p-5">
          <div className="flex items-center justify-between gap-2">
            <Badge variant={PROJECT_STATUS_BADGE[p.status]}>{PROJECT_STATUS_LABELS[p.status]}</Badge>
            {shared && (
              <Badge variant="neutral" title={p.owner_name ? `Owned by ${p.owner_name}` : 'Shared with you'}>Shared</Badge>
            )}
          </div>
          {(p.category?.label || shared) && (
            <p className="flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground">
              {p.category?.label && <span className="truncate">{p.category.label}</span>}
              {p.category?.label && shared && <span aria-hidden="true">·</span>}
              {shared && <span className="truncate font-normal">Owned by {p.owner_name ?? 'someone else'}</span>}
            </p>
          )}
          <h3 className="line-clamp-2 text-lg font-medium leading-snug text-foreground">
            {p.name}
          </h3>
          {client.label && (
            <p className="flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground">
              {client.kind === 'company'
                ? <Building2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                : <UserIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
              <span className="truncate">{client.label}</span>
            </p>
          )}

          <div className="mt-auto pt-2">
            {budget > 0 ? (
              <>
                <div className="flex items-baseline justify-between gap-2 text-sm tabular-nums">
                  <span className="font-medium text-foreground">{actual === null ? '—' : formatMoney(actual, p.budget_currency)}</span>
                  <span className={cn('text-muted-foreground', overBudget && 'font-semibold text-destructive')}>
                    {pct === null ? '—' : `${pct}%`} of {formatMoney(budget, p.budget_currency)}
                  </span>
                </div>
                <Progress
                  value={pct ?? 0}
                  aria-label={pct === null ? 'Budget used unknown' : `${pct}% of budget used`}
                  className={cn('mt-1.5 h-1', overBudget && '[&>div]:bg-destructive')}
                />
              </>
            ) : (
              <p className="text-sm text-muted-foreground">No budget set</p>
            )}
          </div>
        </div>

        {/* Footer */}
        <footer className="flex items-center gap-3 border-t border-hairline bg-surface-sunken px-5 py-2.5 text-sm text-muted-foreground tabular-nums">
          <span className="inline-flex items-center gap-1" title="Moodboards">
            <Palette className="h-3.5 w-3.5" aria-hidden="true" />
            {p.moodboard_count}
          </span>
          <span className="inline-flex items-center gap-1" title="Accepted quotes">
            <FileText className="h-3.5 w-3.5" aria-hidden="true" />
            {p.accepted_quote_count}
          </span>
          {deadline ? (
            <span className={cn('ml-auto inline-flex items-center gap-1 font-medium', DEADLINE_TONE_CLASS[deadline.tone])}>
              {deadline.tone === 'overdue'
                ? <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                : <Calendar className="h-3.5 w-3.5" aria-hidden="true" />}
              {deadline.label}
            </span>
          ) : (
            <span className="ml-auto inline-flex items-center gap-1" title="Last Activity">
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
              {timeAgo(p.last_activity_at)}
            </span>
          )}
        </footer>
      </article>
    </Link>
  );
};
