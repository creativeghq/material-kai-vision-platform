import React, { useEffect, useMemo, useState } from 'react';
import { Columns3 } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/core/ui/dropdown-menu';
import type { CustomFieldRecordType } from '@/config/customFieldVocabulary';
import { evaluateCustomFieldConditions } from '@/config/customFieldConditions';
import { useRecordCustomFields } from '@/hooks/useCustomFieldDefinitions';
import { isColumnVisible, useColumnPreferences } from '@/hooks/useColumnPreferences';
import type { CustomFieldDefinition } from '@/services/customFieldsService';
import { formatCustomValue, isEmptyCustomValue, optionFor } from './customFieldDisplay';
import { resolveReferences } from './referenceLookup';

type Row = { custom_fields?: unknown } & Record<string, unknown>;

export const customColumnId = (def: Pick<CustomFieldDefinition, 'field_key'>) => `cf:${def.field_key}`;

/**
 * Custom-field columns for one list. `columns` are the visible definitions in order; `picker` is the
 * Columns menu (null when nothing can be added); `cell` renders a row's value.
 * Restricted fields are never columns: their values are not on the row.
 */
export function useCustomFieldColumns<T extends object>(recordType: CustomFieldRecordType, rows: readonly T[]) {
  const { workspaceId, definitions } = useRecordCustomFields(recordType);
  const scope = `list.${recordType}`;
  const { pref, toggle, reset } = useColumnPreferences(scope);
  const surface = `${recordType}_list_column`;

  const offered = useMemo(
    () => definitions.filter((d) => d.access === 'everyone').sort((a, b) => a.sort_order - b.sort_order),
    [definitions],
  );
  const columns = useMemo(
    () => offered.filter((d) => isColumnVisible(pref, customColumnId(d), d.surfaces.includes(surface))),
    [offered, pref, surface],
  );

  const [labels, setLabels] = useState<Record<string, string>>({});
  const refKey = useMemo(() => {
    const want: Record<string, Set<string>> = {};
    for (const d of columns) {
      if (d.storage_kind !== 'reference' || !d.config.reference_target) continue;
      const set = (want[d.config.reference_target] ??= new Set());
      for (const r of rows as readonly Row[]) {
        const v = (r.custom_fields as Record<string, unknown> | undefined)?.[d.field_key];
        for (const id of Array.isArray(v) ? v : v ? [v] : []) set.add(String(id));
      }
    }
    return JSON.stringify(Object.entries(want).map(([t, s]) => [t, [...s].sort()]));
  }, [columns, rows]);

  useEffect(() => {
    if (!workspaceId) return;
    let alive = true;
    const want = JSON.parse(refKey) as Array<[string, string[]]>;
    Promise.all(want.map(([t, ids]) => resolveReferences(workspaceId, t as never, ids).catch(() => ({}))))
      .then((maps) => { if (alive) setLabels(Object.assign({}, ...maps)); });
    return () => { alive = false; };
  }, [refKey, workspaceId]);

  const cell = (row: T, def: CustomFieldDefinition): React.ReactNode => {
    const r = row as unknown as Row;
    const values = (r.custom_fields as Record<string, unknown> | undefined) ?? {};
    if (!evaluateCustomFieldConditions(def.conditions, r, values)) return '—';
    const v = values[def.field_key];
    if (isEmptyCustomValue(v)) return '—';
    if (def.storage_kind === 'select') {
      const o = optionFor(def, String(v));
      if (o?.color) return <Badge variant={o.color as never}>{formatCustomValue(def, v)}</Badge>;
    }
    const text = formatCustomValue(def, v, { referenceLabels: labels });
    return <span className="line-clamp-2" title={text}>{text}</span>;
  };

  const picker = offered.length === 0 ? null : (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm"><Columns3 className="mr-2 h-4 w-4" />Columns</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-[60vh] w-64 overflow-y-auto">
        <DropdownMenuLabel>Custom Fields</DropdownMenuLabel>
        {offered.map((d) => (
          <DropdownMenuCheckboxItem key={d.id} checked={columns.includes(d)}
            onSelect={(e) => e.preventDefault()}
            onCheckedChange={() => toggle(customColumnId(d), d.surfaces.includes(surface))}>
            {d.label}
          </DropdownMenuCheckboxItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={reset}>Reset to default</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const isNumeric = (def: CustomFieldDefinition) => def.storage_kind === 'number';
  return { columns, picker, cell, isNumeric, scope };
}
