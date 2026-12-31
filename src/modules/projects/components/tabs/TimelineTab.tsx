import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, Circle, FilterX, Loader2, AlertTriangle, Calendar, CheckCircle2, ClipboardCheck, FileText, FolderKanban, GitBranch, Home, MessageCircle, MessageSquare, Palette, Plus, Tag, Trash2, Wallet, type LucideIcon } from 'lucide-react';

import { Card } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { HubEmptyState, HubIconTile } from '@/components/core/hub';
import { useToast } from '@/hooks/use-toast';
import { FilterBar, useFilters } from '@/components/core/filters';
import { buildTimelineFilters, timelineCategoryOf } from './timelineFilters';
import type { ProjectEvent } from '../../services/projectsService';
import { Link } from 'react-router-dom';
import { projectSectionPath } from '../../projectSections';
import { formatDate } from '@/utils/datetime';
import { formatMoney as formatMoneyValue } from '@/utils/decimal';
import { humanizeLabel } from '@/utils/humanize';
import { getErrorMessage } from '@/utils/errorText';
import { listProjectActivity } from '../../services/projectActivityService';

interface TimelineTabProps {
  projectId: string;
}

const EVENT_ICON: Record<string, LucideIcon> = {
  'project.created': FolderKanban,
  'project.status_changed': Tag,
  'project.budget_changed': Wallet,
  'project.deadline_changed': Calendar,
  'room.added': Home,
  'room.removed': Home,
  'moodboard.attached': Palette,
  'moodboard.detached': Palette,
  'quote.attached': FileText,
  'quote.detached': FileText,
  'quote.status_changed': FileText,
  'quote.revised': GitBranch,
  'task.created': Plus,
  'task.completed': CheckCircle2,
  'task.deleted': Trash2,
  'subtask.created': Plus,
  'subtask.completed': CheckCircle2,
  'subtask.deleted': Trash2,
  'request.raised': MessageSquare,
  'request.closed': CheckCircle2,
  'request.client_message': MessageCircle,
  'inspection.created': ClipboardCheck,
  'inspection.signed_off': ClipboardCheck,
  'snag.raised': AlertTriangle,
  'snag.resolved': CheckCircle2,
};

const requestName = (p: Record<string, any>) => `${p.reference ? `${p.reference} · ` : ''}"${p.title}"`;

const describeProjectEvent = (e: ProjectEvent): string => {
  const p = e.payload || {};
  switch (e.event_type) {
    case 'project.created': return `Project created — "${p.name}"`;
    case 'project.status_changed': return `Status changed: ${p.from} → ${p.to}`;
    case 'project.budget_changed': return `Budget changed: ${formatMoney(p.from, p.currency)} → ${formatMoney(p.to, p.currency)}`;
    case 'project.deadline_changed': return `Deadline changed: ${formatDate(p.from)} → ${formatDate(p.to)}`;
    case 'room.added': return `Room added — "${p.name}"${p.room_type ? ` (${p.room_type})` : ''}`;
    case 'room.removed': return `Room removed — "${p.name}"`;
    case 'moodboard.attached': return `Moodboard attached — "${p.title}"`;
    case 'moodboard.detached': return `Moodboard detached — "${p.title}"`;
    case 'quote.attached': return `Quote attached — "${p.name || 'Untitled'}" (${humanizeLabel(p.status)})`;
    case 'quote.detached': return `Quote detached — "${p.name || 'Untitled'}"`;
    case 'quote.status_changed': return `Quote "${p.name || 'Untitled'}": ${p.from} → ${p.to}${p.grand_total ? ` (${formatMoney(p.grand_total, p.currency)})` : ''}`;
    case 'quote.revised': return `Quote revision ${p.revision_number} issued — "${p.name}"`;
    case 'task.created': return `Task created — "${p.title}"`;
    case 'task.completed': return `Task completed — "${p.title}"`;
    case 'task.deleted': return `Task deleted — "${p.title}"`;
    case 'subtask.created': return `Subtask added — "${p.title}"`;
    case 'subtask.completed': return `Subtask completed — "${p.title}"`;
    case 'subtask.deleted': return `Subtask deleted — "${p.title}"`;
    case 'request.raised': return `${humanizeLabel(p.kind)} raised${p.by ? ` by ${p.by}` : ''} — ${requestName(p)}${p.client_visible ? '' : ' (internal)'}`;
    case 'request.closed': {
      const verdict = p.approval_decision || p.review_decision;
      return `Request ${humanizeLabel(p.status).toLowerCase()}${verdict ? ` (${humanizeLabel(verdict).toLowerCase()})` : ''} — ${requestName(p)}`;
    }
    case 'request.client_message': return `${p.by || 'Client'} replied on ${requestName(p)}${p.excerpt ? `: ${p.excerpt}` : ''}`;
    case 'inspection.created': return `Inspection scheduled — "${p.title}"${p.inspection_date ? ` for ${formatDate(p.inspection_date)}` : ''}`;
    case 'inspection.signed_off': return `Inspection signed off — "${p.title}"${p.by ? ` by ${p.by}` : ''}`;
    case 'snag.raised': return `Snag raised — "${p.title}"${p.severity ? ` (${humanizeLabel(p.severity).toLowerCase()})` : ''}`;
    case 'snag.resolved': return `Snag ${humanizeLabel(p.status).toLowerCase() || 'resolved'} — "${p.title}"`;
    default: return humanizeLabel(e.event_type.replace(/\./g, '_'));
  }
};

