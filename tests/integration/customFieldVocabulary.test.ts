import { describe, it, expect, beforeAll } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { hasCreds, serviceClient } from './_harness';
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
});
