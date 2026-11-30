import { describe, it, expect, beforeAll } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { anonClient, hasCreds, serviceClient } from './_harness';
import {
  CUSTOM_FIELD_CONDITION_BUILTINS,
  CUSTOM_FIELD_CONTROLS,
  CUSTOM_FIELD_GATES,
  CUSTOM_FIELD_HOST_TABLES,
  CUSTOM_FIELD_MODULE_RECORDS,
  CUSTOM_FIELD_PUBLIC_SURFACES,
  CUSTOM_FIELD_RECORD_TYPES,
  CUSTOM_FIELD_SURFACES,
} from '../../src/config/customFieldVocabulary';
import { evaluateCustomFieldConditions, type CustomFieldConditions } from '../../src/config/customFieldConditions';

const suite = hasCreds ? describe : describe.skip;

suite('custom field vocabulary · TypeScript equals the SQL twins', () => {
  let svc: SupabaseClient;
  beforeAll(() => { svc = serviceClient(); });

  const rpc = async (fn: string, args: Record<string, unknown> = {}) => {
    const { data, error } = await svc.rpc(fn as never, args as never);
    expect(error, `${fn}(${JSON.stringify(args)})`).toBeNull();
    return data as unknown;
  };
  const sorted = (xs: readonly string[] | null | unknown) => [...((xs as string[] | null) ?? [])].sort();

  it('record types and host tables', async () => {
    expect(sorted(await rpc('_cf_record_types'))).toEqual(sorted(CUSTOM_FIELD_RECORD_TYPES));
    for (const rt of CUSTOM_FIELD_RECORD_TYPES) {
      expect(await rpc('_cf_host_table', { p_rt: rt })).toBe(CUSTOM_FIELD_HOST_TABLES[rt]);
    }
  });

  it('module records', async () => {
    for (const [mod, records] of Object.entries(CUSTOM_FIELD_MODULE_RECORDS)) {
      expect(sorted(await rpc('_cf_module_records', { p_module: mod })), mod).toEqual(sorted(records));
    }
  });

  it('controls map to the same storage kind', async () => {
    for (const [control, { kind }] of Object.entries(CUSTOM_FIELD_CONTROLS)) {
      expect(await rpc('_cf_control_kind', { p_control: control }), control).toBe(kind);
    }
  });

  it('surfaces, public surfaces, gates and condition built-ins per record', async () => {
    expect(sorted(await rpc('_cf_public_surfaces'))).toEqual(sorted(CUSTOM_FIELD_PUBLIC_SURFACES));
    for (const rt of CUSTOM_FIELD_RECORD_TYPES) {
      expect(sorted(await rpc('_cf_record_surfaces', { p_rt: rt })), `${rt} surfaces`).toEqual(sorted(CUSTOM_FIELD_SURFACES[rt]));
      expect(sorted(await rpc('_cf_record_gates', { p_rt: rt })), `${rt} gates`).toEqual(sorted(CUSTOM_FIELD_GATES[rt]));
      expect(sorted(await rpc('_cf_condition_builtins', { p_rt: rt })), `${rt} builtins`).toEqual(sorted(CUSTOM_FIELD_CONDITION_BUILTINS[rt]));
    }
  });

  it('the condition evaluator agrees with _cf_conditions_hold on a truth table', async () => {
    const record = { status: 'open', stage: 'won' };
    const values: Record<string, unknown> = { size: 'xl', tags: ['a', 'b'], n: 3, yes: true, empty: '', none: [] };
    const cases: CustomFieldConditions[] = [
      {},
      { all: [{ source: 'cf:size', op: 'equals', value: 'xl' }] },
      { all: [{ source: 'cf:size', op: 'not_equals', value: 'xl' }] },
      { all: [{ source: 'cf:tags', op: 'equals', value: 'b' }] },
      { all: [{ source: 'cf:tags', op: 'not_equals', value: 'c' }] },
      { all: [{ source: 'cf:tags', op: 'in', value: ['c', 'a'] }] },
      { all: [{ source: 'cf:size', op: 'in', value: 'xl' }] },
      { all: [{ source: 'cf:n', op: 'equals', value: 3 }] },
      { all: [{ source: 'cf:n', op: 'equals', value: '3' }] },
      { all: [{ source: 'cf:yes', op: 'equals', value: true }] },
      { all: [{ source: 'cf:empty', op: 'is_empty' }] },
      { all: [{ source: 'cf:none', op: 'is_empty' }] },
      { all: [{ source: 'cf:missing', op: 'is_empty' }] },
      { all: [{ source: 'cf:missing', op: 'is_set' }] },
      { all: [{ source: 'cf:missing', op: 'not_equals', value: 'x' }] },
      { all: [{ source: 'builtin:status', op: 'equals', value: 'open' }, { source: 'cf:size', op: 'equals', value: 's' }] },
      { all: [{ source: 'builtin:stage', op: 'in', value: ['won', 'lost'] }, { source: 'cf:yes', op: 'is_set' }] },
    ];
    for (const c of cases) {
      const sql = await rpc('_cf_conditions_hold', { p_conditions: c, p_record: record, p_values: values });
      expect(sql, JSON.stringify(c)).toBe(evaluateCustomFieldConditions(c, record, values));
    }
  });

  it('the filter matcher refuses a field that is not a filter, and anonymous callers', async () => {
    const ws = '00000000-0000-0000-0000-000000000000';
    const filters = [{ key: 'no_such_field', op: 'contains', value: 'x' }];
    const unknown = await svc.rpc('custom_field_match_ids' as never, { p_workspace_id: ws, p_record_type: 'contact', p_filters: filters } as never);
    expect(unknown.error?.message).toMatch(/is not a filter on contact/);
    const anon = await anonClient().rpc('custom_field_match_ids' as never, { p_workspace_id: ws, p_record_type: 'contact', p_filters: filters } as never);
    expect(anon.error).not.toBeNull();
    const facets = await anonClient().rpc('custom_field_filter_facets' as never, { p_workspace_id: ws, p_record_type: 'contact' } as never);
    expect(facets.error).not.toBeNull();
  });

  it('history, bulk set and the per-record reader are closed to anonymous callers', async () => {
    const anon = anonClient();
    const id = '00000000-0000-0000-0000-000000000000';
    const history = await anon.from('custom_field_changes' as never).select('id').limit(1);
    expect(history.error ?? (history.data as unknown[]).length === 0).toBeTruthy();
    const bulk = await anon.rpc('set_custom_field_bulk' as never, { p_record_type: 'contact', p_record_ids: [id], p_field_key: 'x', p_value: 'y' } as never);
    expect(bulk.error).not.toBeNull();
    const read = await anon.rpc('custom_fields_for_records' as never, { p_record_type: 'contact', p_record_ids: [id] } as never);
    expect(read.error).not.toBeNull();
    const tooMany = await svc.rpc('set_custom_field_bulk' as never, {
      p_record_type: 'contact', p_record_ids: Array.from({ length: 501 }, () => crypto.randomUUID()), p_field_key: 'x', p_value: 'y',
    } as never);
    expect(tooMany.error?.message).toMatch(/at most 500/);
  });

  it('the breakdown report and the per-user projection are closed to anonymous callers', async () => {
    const anon = anonClient();
    const id = '00000000-0000-0000-0000-000000000000';
    const breakdown = await anon.rpc('custom_field_breakdown' as never, { p_workspace_id: id, p_record_type: 'quote', p_field_key: 'x' } as never);
    expect(breakdown.error).not.toBeNull();
    const forUser = await anon.rpc('custom_fields_for_user' as never, { p_user_id: id, p_record_type: 'contact', p_record_ids: [id] } as never);
    expect(forUser.error).not.toBeNull();
    const svcCall = await svc.rpc('custom_fields_for_user' as never, { p_user_id: id, p_record_type: 'contact', p_record_ids: [id] } as never);
    expect(svcCall.error).toBeNull();
    expect(svcCall.data).toEqual({});
  });

  it('the surface projection refuses a non-public surface and anonymous callers', async () => {
    const id = '00000000-0000-0000-0000-000000000000';
    const internal = await svc.rpc('custom_fields_for_surface' as never, { p_record_type: 'quote', p_record_id: id, p_surface: 'quote_list_column' } as never);
    expect(internal.error?.message).toMatch(/not a public surface/);
    const anon = await anonClient().rpc('custom_fields_for_surface' as never, { p_record_type: 'quote', p_record_id: id, p_surface: 'quote_pdf' } as never);
    expect(anon.error).not.toBeNull();
    const inner = await anonClient().rpc('_cf_project_surface' as never, { p_record_type: 'quote', p_record_id: id, p_surface: 'quote_pdf', p_lang: 'en' } as never);
    expect(inner.error).not.toBeNull();
  });
});

