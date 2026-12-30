import React, { useEffect, useMemo, useState } from 'react';

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { FormField, FormGrid } from '@/components/core/ui/form-layout';
import { evaluateCustomFieldConditions, type CustomFieldConditions } from '@/config/customFieldConditions';
import type { CustomFieldControl, CustomFieldStorageKind } from '@/config/customFieldVocabulary';
import type { CustomFieldDefinition } from '@/services/customFieldsService';
import { CustomFieldInput } from './CustomFieldInput';
import { isEmptyCustomValue } from './customFieldDisplay';
import { getErrorMessage } from '@/utils/errorText';

/** One customer-fillable field as the server sends it (custom_fields_customer_form). */
export interface CustomerFormField {
  key: string;
  label: string;
  description: string | null;
  control: CustomFieldControl;
  storage_kind: CustomFieldStorageKind;
  config: { min?: number; max?: number; decimals?: number; currency_code?: string };
  conditions: CustomFieldConditions;
  options: Array<{ value: string; label: string }>;
  value: unknown;
}

const asDefinition = (f: CustomerFormField): CustomFieldDefinition => ({
  id: f.key, workspace_id: '', module: 'quotes', applies_to: [], group_id: null, field_key: f.key, label: f.label,
  description: f.description, control: f.control, storage_kind: f.storage_kind,
  options: f.options.map((o, i) => ({ ...o, sort: i })), config: f.config, surfaces: [], access: 'everyone',
  read_capability: null, write_capability: null, conditions: f.conditions, required_at: [], customer_fillable: true,
  label_i18n: {}, default_value: null, sort_order: 0, is_active: true,
} as CustomFieldDefinition);

interface Props {
  fields: CustomerFormField[];
  /** Saves one answer and returns the stored form; throws with the server's sentence on refusal. */
  onSave: (values: Record<string, unknown>) => Promise<CustomerFormField[]>;
  disabled?: boolean;
  onError: (message: string) => void;
}

/** The questions a workspace asks its customer on a public page; each answer saves on its own. */
export const CustomerFieldsForm: React.FC<Props> = ({ fields, onSave, disabled, onError }) => {
  const [form, setForm] = useState(fields);
  const [values, setValues] = useState<Record<string, unknown>>({});
  useEffect(() => {
    setForm(fields);
    setValues(Object.fromEntries(fields.map((f) => [f.key, f.value])));
  }, [fields]);

  const visible = useMemo(() => form.filter((f) => evaluateCustomFieldConditions(f.conditions, null, values)), [form, values]);
  if (form.length === 0) return null;

  const commit = async (f: CustomerFormField, next: unknown) => {
    const before = form.find((x) => x.key === f.key)?.value;
    if (JSON.stringify(before ?? null) === JSON.stringify(isEmptyCustomValue(next) ? null : next)) return;
    try {
      const stored = await onSave({ [f.key]: isEmptyCustomValue(next) ? null : next });
      setForm(stored);
      setValues((v) => ({ ...v, [f.key]: stored.find((x) => x.key === f.key)?.value }));
    } catch (err) {
      setValues((v) => ({ ...v, [f.key]: before }));
      onError(getErrorMessage(err));
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Information We Need From You</CardTitle>
        <CardDescription>{disabled ? 'This quote is closed, so these answers can no longer be changed.' : 'Each answer is saved as soon as you finish it.'}</CardDescription>
      </CardHeader>
      <CardContent>
        <FormGrid cols={2}>
          {visible.map((f) => (
            <FormField key={f.key} label={f.label} hint={f.description ?? undefined}
              className={f.control === 'long_text' || f.control === 'checkbox_list' || f.control === 'radio' ? 'sm:col-span-2' : undefined}>
              <CustomFieldInput def={asDefinition(f)} value={values[f.key]} workspaceId="" disabled={disabled}
                onChange={(next, done) => {
                  setValues((v) => ({ ...v, [f.key]: next }));
                  if (done) void commit(f, next);
                }} />
            </FormField>
          ))}
        </FormGrid>
      </CardContent>
    </Card>
  );
};
