import React from 'react';
import { Plus, X } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { CUSTOM_FIELD_CONDITION_BUILTINS, type CustomFieldRecordType } from '@/config/customFieldVocabulary';
import type { CustomFieldCondition, CustomFieldConditions } from '@/config/customFieldConditions';
import type { CustomFieldDefinition } from '@/services/customFieldsService';

const OP_LABELS: Record<CustomFieldCondition['op'], string> = {
  equals: 'Is', not_equals: 'Is Not', in: 'Is Any Of', is_set: 'Is Filled In', is_empty: 'Is Empty',
};

const titleCase = (s: string) => s.replace(/_id$/, '').split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');

interface Props {
  value: CustomFieldConditions;
  onChange: (value: CustomFieldConditions) => void;
  appliesTo: CustomFieldRecordType[];
  /** Fields of the same module a condition may read (never the field being edited). */
  fields: CustomFieldDefinition[];
}

/** "Show only when …" — every row must hold. A hidden field keeps its value. */
export const ConditionsEditor: React.FC<Props> = ({ value, onChange, appliesTo, fields }) => {
  const rows = value.all ?? [];
  const builtins = appliesTo.length === 0 ? [] : CUSTOM_FIELD_CONDITION_BUILTINS[appliesTo[0]]
    .filter((b) => appliesTo.every((rt) => CUSTOM_FIELD_CONDITION_BUILTINS[rt].includes(b)));
  const sourceFields = fields.filter((f) => f.is_active && appliesTo.every((rt) => f.applies_to.includes(rt)) && f.access === 'everyone');

  const set = (next: CustomFieldCondition[]) => onChange(next.length ? { all: next } : {});
  const update = (i: number, patch: Partial<CustomFieldCondition>) => set(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  return (
    <div className="space-y-2">
      {rows.length === 0 && <p className="text-xs text-muted-foreground">Always shown.</p>}
      {rows.map((r, i) => {
        const field = r.source.startsWith('cf:') ? sourceFields.find((f) => `cf:${f.field_key}` === r.source) : undefined;
        const needsValue = r.op !== 'is_set' && r.op !== 'is_empty';
        const opts = field && (field.storage_kind === 'select' || field.storage_kind === 'multiselect') ? field.options.filter((o) => !o.archived) : null;
        return (
          <div key={i} className="grid grid-cols-[1fr_9rem_1fr_auto] items-center gap-2">
            <Select value={r.source} onValueChange={(v) => update(i, { source: v, value: undefined })}>
              <SelectTrigger aria-label="When"><SelectValue placeholder="Choose a field" /></SelectTrigger>
              <SelectContent>
                {sourceFields.map((f) => <SelectItem key={f.id} value={`cf:${f.field_key}`}>{f.label}</SelectItem>)}
                {builtins.map((b) => <SelectItem key={b} value={`builtin:${b}`}>{titleCase(b)}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={r.op} onValueChange={(v) => update(i, { op: v as CustomFieldCondition['op'] })}>
              <SelectTrigger aria-label="Operator"><SelectValue /></SelectTrigger>
              <SelectContent>
                {(Object.keys(OP_LABELS) as CustomFieldCondition['op'][]).map((op) => <SelectItem key={op} value={op}>{OP_LABELS[op]}</SelectItem>)}
              </SelectContent>
            </Select>
            {!needsValue ? <span /> : opts && r.op !== 'in' ? (
              <Select value={String(r.value ?? '')} onValueChange={(v) => update(i, { value: v })}>
                <SelectTrigger aria-label="Value"><SelectValue placeholder="Choose" /></SelectTrigger>
                <SelectContent>{opts.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
              </Select>
            ) : (
              <Input aria-label="Value" placeholder={r.op === 'in' ? 'Comma-separated' : 'Value'}
                value={Array.isArray(r.value) ? r.value.join(', ') : String(r.value ?? '')}
                onChange={(e) => update(i, { value: r.op === 'in' ? e.target.value.split(',').map((s) => s.trim()).filter(Boolean) : e.target.value })} />
            )}
            <Button type="button" variant="ghost" size="icon" className="h-8 w-8" aria-label="Remove condition" onClick={() => set(rows.filter((_, j) => j !== i))}>
              <X className="h-4 w-4" />
            </Button>
          </div>
        );
      })}
      <Button type="button" variant="outline" size="sm" disabled={sourceFields.length + builtins.length === 0}
        onClick={() => set([...rows, { source: sourceFields[0] ? `cf:${sourceFields[0].field_key}` : `builtin:${builtins[0]}`, op: 'equals' }])}>
        <Plus className="mr-1 h-4 w-4" /> Add condition
      </Button>
    </div>
  );
};
