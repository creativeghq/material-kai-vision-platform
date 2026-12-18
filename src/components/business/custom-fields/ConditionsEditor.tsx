import React, { useEffect, useId, useState } from 'react';
import { Plus, X } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { CUSTOM_FIELD_CONDITION_BUILTINS, type CustomFieldRecordType } from '@/config/customFieldVocabulary';
import type { CustomFieldCondition, CustomFieldConditions } from '@/config/customFieldConditions';
import { customFieldsService, type ConditionValues, type CustomFieldDefinition } from '@/services/customFieldsService';
import { parseDecimal } from '@/utils/decimal';
import { CustomFieldInput } from './CustomFieldInput';
import { isEmptyCustomValue } from './customFieldDisplay';

const OP_LABELS: Record<CustomFieldCondition['op'], string> = {
  equals: 'Is', not_equals: 'Is Not', in: 'Is Any Of', is_set: 'Is Filled In', is_empty: 'Is Empty',
};

const titleCase = (s: string) => s.replace(/_id$/, '').split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');

const choiceField = (key: string, options: CustomFieldDefinition['options']): CustomFieldDefinition => ({
  id: key, workspace_id: '', module: 'crm', applies_to: [], group_id: null, field_key: key, label: titleCase(key), description: null,
  control: 'dropdown', storage_kind: 'select', options, config: {}, surfaces: [], access: 'everyone', read_capability: null,
  write_capability: null, conditions: {}, required_at: [], customer_fillable: false, label_i18n: {}, default_value: null, sort_order: 0, is_active: true,
});

const asValueField = (f: CustomFieldDefinition, many: boolean): CustomFieldDefinition | null => {
  if (f.storage_kind === 'select' || f.storage_kind === 'multiselect') {
    return { ...f, control: many ? 'multi_select' : 'dropdown', storage_kind: many ? 'multiselect' : 'select' };
  }
  if (f.storage_kind === 'reference') return { ...f, config: { ...f.config, multiple: many } };
  if (many) return null;
  return f.storage_kind === 'textarea' ? { ...f, control: 'short_text', storage_kind: 'text' } : f;
};

const ListInput: React.FC<{ value: unknown; onChange: (v: string[]) => void; listId?: string }> = ({ value, onChange, listId }) => {
  const [text, setText] = useState(Array.isArray(value) ? value.join(', ') : String(value ?? ''));
  return (
    <Input aria-label="Values" placeholder="Comma-separated" value={text} list={listId}
      onChange={(e) => { setText(e.target.value); onChange(e.target.value.split(',').map((s) => s.trim()).filter(Boolean)); }} />
  );
};

interface Props {
  workspaceId: string;
  value: CustomFieldConditions;
  onChange: (value: CustomFieldConditions) => void;
  appliesTo: CustomFieldRecordType[];
  /** Fields of the same module a condition may read (never the field being edited). */
  fields: CustomFieldDefinition[];
}

