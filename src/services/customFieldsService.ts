import { supabase } from '@/integrations/supabase/client';
import {
  CUSTOM_FIELD_HOST_TABLES,
  type CustomFieldAccess,
  type CustomFieldControl,
  type CustomFieldModule,
  type CustomFieldPlacement,
  type CustomFieldRecordType,
  type CustomFieldStorageKind,
} from '@/config/customFieldVocabulary';
import type { CustomFieldConditions } from '@/config/customFieldConditions';

export interface CustomFieldOption {
  value: string;
  label: string;
  sort?: number;
  color?: string | null;
  archived?: boolean;
  label_i18n?: Record<string, string>;
}

export interface CustomFieldConfig {
  currency_code?: string;
  min?: number;
  max?: number;
  decimals?: number;
  placeholder?: string;
  reference_target?: 'contact' | 'company' | 'user' | 'product' | 'project';
  multiple?: boolean;
  allow_inline_options?: boolean;
}

export interface CustomFieldDefinition {
  id: string;
  workspace_id: string;
  module: CustomFieldModule;
  applies_to: CustomFieldRecordType[];
  group_id: string | null;
  field_key: string;
  label: string;
  description: string | null;
  control: CustomFieldControl;
  storage_kind: CustomFieldStorageKind;
  options: CustomFieldOption[];
  config: CustomFieldConfig;
  surfaces: string[];
  access: CustomFieldAccess;
  read_capability: string | null;
  write_capability: string | null;
  conditions: CustomFieldConditions;
  required_at: string[];
  customer_fillable: boolean;
  label_i18n: Record<string, string>;
  default_value: unknown;
  sort_order: number;
  is_active: boolean;
}

export interface CustomFieldGroup {
  id: string;
  workspace_id: string;
  module: CustomFieldModule;
  name: string;
  description: string | null;
  applies_to: CustomFieldRecordType[];
  placement: CustomFieldPlacement;
  sort_order: number;
  collapsed_by_default: boolean;
  conditions: CustomFieldConditions;
  label_i18n: Record<string, string>;
  is_active: boolean;
}

export interface CustomFieldsCapabilities {
  entitled: boolean;
  can_manage: boolean;
  is_admin: boolean;
  reason: 'not_admin' | 'not_entitled' | null;
}

export type DefinitionInput = Omit<CustomFieldDefinition, 'id' | 'workspace_id' | 'storage_kind' | 'is_active' | 'sort_order'> & {
  sort_order?: number;
};
export type GroupInput = Omit<CustomFieldGroup, 'id' | 'workspace_id' | 'is_active' | 'sort_order'> & { sort_order?: number };

/** A field key from a label: the DB CHECK is ^[a-z][a-z0-9_]{0,48}$. */
export function slugifyFieldKey(label: string): string {
  const base = label
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const lead = /^[a-z]/.test(base) ? base : `field_${base}`;
  return lead.slice(0, 49).replace(/_+$/g, '') || 'field';
}

/** An option value from a label: the guard's ^[a-z0-9][a-z0-9_-]{0,63}$. */
export function slugifyOptionValue(label: string, taken: Set<string>): string {
  const base = label
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 56) || 'option';
  let v = base;
  for (let i = 2; taken.has(v); i++) v = `${base}-${i}`;
  return v;
}

function definitionPayload(input: DefinitionInput) {
  return {
    module: input.module,
    applies_to: input.applies_to,
    group_id: input.group_id,
    field_key: input.field_key,
    label: input.label,
    description: input.description,
    control: input.control,
    options: input.options as unknown as never,
    config: input.config as unknown as never,
    surfaces: input.surfaces,
    access: input.access,
    read_capability: input.read_capability,
    write_capability: input.write_capability,
    conditions: input.conditions as unknown as never,
    required_at: input.required_at,
    customer_fillable: input.customer_fillable,
    label_i18n: input.label_i18n as unknown as never,
    default_value: (input.default_value ?? null) as never,
  };
}

