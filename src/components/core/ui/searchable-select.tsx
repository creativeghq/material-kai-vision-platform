import React, { useMemo, useState } from 'react';
import { Check, ChevronsUpDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/core/ui/button';
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/core/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/core/ui/popover';
import { foldForSearch } from '@/components/core/filters/types';

export interface SearchableOption {
  value: string;
  label: string;
  hint?: string | null;
}

const MAX_SHOWN = 100;

export const SearchableSelect: React.FC<{
  value: string;
  onChange: (value: string) => void;
  options: SearchableOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  noneLabel?: string;
  id?: string;
  disabled?: boolean;
  className?: string;
  'aria-label'?: string;
}> = ({
  value, onChange, options, placeholder = 'Select…', searchPlaceholder = 'Search…',
  emptyText = 'Nothing to pick yet', noneLabel, id, disabled, className, 'aria-label': ariaLabel,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const selected = options.find((o) => o.value === value);

  const matches = useMemo(() => {
    const words = foldForSearch(query).split(/\s+/).filter(Boolean);
    if (words.length === 0) return options;
    return options.filter((o) => {
      const text = foldForSearch(`${o.label} ${o.hint ?? ''}`);
      return words.every((w) => text.includes(w));
    });
  }, [options, query]);

  const pick = (next: string) => { onChange(next); setOpen(false); setQuery(''); };

  return (
    <Popover modal open={open} onOpenChange={(o) => { setOpen(o); if (!o) setQuery(''); }}>
      <PopoverTrigger asChild>
        <Button
          id={id} type="button" variant="outline" role="combobox" aria-expanded={open}
          aria-label={ariaLabel} disabled={disabled}
          className={cn('w-full justify-between font-normal', className)}
        >
          <span className={cn('truncate', !selected && 'text-muted-foreground')}>
            {selected ? selected.label : (noneLabel ?? placeholder)}
          </span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[max(var(--radix-popover-trigger-width),18rem)] p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput placeholder={searchPlaceholder} value={query} onValueChange={setQuery} />
          <CommandList>
            {matches.length === 0 && (
              <p className="px-3 py-4 text-center text-sm text-muted-foreground">
                {options.length === 0 ? emptyText : 'No matches'}
              </p>
            )}
            <CommandGroup>
              {noneLabel && !query && (
                <CommandItem value="__none" onSelect={() => pick('')}>
                  <Check className={cn('mr-2 h-4 w-4 shrink-0', value ? 'opacity-0' : 'opacity-100')} />
                  <span className="text-muted-foreground">{noneLabel}</span>
                </CommandItem>
              )}
              {matches.slice(0, MAX_SHOWN).map((o) => (
                <CommandItem key={o.value} value={o.value} onSelect={() => pick(o.value)}>
                  <Check className={cn('mr-2 h-4 w-4 shrink-0', value === o.value ? 'opacity-100' : 'opacity-0')} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{o.label}</span>
                    {o.hint && <span className="block truncate text-xs text-muted-foreground">{o.hint}</span>}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
            {matches.length > MAX_SHOWN && (
              <p className="border-t border-hairline px-3 py-2 text-xs text-muted-foreground">
                Showing {MAX_SHOWN} of {matches.length}. Type to narrow it down.
              </p>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
};
