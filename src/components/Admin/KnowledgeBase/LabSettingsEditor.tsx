import React from 'react';
import { X } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { FormField, FormGrid, FormSection } from '@/components/core/ui/form-layout';
import { Input } from '@/components/core/ui/input';
import { SearchableSelect } from '@/components/core/ui/searchable-select';
import { Textarea } from '@/components/core/ui/textarea';
import { useFieldRegistry } from '@/hooks/useFieldRegistry';
import { parseLabSpec, type LabControl } from '@/lib/labs/labSpec';

type Json = Record<string, unknown>;
type Metadata = Json & { lab?: Json };

const NUMBERS = [['min', 'Lowest'], ['max', 'Highest'], ['step', 'Step'], ['default', 'Starts At']] as const;
const lines = (text: string) => text.split('\n').filter((l) => l.trim() !== '');
const inputName = (key: string) => key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

export const LabSettingsEditor: React.FC<{ metadata: Metadata; onChange: (metadata: Metadata) => void }> = ({ metadata, onChange }) => {
  const { snapshot, error } = useFieldRegistry();
  const spec = parseLabSpec(metadata);
  const lab = metadata.lab ?? {};
  const controls = (lab.controls ?? {}) as Record<string, LabControl>;
  const stages = Array.isArray(lab.stages) ? lab.stages as Array<{ key: string; title: string; text: string }> : [];
  const fieldMap = (lab.field_map ?? {}) as Record<string, string[]>;
  const set = (patch: Json) => onChange({ ...metadata, lab: { ...lab, ...patch } });
  const setControl = (key: string, patch: Partial<LabControl>) => set({ controls: { ...controls, [key]: { ...controls[key], ...patch } } });
  const options = (snapshot?.fields ?? []).filter((f) => f.sensitivity === 'public').map((f) => ({ value: f.name, label: f.label, hint: f.name }));
  const listField = (key: string) => ({
    defaultValue: (Array.isArray(lab[key]) ? lab[key] as string[] : []).join('\n'),
    onBlur: (e: React.FocusEvent<HTMLTextAreaElement>) => set({ [key]: lines(e.target.value) }),
  });

  return (
    <div className="space-y-8 p-6">
      {!spec && <p role="alert" className="text-sm text-destructive">These settings cannot be used. Each range needs a lowest value below the highest, a step above zero and a start inside the range.</p>}
      <FormSection title="Ranges" description="The sliders a reader can move.">
        {Object.entries(controls).map(([key, c]) => (
          <FormGrid key={key} cols={6} className="border-b border-hairline pb-4">
            <FormField label="Label" className="sm:col-span-2"><Input value={c.label ?? ''} onChange={(e) => setControl(key, { label: e.target.value })} /></FormField>
            {NUMBERS.map(([name, label]) => (
              <FormField key={name} label={`${label}${c.unit ? ` (${c.unit})` : ''}`}>
                <Input type="number" step="any" value={Number.isFinite(c[name]) ? c[name] : ''} onChange={(e) => setControl(key, { [name]: e.target.valueAsNumber })} />
              </FormField>
            ))}
          </FormGrid>
        ))}
      </FormSection>
      <FormSection title="Parts of the Figure" description="The text shown under the drawing for each part.">
        {stages.map((s, i) => {
          const setStage = (patch: Partial<typeof s>) => set({ stages: stages.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
          return (
            <div key={s.key} className="space-y-3 border-b border-hairline pb-4">
              <FormField label="Title"><Input value={s.title} onChange={(e) => setStage({ title: e.target.value })} /></FormField>
              <FormField label="Text"><Textarea rows={3} value={s.text} onChange={(e) => setStage({ text: e.target.value })} /></FormField>
            </div>
          );
        })}
      </FormSection>
      <FormSection title="Product Fields" description="What the figure reads from a product. The first field with a value is used.">
        {error && <p role="alert" className="text-sm text-destructive">The product fields could not be loaded, so none can be added now.</p>}
        {Object.entries(fieldMap).map(([input, names]) => {
          const setNames = (next: string[]) => set({ field_map: { ...fieldMap, [input]: next } });
          return (
            <FormField key={input} label={inputName(input)} htmlFor={`lab-field-${input}`}>
              <ul className="divide-y divide-hairline">
                {names.map((name) => (
                  <li key={name} className="flex items-center justify-between gap-3 py-1 text-sm">
                    <span>{options.find((o) => o.value === name)?.label ?? name}{snapshot && !options.some((o) => o.value === name) && <span className="text-destructive"> (not an active field)</span>}</span>
                    <Button type="button" variant="ghost" size="icon" aria-label={`Remove ${name}`} onClick={() => setNames(names.filter((n) => n !== name))}><X /></Button>
                  </li>
                ))}
              </ul>
              <SearchableSelect id={`lab-field-${input}`} value="" placeholder="Add a field" options={options.filter((o) => !names.includes(o.value))} onChange={(v) => v && setNames([...names, v])} />
            </FormField>
          );
        })}
      </FormSection>
      <FormSection title="Where It Applies and What It Leaves Out">
        <FormField label="Product Types" optional hint="One per line. Empty means every product in the linked categories."><Textarea rows={3} {...listField('product_types')} /></FormField>
        <FormField label="How This Is Calculated" hint="One note per line."><Textarea rows={5} {...listField('model_notes')} /></FormField>
      </FormSection>
    </div>
  );
};
