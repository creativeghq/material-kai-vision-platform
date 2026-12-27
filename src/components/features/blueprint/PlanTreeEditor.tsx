import React from 'react';
import { Plus, Trash2, Sigma, Circle, CheckCircle2, Layers } from 'lucide-react';
import { Input } from '@/components/core/ui/input';
import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import { Switch } from '@/components/core/ui/switch';
import { formatMoney, parseDecimalOr } from '@/utils/decimal';
import { evaluateFormula } from '@/utils/blueprintFormula';
import { UnitSelect } from '@/components/features/blueprint/UnitSelect';
import type { ProjectPlanItem } from '@/services/projectPlansService';

/**
 * Editable scope-of-works tree (sections → tasks). Presentational: all edits are
 * emitted via callbacks; the parent persists + reprices (the engine is the
 * authoritative price writer). Resolved unit_price/line_total are read-only.
 */
export interface PlanTreeEditorProps {
  items: ProjectPlanItem[];
  currency: string;
  subtotal: number;
  busy?: boolean;
  onPatch: (id: string, patch: Partial<ProjectPlanItem>) => void;
  onDelete: (id: string) => void;
  onAddTask: (sectionId: string) => void;
  onAddSection: () => void;
  /** Select one member of an option_group (single-select within the group). */
  onSelectOption?: (item: ProjectPlanItem) => void;
  /** Open the premade-section library picker (build the plan from parts). */
  onAddFromLibrary?: () => void;
  /**
   * Derived composition variables, so a line carrying `suggests_quantity` can say what the layout
   * implies — two corner mechanisms for two corner units. Absent = no hints, never an error.
   */
  vars?: Record<string, number>;
}

function money(n: number, currency: string) {
  return formatMoney(Number(n ?? 0), currency);
}

