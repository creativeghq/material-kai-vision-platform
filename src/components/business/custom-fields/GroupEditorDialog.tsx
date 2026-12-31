import React, { useEffect, useState } from 'react';
import { Loader2, X } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Checkbox } from '@/components/core/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { FormField, FormGrid, FormSection } from '@/components/core/ui/form-layout';
import { useToast } from '@/hooks/use-toast';
import {
  CUSTOM_FIELD_MODULE_RECORDS,
  CUSTOM_FIELD_RECORD_LABELS,
  type CustomFieldModule,
  type CustomFieldPlacement,
  type CustomFieldRecordType,
} from '@/config/customFieldVocabulary';
import { customFieldsService, type CustomFieldDefinition, type CustomFieldGroup, type GroupInput } from '@/services/customFieldsService';
import { ConditionsEditor } from './ConditionsEditor';
import { hasIncompleteCondition } from './customFieldDisplay';
import { getErrorMessage } from '@/utils/errorText';

export const PLACEMENT_LABELS: Record<CustomFieldPlacement, string> = {
  custom_tab: 'In The Custom Fields Tab',
  own_tab: 'As Its Own Tab',
  details: 'Inside Details',
};

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  module: CustomFieldModule;
  group: CustomFieldGroup | null;
  fields: CustomFieldDefinition[];
  nextSortOrder: number;
  onSaved: () => void;
}

export const GroupEditorDialog: React.FC<Props> = ({ open, onOpenChange, workspaceId, module, group, fields, nextSortOrder, onSaved }) => {
  const { toast } = useToast();
  const records = CUSTOM_FIELD_MODULE_RECORDS[module];
  const empty: GroupInput = {
    module, name: '', description: null, applies_to: [...records], placement: 'custom_tab',
    collapsed_by_default: false, conditions: {}, label_i18n: {},
  };
  const [form, setForm] = useState<GroupInput>(empty);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setForm(group ? {
      module, name: group.name, description: group.description, applies_to: group.applies_to, placement: group.placement,
      collapsed_by_default: group.collapsed_by_default, conditions: group.conditions ?? {}, label_i18n: group.label_i18n ?? {},
    } : { ...empty, applies_to: [...records] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, group]);

  const inGroup = group ? fields.filter((f) => f.group_id === group.id) : [];
  const blocked = (rt: CustomFieldRecordType) => inGroup.some((f) => f.applies_to.includes(rt));

  const save = async () => {
    if (!form.name.trim()) { toast({ title: 'Give the group a name.', variant: 'destructive' }); return; }
    if (form.applies_to.length === 0) { toast({ title: 'Choose at least one record.', variant: 'destructive' }); return; }
    if (hasIncompleteCondition(form.conditions)) { toast({ title: 'Choose a value for every condition.', variant: 'destructive' }); return; }
    setSaving(true);
    try {
      const input = { ...form, name: form.name.trim() };
      if (group) await customFieldsService.updateGroup(group.id, input);
      else await customFieldsService.createGroup(workspaceId, { ...input, sort_order: nextSortOrder });
      onSaved();
      onOpenChange(false);
    } catch (e) {
      toast({ title: 'Could not save the group', description: getErrorMessage(e), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{group ? `Edit ${group.name}` : 'New Group'}</DialogTitle>
          <DialogDescription>A group is a titled section of custom fields on a record.</DialogDescription>
        </DialogHeader>
        <div className="space-y-6">
          <FormSection title="Group">
            <FormGrid cols={2}>
              <FormField label="Name"><Input value={form.name} autoFocus onChange={(e) => setForm({ ...form, name: e.target.value })} /></FormField>
              <FormField label="Greek Name" optional>
                <Input value={form.label_i18n.el ?? ''} onChange={(e) => setForm({ ...form, label_i18n: { ...form.label_i18n, el: e.target.value } })} />
              </FormField>
              <FormField label="Description" optional className="sm:col-span-2">
                <Input value={form.description ?? ''} onChange={(e) => setForm({ ...form, description: e.target.value || null })} />
              </FormField>
              <FormField label="Shown">
                <Select value={form.placement} onValueChange={(v) => setForm({ ...form, placement: v as CustomFieldPlacement })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {(Object.keys(PLACEMENT_LABELS) as CustomFieldPlacement[]).map((p) => <SelectItem key={p} value={p}>{PLACEMENT_LABELS[p]}</SelectItem>)}
                  </SelectContent>
                </Select>
              </FormField>
              <label className="flex items-center gap-2 self-end pb-2 text-sm">
                <Checkbox checked={form.collapsed_by_default} onCheckedChange={(c) => setForm({ ...form, collapsed_by_default: !!c })} />
                Start collapsed
              </label>
            </FormGrid>
            <FormField label="Appears On" hint={inGroup.length ? 'A record its fields appear on cannot be removed; move those fields first.' : undefined}>
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                {records.map((rt) => (
                  <label key={rt} className="flex items-center gap-2 text-sm">
                    <Checkbox checked={form.applies_to.includes(rt)} disabled={form.applies_to.includes(rt) && blocked(rt)}
                      onCheckedChange={(c) => setForm({ ...form, applies_to: c ? [...form.applies_to, rt] : form.applies_to.filter((r) => r !== rt) })} />
                    {CUSTOM_FIELD_RECORD_LABELS[rt]}
                  </label>
                ))}
              </div>
            </FormField>
          </FormSection>
          <FormSection title="Show Only When">
            <ConditionsEditor workspaceId={workspaceId} value={form.conditions} onChange={(c) => setForm({ ...form, conditions: c })} appliesTo={form.applies_to} fields={fields} />
          </FormSection>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}><X />Cancel</Button>
          <Button onClick={save} disabled={saving}>{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{group ? 'Save Group' : 'Create Group'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
