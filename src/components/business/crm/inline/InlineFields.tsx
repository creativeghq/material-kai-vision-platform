/**
 * View-first inline-edit primitives for the CRM detail pages (item 9). Each field
 * renders its value as TEXT with a hover pencil (click to edit) and a copy icon.
 * Committing calls `onSave(value)` which patches immediately (optimistic) — there
 * is no page-level Edit/Save mode for existing records. Esc cancels, Enter / blur
 * commits (Textarea commits on blur; Enter inserts a newline).
 *
 * Used by ContactDetailPage / CompanyDetailPage.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Pencil, Copy, Check, Loader2, ChevronsUpDown } from 'lucide-react';
import { Input } from '@/components/core/ui/input';
import { Textarea } from '@/components/core/ui/textarea';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/core/ui/popover';
import {
  Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList,
} from '@/components/core/ui/command';
import { useToast } from '@/hooks/use-toast';

import { onEnterOrSpace } from '@/utils/a11y';

type SaveFn = (value: any) => Promise<void> | void;

/**
 * Every commit here is `try { await onSave(...) } finally { setSaving(false) }` — no `catch`.
 * On failure the spinner stopped, the field stayed open, and NOTHING told the user (#366 BU-11).
 * An inline edit is optimistic by design, so a silent failure looks exactly like a save: the
 * operator moves on believing the value is stored.
 *
 * The field is left OPEN with the draft intact so the edit is not lost — retry is one Enter away.
 */
function useSaveFailureToast() {
  const { toast } = useToast();
  return (err: unknown) => toast({
    title: 'Not saved',
    description: err instanceof Error ? err.message : 'The change was not stored — try again.',
    variant: 'destructive',
  });
}

/** Small copy-to-clipboard button shown next to copyable values. */
export const CopyButton: React.FC<{ value?: string | null; className?: string }> = ({ value, className }) => {
  const { toast } = useToast();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  if (!value) return null;
  return (
    <button
      type="button"
      aria-label="Copy"
      className={`shrink-0 opacity-0 group-hover:opacity-60 hover:!opacity-100 transition-opacity ${className ?? ''}`}
      onClick={async (e) => {
        e.stopPropagation();
        try {
          await navigator.clipboard.writeText(String(value));
          setCopied(true);
          timer.current = setTimeout(() => setCopied(false), 1200);
        } catch {
          toast({ title: 'Copy failed', variant: 'destructive' });
        }
      }}
    >
      {copied ? <Check className="h-3.5 w-3.5 text-primary" /> : <Copy className="h-3.5 w-3.5" />}
    </button>
  );
};

interface RowShellProps {
  label?: string;
  hint?: string;
  children: React.ReactNode;
}
const Field: React.FC<RowShellProps> = ({ label, hint, children }) => (
  <div className="space-y-1">
    {label && <div className="text-xs font-medium text-muted-foreground">{label}</div>}
    {children}
    {hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}
  </div>
);

interface InlineTextProps {
  value: string | number | null | undefined;
  onSave: SaveFn;
  label?: string;
  placeholder?: string;
  hint?: string;
  type?: 'text' | 'email' | 'tel' | 'url' | 'number' | 'date';
  multiline?: boolean;
  copy?: boolean;
  emptyText?: string;
  /** Render the saved value with custom formatting (display only). */
  display?: (v: string) => React.ReactNode;
  /** Always render the raw input (no view mode) — used for the create-new form. */
  alwaysEdit?: boolean;
}

const toSaveValue = (raw: string, type: string) =>
  type === 'number' ? (raw === '' ? null : Number(raw)) : (raw === '' ? null : raw);

// Inline multiline editing should read like "typing into the line" — not a big
// bordered box. Strip the card chrome (border/rounding/min-height/bg) and leave a
// single bottom rule that highlights on focus.
const INLINE_TEXTAREA_CLASS =
  'min-h-0 rounded-none border-0 border-b border-input bg-transparent px-0 py-1 shadow-none resize-none ' +
  'hover:border-input focus-visible:ring-0 focus-visible:border-primary';

