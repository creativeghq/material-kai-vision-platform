import { useEffect, useMemo, useState } from 'react';
import { SlidersHorizontal } from 'lucide-react';

import {
  NONE_VALUE, isFieldActive, type DateRangeValue, type FilterField, type FilterGroupDef, type FilterOption,
  type FilterValues, type RangeValue,
} from '@/components/core/filters';
import type { CustomFieldRecordType } from '@/config/customFieldVocabulary';
import { evaluateCustomFieldConditions } from '@/config/customFieldConditions';
import { useRecordCustomFields } from '@/hooks/useCustomFieldDefinitions';
import { supabase } from '@/integrations/supabase/client';
import type { Json } from '@/integrations/supabase/types';
import type { CustomFieldDefinition } from '@/services/customFieldsService';
import { isEmptyCustomValue, optionLabel } from './customFieldDisplay';
import { resolveReferences } from './referenceLookup';

/** Filter values for custom fields live in the page's bag under `cf:<field_key>`. */
export const CUSTOM_FILTER_PREFIX = 'cf:';
export const customFilterKey = (fieldKey: string) => `${CUSTOM_FILTER_PREFIX}${fieldKey}`;

/** One filter the server applies: `custom_field_match_ids` refuses any op it does not know. */
export interface CustomFieldFilterSpec { key: string; op: 'contains' | 'any' | 'range' | 'date' | 'bool'; value: unknown }

type Facet = { min?: number | null; max?: number | null; counts?: Record<string, number> };
type Row = { custom_fields?: unknown } & Record<string, unknown>;

/** Fields an admin offered as filters on this record type. Restricted values are not on the row, so never filterable. */
export function filterableDefinitions(defs: readonly CustomFieldDefinition[], recordType: CustomFieldRecordType): CustomFieldDefinition[] {
  const surface = `${recordType}_filters`;
  return defs
    .filter((d) => d.is_active && d.access === 'everyone' && d.applies_to.includes(recordType) && d.surfaces.includes(surface))
    .sort((a, b) => a.sort_order - b.sort_order);
}

const valuesOf = (row: Row): Record<string, unknown> => (row.custom_fields as Record<string, unknown> | undefined) ?? {};

/** A row's value for one field, or undefined where the field's conditions hide it, so a filter matches what the list shows. */
export function customFilterValue(def: CustomFieldDefinition, row: Row): unknown {
  const values = valuesOf(row);
  if (!evaluateCustomFieldConditions(def.conditions, row, values)) return undefined;
  return values[def.field_key];
}

function asStrings(v: unknown): string[] {
  if (isEmptyCustomValue(v)) return [];
  return (Array.isArray(v) ? v : [v]).filter((x) => x != null && x !== '').map(String);
}

function choiceOptions(
  def: CustomFieldDefinition, counts: Map<string, number>, referenceLabels: Record<string, string>,
): FilterOption[] {
  const opts: FilterOption[] = [];
  if (def.storage_kind === 'reference') {
    for (const [id, count] of counts) opts.push({ value: id, label: referenceLabels[id] ?? 'Removed record', count });
    opts.sort((a, b) => a.label.localeCompare(b.label));
  } else {
    for (const o of [...def.options].sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0))) {
      const count = counts.get(o.value);
      if (o.archived && !count) continue;
      opts.push({ value: o.value, label: optionLabel(o, o.value), count });
    }
  }
  return [...opts, { value: NONE_VALUE, label: `No ${def.label}` }];
}

function numberBounds(min: number | null | undefined, max: number | null | undefined, def: CustomFieldDefinition) {
  let lo = Math.floor(Math.min(def.config.min ?? Infinity, min ?? Infinity));
  let hi = Math.ceil(Math.max(def.config.max ?? -Infinity, max ?? -Infinity));
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) { lo = 0; hi = 100; }
  if (lo >= hi) hi = lo + 1;
  return { min: lo, max: hi };
}

/**
 * The "Custom Fields" filter group for one list. `client` lists match in the browser through each
 * field's accessor. `server` lists get pass-through fields (no accessor, no column); the page turns
 * their values into ids with `useCustomFieldMatchIds`, so a filter is never shown and then ignored.
 */
