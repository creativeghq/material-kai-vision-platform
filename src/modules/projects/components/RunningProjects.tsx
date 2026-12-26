import React, { useState } from 'react';
import { ArrowRight, CalendarClock, FileText, History, Lightbulb, Palette, type LucideIcon } from 'lucide-react';
import { useNavigate } from 'react-router-dom';

import { HubMaterialSlabs } from '@/components/core/hub';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { formatDate, timeAgo } from '@/utils/datetime';
import { formatMoney } from '@/utils/decimal';
import type { ProjectWithClient } from '../services/projectsService';
import { PROJECT_STATUS_BADGE, PROJECT_STATUS_LABELS } from '../projectStatus';
import type { ResolvedProjectCover } from '../utils/projectCover';
import { budgetFigures, daysUntil, describeDeadline, projectClientLabel } from '../utils/projectPresentation';
import { projectCoverSrc } from './ProjectCard';

const MAX_SLABS = 6;
const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
const count = (n: number) => WORDS[n] ?? String(n);

export const isRunning = (p: ProjectWithClient) => p.status === 'planning' || p.status === 'in_progress' || p.status === 'on_hold';

/** Soonest deadline in front, then the ones touched last. */
export function runningProjects(projects: ProjectWithClient[]): ProjectWithClient[] {
  return projects.filter(isRunning).sort((a, b) =>
    (a.deadline ?? '9999').localeCompare(b.deadline ?? '9999') || b.last_activity_at.localeCompare(a.last_activity_at));
}

export function projectsHeadline(running: ProjectWithClient[]): string {
  if (running.length === 0) return 'Projects';
  const lead = `${count(running.length)} open ${running.length === 1 ? 'project' : 'projects'}`;
  const days = running.map((p) => daysUntil(p.deadline)).filter((d): d is number => d !== null);
  const late = days.filter((d) => d < 0).length;
  if (late > 0) return `${lead}, ${count(late).toLowerCase()} past the deadline.`;
  const soon = days.filter((d) => d <= 7).length;
  return soon > 0 ? `${lead}, ${count(soon).toLowerCase()} due within a week.` : `${lead}.`;
}

const wholeMoney = (n: number, currency: string) => formatMoney(n, currency, { decimals: 0, maxDecimals: 0 });

function advice(p: ProjectWithClient): string | null {
  const { overBudget } = budgetFigures(p);
  const days = daysUntil(p.deadline);
  if (overBudget) return 'What is spent and on order is more than the budget.';
  if (days !== null && days < 0) return `The deadline passed ${days === -1 ? 'yesterday' : `${Math.abs(days)} days ago`} and the project is still open.`;
  if (p.status === 'on_hold') return 'On hold. Nothing moves until it is started again.';
  if (!projectClientLabel(p).label) return 'No client yet. Quotes and invoices need one.';
  if (p.accepted_quote_count === 0) return 'No accepted quote yet.';
  return null;
}

const Fact: React.FC<{ icon: LucideIcon; label: string; children: React.ReactNode }> = ({ icon: Icon, label, children }) => (
  <div className="flex items-center justify-between gap-4 border-t border-hairline py-2.5 text-sm">
    <dt className="flex items-center gap-2.5"><Icon className="h-4 w-4" aria-hidden="true" />{label}</dt>
    <dd className="text-right text-muted-foreground">{children}</dd>
  </div>
);

/** Open projects as slabs of their own cover, taller for a bigger budget, with the chosen one beside them. */
export const RunningProjects: React.FC<{
  projects: ProjectWithClient[];
  coverFor: (p: ProjectWithClient) => ResolvedProjectCover;
}> = ({ projects, coverFor }) => {
  const navigate = useNavigate();
  const [picked, setPicked] = useState<string | null>(null);
  const shown = projects.slice(0, MAX_SLABS);
  const chosen = shown.find((p) => p.id === picked) ?? shown[0];
  if (!chosen) return null;

  const anyBudget = shown.some((p) => budgetFigures(p).budget > 0);
  const f = budgetFigures(chosen);
  const tip = advice(chosen);
  const more = projects.length - shown.length;

  return (
    <div className="columns-ruled xl:grid-cols-[minmax(0,2.3fr)_minmax(320px,1fr)]">
      <section aria-label="Open projects" className="min-w-0">
        <HubMaterialSlabs
          slabs={shown.map((p) => {
            const { budget } = budgetFigures(p);
            const deadline = describeDeadline(p.deadline);
            return {
              id: p.id,
              imageUrl: projectCoverSrc(coverFor(p), 600),
              amount: anyBudget ? budget : 1,
              value: budget > 0 ? wholeMoney(budget, p.budget_currency) : anyBudget ? 'No budget' : PROJECT_STATUS_LABELS[p.status],
              title: p.name,
              note: deadline?.label ?? 'No deadline',
              attention: deadline !== null && deadline.tone !== 'normal',
            };
          })}
          selectedId={chosen.id}
          onSelect={setPicked}
          caption={`${anyBudget ? 'Taller slabs have a bigger budget. ' : ''}The soonest deadline stands on the left.${more > 0 ? ` ${more} more in the table below.` : ''}`}
        />
      </section>

      <section aria-live="polite" aria-label="Chosen project" className="dashboard-card flex min-w-0 flex-col gap-4 p-[26px]">
        <div>
          <div className="flex items-center justify-between gap-3 text-sm text-muted-foreground">
            <span className="truncate">{chosen.category?.label ?? 'No category'}</span>
            <Badge variant={PROJECT_STATUS_BADGE[chosen.status]}>{PROJECT_STATUS_LABELS[chosen.status]}</Badge>
          </div>
          <h2 className="mt-1 break-words text-[length:var(--text-panel-title)] font-medium leading-tight tracking-tight">{chosen.name}</h2>
          <p className="text-base text-muted-foreground">{projectClientLabel(chosen).label ?? 'No client yet'}</p>
        </div>
        {f.budget > 0 && (
          <div className="flex flex-wrap gap-x-7 gap-y-3">
            <div>
              <p className="text-3xl font-medium leading-tight tracking-tight tabular-nums">{wholeMoney(f.budget, chosen.budget_currency)}</p>
              <p className="text-sm text-muted-foreground">Budget</p>
            </div>
            <div>
              <p className="text-3xl font-medium leading-tight tracking-tight tabular-nums">{f.pct === null ? '—' : `${f.pct}%`}</p>
              <p className="text-sm text-muted-foreground">
                Used{f.actual === null ? ', amount unknown' : `, ${wholeMoney(f.actual, chosen.budget_currency)}`}
              </p>
            </div>
          </div>
        )}
        <dl>
          <Fact icon={CalendarClock} label="Deadline">{formatDate(chosen.deadline)}</Fact>
          <Fact icon={Palette} label="Moodboards">{chosen.moodboard_count}</Fact>
          <Fact icon={FileText} label="Accepted Quotes">{chosen.accepted_quote_count}</Fact>
          <Fact icon={History} label="Last Activity">{timeAgo(chosen.last_activity_at)}</Fact>
        </dl>
        {tip && (
          <p className="flex gap-2.5 rounded-[14px] bg-[hsl(var(--accent-soft))] px-[18px] py-[15px] text-sm leading-relaxed">
            <Lightbulb className="mt-0.5 h-[18px] w-[18px] shrink-0 text-primary" aria-hidden="true" />
            {tip}
          </p>
        )}
        <Button className="self-start" onClick={() => navigate(`/projects/${chosen.id}`)}><ArrowRight className="h-4 w-4" />Open project</Button>
      </section>
    </div>
  );
};
