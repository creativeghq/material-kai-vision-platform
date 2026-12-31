import * as React from 'react';
import { Input } from '@/components/core/ui/input';
import { formatNumber, parseDecimal } from '@/utils/decimal';

type MoneyInputProps = Omit<
  React.ComponentProps<typeof Input>,
  'value' | 'onChange' | 'type'
> & {
  value: number | null | undefined;
  /** Called with the parsed number (or null when the field is cleared). */
  onValueChange: (value: number | null) => void;
  /** Decimal places to show when the field is NOT focused. `null` shows the raw number. Default 2. */
  displayDecimals?: number | null;
};

const selectAll = (el: HTMLInputElement | null) =>
  requestAnimationFrame(() => { if (el && document.activeElement === el) el.select(); });

export function MoneyInput({
  value,
  onValueChange,
  displayDecimals = 2,
  onFocus,
  onBlur,
  ...rest
}: MoneyInputProps) {
  const [focused, setFocused] = React.useState(false);
  const [draft, setDraft] = React.useState('');
  const known = React.useRef<number>(0);
  const field = React.useRef<HTMLInputElement | null>(null);

  // A form can fill the amount after focus: a blank box holding 372 would save 372 unseen.
  React.useEffect(() => {
    if (!focused || (value || 0) === known.current) return;
    known.current = value || 0;
    setDraft(value ? String(value) : '');
    selectAll(field.current);
  }, [value, focused]);

  const isEmpty = value === null || value === undefined || Number.isNaN(value as number);

  const display = focused
    ? draft
    : isEmpty
      ? ''
      : displayDecimals === null
        ? String(value)
        : formatNumber(value as number, { decimals: displayDecimals, maxDecimals: displayDecimals });

  return (
    <Input
      {...rest}
      type="text"
      inputMode="decimal"
      value={display}
      onFocus={(e) => {
        setFocused(true);
        setDraft(isEmpty ? '' : String(value));
        // Typing replaces the amount: with the caret at the end, 100 typed over 248 became 248,100.
        field.current = e.currentTarget;
        known.current = value || 0;
        selectAll(field.current);
        onFocus?.(e);
      }}
      onChange={(e) => {
        setDraft(e.target.value);
        const next = parseDecimal(e.target.value);
        known.current = next || 0;
        onValueChange(next);
      }}
      onBlur={(e) => {
        setFocused(false);
        onBlur?.(e);
      }}
    />
  );
}
