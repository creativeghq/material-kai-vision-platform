import type { ProjectWithClient } from '../services/projectsService';
import { daysUntil } from './projectPresentation';

const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
const count = (n: number) => WORDS[n] ?? String(n);

const isRunning = (p: ProjectWithClient) => p.status === 'planning' || p.status === 'in_progress' || p.status === 'on_hold';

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