export function useCustomFieldFilters<T extends object>(
  recordType: CustomFieldRecordType, rows: readonly T[], mode: 'client' | 'server' = 'client',
) {
  const { workspaceId, definitions } = useRecordCustomFields(recordType);
  const defs = useMemo(() => filterableDefinitions(definitions, recordType), [definitions, recordType]);

  const [facets, setFacets] = useState<Record<string, Facet>>({});
  useEffect(() => {
    if (mode !== 'server' || !workspaceId || defs.length === 0) { setFacets({}); return; }
    let alive = true;
    void supabase.rpc('custom_field_filter_facets', { p_workspace_id: workspaceId, p_record_type: recordType })
      .then(({ data, error }) => {
        if (!alive) return;
        if (error) console.error('custom_field_filter_facets failed', error);
        setFacets((data as Record<string, Facet> | null) ?? {});
      });
    return () => { alive = false; };
  }, [mode, workspaceId, recordType, defs]);

  const counts = useMemo(() => {
    const out: Record<string, Map<string, number>> = {};
    for (const d of defs) {
      if (!['select', 'multiselect', 'reference'].includes(d.storage_kind)) continue;
      const m = new Map<string, number>();
      if (mode === 'server') {
        for (const [v, n] of Object.entries(facets[d.field_key]?.counts ?? {})) m.set(v, n);
      } else {
        for (const r of rows as readonly Row[]) for (const v of asStrings(customFilterValue(d, r))) m.set(v, (m.get(v) ?? 0) + 1);
      }
      out[d.field_key] = m;
    }
    return out;
  }, [defs, rows, facets, mode]);

  const refKey = useMemo(() => JSON.stringify(defs
    .filter((d) => d.storage_kind === 'reference' && d.config.reference_target)
    .map((d) => [d.config.reference_target, [...(counts[d.field_key]?.keys() ?? [])].sort()])), [defs, counts]);
  const [referenceLabels, setReferenceLabels] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!workspaceId) return;
    let alive = true;
    const want = JSON.parse(refKey) as Array<[string, string[]]>;
    Promise.all(want.filter(([, ids]) => ids.length).map(([t, ids]) => resolveReferences(workspaceId, t as never, ids).catch(() => ({}))))
      .then((maps) => { if (alive) setReferenceLabels(Object.assign({}, ...maps)); });
    return () => { alive = false; };
  }, [refKey, workspaceId]);

  const group = useMemo<FilterGroupDef | null>(() => {
    const fields: FilterField[] = [];
    for (const d of defs) {
      const key = customFilterKey(d.field_key);
      const accessor = mode === 'client' ? (r: Row) => customFilterValue(d, r) : undefined;
      const base = { key, label: d.label, description: d.description ?? undefined, accessor };
      switch (d.storage_kind) {
        case 'text': case 'textarea':
          fields.push({ ...base, type: 'text', placeholder: `Search ${d.label.toLowerCase()}` });
          break;
        case 'number': {
          let lo: number | null = null; let hi: number | null = null;
          if (mode === 'server') { lo = facets[d.field_key]?.min ?? null; hi = facets[d.field_key]?.max ?? null; } else {
            for (const r of rows as readonly Row[]) {
              const n = Number(customFilterValue(d, r));
              if (isEmptyCustomValue(customFilterValue(d, r)) || !Number.isFinite(n)) continue;
              lo = lo == null ? n : Math.min(lo, n); hi = hi == null ? n : Math.max(hi, n);
            }
          }
          const unit = d.control === 'percent' ? '%' : d.control === 'currency' ? (d.config.currency_code || 'EUR') : undefined;
          fields.push({ ...base, type: 'range', ...numberBounds(lo, hi, d), unit,
            accessor: accessor && ((r: Row) => { const v = customFilterValue(d, r); return isEmptyCustomValue(v) ? undefined : v; }) });
          break;
        }
        case 'date':
          fields.push({ ...base, type: 'dateRange' });
          break;
        case 'boolean':
          fields.push({ ...base, type: 'bool', trueLabel: d.label, falseLabel: `Not ${d.label}`,
            accessor: accessor && ((r: Row) => customFilterValue(d, r) === true) });
          break;
        case 'select': case 'multiselect': case 'reference':
          fields.push({ ...base, type: 'multi', options: choiceOptions(d, counts[d.field_key] ?? new Map(), referenceLabels),
            accessor: accessor && ((r: Row) => asStrings(customFilterValue(d, r))) });
          break;
      }
    }
    return fields.length ? { key: 'custom_fields', label: 'Custom Fields', icon: SlidersHorizontal, fields } : null;
  }, [defs, mode, rows, facets, counts, referenceLabels]);

  return { workspaceId, definitions: defs, group };
}

