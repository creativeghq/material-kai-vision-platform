import { describe, expect, it, vi } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

import { strippedSource } from '../helpers/sourceIndex';
import { CUSTOM_FIELD_RECORD_TYPES, CUSTOM_FIELD_SURFACES } from '../../src/config/customFieldVocabulary';
import { applyFilters, type FilterGroupDef } from '../../src/components/core/filters';
import {
  customFieldFilterSpecs, customFilterValue, filterableDefinitions,
} from '../../src/components/business/custom-fields/customFieldFilters';
import type { CustomFieldDefinition } from '../../src/services/customFieldsService';

// #290 phase 9: a custom-field filter is offered only where a list applies it. A server-paged list
// gets pass-through fields, so it must turn them into ids or the chip filters nothing.
const CONSUMERS: Array<[rt: string, file: string, mode: 'client' | 'server']> = [
  ['lead', 'src/modules/crm/components/LeadsPanel.tsx', 'client'],
  ['contact', 'src/modules/crm/pages/CRMPage.tsx', 'server'],
  ['company', 'src/modules/crm/pages/CRMPage.tsx', 'server'],
  ['quote', 'src/modules/quotes/pages/QuotesPage.tsx', 'client'],
  ['invoice', 'src/modules/finance/pages/DocumentsPage.tsx', 'client'],
  ['order', 'src/modules/finance/components/OrdersPanel.tsx', 'server'],
  ['project', 'src/modules/projects/pages/ProjectsListPage.tsx', 'client'],
  ['employee', 'src/modules/hr/components/EmployeesSection.tsx', 'client'],
  ['property', 'src/modules/real-estate/pages/RealEstatePage.tsx', 'client'],
];

const def = (over: Partial<CustomFieldDefinition>): CustomFieldDefinition => ({
  id: over.field_key ?? 'x', workspace_id: 'w', module: 'crm', applies_to: ['contact'], group_id: null, field_key: 'x',
  label: 'X', description: null, control: 'short_text', storage_kind: 'text', options: [], config: {},
  surfaces: ['contact_filters'], access: 'everyone', read_capability: null, write_capability: null, conditions: {},
  required_at: [], customer_fillable: false, label_i18n: {}, default_value: null, sort_order: 0, is_active: true, ...over,
});

describe('custom field filters · every filter surface is applied by its list', () => {
  it('each record type with a filters surface has a consumer, and no consumer lacks the surface', () => {
    const withSurface = CUSTOM_FIELD_RECORD_TYPES.filter((rt) => CUSTOM_FIELD_SURFACES[rt].includes(`${rt}_filters`));
    expect([...new Set(CONSUMERS.map(([rt]) => rt))].sort()).toEqual([...withSurface].sort());
  });

  it.each(CONSUMERS)('%s filters are built in %s (%s)', (rt, file, mode) => {
    const src = strippedSource(file);
    const call = new RegExp(`useCustomFieldFilters\\('${rt}',[^)]*\\)`).exec(src)?.[0];
    expect(call, `useCustomFieldFilters('${rt}', …) in ${file}`).toBeDefined();
    expect(call!.includes("'server'"), `${rt} mode`).toBe(mode === 'server');
    if (mode === 'server') {
      expect(src).toMatch(new RegExp(`useCustomFieldMatchIds\\([^,]+, '${rt}'`));
      expect(src).toContain('customFieldFilterSpecs(');
    }
  });
});

describe('custom field filters · what is filterable', () => {
  it('offers only active, unrestricted fields carrying the filters surface', () => {
    const defs = [
      def({ field_key: 'ok' }),
      def({ field_key: 'restricted', access: 'restricted' }),
      def({ field_key: 'off', surfaces: ['contact_list_column'] }),
      def({ field_key: 'inactive', is_active: false }),
      def({ field_key: 'other', applies_to: ['company'] }),
    ];
    expect(filterableDefinitions(defs, 'contact').map((d) => d.field_key)).toEqual(['ok']);
  });

  it('a value hidden by its conditions does not match, the same as the list shows a dash', () => {
    const d = def({ field_key: 'size', conditions: { all: [{ source: 'cf:kind', op: 'equals', value: 'big' }] } });
    expect(customFilterValue(d, { custom_fields: { kind: 'big', size: 'xl' } })).toBe('xl');
    expect(customFilterValue(d, { custom_fields: { kind: 'small', size: 'xl' } })).toBeUndefined();
  });
});

describe('custom field filters · the server form of each control', () => {
  const group: FilterGroupDef = {
    key: 'custom_fields', label: 'Custom Fields',
    fields: [
      { key: 'cf:note', type: 'text', label: 'Note' },
      { key: 'cf:tier', type: 'multi', label: 'Tier', options: [] },
      { key: 'cf:budget', type: 'range', label: 'Budget', min: 0, max: 10 },
      { key: 'cf:since', type: 'dateRange', label: 'Since' },
      { key: 'cf:vip', type: 'bool', label: 'VIP' },
    ],
  };

  it('maps every active control to the op custom_field_match_ids accepts, and nothing for an unset one', () => {
    expect(customFieldFilterSpecs(group, {})).toEqual([]);
    expect(customFieldFilterSpecs(group, {
      'cf:note': ' hi ', 'cf:tier': ['gold', '__none'], 'cf:budget': { min: 3 }, 'cf:since': { to: '2026-01-31' }, 'cf:vip': false,
      unrelated: 'x',
    })).toEqual([
      { key: 'note', op: 'contains', value: 'hi' },
      { key: 'tier', op: 'any', value: ['gold', '__none'] },
      { key: 'budget', op: 'range', value: { min: 3 } },
      { key: 'since', op: 'date', value: { to: '2026-01-31' } },
      { key: 'vip', op: 'bool', value: false },
    ]);
  });

  it('client matching agrees with the server rules on the edge cases', () => {
    const rows = [
      { id: 1, custom_fields: { tier: 'gold', budget: 500, vip: true } },
      { id: 2, custom_fields: { tier: '', budget: 'abc' } },
      { id: 3, custom_fields: {} },
    ];
    const clientGroup: FilterGroupDef = {
      key: 'c', label: 'C',
      fields: [
        { key: 'cf:tier', type: 'multi', label: 'Tier', options: [], accessor: (r: typeof rows[0]) => {
          const v = (r.custom_fields as Record<string, unknown>).tier; return v ? [String(v)] : []; } },
        { key: 'cf:budget', type: 'range', label: 'Budget', min: 0, max: 1000, accessor: (r: typeof rows[0]) => (r.custom_fields as Record<string, unknown>).budget },
        { key: 'cf:vip', type: 'bool', label: 'VIP', accessor: (r: typeof rows[0]) => (r.custom_fields as Record<string, unknown>).vip === true },
      ],
    };
    const ids = (values: Record<string, unknown>) => applyFilters(rows, [clientGroup], values as never).map((r) => r.id);
    expect(ids({ 'cf:tier': ['__none'] })).toEqual([2, 3]);
    expect(ids({ 'cf:budget': { min: 0 } })).toEqual([1]);
    expect(ids({ 'cf:vip': false })).toEqual([2, 3]);
  });
});
