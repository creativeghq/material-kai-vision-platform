import React, { useId, useState } from 'react';

import { Label } from '@/components/core/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { statedValue, type LabSource } from '@/lib/labs/labSpec';
import {
  ABSORPTION_GROUPS, readAbsorption, readFrost, readSlip, readWear, SLIP_CLASSES, slipAt, slipForSize, wearAt, WEAR_CLASSES,
  type AbsorptionGroup, type SlipClass, type SlipRating,
} from '@/lib/labs/tileRatings';
import { LabFrame, LabReadout, LabSlider, useMotionAllowed } from './LabParts';
import type { LabProps } from './ProductLab';
import { FrostFigure, SlipFigure, solidEnough, WearFigure } from './TileFigure';

const Pick: React.FC<{ label: string; value: string; onChange: (v: string) => void; options: Array<{ value: string; label: string }> }> = ({ label, value, onChange, options }) => {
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

const Verdict: React.FC<{ label: string; value: string; children: React.ReactNode }> = ({ label, value, children }) => (
  <>
    <p className="text-sm text-muted-foreground">{label}</p>
    <p className="text-[2rem] font-medium leading-tight tracking-tight">{value}</p>
    <p className="mb-4 mt-1.5 text-sm">{children}</p>
  </>
);

const ratingName = (r: SlipRating) => [r.version, r.printed].filter(Boolean).join(': ') + (r.optional ? ' (anti-slip version)' : '');
const wearName = (classes: number[]) => `PEI ${classes.length > 1 ? `${classes[0]} to ${classes[classes.length - 1]}` : classes[0]}`;

export const TileLab: React.FC<LabProps> = ({ spec, values, setValue, params, product }) => {
  const moving = useMotionAllowed();
  const [stage, setStage] = useState(() => spec.stages.find((s) => s.key === params.get('stage'))?.key ?? spec.stages[0]?.key ?? 'slip');
  const [exampleSlip, setExampleSlip] = useState<SlipClass>(() => (Object.keys(SLIP_CLASSES).find((k) => k === params.get('slip')) as SlipClass) ?? 'R10');
  const [examplePei, setExamplePei] = useState(() => WEAR_CLASSES.find((w) => String(w.pei) === params.get('pei'))?.pei ?? 4);
  const [exampleGroup, setExampleGroup] = useState<AbsorptionGroup>('BIa');
  const [version, setVersion] = useState<number | null>(null);

  const stated = (input: string) => (product ? statedValue(spec, input, product.fields) : null);
  const slips = readSlip(stated('slip'));
  const ramped = slips.filter((r) => r.ramp).sort((a, b) => Number(a.optional) - Number(b.optional));
  const chosen = ramped[version ?? slipForSize(ramped, product?.size)] ?? ramped[0];
  const slip = chosen?.ramp ?? exampleSlip;
  const statedPei = readWear(stated('wear'));
  const pei = statedPei.length > 0 ? statedPei : [examplePei];
  const absorption = readAbsorption(stated('absorption'));
  const group = absorption?.group ?? exampleGroup;
  const frostStated = readFrost(stated('frost'));
  const source = (known: boolean): LabSource => (known ? 'manufacturer' : product ? 'not_stated' : 'typical');
  const example = (known: boolean) => (product && !known ? 'Example: ' : '');
  const control = (key: string) => spec.controls[key] && <LabSlider control={spec.controls[key]} value={values[key]} onChange={(v) => setValue(key, v)} />;

  const angle = values.angle ?? 15;
  const traffic = values.traffic ?? 3;
  const temperature = values.temperature ?? -5;
  const grip = slipAt(slip, angle);
  const wear = wearAt(pei, traffic);
  const needed = WEAR_CLASSES.find((w) => w.pei === traffic);
  const { from, to, use } = SLIP_CLASSES[slip];
  const cracked = temperature < 0 && frostStated !== true && (frostStated === false || !solidEnough(group));

  const scenes: Record<string, { figure: React.ReactNode; controls: React.ReactNode; result: React.ReactNode }> = {
    slip: {
      figure: <SlipFigure angle={angle} ramp={slip} slipping={grip === 'slips'} />,
      controls: (
        <>
          {control('angle')}
          {ramped.length > 1 && <Pick label="Version" value={String(ramped.indexOf(chosen))} onChange={(v) => setVersion(Number(v))} options={ramped.map((r, i) => ({ value: String(i), label: ratingName(r) }))} />}
          {ramped.length === 0 && <Pick label="Example Class" value={exampleSlip} onChange={(v) => setExampleSlip(v as SlipClass)} options={Object.keys(SLIP_CLASSES).map((k) => ({ value: k, label: k }))} />}
        </>
      ),
      result: (
        <>
          <Verdict label={`${example(ramped.length > 0)}${slip} at ${angle}°`} value={grip === 'holds' ? 'Holds' : grip === 'limit' ? 'At Its Limit' : 'Slips'}>
            {to === null ? `${slip} means people in work boots on oil held past ${from}°.` : `${slip} means people in work boots on oil started to slip between ${from}° and ${to}°.`}
          </Verdict>
          <dl className="border-t border-hairline">
            {product && slips.map((r) => <LabReadout key={ratingName(r)} label={r.version ?? (r.optional ? 'Anti-Slip Version' : 'Slip Rating')} value={r.printed} source="manufacturer" />)}
            {product && slips.length === 0 && <LabReadout label="Slip Rating" value="—" source="not_stated" />}
            <LabReadout label={`Where ${slip} Is Used`} value={use} source="typical" />
          </dl>
        </>
      ),
    },
    wear: {
      figure: <WearFigure moving={moving} wear={wear === 'wears' ? 0.9 : wear === 'some' ? 0.45 : 0.08} />,
      controls: (
        <>
          {control('traffic')}
          {statedPei.length === 0 && <Pick label="Example Class" value={String(examplePei)} onChange={(v) => setExamplePei(Number(v) as typeof examplePei)} options={WEAR_CLASSES.map((w) => ({ value: String(w.pei), label: `PEI ${w.pei}` }))} />}
        </>
      ),
      result: (
        <>
          <Verdict label={`${example(statedPei.length > 0)}${wearName(pei)}, foot traffic ${traffic} of 5`} value={wear === 'suits' ? 'Suits This Floor' : wear === 'some' ? 'Some Versions Only' : 'Would Show Wear'}>
            {needed?.use}.
          </Verdict>
          <dl className="border-t border-hairline">
            <LabReadout label="Wear Class" value={product && statedPei.length === 0 ? '—' : wearName(pei)} source={source(statedPei.length > 0)} />
          </dl>
          {statedPei.length > 1 && <p className="pt-2.5 text-sm text-muted-foreground">The class changes with the colour or finish. Ask for the one you choose.</p>}
        </>
      ),
    },
    frost: {
      figure: <FrostFigure temperature={temperature} group={group} cracked={cracked} />,
      controls: (
        <>
          {control('temperature')}
          {!absorption && <Pick label="Example Water Absorption" value={exampleGroup} onChange={(v) => setExampleGroup(v as AbsorptionGroup)} options={ABSORPTION_GROUPS.map((g, i) => ({ value: g.group, label: `${g.group} (${Number.isFinite(g.maxPct) ? `up to ${g.maxPct}%` : `over ${ABSORPTION_GROUPS[i - 1].maxPct}%`})` }))} />}
        </>
      ),
      result: (
        <>
          <Verdict label={`${example(frostStated !== null || absorption !== null)}At ${temperature} °C`} value={temperature >= 0 ? 'No Ice' : cracked ? 'Can Crack' : 'Stays Whole'}>
            {frostStated === true ? 'The maker states that this tile is frost resistant.'
              : frostStated === false ? 'The maker states that this tile is not frost resistant. Keep it indoors.'
                : solidEnough(group) ? 'Little water gets in, so ice has almost nothing to push against.'
                  : 'Water fills the pores and grows when it freezes. Keep such a tile indoors unless the maker states frost resistance.'}
          </Verdict>
          <dl className="border-t border-hairline">
            {product && <LabReadout label="Frost Resistance" value={frostStated === null ? '—' : frostStated ? 'Yes' : 'No'} source={source(frostStated !== null)} />}
            <LabReadout label="Water Absorption" value={absorption?.printed ?? (product ? '—' : group)} source={source(absorption !== null)} />
          </dl>
        </>
      ),
    },
  };
  const scene = scenes[stage] ?? scenes.slip;
  return <LabFrame spec={spec} stage={stage} onStage={setStage} inCard={!!product} figure={scene.figure} controls={scene.controls} result={scene.result} />;
};
