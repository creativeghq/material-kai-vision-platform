import React, { useEffect, useMemo, useState } from 'react';
import { Check, ChevronsUpDown, Loader2, Plus, X } from 'lucide-react';

import { cn } from '@/lib/utils';
import { toast } from '@/hooks/use-toast';
import { Input } from '@/components/core/ui/input';
import { Textarea } from '@/components/core/ui/textarea';
import { Checkbox } from '@/components/core/ui/checkbox';
import { RadioGroup, RadioGroupItem } from '@/components/core/ui/radio-group';
import { Badge } from '@/components/core/ui/badge';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/core/ui/popover';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/core/ui/command';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { NoneYet } from '@/components/core/hub/NoneYet';
import { CUSTOM_FIELD_SEARCHABLE_THRESHOLD } from '@/config/customFieldVocabulary';
import type { CustomFieldDefinition, CustomFieldOption } from '@/services/customFieldsService';
import { optionLabel } from './customFieldDisplay';
import { REFERENCE_TARGET_LABELS, resolveReferences, searchReferences, type ReferenceHit } from './referenceLookup';

export interface CustomFieldInputProps {
  def: CustomFieldDefinition;
  value: unknown;
  /** `commit` is true when the edit is complete (a pick, a toggle, a blur) and may be saved. */
  onChange: (value: unknown, commit: boolean) => void;
  workspaceId: string;
  disabled?: boolean;
  id?: string;
  /** Offered when the field allows options to be added while filling it in and the caller may manage fields. */
  onAddOption?: (label: string) => Promise<CustomFieldOption>;
}

const UNSET = '__unset__';

const activeOptions = (def: CustomFieldDefinition, keep: string[]) =>
  [...def.options]
    .filter((o) => !o.archived || keep.includes(o.value))
    .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));

