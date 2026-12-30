import React, { useEffect, useMemo, useState } from 'react';
import { Loader2, X } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Textarea } from '@/components/core/ui/textarea';
import { Checkbox } from '@/components/core/ui/checkbox';
import { Badge } from '@/components/core/ui/badge';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { FormField, FormGrid, FormSection } from '@/components/core/ui/form-layout';
import { useToast } from '@/hooks/use-toast';
import {
  CUSTOM_FIELD_CONTROLS,
  CUSTOM_FIELD_CONVERSIONS,
  CUSTOM_FIELD_GATES,
  CUSTOM_FIELD_GATE_LABELS,
  CUSTOM_FIELD_MODULE_RECORDS,
  CUSTOM_FIELD_PUBLIC_SURFACES,
  CUSTOM_FIELD_RECORD_LABELS,
  CUSTOM_FIELD_SURFACES,
  CUSTOM_FIELD_SURFACE_LABELS,
  type CustomFieldAccess,
  type CustomFieldControl,
  type CustomFieldModule,
  type CustomFieldRecordType,
} from '@/config/customFieldVocabulary';
import {
  customFieldsService,
  slugifyFieldKey,
  type CustomFieldConfig,
  type CustomFieldDefinition,
  type CustomFieldGroup,
  type CustomFieldOption,
  type DefinitionInput,
} from '@/services/customFieldsService';
import { ACCESS_CAPABILITY_LABELS, hasIncompleteCondition } from './customFieldDisplay';
import { OptionsEditor } from './OptionsEditor';
import { ConditionsEditor } from './ConditionsEditor';
import { REFERENCE_TARGET_LABELS } from './referenceLookup';
import { dealsService } from '@/services/dealsService';
import { getErrorMessage } from '@/utils/errorText';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  module: CustomFieldModule;
  field: CustomFieldDefinition | null;
  groups: CustomFieldGroup[];
  allFields: CustomFieldDefinition[];
  defaultGroupId?: string | null;
  onSaved: () => void;
}

const NO_GROUP = '__none__';
const PUBLIC = new Set<string>(CUSTOM_FIELD_PUBLIC_SURFACES);
/** Surfaces that read the value off the record row, where a restricted value never is. */
const readsRow = (s: string) => s.endsWith('_list_column') || s.endsWith('_filters') || s === 'deal_pipeline_card';
const CURRENCIES = ['EUR', 'USD', 'GBP', 'CHF', 'BGN', 'RON', 'TRY'];

const blank = (module: CustomFieldModule, groupId: string | null): DefinitionInput => ({
  module,
  applies_to: [CUSTOM_FIELD_MODULE_RECORDS[module][0]],
  group_id: groupId,
  field_key: '',
  label: '',
  description: null,
  control: 'short_text',
  options: [],
  config: {},
  surfaces: [],
  access: 'everyone',
  read_capability: null,
  write_capability: null,
  conditions: {},
  required_at: [],
  customer_fillable: false,
  label_i18n: {},
  default_value: null,
});

const LimitInput: React.FC<{ value: number | undefined; onChange: (v: number | undefined) => void }> = ({ value, onChange }) => {
  const [text, setText] = useState(value == null ? '' : String(value));
  const parse = (raw: string) => {
    const n = Number(raw.trim().replace(',', '.'));
    return raw.trim() === '' || !Number.isFinite(n) ? undefined : n;
  };
  useEffect(() => { setText((t) => (parse(t) === value ? t : value == null ? '' : String(value))); }, [value]);
  return (
    <Input inputMode="decimal" value={text}
      onChange={(e) => { setText(e.target.value); onChange(parse(e.target.value)); }}
      onBlur={() => setText(value == null ? '' : String(value))} />
  );
};

