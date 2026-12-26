/**
 * How a project row is READ on a list surface — the client line, the deadline verdict, the
 * budget figures. The card and the table render the same row two ways and must not disagree
 * about what it says, so both format from here.
 */
import { formatDate } from '@/utils/datetime';
import type { ProjectWithClient } from '../services/projectsService';
import type { ProjectCoverInput } from './projectCover';

/** The fields the cover ladder reads, lifted off a project row. */
export function projectCoverInput(p: ProjectWithClient): ProjectCoverInput {
  return {
    name: p.name,
    description: p.description,
    categoryKey: p.category?.key ?? null,
    categoryLabel: p.category?.label ?? null,
    roomTypes: p.rooms?.map((r) => r.room_type) ?? null,
    cover_image_url: p.cover_image_url,
  };
}

export interface ProjectClientLabel {
  kind: 'company' | 'contact' | null;
  label: string | null;
}

export function projectClientLabel(p: ProjectWithClient): ProjectClientLabel {
  if (p.client_company?.name) return { kind: 'company', label: p.client_company.name };
  if (p.client_contact) {
    const c = p.client_contact;
    const name = c.name || [c.first_name, c.last_name].filter(Boolean).join(' ').trim() || c.email || null;
    return { kind: 'contact', label: name };
  }
  return { kind: null, label: null };
}

/** Whole days from the viewer's local midnight to the deadline; null without one. */
export function daysUntil(date: string | null | undefined): number | null {
  if (!date) return null;
  const target = new Date(date);
  if (Number.isNaN(target.getTime())) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
}

export type DeadlineTone = 'overdue' | 'soon' | 'normal';

export interface DeadlineVerdict {
  label: string;
  tone: DeadlineTone;
  days: number;
}

/**
 * The deadline as a verdict, not a date: overdue and this-week are what a list is scanned
 * for; a date further out is just a date.
 */
export function describeDeadline(deadline: string | null | undefined): DeadlineVerdict | null {
  const days = daysUntil(deadline);
  if (days === null || !deadline) return null;
  if (days < 0) return { label: `${Math.abs(days)}d overdue`, tone: 'overdue', days };
  if (days === 0) return { label: 'Due Today', tone: 'soon', days };
  if (days <= 7) return { label: `${days}d left`, tone: 'soon', days };
  return { label: `Due ${formatDate(deadline)}`, tone: 'normal', days };
}

export const DEADLINE_TONE_CLASS: Record<DeadlineTone, string> = {
  overdue: 'text-destructive',
  soon: 'text-primary',
  normal: 'text-muted-foreground',
};

export interface BudgetFigures {
  budget: number;
  /** Job cost (actual + committed, net); null = unknown (read failed, hidden or mixed currency). */
  actual: number | null;
  pct: number | null;
  overBudget: boolean;
}

/**
 * Formats `get_projects_budget_spend` (the Money card's cost) against the budget. It never reads
 * `actual_amount`, which is accepted quotes incl. VAT, not spend.
 */
export function budgetFigures(p: Pick<ProjectWithClient, 'budget_amount' | 'spend'>): BudgetFigures {
  const budget = Number(p.budget_amount) || 0;
  const actual = p.spend?.spent ?? null;
  const pct = budget > 0 && p.spend?.used_pct != null ? Math.min(100, Math.round(p.spend.used_pct)) : null;
  return { budget, actual, pct, overBudget: p.spend?.over_budget === true };
}

function opening(status: ProjectWithClient['status'], who: string): string {
  switch (status) {
    case 'planning': return `Being planned${who}.`;
    case 'in_progress': return `In progress${who}.`;
    case 'on_hold': return `On hold${who}.`;
    case 'completed': return `Completed${who}.`;
    default: return `Archived${who}.`;
  }
}

/** The project in one or two sentences, from its own record. */
export function projectSummary(p: ProjectWithClient): string {
  const client = projectClientLabel(p).label;
  const done = p.status === 'completed' || p.status === 'archived';
  const days = daysUntil(p.deadline);
  const when = days === null || done ? null
    : days < 0 ? `${Math.abs(days)} ${days === -1 ? 'day' : 'days'} past the deadline.`
      : days === 0 ? 'The deadline is today.'
        : `${days} ${days === 1 ? 'day' : 'days'} to the deadline.`;
  return [opening(p.status, client ? ` for ${client}` : ', no client yet'), when].filter(Boolean).join(' ');
}
