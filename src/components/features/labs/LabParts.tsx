import React, { useEffect, useId, useState } from 'react';

import { Label } from '@/components/core/ui/label';
import { Slider } from '@/components/core/ui/slider';
import { labSourceLabel, type LabControl } from '@/lib/labs/labSpec';

export function useMotionAllowed(): boolean {
  const [allowed, setAllowed] = useState(false);
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const read = () => setAllowed(!query.matches);
    read();
    query.addEventListener('change', read);
    return () => query.removeEventListener('change', read);
  }, []);
  return allowed;
}

export const LabSlider: React.FC<{ control: LabControl; value: number; onChange: (value: number) => void }> = ({ control, value, onChange }) => {
  const id = useId();
  return (
    <div>
      <div className="mb-2.5 flex items-baseline justify-between gap-3">
        <Label id={id}>{control.label}</Label>
        <span className="text-sm font-medium tabular-nums">{value} {control.unit}</span>
      </div>
      <Slider aria-labelledby={id} min={control.min} max={control.max} step={control.step} value={[value]} onValueChange={([v]) => onChange(v)} />
    </div>
  );
};

export const LabReadout: React.FC<{ label: string; value: React.ReactNode; source: string }> = ({ label, value, source }) => (
  <div className="flex items-baseline justify-between gap-4 border-b border-hairline py-2.5 last:border-b-0">
    <dt className="min-w-0 text-sm">
      {label}
      <span className="block text-xs text-muted-foreground">{labSourceLabel(source)}</span>
    </dt>
    <dd className="shrink-0 text-right font-medium tabular-nums">{value}</dd>
  </div>
);