export const FieldEditorDialog: React.FC<Props> = ({ open, onOpenChange, workspaceId, module, field, groups, allFields, defaultGroupId = null, onSaved }) => {
  const { toast } = useToast();
  const [form, setForm] = useState<DefinitionInput>(() => blank(module, defaultGroupId));
  const [keyTouched, setKeyTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const isEdit = !!field;

  useEffect(() => {
    if (!open) return;
    setKeyTouched(!!field);
    setForm(field ? {
      module: field.module, applies_to: field.applies_to, group_id: field.group_id, field_key: field.field_key,
      label: field.label, description: field.description, control: field.control, options: field.options ?? [],
      config: field.config ?? {}, surfaces: field.surfaces ?? [], access: field.access, read_capability: field.read_capability,
      write_capability: field.write_capability, conditions: field.conditions ?? {}, required_at: field.required_at ?? [],
      customer_fillable: field.customer_fillable, label_i18n: field.label_i18n ?? {}, default_value: field.default_value ?? null,
    } : blank(module, defaultGroupId));
  }, [open, field, module, defaultGroupId]);

  const set = <K extends keyof DefinitionInput>(k: K, v: DefinitionInput[K]) => setForm((f) => ({ ...f, [k]: v }));
  const setConfig = (patch: Partial<CustomFieldConfig>) => setForm((f) => ({ ...f, config: { ...f.config, ...patch } }));

  const kind = CUSTOM_FIELD_CONTROLS[form.control].kind;
  const controls = (Object.keys(CUSTOM_FIELD_CONTROLS) as CustomFieldControl[])
    .filter((c) => !isEdit || CUSTOM_FIELD_CONTROLS[c].kind === CUSTOM_FIELD_CONTROLS[field!.control].kind);
  const records = CUSTOM_FIELD_MODULE_RECORDS[module];
  const savedOptionValues = useMemo(() => new Set((field?.options ?? []).map((o) => o.value)), [field]);
  const surfaces = useMemo(() => [...new Set(form.applies_to.flatMap((rt) => CUSTOM_FIELD_SURFACES[rt]))], [form.applies_to]);
  const gates = useMemo(() => [...new Set(form.applies_to.flatMap((rt) => CUSTOM_FIELD_GATES[rt]))], [form.applies_to]);
  const hasDeal = form.applies_to.includes('deal');
  const [dealStages, setDealStages] = useState<Array<{ key: string; label: string }>>([]);
  useEffect(() => {
    if (!open || !hasDeal) return;
    let alive = true;
    (async () => {
      const types = await dealsService.listTypes(workspaceId);
      const stages = (await Promise.all(types.map((t) => dealsService.listStages(t.id)))).flat();
      const byKey = new Map<string, string>();
      for (const st of stages) if (!st.is_won && !st.is_lost && !byKey.has(st.key)) byKey.set(st.key, st.label);
      if (alive) setDealStages([...byKey].map(([key, label]) => ({ key, label })));
    })().catch((err) => console.error('[FieldEditorDialog] deal stages failed', err));
    return () => { alive = false; };
  }, [open, hasDeal, workspaceId]);
  const toggleGate = (g: string, on: boolean) => set('required_at', on ? [...form.required_at, g] : form.required_at.filter((x) => x !== g));
  const groupChoices = groups.filter((g) => g.is_active && form.applies_to.every((rt) => g.applies_to.includes(rt)));
  const restricted = form.access === 'restricted';
  const carries = CUSTOM_FIELD_CONVERSIONS.filter(([from, to]) => form.applies_to.includes(from) && form.applies_to.includes(to))
    .map(([from, to]) => `${CUSTOM_FIELD_RECORD_LABELS[from]} → ${CUSTOM_FIELD_RECORD_LABELS[to]}`);

  const toggleRecord = (rt: CustomFieldRecordType, on: boolean) => {
    const applies = on ? [...form.applies_to, rt] : form.applies_to.filter((r) => r !== rt);
    const allowedSurfaces = new Set(applies.flatMap((r) => CUSTOM_FIELD_SURFACES[r]));
    const allowedGates = new Set(applies.flatMap((r) => CUSTOM_FIELD_GATES[r]));
    const group = groups.find((g) => g.id === form.group_id);
    setForm((f) => ({
      ...f,
      applies_to: applies,
      surfaces: f.surfaces.filter((s) => allowedSurfaces.has(s)),
      required_at: f.required_at.filter((g) => allowedGates.has(g) || (g.startsWith('before_stage:') && applies.includes('deal'))),
      group_id: group && applies.every((r) => group.applies_to.includes(r)) ? f.group_id : null,
    }));
  };

  const validationError = (): string | null => {
    if (!form.label.trim()) return 'Give the field a label.';
    if (!/^[a-z][a-z0-9_]{0,48}$/.test(form.field_key)) return 'The key must start with a letter and use only a–z, 0–9 and _.';
    if (form.applies_to.length === 0) return 'Choose at least one record this field appears on.';
    if ((kind === 'select' || kind === 'multiselect') && form.options.filter((o) => !o.archived).length === 0) return 'Add at least one option.';
    if ((kind === 'select' || kind === 'multiselect') && form.options.some((o) => !o.label.trim())) return 'Every option needs a label.';
    if (hasIncompleteCondition(form.conditions)) return 'Choose a value for every condition.';
    if (kind === 'reference' && !form.config.reference_target) return 'Choose what this field searches.';
    if (restricted && (!form.read_capability || !form.write_capability)) return 'Choose who can see and who can edit this field.';
    return null;
  };

  const save = async () => {
    const err = validationError();
    if (err) { toast({ title: err, variant: 'destructive' }); return; }
    setSaving(true);
    let restricting = false;
    try {
      const options = form.options.map((o, i): CustomFieldOption => ({ ...o, label: o.label.trim(), sort: i }));
      const input: DefinitionInput = { ...form, label: form.label.trim(), options, surfaces: restricted ? form.surfaces.filter((s) => !PUBLIC.has(s) && !readsRow(s)) : form.surfaces };
      if (!isEdit) {
        const sort = allFields.filter((f) => f.group_id === input.group_id).reduce((m, f) => Math.max(m, f.sort_order), 0) + 1;
        await customFieldsService.createDefinition(workspaceId, { ...input, sort_order: sort });
      } else {
        const accessChanged = field!.access !== input.access || field!.read_capability !== input.read_capability || field!.write_capability !== input.write_capability;
        // Restricting moves values, so it must follow taking the field off public surfaces; opening it up the reverse.
        if (accessChanged && input.access === 'everyone') await customFieldsService.setAccess(field!.id, 'everyone', null, null);
        await customFieldsService.updateDefinition(field!.id, input);
        if (accessChanged && input.access === 'restricted') {
          restricting = true;
          const r = await customFieldsService.setAccess(field!.id, 'restricted', input.read_capability, input.write_capability);
          if (r.moved) toast({ title: `Moved ${r.moved} stored value${r.moved === 1 ? '' : 's'} into restricted storage.` });
        }
      }
      onSaved();
      onOpenChange(false);
    } catch (e) {
      toast({ title: restricting ? 'The field was saved, but it is not restricted yet' : 'Could not save the field', description: getErrorMessage(e), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isEdit ? `Edit ${field!.label}` : 'New Custom Field'}</DialogTitle>
          <DialogDescription>Fields are stored on each record and shown where you choose below.</DialogDescription>
        </DialogHeader>

        <div className="space-y-6">
          <FormSection title="Field">
            <FormGrid cols={2}>
              <FormField label="Label">
                <Input value={form.label} autoFocus onChange={(e) => {
                  const label = e.target.value;
                  setForm((f) => ({ ...f, label, field_key: keyTouched ? f.field_key : slugifyFieldKey(label) }));
                }} />
              </FormField>
              <FormField label="Key" hint={isEdit ? 'Fixed once created: records store values under it.' : 'Used by imports, the API and automations.'}>
                <Input value={form.field_key} disabled={isEdit} className="font-mono text-xs"
                  onChange={(e) => { setKeyTouched(true); set('field_key', e.target.value.toLowerCase()); }} />
              </FormField>
              <FormField label="Type" hint={isEdit ? 'Only types that store values the same way are offered.' : undefined}>
                <Select value={form.control} onValueChange={(v) => set('control', v as CustomFieldControl)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {controls.map((c) => <SelectItem key={c} value={c}>{CUSTOM_FIELD_CONTROLS[c].label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </FormField>
              <FormField label="Group" optional>
                <Select value={form.group_id ?? NO_GROUP} onValueChange={(v) => set('group_id', v === NO_GROUP ? null : v)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_GROUP}>Other</SelectItem>
                    {groupChoices.map((g) => <SelectItem key={g.id} value={g.id}>{g.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </FormField>
              <FormField label="Description" optional className="sm:col-span-2">
                <Textarea rows={2} value={form.description ?? ''} onChange={(e) => set('description', e.target.value || null)} />
              </FormField>
              <FormField label="Greek Label" optional hint="Used on documents and public pages written in Greek.">
                <Input value={form.label_i18n.el ?? ''} onChange={(e) => set('label_i18n', { ...form.label_i18n, el: e.target.value })} />
              </FormField>
            </FormGrid>
            <FormField label="Appears On" hint={carries.length ? `The value carries over when converting: ${carries.join(', ')}.` : undefined}>
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                {records.map((rt) => (
                  <label key={rt} className="flex items-center gap-2 text-sm">
                    <Checkbox checked={form.applies_to.includes(rt)} onCheckedChange={(c) => toggleRecord(rt, !!c)} />
                    {CUSTOM_FIELD_RECORD_LABELS[rt]}
                  </label>
                ))}
              </div>
            </FormField>
          </FormSection>

          {(kind === 'select' || kind === 'multiselect') && (
            <FormSection title="Options" description="Renaming an option changes no record; removing a saved one archives it.">
              <OptionsEditor options={form.options} onChange={(o) => set('options', o)} savedValues={savedOptionValues} />
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={!!form.config.allow_inline_options} onCheckedChange={(c) => setConfig({ allow_inline_options: !!c })} />
                Let owners and admins add options while filling it in
              </label>
            </FormSection>
          )}

          {(kind === 'number' || kind === 'reference' || kind === 'text') && (
            <FormSection title="Value">
              <FormGrid cols={3}>
                {kind === 'number' && (
                  <>
                    <FormField label="Minimum" optional>
                      <LimitInput value={form.config.min} onChange={(min) => setConfig({ min })} />
                    </FormField>
                    <FormField label="Maximum" optional>
                      <LimitInput value={form.config.max} onChange={(max) => setConfig({ max })} />
                    </FormField>
                    <FormField label="Decimals" optional>
                      <Input inputMode="numeric" value={form.config.decimals ?? ''} onChange={(e) => setConfig({ decimals: /^[0-6]$/.test(e.target.value) ? Number(e.target.value) : undefined })} />
                    </FormField>
                    {form.control === 'currency' && (
                      <FormField label="Currency">
                        <Select value={form.config.currency_code ?? 'EUR'} onValueChange={(v) => setConfig({ currency_code: v })}>
                          <SelectTrigger><SelectValue /></SelectTrigger>
                          <SelectContent>{CURRENCIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
                        </Select>
                      </FormField>
                    )}
                  </>
                )}
                {kind === 'reference' && (
                  <>
                    <FormField label="Searches" hint={isEdit ? 'Fixed once created.' : undefined}>
                      <Select value={form.config.reference_target ?? ''} disabled={isEdit} onValueChange={(v) => setConfig({ reference_target: v as CustomFieldConfig['reference_target'] })}>
                        <SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger>
                        <SelectContent>
                          {(Object.keys(REFERENCE_TARGET_LABELS) as Array<keyof typeof REFERENCE_TARGET_LABELS>).map((t) => (
                            <SelectItem key={t} value={t}>{REFERENCE_TARGET_LABELS[t]}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </FormField>
                    <FormField label="Allows">
                      <Select value={form.config.multiple ? 'many' : 'one'} disabled={isEdit} onValueChange={(v) => setConfig({ multiple: v === 'many' })}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="one">One Record</SelectItem>
                          <SelectItem value="many">Several Records</SelectItem>
                        </SelectContent>
                      </Select>
                    </FormField>
                  </>
                )}
                {kind === 'text' && (
                  <FormField label="Placeholder" optional className="sm:col-span-2">
                    <Input value={form.config.placeholder ?? ''} onChange={(e) => setConfig({ placeholder: e.target.value || undefined })} />
                  </FormField>
                )}
              </FormGrid>
            </FormSection>
          )}

          <FormSection title="Where It Shows" description={restricted
            ? "A restricted field shows only in the record's own Custom fields area, to people allowed to see it."
            : "The record's own Custom fields area and create form always show it."}>
            <div className="grid gap-2 sm:grid-cols-2">
              {surfaces.map((s) => {
                const pub = PUBLIC.has(s);
                const blocked = restricted && (pub || readsRow(s));
                return (
                  <label key={s} className="flex items-center gap-2 text-sm">
                    <Checkbox checked={form.surfaces.includes(s) && !blocked} disabled={blocked}
                      onCheckedChange={(c) => set('surfaces', c ? [...form.surfaces, s] : form.surfaces.filter((x) => x !== s))} />
                    {CUSTOM_FIELD_SURFACE_LABELS[s] ?? s}
                    {pub && <Badge variant="info">Customer Sees It</Badge>}
                  </label>
                );
              })}
            </div>
          </FormSection>

          <FormSection title="Required" description="Saving is never blocked; the action named here is.">
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {gates.map((g) => (
                <label key={g} className="flex items-center gap-2 text-sm">
                  <Checkbox checked={form.required_at.includes(g)} onCheckedChange={(c) => toggleGate(g, !!c)} />
                  {CUSTOM_FIELD_GATE_LABELS[g] ?? g}
                </label>
              ))}
            </div>
            {hasDeal && dealStages.length > 0 && (
              <FormField label="Before Moving a Deal To">
                <div className="flex flex-wrap gap-x-5 gap-y-2">
                  {dealStages.map((st) => {
                    const g = `before_stage:${st.key}`;
                    return (
                      <label key={g} className="flex items-center gap-2 text-sm">
                        <Checkbox checked={form.required_at.includes(g)} onCheckedChange={(c) => toggleGate(g, !!c)} />
                        {st.label}
                      </label>
                    );
                  })}
                </div>
              </FormField>
            )}
          </FormSection>

          <FormSection title="Show Only When" description="A hidden field keeps its value; it is just not shown, required or printed.">
            <ConditionsEditor workspaceId={workspaceId} value={form.conditions} onChange={(c) => set('conditions', c)} appliesTo={form.applies_to}
              fields={allFields.filter((f) => f.id !== field?.id)} />
          </FormSection>

          <FormSection title="Access">
            <FormGrid cols={3}>
              <FormField label="Who Can See It"
                hint={restricted ? 'Stored apart from the record; never printed or shown to a customer.'
                  : 'Includes customer logins that can open the record. Use Restricted for margins, commissions or private notes.'}>
                <Select value={form.access} onValueChange={(v) => setForm((f) => ({
                  ...f, access: v as CustomFieldAccess,
                  read_capability: v === 'restricted' ? (f.read_capability ?? 'workspace.manage') : null,
                  write_capability: v === 'restricted' ? (f.write_capability ?? 'workspace.manage') : null,
                  customer_fillable: v === 'restricted' ? false : f.customer_fillable,
                }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="everyone">Everyone Who Sees The Record</SelectItem>
                    <SelectItem value="restricted">Restricted</SelectItem>
                  </SelectContent>
                </Select>
              </FormField>
              {restricted && (
                <>
                  <FormField label="Can See">
                    <Select value={form.read_capability ?? ''} onValueChange={(v) => set('read_capability', v)}>
                      <SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger>
                      <SelectContent>{Object.entries(ACCESS_CAPABILITY_LABELS).map(([c, l]) => <SelectItem key={c} value={c}>{l}</SelectItem>)}</SelectContent>
                    </Select>
                  </FormField>
                  <FormField label="Can Edit">
                    <Select value={form.write_capability ?? ''} onValueChange={(v) => set('write_capability', v)}>
                      <SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger>
                      <SelectContent>{Object.entries(ACCESS_CAPABILITY_LABELS).map(([c, l]) => <SelectItem key={c} value={c}>{l}</SelectItem>)}</SelectContent>
                    </Select>
                  </FormField>
                </>
              )}
            </FormGrid>
            {restricted && <p className="text-xs text-muted-foreground">Restricted values are stored apart from the record and never printed on documents or public pages.</p>}
            {!restricted && kind !== 'reference' && (form.applies_to.includes('lead') || form.applies_to.includes('quote')) && (
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={form.customer_fillable} onCheckedChange={(c) => set('customer_fillable', !!c)} />
                Customers may fill it in (WhatsApp and website lead forms, the public quote page)
              </label>
            )}
          </FormSection>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}><X />Cancel</Button>
          <Button onClick={save} disabled={saving}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{isEdit ? 'Save field' : 'Create field'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