/** Where a derived event's record lives; trigger-written events have no single target. */
const linkOf = (projectId: string, e: ProjectEvent): string | null => {
  const p = e.payload || {};
  if (p.request_id) return projectSectionPath(projectId, 'requests', { request: String(p.request_id) });
  if (e.event_type.startsWith('inspection.') || e.event_type.startsWith('snag.')) return projectSectionPath(projectId, 'site');
  return null;
};

/** Timeline payloads are untyped JSON, so coerce before handing to the canonical formatter. */
const formatMoney = (v: any, currency: any) => formatMoneyValue(v == null ? null : Number(v), currency || 'EUR');

const dayOf = (iso: string) => {
  const d = new Date(iso);
  return d.toDateString() === new Date().toDateString()
    ? 'Today'
    : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
};
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

/** What happened on a project: icon, day, event. */
export const ProjectActivityList: React.FC<{ projectId: string; events: ProjectEvent[] }> = ({ projectId, events }) => (
  <ul>
    {events.map((e) => {
      const href = linkOf(projectId, e);
      const category = timelineCategoryOf(e.event_type);
      const day = dayOf(e.occurred_at);
      return (
        <li key={e.id} className="grid grid-cols-[36px_minmax(0,1fr)] items-center gap-3.5 border-b border-hairline py-3 sm:grid-cols-[36px_104px_minmax(0,1fr)]">
          <HubIconTile icon={EVENT_ICON[e.event_type] ?? Circle} />
          <span className={`hidden text-sm sm:block ${day === 'Today' ? 'font-medium text-foreground' : 'text-muted-foreground'}`}>{day}</span>
          <span className="min-w-0">
            {href
              ? <Link to={href} className="block break-words text-base hover:underline">{describeProjectEvent(e)}</Link>
              : <span className="block break-words text-base">{describeProjectEvent(e)}</span>}
            <span className="block text-sm text-muted-foreground">
              <span className="sm:hidden">{day}, </span>{timeOf(e.occurred_at)}{category ? ` · ${category}` : ''}
            </span>
          </span>
        </li>
      );
    })}
  </ul>
);

export const TimelineTab: React.FC<TimelineTabProps> = ({ projectId }) => {
  const { toast } = useToast();
  const [events, setEvents] = useState<ProjectEvent[]>([]);
  const [loading, setLoading] = useState(true);

  const filterGroups = useMemo(() => buildTimelineFilters(events, describeProjectEvent), [events]);
  const { values: filterValues, setValues: setFilterValues, filtered: visible, previewCount, reset: resetFilters } =
    useFilters<ProjectEvent>(events, filterGroups);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setEvents(await listProjectActivity(projectId, 200));
    } catch (_err) {
      toast({ title: 'Could not load timeline', description: getErrorMessage(_err), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, [projectId, toast]);

  useEffect(() => { void load(); }, [load]);

  return (
    <div className="space-y-4">
      <FilterBar
        groups={filterGroups}
        values={filterValues}
        onChange={setFilterValues}
        previewCount={previewCount}
        title="Filter activity"
        searchPlaceholder="Search activity…"
      />

      {loading ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 className="h-6 w-6 animate-spin text-primary" />
        </div>
      ) : visible.length === 0 ? (
        <Card className="p-0">
          {events.length === 0 ? (
            <HubEmptyState
              icon={Activity}
              title="No activity yet"
              description="Every change lands here in order: status, budget and deadline changes, rooms, moodboards, quotes and tasks, client requests and their replies, inspections and snags."
            />
          ) : (
            <HubEmptyState
              variant="filtered"
              icon={Activity}
              title="No events match the active filter"
              description="Widen the search or clear a filter to see the rest."
              action={<Button variant="outline" onClick={resetFilters}><FilterX className="h-4 w-4" />Clear filters</Button>}
            />
          )}
        </Card>
      ) : (
        <ProjectActivityList projectId={projectId} events={visible} />
      )}
    </div>
  );
};