/** Click-to-edit text / textarea / number field with copy. */
export const InlineText: React.FC<InlineTextProps> = ({
  value, onSave, label, placeholder, hint, type = 'text', multiline, copy = true, emptyText = 'Not set', display, alwaysEdit,
}) => {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const reportSaveFailure = useSaveFailureToast();
  const str = value == null ? '' : String(value);

  const begin = () => { setDraft(str); setEditing(true); };
  const commit = async () => {
    if (draft === str) { setEditing(false); return; }
    setSaving(true);
    try {
      await onSave(toSaveValue(draft, type));
      setEditing(false);
    } catch (err) {
      // Stay in edit mode: the draft survives so the operator can retry without retyping.
      reportSaveFailure(err);
    } finally {
      setSaving(false);
    }
  };

  // Create-new form: a plain always-on field bound directly to parent state.
  if (alwaysEdit) {
    return (
      <Field label={label} hint={hint}>
        {multiline ? (
          <Textarea className={INLINE_TEXTAREA_CLASS} value={str} placeholder={placeholder} rows={2} onChange={(e) => onSave(toSaveValue(e.target.value, type))} />
        ) : (
          <Input type={type} value={str} placeholder={placeholder} onChange={(e) => onSave(toSaveValue(e.target.value, type))} />
        )}
      </Field>
    );
  }

  if (editing) {
    const commonProps = {
      autoFocus: true,
      value: draft,
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setDraft(e.target.value),
      onBlur: commit,
      placeholder,
    };
    return (
      <Field label={label} hint={hint}>
        {multiline ? (
          <Textarea {...commonProps} className={INLINE_TEXTAREA_CLASS} rows={2} onKeyDown={(e) => { if (e.key === 'Escape') setEditing(false); }} />
        ) : (
          <Input
            {...commonProps}
            type={type}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } if (e.key === 'Escape') setEditing(false); }}
          />
        )}
      </Field>
    );
  }

  return (
    <Field label={label} hint={hint}>
      <div
        role="button"
        tabIndex={0}
        onKeyDown={onEnterOrSpace(() => begin)}
        className="group flex items-center gap-2 min-h-[28px] cursor-text rounded -mx-2 px-2 hover:bg-muted/40"
        onClick={begin}
      >
        <span className="flex-1 text-sm break-words">
          {str ? (display ? display(str) : str) : <span className="text-muted-foreground">{emptyText}</span>}
        </span>
        {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" /> : (
          <>
            {copy && <CopyButton value={str} />}
            <Pencil className="h-3.5 w-3.5 shrink-0 opacity-0 group-hover:opacity-60" />
          </>
        )}
      </div>
    </Field>
  );
};

interface InlineSelectProps {
  value: string | null | undefined;
  onSave: SaveFn;
  /** `searchText` drives the type-to-filter box; falls back to `value` when omitted. */
  options: Array<{ value: string; label: React.ReactNode; searchText?: string }>;
  label?: string;
  hint?: string;
  placeholder?: string;
  /** Display label for the current value (falls back to matching option). */
  displayValue?: React.ReactNode;
  /** Value treated as "unset" / cleared → saves null. */
  unsetValue?: string;
  copyValue?: string | null;
  /** Always render the dropdown (no view mode) — used for the create-new form. */
  alwaysEdit?: boolean;
  /** Show the search box once the list reaches this many options (default 6). */
  searchThreshold?: number;
}

/**
 * Inline select rendered as a searchable combobox (Popover + cmdk Command) so any
 * long list (VAT-exemption reasons, countries, …) is type-to-filter. The search
 * box appears automatically once the list reaches `searchThreshold` options; short
 * lists stay a plain click-list. In view mode the trigger is borderless and reads
 * like text, with the chevron fading in on hover; `alwaysEdit` (create form) shows
 * a normal bordered control.
 */
export const InlineSelect: React.FC<InlineSelectProps> = ({
  value, onSave, options, label, hint, placeholder = 'Not set', displayValue, copyValue, alwaysEdit, searchThreshold = 6,
}) => {
  const [saving, setSaving] = useState(false);
  const [open, setOpen] = useState(false);
  const reportSaveFailure = useSaveFailureToast();

  const selected = value != null ? options.find((o) => o.value === value) : undefined;
  const current = displayValue ?? selected?.label;
  const showSearch = options.length >= searchThreshold;

  const pick = async (v: string | null) => {
    setOpen(false);
    if (v === (value ?? null)) return;
    setSaving(true);
    try { await onSave(v); }
    catch (err) { reportSaveFailure(err); }
    finally { setSaving(false); }
  };

  const triggerClass = alwaysEdit
    ? 'flex h-10 w-full items-center justify-between rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2'
    : 'group/trigger flex min-h-[28px] w-[calc(100%+1rem)] items-center justify-between gap-2 rounded -mx-2 px-2 py-1 text-sm hover:bg-muted/40 focus:outline-none';

  return (
    <Field label={label} hint={hint}>
      <div className="group flex items-center gap-1">
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <button type="button" className={triggerClass}>
              <span className={`flex-1 truncate text-left ${current ? '' : 'text-muted-foreground'}`}>{current ?? placeholder}</span>
              <ChevronsUpDown className={`h-3.5 w-3.5 shrink-0 opacity-50 ${alwaysEdit ? '' : 'opacity-0 group-hover:opacity-50'}`} />
            </button>
          </PopoverTrigger>
          <PopoverContent className="w-[--radix-popover-trigger-width] min-w-[220px] p-0" align="start">
            <Command>
              {showSearch && <CommandInput placeholder="Search…" />}
              <CommandList>
                <CommandEmpty>No match.</CommandEmpty>
                <CommandGroup>
                  <CommandItem value="__unset__ none clear" onSelect={() => pick(null)}>
                    <Check className={`mr-2 h-3.5 w-3.5 shrink-0 ${value == null ? 'opacity-100' : 'opacity-0'}`} />
                    <span className="text-muted-foreground">{placeholder}</span>
                  </CommandItem>
                  {options.map((o) => (
                    <CommandItem key={o.value} value={`${o.value} ${o.searchText ?? ''}`} onSelect={() => pick(o.value)}>
                      <Check className={`mr-2 h-3.5 w-3.5 shrink-0 ${value === o.value ? 'opacity-100' : 'opacity-0'}`} />
                      <span className="flex-1">{o.label}</span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
        {saving && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground shrink-0" />}
        {!alwaysEdit && copyValue && <CopyButton value={copyValue} />}
      </div>
    </Field>
  );
};
