import React, { useState } from 'react';
import { Check, ChevronsUpDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import {
  Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList,
} from '@/components/core/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/core/ui/popover';
import { NoneYet } from '@/components/core/hub/NoneYet';

/** Country picker searched by code or name; `value` is a code from `options`, or '' when unset. */
export const CountryCombobox: React.FC<{
  options: ReadonlyArray<{ code: string; name: string; eu?: boolean }>;
  value: string;
  onChange: (code: string) => void;
  allowUnset?: boolean;
  placeholder?: string;
  triggerClassName?: string;
  id?: string;
  disabled?: boolean;
}> = ({ options, value, onChange, allowUnset = false, placeholder = 'Not set', triggerClassName, id, disabled }) => {
  const [open, setOpen] = useState(false);
  const selected = options.find((o) => o.code === value);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          className={cn('justify-between font-normal rounded-md', triggerClassName)}
        >
          {selected ? (
            <span className="flex items-center gap-2 truncate">
              <span className="font-mono text-[10px]">{selected.code}</span>
              <span className="truncate">{selected.name}</span>
            </span>
          ) : (
            <span className="text-muted-foreground">{placeholder}</span>
          )}
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[260px] p-0" align="start">
        <Command>
          <CommandInput placeholder="Search country or code…" />
          <CommandList>
            <CommandEmpty><NoneYet>No country found.</NoneYet></CommandEmpty>
            <CommandGroup>
              {allowUnset && (
                <CommandItem
                  value="__unset not set"
                  onSelect={() => { onChange(''); setOpen(false); }}
                >
                  <Check className={cn('mr-2 h-4 w-4', value ? 'opacity-0' : 'opacity-100')} />
                  <span className="text-muted-foreground">Not set</span>
                </CommandItem>
              )}
              {options.map((o) => (
                <CommandItem
                  key={o.code}
                  value={`${o.code} ${o.name}`}
                  onSelect={() => { onChange(o.code); setOpen(false); }}
                >
                  <Check className={cn('mr-2 h-4 w-4', value === o.code ? 'opacity-100' : 'opacity-0')} />
                  <span className="font-mono text-[10px] w-7 shrink-0">{o.code}</span>
                  <span className="flex-1 truncate">{o.name}</span>
                  {o.eu && <Badge variant="outline" className="text-[9px] py-0 ml-2">EU</Badge>}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
};