/** "Show only when …" — every row must hold. A hidden field keeps its value. */
export const ConditionsEditor: React.FC<Props> = ({ workspaceId, value, onChange, appliesTo, fields }) => {
  const uid = useId();
  const rows = value.all ?? [];
  const builtins = appliesTo.length === 0 ? [] : CUSTOM_FIELD_CONDITION_BUILTINS[appliesTo[0]]
    .filter((b) => appliesTo.every((rt) => CUSTOM_FIELD_CONDITION_BUILTINS[rt].includes(b)));
  const sourceFields = fields.filter((f) => f.is_active && appliesTo.every((rt) => f.applies_to.includes(rt)) && f.access === 'everyone');

  const [known, setKnown] = useState<Record<string, ConditionValues>>({});
  const wanted = builtins.map((b) => `${b}:${appliesTo.join(',')}`).join('|');
  useEffect(() => {
    let live = true;
    for (const part of wanted.split('|').filter(Boolean)) {
      const [column, types] = part.split(':');
      customFieldsService.conditionValues(workspaceId, types.split(',') as CustomFieldRecordType[], column)
        .then((v) => { if (live) setKnown((k) => ({ ...k, [column]: v })); })
        .catch((err) => console.error('[ConditionsEditor] values failed', err));
    }
    return () => { live = false; };
  }, [workspaceId, wanted]);

  const set = (next: CustomFieldCondition[]) => onChange(next.length ? { all: next } : {});
  const update = (i: number, patch: Partial<CustomFieldCondition>) => set(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  const setOp = (i: number, op: CustomFieldCondition['op']) => {
    const v = rows[i].value;
    const next = op === 'is_set' || op === 'is_empty' ? undefined
      : op === 'in' ? (Array.isArray(v) ? v : isEmptyCustomValue(v) ? undefined : [v])
        : Array.isArray(v) ? v[0] : v;
    update(i, { op, value: next });
  };

  return (
    <div className="space-y-2">
      {rows.length === 0 && <p className="text-xs text-muted-foreground">Always shown.</p>}
      {rows.map((r, i) => {
        const field = r.source.startsWith('cf:') ? sourceFields.find((f) => `cf:${f.field_key}` === r.source) : undefined;
        const needsValue = r.op !== 'is_set' && r.op !== 'is_empty';
        const column = r.source.startsWith('builtin:') ? r.source.slice(8) : null;
        const values = column ? known[column] : undefined;
        const listed = !!field || (!!column && builtins.includes(column));
        const source = field ?? (values?.closed ? choiceField(column!, values.values.map((v) => ({ value: v.value, label: v.label ?? titleCase(v.value) }))) : undefined);
        const editor = source ? asValueField(source, r.op === 'in') : null;
        const listId = values && !values.closed ? `${uid}-${i}` : undefined;
        const ops = (Object.keys(OP_LABELS) as CustomFieldCondition['op'][]).filter((op) => op !== 'in' || field?.storage_kind !== 'boolean');
        return (
          <div key={i} className="grid grid-cols-[1fr_auto] items-center gap-2 sm:grid-cols-[1fr_9rem_1fr_auto]">
            <Select value={r.source} onValueChange={(v) => update(i, { source: v, value: undefined, ...(r.op === 'in' ? { op: 'equals' as const } : {}) })}>
              <SelectTrigger aria-label="When"><SelectValue placeholder="Choose a field" /></SelectTrigger>
              <SelectContent>
                {!listed && <SelectItem value={r.source} disabled>Archived or Removed Field</SelectItem>}
                {sourceFields.map((f) => <SelectItem key={f.id} value={`cf:${f.field_key}`}>{f.label}</SelectItem>)}
                {builtins.map((b) => <SelectItem key={b} value={`builtin:${b}`}>{titleCase(b)}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={r.op} onValueChange={(v) => setOp(i, v as CustomFieldCondition['op'])}>
              <SelectTrigger aria-label="Operator"><SelectValue /></SelectTrigger>
              <SelectContent>
                {ops.map((op) => <SelectItem key={op} value={op}>{OP_LABELS[op]}</SelectItem>)}
              </SelectContent>
            </Select>
            {!needsValue ? <span /> : editor ? (
              <CustomFieldInput def={editor} value={r.value ?? null} workspaceId={workspaceId}
                onChange={(v, done) => update(i, { value: done && editor.storage_kind === 'number' ? parseDecimal(String(v ?? '')) : v })} />
            ) : r.op === 'in' ? (
              <ListInput key={r.source} value={r.value} onChange={(v) => update(i, { value: v })} listId={listId} />
            ) : (
              <Input aria-label="Value" placeholder="Value" value={String(r.value ?? '')} list={listId}
                onChange={(e) => update(i, { value: e.target.value })} />
            )}
            {listId && <datalist id={listId}>{values!.values.map((v) => <option key={v.value} value={v.value} />)}</datalist>}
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