function groupPayload(input: GroupInput) {
  return {
    module: input.module,
    name: input.name,
    description: input.description,
    applies_to: input.applies_to,
    placement: input.placement,
    collapsed_by_default: input.collapsed_by_default,
    conditions: input.conditions as unknown as never,
    label_i18n: input.label_i18n as unknown as never,
  };
}

/** What a built-in column can hold; `closed` means nothing else is ever valid. */
export interface ConditionValues { closed: boolean; values: Array<{ value: string; label?: string }> }

export const customFieldsService = {
  async conditionValues(workspaceId: string, recordTypes: CustomFieldRecordType[], column: string): Promise<ConditionValues> {
    const all = await Promise.all(recordTypes.map(async (rt) => {
      const { data, error } = await supabase.rpc('custom_field_condition_values', {
        p_workspace_id: workspaceId, p_record_type: rt, p_column: column,
      });
      if (error) throw new Error(error.message);
      return data as unknown as ConditionValues;
    }));
    const byValue = new Map(all.flatMap((a) => a.values).map((v) => [v.value, v]));
    return { closed: all.every((a) => a.closed), values: [...byValue.values()] };
  },

  async listAll(workspaceId: string): Promise<{ definitions: CustomFieldDefinition[]; groups: CustomFieldGroup[] }> {
    const [defs, groups] = await Promise.all([
      supabase.from('custom_field_definitions').select('*').eq('workspace_id', workspaceId)
        .order('sort_order').order('created_at'),
      supabase.from('custom_field_groups').select('*').eq('workspace_id', workspaceId)
        .order('sort_order').order('created_at'),
    ]);
    const failed = defs.error ?? groups.error;
    if (failed) throw new Error(failed.message);
    return {
      definitions: (defs.data ?? []) as unknown as CustomFieldDefinition[],
      groups: (groups.data ?? []) as unknown as CustomFieldGroup[],
    };
  },

  async capabilities(workspaceId: string): Promise<CustomFieldsCapabilities> {
    const { data, error } = await supabase.rpc('custom_fields_capabilities', { p_workspace_id: workspaceId });
    if (error) throw new Error(error.message);
    return data as unknown as CustomFieldsCapabilities;
  },

  async createDefinition(workspaceId: string, input: DefinitionInput): Promise<CustomFieldDefinition> {
    const { data, error } = await supabase.from('custom_field_definitions')
      .insert({ ...definitionPayload(input), workspace_id: workspaceId, sort_order: input.sort_order ?? 0 })
      .select('*').single();
    if (error) {
      if (error.code === '23505') throw new Error(`The key "${input.field_key}" is already used by another field in this workspace (archived fields keep their key).`);
      throw new Error(error.message);
    }
    return data as unknown as CustomFieldDefinition;
  },

  /** Access is NOT written here: it moves stored values, so it goes through setAccess. */
  async updateDefinition(id: string, input: Omit<DefinitionInput, 'access' | 'read_capability' | 'write_capability'>): Promise<void> {
    const { error } = await supabase.from('custom_field_definitions').update({
      applies_to: input.applies_to,
      group_id: input.group_id,
      label: input.label,
      description: input.description,
      control: input.control,
      options: input.options as unknown as never,
      config: input.config as unknown as never,
      surfaces: input.surfaces,
      conditions: input.conditions as unknown as never,
      required_at: input.required_at,
      customer_fillable: input.customer_fillable,
      label_i18n: input.label_i18n as unknown as never,
      default_value: (input.default_value ?? null) as never,
    }).eq('id', id).select('id').single();
    if (error) throw new Error(error.message);
  },

  async setActive(id: string, active: boolean): Promise<void> {
    const { error } = await supabase.from('custom_field_definitions').update({ is_active: active }).eq('id', id).select('id').single();
    if (error) throw new Error(error.message);
  },

  async setAccess(id: string, access: CustomFieldAccess, readCapability: string | null, writeCapability: string | null): Promise<{ moved: number }> {
    const { data, error } = await supabase.rpc('set_custom_field_access', {
      p_field_id: id, p_access: access, p_read_capability: readCapability, p_write_capability: writeCapability,
    });
    if (error) throw new Error(error.message);
    return data as unknown as { moved: number };
  },

  async createGroup(workspaceId: string, input: GroupInput): Promise<CustomFieldGroup> {
    const { data, error } = await supabase.from('custom_field_groups')
      .insert({ ...groupPayload(input), workspace_id: workspaceId, sort_order: input.sort_order ?? 0 })
      .select('*').single();
    if (error) throw new Error(error.message);
    return data as unknown as CustomFieldGroup;
  },

  async updateGroup(id: string, input: GroupInput): Promise<void> {
    const { error } = await supabase.from('custom_field_groups').update({
      name: input.name,
      description: input.description,
      applies_to: input.applies_to,
      placement: input.placement,
      collapsed_by_default: input.collapsed_by_default,
      conditions: input.conditions as unknown as never,
      label_i18n: input.label_i18n as unknown as never,
    }).eq('id', id).select('id').single();
    if (error) throw new Error(error.message);
  },

  async archiveGroup(id: string): Promise<void> {
    const { error } = await supabase.from('custom_field_groups').update({ is_active: false }).eq('id', id).select('id').single();
    if (error) throw new Error(error.message);
  },

  /** Order + group of many fields (and groups, with group_only) in one transaction. */
  async reorder(items: Array<{ id: string; sort_order: number; group_id?: string | null; group_only?: true }>): Promise<void> {
    const { error } = await supabase.rpc('reorder_custom_fields', {
      p_items: items.map((i) => ({ ...i, ...(i.group_id === null ? { group_id: '' } : {}) })) as unknown as never,
    });
    if (error) throw new Error(error.message);
  },

  async addOptionInline(fieldId: string, label: string): Promise<CustomFieldOption> {
    const { data, error } = await supabase.rpc('add_custom_field_option', { p_field_id: fieldId, p_label: label });
    if (error) throw new Error(error.message);
    return data as unknown as CustomFieldOption;
  },

  /** Send ONLY the keys that changed (null clears one): the server merges them, so two open screens cannot undo each other. */
  async saveValues(recordType: CustomFieldRecordType, recordId: string, patch: Record<string, unknown>): Promise<Record<string, unknown>> {
    const { data, error } = await supabase.rpc('set_custom_field_values', {
      p_record_type: recordType, p_record_id: recordId, p_patch: patch as unknown as never,
    });
    if (error) throw new Error(error.message);
    return (data ?? {}) as Record<string, unknown>;
  },

  async loadValues(recordType: CustomFieldRecordType, recordId: string): Promise<Record<string, unknown>> {
    const table = CUSTOM_FIELD_HOST_TABLES[recordType];
    const { data, error } = await (supabase as unknown as { from: (t: string) => any })
      .from(table).select('custom_fields').eq('id', recordId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) throw new Error('This record could not be read.');
    return (data as { custom_fields?: Record<string, unknown> }).custom_fields ?? {};
  },

  /** Restricted values the caller may read (RLS returns nothing for the rest). Keyed by field id. */
  async loadPrivateValues(recordType: CustomFieldRecordType, recordId: string): Promise<Record<string, unknown>> {
    const { data, error } = await supabase.from('custom_field_private_values')
      .select('field_id, value').eq('record_type', recordType).eq('record_id', recordId);
    if (error) throw new Error(error.message);
    const out: Record<string, unknown> = {};
    for (const r of data ?? []) out[r.field_id] = r.value;
    return out;
  },

  async savePrivateValues(recordType: CustomFieldRecordType, recordId: string, valuesByKey: Record<string, unknown>): Promise<Record<string, unknown>> {
    const { data, error } = await supabase.rpc('set_custom_field_private_values', {
      p_record_type: recordType, p_record_id: recordId, p_values: valuesByKey as unknown as never,
    });
    if (error) throw new Error(error.message);
    return (data ?? {}) as Record<string, unknown>;
  },

  async preflight(workspaceId: string, recordType: CustomFieldRecordType, values: Record<string, unknown>) {
    const { data, error } = await supabase.rpc('validate_custom_fields', {
      p_workspace_id: workspaceId, p_record_type: recordType, p_input: values as unknown as never,
    });
    if (error) throw new Error(error.message);
    return data as unknown as { ok: boolean; value: Record<string, unknown>; dropped_keys: string[]; errors: Array<{ key: string; message: string }> };
  },

  /** What a customer-facing surface shows: the server's allowlist projection, never the raw blob. */
  async forSurface(recordType: CustomFieldRecordType, recordId: string, surface: string, lang = 'en'): Promise<Array<{ key: string; label: string; value: string }>> {
    const { data, error } = await supabase.rpc('custom_fields_for_surface', {
      p_record_type: recordType, p_record_id: recordId, p_surface: surface, p_lang: lang,
    });
    if (error) throw new Error(error.message);
    return (data ?? []) as unknown as Array<{ key: string; label: string; value: string }>;
  },

  /** Who changed which custom value on a record, newest first; RLS hides restricted fields the caller cannot read. */
  async history(recordType: CustomFieldRecordType, recordId: string, limit = 100): Promise<CustomFieldChange[]> {
    const { data, error } = await supabase.from('custom_field_changes')
      .select('id, field_id, field_key, old_value, new_value, changed_by, source, changed_at')
      .eq('record_type', recordType).eq('record_id', recordId)
      .order('changed_at', { ascending: false }).limit(limit);
    if (error) throw new Error(error.message);
    return (data ?? []) as unknown as CustomFieldChange[];
  },

  /** One value onto many records through the validator; each refusal comes back by record. */
  async bulkSet(recordType: CustomFieldRecordType, recordIds: string[], fieldKey: string, value: unknown): Promise<CustomFieldBulkResult> {
    const { data, error } = await supabase.rpc('set_custom_field_bulk', {
      p_record_type: recordType, p_record_ids: recordIds, p_field_key: fieldKey, p_value: (value ?? null) as never,
    });
    if (error) throw new Error(error.message);
    return data as unknown as CustomFieldBulkResult;
  },

  /** Every custom value the caller may read on these records, keyed by record id then field key. */
  async valuesForRecords(recordType: CustomFieldRecordType, recordIds: string[]): Promise<Record<string, Record<string, unknown>>> {
    if (recordIds.length === 0) return {};
    const { data, error } = await supabase.rpc('custom_fields_for_records', { p_record_type: recordType, p_record_ids: recordIds });
    if (error) throw new Error(error.message);
    return (data ?? {}) as unknown as Record<string, Record<string, unknown>>;
  },

  /** Gates this record has already passed with a required field still empty (derived in SQL). */
  async gateStatus(recordType: CustomFieldRecordType, recordId: string): Promise<CustomFieldGateShortfall[]> {
    const { data, error } = await supabase.rpc('custom_fields_gate_status', { p_record_type: recordType, p_record_id: recordId });
    if (error) throw new Error(error.message);
    return (data ?? []) as unknown as CustomFieldGateShortfall[];
  },
};

export interface CustomFieldChange {
  id: string;
  field_id: string;
  field_key: string;
  old_value: unknown;
  new_value: unknown;
  changed_by: string | null;
  source: 'user' | 'customer' | 'system';
  changed_at: string;
}

export interface CustomFieldBulkResult { updated: number; refused: Array<{ id: string; message: string }> }

export interface CustomFieldGateShortfall {
  gate: string;
  stage_label: string | null;
  missing: string[];
}
