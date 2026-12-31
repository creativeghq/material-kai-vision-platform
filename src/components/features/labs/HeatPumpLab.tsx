import React, { useId, useState } from 'react';

import { HubSegmented, HubSplitBar } from '@/components/core/hub';
import { Label } from '@/components/core/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import {
  EMITTER_OPTIONS, emitterFlowTempC, heatLossWPerK, INSULATION_OPTIONS, type EmitterType, type InsulationLevel,
} from '@/lib/calculators/heatPumpSizing';
import { computeHeatPumpLab } from '@/lib/labs/heatPump';
import { labSourceLabel, statedNumber } from '@/lib/labs/labSpec';
import { cn } from '@/lib/utils';
import { HeatPumpFigure } from './HeatPumpFigure';
import { LabReadout, LabSlider, useMotionAllowed } from './LabParts';
import type { LabProps } from './ProductLab';

const oneOf = <T extends string>(options: ReadonlyArray<{ value: T }>, raw: string | null, fallback: T): T =>
  options.find((o) => o.value === raw)?.value ?? fallback;

export const HeatPumpLab: React.FC<LabProps> = ({ spec, values, setValue, params, product }) => {
  const moving = useMotionAllowed();
  const ids = { emitter: useId(), insulation: useId() };
  const [stage, setStage] = useState<string | null>(spec.stages[0]?.key ?? null);
  const [emitter, setEmitter] = useState<EmitterType>(() => oneOf(EMITTER_OPTIONS, params.get('emitter'), 'low_temp_radiator'));
  const [insulation, setInsulation] = useState<InsulationLevel>(() => oneOf(INSULATION_OPTIONS, params.get('insulation'), 'medium'));

  const outdoorC = values.outdoor ?? 2;
  const flowC = emitterFlowTempC(emitter);
  const r = computeHeatPumpLab({
    outdoorC, flowC, roomC: values.room ?? 20,
    heatLossWPerK: heatLossWPerK({ floorAreaM2: values.area ?? 100, insulationLevel: insulation }),
  });
  const scop = product ? statedNumber(spec, 'scop', product.fields) : null;
  const scopWater = product ? statedNumber(spec, 'scop_water', product.fields) : null;
  const active = spec.stages.find((s) => s.key === stage);

  return (
    <section aria-label="Interactive figure" className={cn('overflow-hidden', !product && 'rounded-[var(--radius-panel)] border border-hairline bg-card')}>
      <div className="px-4 pt-5 sm:px-6">
        <HeatPumpFigure stage={stage} onStage={setStage} moving={moving && r.heatKW > 0} outdoorC={outdoorC} flowC={flowC} frost={r.frost} electricKW={r.electricKW} />
      </div>
      {active && (
        <div className="border-t border-hairline px-4 py-4 sm:px-6">
          <div className="overflow-x-auto">
            <HubSegmented aria-label="Part of the cycle" value={active.key} onChange={setStage} options={spec.stages.map((s) => ({ value: s.key, label: s.title }))} />
          </div>
          <p className="mt-3 text-sm leading-relaxed" aria-live="polite">{active.text}</p>
        </div>
      )}
      <div className="grid gap-x-10 gap-y-6 border-t border-hairline px-4 py-5 sm:px-6 md:grid-cols-2">
        <div className="space-y-5">
          {(['outdoor', 'room', 'area'] as const).map((key) => spec.controls[key] && (
            <LabSlider key={key} control={spec.controls[key]} value={values[key]} onChange={(v) => setValue(key, v)} />
          ))}
          <div>
            <Label htmlFor={ids.emitter}>Heating System</Label>
            <Select value={emitter} onValueChange={(v) => setEmitter(v as EmitterType)}>
              <SelectTrigger id={ids.emitter}><SelectValue /></SelectTrigger>
              <SelectContent>{EMITTER_OPTIONS.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div>
            <Label htmlFor={ids.insulation}>Insulation</Label>
            <Select value={insulation} onValueChange={(v) => setInsulation(v as InsulationLevel)}>
              <SelectTrigger id={ids.insulation}><SelectValue /></SelectTrigger>
              <SelectContent>{INSULATION_OPTIONS.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        </div>
        <div aria-live="polite">
          <p className="text-sm text-muted-foreground">COP Right Now · {labSourceLabel('model_estimate')}</p>
          <p className="text-[2.75rem] font-medium leading-none tracking-tight tabular-nums">{r.cop.toFixed(1)}</p>
          <p className="mb-5 mt-2 text-sm">
            {r.heatKW > 0 ? `1 kWh of electricity gives the house ${r.cop.toFixed(1)} kWh of heat.` : 'It is warm enough outside. The house needs no heating.'}
          </p>
          <HubSplitBar parts={[
            { label: 'From the Air', value: r.airKW, display: `${r.airKW.toFixed(1)} kW`, tone: 'soft' },
            { label: 'Electricity', value: r.electricKW, display: `${r.electricKW.toFixed(1)} kW`, tone: 'accent' },
          ]} />
          <dl className="mt-5 border-t border-hairline">
            <LabReadout label="Heat the House Needs" value={`${r.heatKW.toFixed(1)} kW`} source="model_estimate" />
            <LabReadout label="Lift From Air to Water" value={`${r.liftK} °C`} source="model_estimate" />
            {product && <LabReadout label={`Seasonal COP of ${product.name}, ${scopWater === null ? 'water temperature not stated' : `water at ${scopWater} °C`}`} value={scop === null ? '—' : scop.toFixed(1)} source={scop === null ? 'not_stated' : 'manufacturer'} />}
          </dl>
        </div>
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