export function PlanTreeEditor({ items, currency, subtotal, busy, onPatch, onDelete, onAddTask, onAddSection, onSelectOption, onAddFromLibrary, vars }: PlanTreeEditorProps) {
  /** What the composition implies this quantity should be. Null when the line does not say. */
  const suggestionFor = (it: ProjectPlanItem): number | null => {
    if (!it.suggests_quantity || !vars) return null;
    const r = evaluateFormula(it.suggests_quantity, vars);
    return r.ok ? r.value : null;
  };
  const sections = items.filter((i) => i.kind === 'section').sort((a, b) => a.sort_order - b.sort_order);
  const tasksOf = (sectionId: string) => items.filter((i) => i.kind === 'task' && i.parent_id === sectionId).sort((a, b) => a.sort_order - b.sort_order);
  const looseTasks = items.filter((i) => i.kind === 'task' && (!i.parent_id || !sections.find((s) => s.id === i.parent_id)));

  const TaskRow = ({ it, optionMode }: { it: ProjectPlanItem; optionMode?: boolean }) => {
    // Zone lines are regenerated on every reprice, so an edit here would be thrown away.
    const off = busy || it.source === 'composition';
    return (
    <div className="rounded-md border border-border/60 bg-background/40 px-2 py-1.5">
      <div className="flex flex-wrap items-center gap-2">
        {optionMode ? (
          <button type="button" disabled={off} onClick={() => onSelectOption?.(it)} className="shrink-0" title="Select this option">
            {it.is_selected ? <CheckCircle2 className="h-4 w-4 text-primary" /> : <Circle className="h-4 w-4 text-muted-foreground" />}
          </button>
        ) : (
          <Switch aria-label="Include this line" checked={it.is_selected} disabled={off} onCheckedChange={(v) => onPatch(it.id, { is_selected: v })} />
        )}
        <Input
          className="h-8 min-w-40 flex-1"
          defaultValue={it.label}
          disabled={off}
          onBlur={(e) => { if (e.target.value !== it.label) onPatch(it.id, { label: e.target.value }); }}
        />
        <UnitSelect className="w-40 shrink-0" value={it.unit} disabled={off} onChange={(u) => { if (u !== it.unit) onPatch(it.id, { unit: u }); }} />
        {it.is_allowance ? (
          <Input
            className="h-8 w-24 text-right"
            defaultValue={String(it.allowance_amount ?? 0)}
            disabled={off}
            onBlur={(e) => { const v = parseDecimalOr(e.target.value, it.allowance_amount ?? 0); if (v !== it.allowance_amount) onPatch(it.id, { allowance_amount: v }); }}
          />
        ) : (
          <div className="w-20 flex items-center">
            <Input
              className="h-8 w-20 text-right"
              defaultValue={String(it.quantity ?? 0)}
              disabled={off || !!it.quantity_formula}
              title={it.source === 'composition' ? 'Set in the zones above' : it.quantity_formula ? `Driven by formula: ${it.quantity_formula}` : undefined}
              onBlur={(e) => { const v = Math.max(0, parseDecimalOr(e.target.value, it.quantity ?? 0)); if (v !== it.quantity) onPatch(it.id, { quantity: v }); }}
            />
          </div>
        )}
        <div className="w-24 text-right text-sm tabular-nums">
          {/* A schedule line is a COUNT. It contributes nothing to the section total or the plan
              subtotal — the plan counts, the quote prices — so putting an amount in the money
              column showed the operator a figure that appears in no total beside it. The public
              calculator already renders these as quantity + unit; this now matches. `material_cost`
              NULL still means "not priced yet", never 0. */}
          {it.is_schedule
            ? (
              <span className="text-muted-foreground text-xs">
                {Number(it.quantity ?? 0)} {it.unit || 'pcs'}
                {it.material_cost == null && <span className="ml-1 opacity-70">· to price</span>}
              </span>
            )
            : money(it.line_total, currency)}
        </div>
        <Button aria-label="Delete" variant="ghost" size="icon" className="h-7 w-7 shrink-0" disabled={off} onClick={() => onDelete(it.id)}>
          <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
        </Button>
      </div>
      {it.is_schedule && (
        <div className="flex flex-wrap items-center gap-2 pl-9 pt-1 text-xs text-muted-foreground">
          <Badge variant="outline" className="text-xs h-4">schedule</Badge>
          <span>{it.material_cost === 0 && it.source !== 'composition' ? 'counted here, already in the price above' : 'counted here, priced on the quote'}</span>
          {it.quantity_formula && <Badge variant="outline" className="text-xs h-4 gap-1"><Sigma className="h-2.5 w-2.5" />{it.quantity_formula}</Badge>}
        </div>
      )}
      {!it.is_allowance && !it.is_schedule && (
        <div className="flex flex-wrap items-center gap-3 pl-9 pt-1 text-xs text-muted-foreground">
          {(() => {
            // A corner mechanism in a kitchen with fewer corner units than that. Stated, not
            // enforced — leaving one corner as plain shelves is a legitimate choice.
            const s = suggestionFor(it);
            if (s == null || !it.is_selected || Number(it.quantity ?? 0) <= s) return null;
            return <span className="text-primary">layout implies {s}</span>;
          })()}
          <span className="flex items-center gap-1">labor
            <Input className="h-6 w-16 text-right" defaultValue={it.labor_rate != null ? String(it.labor_rate) : ''} placeholder="—" disabled={off}
              onBlur={(e) => { const raw = e.target.value.trim(); const v = raw === '' ? null : parseDecimalOr(raw, it.labor_rate ?? 0); if (v !== it.labor_rate) onPatch(it.id, { labor_rate: v }); }} />
          </span>
          <span className="flex items-center gap-1">material
            <Input className="h-6 w-16 text-right" defaultValue={it.material_cost != null ? String(it.material_cost) : ''} placeholder="—" disabled={off}
              onBlur={(e) => { const raw = e.target.value.trim(); const v = raw === '' ? null : parseDecimalOr(raw, it.material_cost ?? 0); if (v !== it.material_cost) onPatch(it.id, { material_cost: v }); }} />
          </span>
          <span className="flex items-center gap-1">margin
            <Input className="h-6 w-14 text-right" defaultValue={String(it.margin_pct ?? 0)} disabled={off}
              onBlur={(e) => { const v = parseDecimalOr(e.target.value, it.margin_pct ?? 0); if (v !== it.margin_pct) onPatch(it.id, { margin_pct: v }); }} />%
          </span>
          <span className="ml-auto">{money(it.unit_price, currency)}{it.unit ? `/${it.unit}` : ''}</span>
          {it.quantity_formula && <Badge variant="outline" className="text-xs h-4 gap-1"><Sigma className="h-2.5 w-2.5" />{it.quantity_formula}</Badge>}
        </div>
      )}
    </div>
    );
  };

  return (
    <div className="space-y-4">
      {sections.map((sec) => {
        const tasks = tasksOf(sec.id);
        const secTotal = tasks.reduce((s, t) => s + Number(t.line_total ?? 0), 0);
        return (
          <div key={sec.id} className="rounded-lg border border-border">
            <div className="flex items-center gap-2 px-3 py-2 bg-muted/30 rounded-t-lg">
              <Input
                className="h-8 flex-1 font-medium bg-transparent border-transparent hover:border-border focus:border-border"
                defaultValue={sec.label}
                disabled={busy || sec.source === 'composition'}
                onBlur={(e) => { if (e.target.value !== sec.label) onPatch(sec.id, { label: e.target.value }); }}
              />
              <div className="text-sm tabular-nums text-muted-foreground">{money(secTotal, currency)}</div>
              <Button aria-label="Delete" variant="ghost" size="icon" className="h-7 w-7" disabled={busy || sec.source === 'composition'} onClick={() => onDelete(sec.id)}>
                <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
              </Button>
            </div>
            <div className="p-2 space-y-1.5">
              {tasks.filter((t) => !t.option_group).map((t) => <TaskRow key={t.id} it={t} />)}
              {Array.from(new Set(tasks.filter((t) => t.option_group).map((t) => t.option_group as string))).map((grp) => (
                <div key={grp} className="rounded-md border border-dashed border-border/70 p-2 space-y-1.5">
                  <div className="text-xs font-medium text-muted-foreground px-1">{grp} · choose one</div>
                  {tasks.filter((t) => t.option_group === grp).map((t) => <TaskRow key={t.id} it={t} optionMode />)}
                </div>
              ))}
              <Button variant="ghost" size="sm" className="h-7 text-xs text-muted-foreground" disabled={busy || sec.source === 'composition'} onClick={() => onAddTask(sec.id)}>
                <Plus className="h-3 w-3 mr-1" /> Add task
              </Button>
            </div>
          </div>
        );
      })}

      {looseTasks.length > 0 && (
        <div className="rounded-lg border border-border p-2 space-y-1.5">
          <div className="px-1 text-xs text-muted-foreground">Ungrouped</div>
          {looseTasks.map((t) => <TaskRow key={t.id} it={t} />)}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" disabled={busy} onClick={onAddSection}>
            <Plus className="h-3.5 w-3.5 mr-1" /> Add section
          </Button>
          {onAddFromLibrary && (
            <Button variant="outline" size="sm" disabled={busy} onClick={onAddFromLibrary}>
              <Layers className="h-3.5 w-3.5 mr-1" /> Add from library
            </Button>
          )}
        </div>
        <div className="text-sm">
          <span className="text-muted-foreground mr-2">Subtotal</span>
          <span className="font-medium tabular-nums">{money(subtotal, currency)}</span>
        </div>
      </div>
    </div>
  );
}