/** The server form of the active custom-field filters in a values bag; empty when none is set. */
export function customFieldFilterSpecs(group: FilterGroupDef | null, values: FilterValues): CustomFieldFilterSpec[] {
  if (!group) return [];
  const out: CustomFieldFilterSpec[] = [];
  for (const f of group.fields) {
    const v = values[f.key];
    if (!isFieldActive(f, v)) continue;
    const key = f.key.slice(CUSTOM_FILTER_PREFIX.length);
    switch (f.type) {
      case 'text': out.push({ key, op: 'contains', value: String(v).trim() }); break;
      case 'multi': out.push({ key, op: 'any', value: v as string[] }); break;
      case 'range': {
        const r = v as RangeValue;
        out.push({ key, op: 'range', value: { ...(r.min != null ? { min: r.min } : {}), ...(r.max != null ? { max: r.max } : {}) } });
        break;
      }
      case 'dateRange': {
        const d = v as DateRangeValue;
        out.push({ key, op: 'date', value: { ...(d.from ? { from: d.from } : {}), ...(d.to ? { to: d.to } : {}) } });
        break;
      }
      case 'bool': out.push({ key, op: 'bool', value: Boolean(v) }); break;
    }
  }
  return out.filter((s) => !(s.op === 'contains' && s.value === ''));
}

/** One `custom_field_match_ids` call; throws on a refused or failed lookup. */
export async function matchCustomFieldIds(
  workspaceId: string, recordType: CustomFieldRecordType, specs: CustomFieldFilterSpec[],
): Promise<{ ids: string[]; truncated: boolean }> {
  const { data, error } = await supabase.rpc('custom_field_match_ids', {
    p_workspace_id: workspaceId, p_record_type: recordType, p_filters: specs as unknown as Json,
  });
  if (error) throw error;
  const res = data as { ids?: string[]; truncated?: boolean } | null;
  return { ids: res?.ids ?? [], truncated: !!res?.truncated };
}

/**
 * Ids matching the active custom-field filters on a server-paged list: `null` when none is set,
 * an empty set when nothing matched or the lookup failed (a failed filter must not show everything).
 */
export function useCustomFieldMatchIds(
  workspaceId: string | null | undefined, recordType: CustomFieldRecordType, specs: CustomFieldFilterSpec[],
) {
  const key = JSON.stringify(specs);
  const [state, setState] = useState<{ key: string; ids: Set<string> | null; truncated: boolean; failed: boolean }>(
    { key: '[]', ids: null, truncated: false, failed: false },
  );
  useEffect(() => {
    const parsed = JSON.parse(key) as CustomFieldFilterSpec[];
    if (!workspaceId || parsed.length === 0) { setState({ key, ids: null, truncated: false, failed: false }); return; }
    let alive = true;
    matchCustomFieldIds(workspaceId, recordType, parsed)
      .then((res) => { if (alive) setState({ key, ids: new Set(res.ids), truncated: res.truncated, failed: false }); })
      .catch((error: unknown) => {
        console.error('custom_field_match_ids failed', error);
        if (alive) setState({ key, ids: new Set(), truncated: false, failed: true });
      });
    return () => { alive = false; };
  }, [workspaceId, recordType, key]);
  const settled = state.key === key;
  return { ids: settled ? state.ids : specs.length ? new Set<string>() : null, truncated: settled && state.truncated, failed: settled && state.failed, pending: !settled };
}
