import React, { useState } from 'react';
import {
  DndContext, DragOverlay, KeyboardSensor, PointerSensor, pointerWithin, useDraggable, useDroppable,
  useSensor, useSensors, type DragEndEvent, type DragStartEvent,
} from '@dnd-kit/core';
import { FileText, GripVertical } from 'lucide-react';

import { formatMoney } from '@/utils/decimal';
import { formatDate, fromLocalISODate } from '@/utils/datetime';
import type { LeadStatus } from '@/modules/crm/leadVocabulary';
import { CRM_LEAD_STATUSES, type LeadStatusOption, type ListedLead } from './leadListSource';

interface Props {
  leads: ListedLead[];
  /** The columns, left to right. Defaults to the CRM's statuses. */
  statuses?: readonly LeadStatusOption[];
  readOnly?: boolean;
  quoteCounts: Map<string, number>;
  today: string;
  onOpen: (lead: ListedLead) => void;
  onMove: (lead: ListedLead, to: string) => void;
}

const BOARD_ORDER: LeadStatus[] = ['new', 'contacted', 'quoted', 'won', 'converted', 'lost'];
const CRM_COLUMNS = BOARD_ORDER.flatMap((v) => CRM_LEAD_STATUSES.filter((s) => s.value === v));

export const LeadsBoard: React.FC<Props> = ({ leads, statuses = CRM_COLUMNS, readOnly = false, quoteCounts, today, onOpen, onMove }) => {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor),
  );
  const dragging = draggingId ? leads.find((l) => l.id === draggingId) ?? null : null;

  const onDragEnd = (evt: DragEndEvent) => {
    setDraggingId(null);
    const to = evt.over ? String(evt.over.id) : null;
    const lead = leads.find((l) => l.id === String(evt.active.id));
    if (!to || !lead || lead.status === to || !statuses.some((s) => s.value === to)) return;
    onMove(lead, to);
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={pointerWithin}
      onDragStart={(e: DragStartEvent) => setDraggingId(String(e.active.id))}
      onDragCancel={() => setDraggingId(null)}
      onDragEnd={onDragEnd}
    >
      <div className="flex gap-3 overflow-x-auto pb-2">
        {statuses.map(({ value: status, label, open }) => {
          const column = leads.filter((l) => l.status === status);
          const totals = new Map<string, number>();
          for (const l of column) {
            if (l.estimated_value) totals.set(l.currency || 'EUR', (totals.get(l.currency || 'EUR') ?? 0) + l.estimated_value);
          }
          return (
            <StatusColumn key={status} status={status} label={label} count={column.length} totals={totals} isDragging={draggingId !== null}>
              {column.map((l) => (
                <LeadCard
                  key={l.id} lead={l} quotes={quoteCounts.get(l.id) ?? 0}
                  overdue={!!l.follow_up_on && open && l.follow_up_on < today}
                  locked={readOnly || l.status === 'converted'}
                  onOpen={() => onOpen(l)}
                />
              ))}
            </StatusColumn>
          );
        })}
      </div>
      <DragOverlay dropAnimation={null}>
        {dragging && (
          <div className="w-[248px] rotate-1 rounded-md border border-primary bg-card p-2.5 shadow-overlay">
            <div className="truncate text-sm font-semibold">{dragging.name}</div>
            <div className="mt-0.5 truncate text-[11px] text-muted-foreground">{dragging.title ?? '—'}</div>
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
};

const StatusColumn: React.FC<{
  status: string; label: string; count: number; totals: Map<string, number>; isDragging: boolean; children: React.ReactNode;
}> = ({ status, label, count, totals, isDragging, children }) => {
  const { setNodeRef, isOver } = useDroppable({ id: status });
  return (
    <div className="w-[248px] shrink-0">
      <div className="mb-2 flex items-center justify-between gap-2 px-1">
        <span className="text-xs font-semibold">{label}</span>
        <span className="text-right text-[10px] text-muted-foreground tabular-nums">
          {count}{[...totals.entries()].filter(([, v]) => v > 0).map(([ccy, v]) => ` · ${formatMoney(v, ccy, { decimals: 0, maxDecimals: 0 })}`).join('')}
        </span>
      </div>
      <div
        ref={setNodeRef}
        className={[
          'min-h-[80px] space-y-2 rounded-md p-1 transition-colors',
          isOver ? 'bg-primary/[0.08] outline outline-2 outline-primary' : isDragging ? 'outline-dashed outline-1 outline-hairline' : '',
        ].join(' ')}
      >
        {children}
        {count === 0 && !isDragging && (
          <div className="rounded-md border border-dashed border-hairline py-6 text-center text-[11px] text-muted-foreground">—</div>
        )}
      </div>
    </div>
  );
};

const LeadCard: React.FC<{ lead: ListedLead; quotes: number; overdue: boolean; locked: boolean; onOpen: () => void }> = ({ lead, quotes, overdue, locked, onOpen }) => {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: lead.id, disabled: locked });
  return (
    <div
      ref={setNodeRef}
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => { if (e.key === 'Enter') onOpen(); }}
      className={`dashboard-card panel-interactive cursor-pointer p-2.5 ${isDragging ? 'opacity-40' : ''}`}
    >
      <div className="flex items-start gap-1">
        {!locked && (
          <button
            type="button"
            className="mt-0.5 shrink-0 cursor-grab touch-none text-muted-foreground hover:text-foreground active:cursor-grabbing"
            aria-label={`Drag ${lead.name} to another status`}
            onClick={(e) => e.stopPropagation()}
            {...listeners}
            {...attributes}
          >
            <GripVertical className="h-3.5 w-3.5" />
          </button>
        )}
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold">{lead.name}</div>
          <div className="mt-0.5 truncate text-[11px] text-muted-foreground">{lead.title ?? lead.email ?? '—'}</div>
          <div className="mt-1.5 flex items-center gap-2 text-[11px] text-muted-foreground">
            {lead.estimated_value != null && (
              <span className="tabular-nums">{formatMoney(lead.estimated_value, lead.currency, { decimals: 0, maxDecimals: 0 })}</span>
            )}
            {quotes > 0 && <span className="inline-flex items-center gap-0.5"><FileText className="h-3 w-3" />{quotes}</span>}
            {lead.follow_up_on && (
              <span className={overdue ? 'text-[hsl(var(--error))]' : undefined}>{formatDate(fromLocalISODate(lead.follow_up_on))}</span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
