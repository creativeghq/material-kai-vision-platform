import React, { useState } from 'react';
import { ArrowDown, ArrowUp, Archive, ArchiveRestore, ClipboardPaste, Plus } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Textarea } from '@/components/core/ui/textarea';
import { Badge } from '@/components/core/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { slugifyOptionValue, type CustomFieldOption } from '@/services/customFieldsService';
import { OPTION_TONES, OPTION_TONE_LABELS } from './customFieldDisplay';

interface Props {
  options: CustomFieldOption[];
  onChange: (options: CustomFieldOption[]) => void;
  /** Values that existed when the dialog opened: those can only be archived, never removed. */
  savedValues: Set<string>;
}

const NO_TONE = '__none__';

/** Labels are renamable because records store the value slug; removing a saved option archives it. */
export const OptionsEditor: React.FC<Props> = ({ options, onChange, savedValues }) => {
  const [newLabel, setNewLabel] = useState('');
  const [pasting, setPasting] = useState(false);
  const [pasted, setPasted] = useState('');

  const resort = (list: CustomFieldOption[]) => list.map((o, i) => ({ ...o, sort: i }));
  const taken = () => new Set(options.map((o) => o.value));

  const addLabels = (labels: string[]) => {
    const t = taken();
    const lower = new Set(options.map((o) => o.label.toLowerCase()));
    const added: CustomFieldOption[] = [];
    for (const raw of labels) {
      const label = raw.trim();
      if (!label || lower.has(label.toLowerCase())) continue;
      const value = slugifyOptionValue(label, t);
      t.add(value);
      lower.add(label.toLowerCase());
      added.push({ value, label, archived: false });
    }
    if (added.length) onChange(resort([...options, ...added]));
  };

  const update = (i: number, patch: Partial<CustomFieldOption>) =>
    onChange(options.map((o, j) => (j === i ? { ...o, ...patch } : o)));
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= options.length) return;
    const next = [...options];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(resort(next));
  };
  const remove = (i: number) => {
    const o = options[i];
    if (savedValues.has(o.value)) update(i, { archived: !o.archived });
    else onChange(resort(options.filter((_, j) => j !== i)));
  };

  return (
    <div className="space-y-2">
      {options.map((o, i) => (
        <div key={o.value} className="grid grid-cols-[1fr_1fr_7rem_auto] items-center gap-2">
          <Input value={o.label} aria-label="Option label" onChange={(e) => update(i, { label: e.target.value })} className={o.archived ? 'text-muted-foreground line-through' : undefined} />
          <Input value={o.label_i18n?.el ?? ''} placeholder="Greek label" aria-label="Greek label"
            onChange={(e) => update(i, { label_i18n: { ...(o.label_i18n ?? {}), el: e.target.value } })} />
          <Select value={o.color || NO_TONE} onValueChange={(v) => update(i, { color: v === NO_TONE ? null : v })}>
            <SelectTrigger aria-label="Colour"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_TONE}>No Colour</SelectItem>
              {OPTION_TONES.map((t) => (
                <SelectItem key={t} value={t}><Badge variant={t}>{OPTION_TONE_LABELS[t]}</Badge></SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="flex items-center">
            <Button type="button" variant="ghost" size="icon" className="h-8 w-8" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move up"><ArrowUp className="h-4 w-4" /></Button>
            <Button type="button" variant="ghost" size="icon" className="h-8 w-8" onClick={() => move(i, 1)} disabled={i === options.length - 1} aria-label="Move down"><ArrowDown className="h-4 w-4" /></Button>
            <Button type="button" variant="ghost" size="icon" className="h-8 w-8" onClick={() => remove(i)}
              aria-label={savedValues.has(o.value) ? (o.archived ? 'Restore option' : 'Archive option') : 'Remove option'}
              title={savedValues.has(o.value) ? (o.archived ? 'Restore' : 'Archive — records holding it keep it') : 'Remove'}>
              {o.archived ? <ArchiveRestore className="h-4 w-4" /> : <Archive className="h-4 w-4" />}
            </Button>
          </div>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2">
        <Input value={newLabel} placeholder="New option" className="max-w-xs" onChange={(e) => setNewLabel(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addLabels([newLabel]); setNewLabel(''); } }} />
        <Button type="button" variant="outline" size="sm" onClick={() => { addLabels([newLabel]); setNewLabel(''); }} disabled={!newLabel.trim()}>
          <Plus className="mr-1 h-4 w-4" /> Add option
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => setPasting((p) => !p)}>
          <ClipboardPaste className="mr-1 h-4 w-4" /> Paste a list
        </Button>
      </div>
      {pasting && (
        <div className="space-y-2">
          <Textarea rows={4} value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder="One option per line" />
          <Button type="button" size="sm" variant="outline" onClick={() => { addLabels(pasted.split(/\r?\n/)); setPasted(''); setPasting(false); }}>
            Add {pasted.split(/\r?\n/).filter((l) => l.trim()).length} options
          </Button>
        </div>
      )}
    </div>
  );
};