/** One editor per control. The DB validator is the authority; this only shapes input. */
export const CustomFieldInput: React.FC<CustomFieldInputProps> = ({ def, value, onChange, workspaceId, disabled, id, onAddOption }) => {
  const str = value == null ? '' : String(value);

  switch (def.control) {
    case 'long_text':
      return (
        <Textarea id={id} value={str} disabled={disabled} rows={3} placeholder={def.config.placeholder}
          onChange={(e) => onChange(e.target.value, false)} onBlur={(e) => onChange(e.target.value, true)} />
      );
    case 'short_text': case 'email': case 'phone': case 'url':
      return (
        <Input id={id} value={str} disabled={disabled} placeholder={def.config.placeholder}
          type={def.control === 'email' ? 'email' : def.control === 'url' ? 'url' : def.control === 'phone' ? 'tel' : 'text'}
          onChange={(e) => onChange(e.target.value, false)} onBlur={(e) => onChange(e.target.value, true)} />
      );
    case 'number': case 'currency': case 'percent': {
      const suffix = def.control === 'currency' ? (def.config.currency_code || 'EUR') : def.control === 'percent' ? '%' : null;
      const toVal = (raw: string) => (raw.trim() === '' ? null : raw);
      return (
        <div className="relative">
          <Input id={id} value={str} disabled={disabled} inputMode="decimal" placeholder={def.config.placeholder}
            className={cn('tabular-nums', suffix && 'pr-12')}
            onChange={(e) => onChange(toVal(e.target.value), false)} onBlur={(e) => onChange(toVal(e.target.value), true)} />
          {suffix && <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">{suffix}</span>}
        </div>
      );
    }
    case 'date':
      // Typing a year passes through 0002, 0020 and 0202; only a four-digit year is a finished date.
      return (
        <Input id={id} type="date" value={str} disabled={disabled}
          onChange={(e) => onChange(e.target.value || null, /^[1-9]\d{3}-/.test(e.target.value))}
          onBlur={(e) => onChange(e.target.value || null, true)} />
      );
    case 'checkbox':
      // Yes / No / unset — a switch would save "No" on every record nobody touched.
      return (
        <Select value={value === true ? 'yes' : value === false ? 'no' : UNSET} disabled={disabled}
          onValueChange={(v) => onChange(v === 'yes' ? true : v === 'no' ? false : null, true)}>
          <SelectTrigger id={id}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={UNSET}>Not set</SelectItem>
            <SelectItem value="yes">Yes</SelectItem>
            <SelectItem value="no">No</SelectItem>
          </SelectContent>
        </Select>
      );
    case 'radio': {
      const opts = activeOptions(def, str ? [str] : []);
      return (
        <RadioGroup id={id} value={str} disabled={disabled} onValueChange={(v) => onChange(v, true)} className="flex flex-wrap gap-x-4 gap-y-2">
          {opts.map((o) => (
            <label key={o.value} className="flex items-center gap-2 text-sm">
              <RadioGroupItem value={o.value} /> {optionLabel(o, o.value)}
            </label>
          ))}
          {str && !disabled && (
            <button type="button" className="text-xs text-muted-foreground hover:text-foreground" onClick={() => onChange(null, true)}>Clear</button>
          )}
        </RadioGroup>
      );
    }
    case 'dropdown': case 'searchable_dropdown': {
      const opts = activeOptions(def, str ? [str] : []);
      if (def.control === 'dropdown' && opts.length <= CUSTOM_FIELD_SEARCHABLE_THRESHOLD && !onAddOption) {
        return (
          <Select value={str || UNSET} disabled={disabled} onValueChange={(v) => onChange(v === UNSET ? null : v, true)}>
            <SelectTrigger id={id}><SelectValue placeholder="Not set" /></SelectTrigger>
            <SelectContent>
              <SelectItem value={UNSET}>Not set</SelectItem>
              {opts.map((o) => <SelectItem key={o.value} value={o.value}>{optionLabel(o, o.value)}</SelectItem>)}
            </SelectContent>
          </Select>
        );
      }
      return <OptionCombobox id={id} def={def} options={opts} selected={str ? [str] : []} multiple={false} disabled={disabled}
        onAddOption={onAddOption} onChange={(vals) => onChange(vals[0] ?? null, true)} />;
    }
    case 'checkbox_list': {
      const selected = Array.isArray(value) ? value.map(String) : [];
      const opts = activeOptions(def, selected);
      return (
        <div id={id} className="flex flex-wrap gap-x-4 gap-y-2">
          {opts.map((o) => (
            <label key={o.value} className="flex items-center gap-2 text-sm">
              <Checkbox checked={selected.includes(o.value)} disabled={disabled}
                onCheckedChange={(c) => onChange(c ? [...selected, o.value] : selected.filter((v) => v !== o.value), true)} />
              {optionLabel(o, o.value)}
            </label>
          ))}
          {opts.length === 0 && <span className="text-xs text-muted-foreground">No options yet.</span>}
        </div>
      );
    }
    case 'multi_select': {
      const selected = Array.isArray(value) ? value.map(String) : [];
      return <OptionCombobox id={id} def={def} options={activeOptions(def, selected)} selected={selected} multiple disabled={disabled}
        onAddOption={onAddOption} onChange={(vals) => onChange(vals, true)} />;
    }
    case 'record_lookup':
      return <RecordLookup id={id} def={def} value={value} workspaceId={workspaceId} disabled={disabled} onChange={(v) => onChange(v, true)} />;
    default:
      return <Input id={id} value={str} disabled />;
  }
};

const OptionCombobox: React.FC<{
  id?: string; def: CustomFieldDefinition; options: CustomFieldOption[]; selected: string[]; multiple: boolean;
  disabled?: boolean; onChange: (values: string[]) => void; onAddOption?: (label: string) => Promise<CustomFieldOption>;
}> = ({ id, def, options, selected, multiple, disabled, onChange, onAddOption }) => {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<string[]>(selected);
  useEffect(() => { if (!open) setDraft(selected); }, [open, selected]);

  const labelOf = (v: string) => optionLabel(def.options.find((o) => o.value === v), v);
  const toggle = (v: string) => {
    if (!multiple) { onChange(selected[0] === v ? [] : [v]); setOpen(false); return; }
    setDraft((d) => (d.includes(v) ? d.filter((x) => x !== v) : [...d, v]));
  };
  const close = (o: boolean) => {
    setOpen(o);
    // A multi-pick commits once on close, so five tags are one save.
    if (!o && multiple && JSON.stringify(draft) !== JSON.stringify(selected)) onChange(draft);
  };
  const canAdd = !!onAddOption && search.trim().length > 0
    && !def.options.some((o) => o.label.toLowerCase() === search.trim().toLowerCase());
  const add = async () => {
    if (!onAddOption) return;
    setAdding(true);
    try {
      const opt = await onAddOption(search.trim());
      setSearch('');
      if (multiple) setDraft((d) => [...d, opt.value]); else { onChange([opt.value]); setOpen(false); }
    } catch (err) {
      toast({ title: 'Could not add the option', description: err instanceof Error ? err.message : (err as { message?: string })?.message, variant: 'destructive' });
    } finally { setAdding(false); }
  };
  const shown = multiple && open ? draft : selected;

  return (
    <Popover open={open} onOpenChange={close}>
      <PopoverTrigger asChild>
        <button id={id} type="button" disabled={disabled}
          className="flex min-h-10 w-full items-center justify-between gap-2 rounded-sm border border-input bg-background px-3 py-1.5 text-left text-sm disabled:opacity-60">
          <span className="flex flex-wrap gap-1">
            {shown.length === 0 && <span className="text-muted-foreground">Not set</span>}
            {!multiple && shown[0] && labelOf(shown[0])}
            {multiple && shown.map((v) => (
              <Badge key={v} variant={(def.options.find((o) => o.value === v)?.color as never) || 'neutral'} className="gap-1">
                {labelOf(v)}
                {!disabled && (
                  <X className="h-3 w-3 cursor-pointer" onClick={(e) => { e.stopPropagation(); if (open) setDraft((d) => d.filter((x) => x !== v)); else onChange(selected.filter((x) => x !== v)); }} />
                )}
              </Badge>
            ))}
          </span>
          <ChevronsUpDown className="h-4 w-4 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[--radix-popover-trigger-width] min-w-[16rem] p-0" align="start">
        <Command>
          <CommandInput placeholder="Search…" value={search} onValueChange={setSearch} />
          <CommandList>
            <CommandEmpty>No matching option.</CommandEmpty>
            <CommandGroup>
              {options.map((o) => (
                <CommandItem key={o.value} value={`${o.label} ${o.value}`} onSelect={() => toggle(o.value)}>
                  <Check className={cn('mr-2 h-4 w-4', (multiple ? draft : selected).includes(o.value) ? 'opacity-100' : 'opacity-0')} />
                  {optionLabel(o, o.value)}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
          {canAdd && (
            <button type="button" onClick={add} disabled={adding}
              className="flex w-full items-center gap-2 border-t border-hairline px-3 py-2 text-left text-sm hover:bg-muted/50">
              {adding ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Add "{search.trim()}"
            </button>
          )}
        </Command>
      </PopoverContent>
    </Popover>
  );
};

const RecordLookup: React.FC<{
  id?: string; def: CustomFieldDefinition; value: unknown; workspaceId: string; disabled?: boolean; onChange: (v: unknown) => void;
}> = ({ id, def, value, workspaceId, disabled, onChange }) => {
  const target = def.config.reference_target ?? 'contact';
  const multiple = !!def.config.multiple;
  const ids = useMemo(() => (Array.isArray(value) ? value.map(String) : value ? [String(value)] : []), [value]);
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<ReferenceHit[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchFailed, setSearchFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    const missing = ids.filter((i) => !(i in labels));
    if (missing.length === 0) return;
    resolveReferences(workspaceId, target, missing)
      .then((l) => { if (alive) setLabels((prev) => ({ ...prev, ...l, ...Object.fromEntries(missing.filter((m) => !(m in l)).map((m) => [m, 'Removed record'])) })); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [ids, labels, target, workspaceId]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoading(true);
    const t = setTimeout(() => {
      searchReferences(workspaceId, target, query)
        .then((h) => { if (alive) { setHits(h); setSearchFailed(false); setLabels((prev) => ({ ...prev, ...Object.fromEntries(h.map((x) => [x.id, x.label])) })); } })
        .catch(() => { if (alive) { setHits([]); setSearchFailed(true); } })
        .finally(() => { if (alive) setLoading(false); });
    }, 200);
    return () => { alive = false; clearTimeout(t); };
  }, [open, query, target, workspaceId]);

  const pick = (hitId: string) => {
    if (multiple) onChange(ids.includes(hitId) ? ids.filter((x) => x !== hitId) : [...ids, hitId]);
    else { onChange(ids[0] === hitId ? null : hitId); setOpen(false); }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button id={id} type="button" disabled={disabled}
          className="flex min-h-10 w-full items-center justify-between gap-2 rounded-sm border border-input bg-background px-3 py-1.5 text-left text-sm disabled:opacity-60">
          <span className="flex flex-wrap gap-1">
            {ids.length === 0 && <span className="text-muted-foreground">Search {REFERENCE_TARGET_LABELS[target].toLowerCase()}…</span>}
            {ids.map((i) => (
              <Badge key={i} variant="neutral" className="gap-1">
                {labels[i] ?? '…'}
                {!disabled && <X className="h-3 w-3 cursor-pointer" onClick={(e) => { e.stopPropagation(); onChange(multiple ? ids.filter((x) => x !== i) : null); }} />}
              </Badge>
            ))}
          </span>
          <ChevronsUpDown className="h-4 w-4 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[--radix-popover-trigger-width] min-w-[18rem] p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput placeholder={`Search ${REFERENCE_TARGET_LABELS[target].toLowerCase()}…`} value={query} onValueChange={setQuery} />
          <CommandList>
            {loading && <div className="flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground"><Loader2 className="h-3 w-3 animate-spin" /> Searching…</div>}
            {!loading && <CommandEmpty>{searchFailed ? 'The search failed. Try again.' : <NoneYet>Nothing found.</NoneYet>}</CommandEmpty>}
            <CommandGroup>
              {hits.map((h) => (
                <CommandItem key={h.id} value={h.id} onSelect={() => pick(h.id)}>
                  <Check className={cn('mr-2 h-4 w-4', ids.includes(h.id) ? 'opacity-100' : 'opacity-0')} />
                  <span className="truncate">{h.label}</span>
                  {h.sub && <span className="ml-2 truncate text-xs text-muted-foreground">{h.sub}</span>}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
};
