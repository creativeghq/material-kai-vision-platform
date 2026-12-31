import React, { useEffect, useId, useState } from 'react';

import { HubSegmented } from '@/components/core/hub';
import { Label } from '@/components/core/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Slider } from '@/components/core/ui/slider';
import { labSourceLabel, type LabControl, type LabSpec } from '@/lib/labs/labSpec';
import { cn } from '@/lib/utils';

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
        <span className="text-sm font-medium tabular-nums">{value}{control.unit === '°' ? '' : ' '}{control.unit}</span>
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
    <dd className="max-w-[60%] shrink-0 text-right font-medium tabular-nums">{value}</dd>
  </div>
);

export const Pick: React.FC<{ label: string; value: string; onChange: (v: string) => void; options: Array<{ value: string; label: string }> }> = ({ label, value, onChange, options }) => {
  const id = useId();
  return (
    <div>
      <Label htmlFor={id}>{label}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id}><SelectValue /></SelectTrigger>
        <SelectContent>{options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
      </Select>
    </div>
  );
};

export const Verdict: React.FC<{ label: string; value: string; children: React.ReactNode }> = ({ label, value, children }) => (
  <>
    <p className="text-sm text-muted-foreground">{label}</p>
    <p className="text-[2rem] font-medium leading-tight tracking-tight">{value}</p>
    <p className="mb-4 mt-1.5 text-sm">{children}</p>
  </>
);

export const LabFrame: React.FC<{
  spec: LabSpec;
  stage: string | null;
  onStage: (stage: string) => void;
  /** Already inside a card, so it draws no frame of its own. */
  inCard: boolean;
  figure: React.ReactNode;
  controls: React.ReactNode;
  result: React.ReactNode;
}> = ({ spec, stage, onStage, inCard, figure, controls, result }) => {
  const active = spec.stages.find((s) => s.key === stage);
  return (
    <section aria-label="Interactive figure" className={cn('overflow-hidden', !inCard && 'rounded-[var(--radius-panel)] border border-hairline bg-card')}>
      <div className="px-4 pt-5 sm:px-6">{figure}</div>
      {active && (
        <div className="border-t border-hairline px-4 py-4 sm:px-6">
          <div className="overflow-x-auto">
            <HubSegmented aria-label="Part of the figure" value={active.key} onChange={onStage} options={spec.stages.map((s) => ({ value: s.key, label: s.title }))} />
          </div>
          <p className="mt-3 text-sm leading-relaxed" aria-live="polite">{active.text}</p>
        </div>
      )}
      <div className="grid gap-x-10 gap-y-6 border-t border-hairline px-4 py-5 sm:px-6 md:grid-cols-2">
        <div className="space-y-5">{controls}</div>
        <div aria-live="polite">{result}</div>
      </div>
      {spec.modelNotes.length > 0 && (
        <details className="border-t border-hairline px-4 py-3.5 text-sm sm:px-6">
          <summary className="cursor-pointer font-medium">How This Is Calculated</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">{spec.modelNotes.map((n) => <li key={n}>{n}</li>)}</ul>
        </details>
      )}
    </section>
  );
};
