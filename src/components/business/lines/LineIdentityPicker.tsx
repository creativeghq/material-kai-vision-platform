/** Which variant is this line? (#347 phase 5.2) */
import React, { useEffect, useState } from 'react';
import { ChevronDown, PackageCheck } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/core/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { lineIdentityService, type LineIdentityOption, type LineVariantCheck } from '@/services/lineIdentityService';

export interface LineIdentityPickerProps {
  productId?: string | null;
  /** The line's current `selected_attributes`. */
  value: Record<string, string>;
  /**
   * Receives the full attribute map AND the two projected columns together — they are derived
   * from one another and must be written in the same update, or the line's label and its
   * attributes drift apart.
   */
  onChange: (next: {
    selected_attributes: Record<string, string>;
    selected_size: string | null;
    selected_color: string | null;
  }) => void;
  disabled?: boolean;
  className?: string;
  text?: string | null;
  id?: string;
}

/** Sentinel for "no choice made" — Radix Select cannot hold an empty string as a value. */
const NONE = '__none__';

export const LineIdentityPicker: React.FC<LineIdentityPickerProps> = ({
  productId, value, onChange, disabled, className, text, id,
}) => {
  const [opts, setOpts] = useState<LineIdentityOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [check, setCheck] = useState<LineVariantCheck | null>(null);
  const valueKey = JSON.stringify(value ?? {});

  useEffect(() => {
    let cancelled = false;
    if (!productId) { setCheck(null); return; }
    lineIdentityService.check([{ key: 'line', productId, attributes: JSON.parse(valueKey), text: text ?? null }])
      .then((m) => { if (!cancelled) setCheck(m.get('line') ?? null); })
      .catch(() => { if (!cancelled) setCheck(null); });
    return () => { cancelled = true; };
  }, [productId, valueKey, text]);

  useEffect(() => {
    let cancelled = false;
    if (!productId) { setOpts([]); return; }
    setLoading(true);
    lineIdentityService.optionsFor(productId)
      .then((r) => { if (!cancelled) setOpts(r); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [productId]);

  // A line with no product, or a product that offers no genuine choice, gets no control at all —
  // an empty popover is worse than nothing. An already-chosen value still shows, so a selection
  // made when the catalogue was richer never becomes invisible.
  const chosen = Object.entries(value ?? {}).filter(([, v]) => v && v.trim());
  if (!productId || (opts.length === 0 && chosen.length === 0)) return null;

  const set = (field: string, raw: string) => {
    const next = { ...(value ?? {}) };
    if (raw === NONE) delete next[field];
    else next[field] = raw;
    onChange({ selected_attributes: next, ...lineIdentityService.project(next) });
  };

  const displayOf = (field: string, v: string) =>
    opts.find((o) => o.field_name === field)?.display?.find((d) => d.value === v);
  const needsChoice = !!check && check.status !== 'ok';
  const chosenText = chosen.map(([f, v]) => displayOf(f, v)?.label ?? v).join(' · ');
  const summary = needsChoice ? (chosenText ? `${chosenText} · choose colour & size` : 'Choose colour & size') : (chosenText || 'Choose variant');
  const chosenHex = chosen.map(([f, v]) => displayOf(f, v)?.hex).find(Boolean);

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="ghost"
          size="sm"
          disabled={disabled || loading}
          className={`h-7 px-2 text-xs font-normal ${needsChoice ? 'text-amber-800 dark:text-amber-300' : chosen.length ? '' : 'text-muted-foreground'} ${className ?? ''}`}
          title={check?.message ?? 'Which variant is this line?'}
        >
          {chosenHex && <span className="mr-1.5 h-3 w-3 shrink-0 rounded-sm border border-hairline" style={{ backgroundColor: chosenHex }} />}
          <span className="truncate max-w-[14rem]">{summary}</span>
          <ChevronDown className="h-3 w-3 ml-1 shrink-0" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-3 space-y-3">
        <div className="text-xs font-medium">Variant</div>
        {opts.length === 0 && (
          <p className="text-xs text-muted-foreground">
            This product offers no alternatives to choose from.
          </p>
        )}
        {opts.map((o) => {
          const ranked = lineIdentityService.rank(o);
          const inStock = new Set(o.stocked ?? []);
          return (
            <div key={o.field_name} className="space-y-1">
              <label className="text-xs text-muted-foreground">{o.label}</label>
              <Select value={value?.[o.field_name] ?? NONE} onValueChange={(v) => set(o.field_name, v)} disabled={disabled}>
                <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE} className="text-xs text-muted-foreground">—</SelectItem>
                  {ranked.map((v) => {
                    const d = o.display?.find((x) => x.value === v);
                    return (
                    <SelectItem key={v} value={v} className="text-xs">
                      <span className="flex items-center gap-1.5">
                        {d?.hex && <span className="h-3.5 w-3.5 shrink-0 rounded-sm border border-hairline" style={{ backgroundColor: d.hex }} />}
                        {d?.label ?? v}
                        {/* Stocked sizes rank first and say so — promising a size that is not on
                            the shelf is the mistake this ordering exists to prevent. */}
                        {inStock.has(v) && <PackageCheck className="h-3 w-3 text-success" aria-label="in stock" />}
                      </span>
                    </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
            </div>
          );
        })}
      </PopoverContent>
    </Popover>
  );
};
