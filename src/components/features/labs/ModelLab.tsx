import React, { useState } from 'react';

import { isModelLab, labChoices, runLabModel } from '@/lib/labs/labModels';
import { statedValue } from '@/lib/labs/labSpec';
import { LabArticleLink } from './LabArticleLink';
import { LabFrame, LabReadout, LabSlider, Pick, useMotionAllowed, Verdict } from './LabParts';
import { MODEL_FIGURES } from './ModelFigures';
import type { LabProps } from './ProductLab';

export const ModelLab: React.FC<LabProps> = ({ spec, values, setValue, params, product }) => {
  const moving = useMotionAllowed();
  const [stage, setStage] = useState<string | null>(spec.stages[0]?.key ?? null);
  const [picked, setPicked] = useState<Record<string, string>>({});
  if (!isModelLab(spec.key)) return null;

  const choices = labChoices(spec.key).map((c) => {
    const value = picked[c.key] ?? params.get(c.key);
    return { ...c, value: c.options.find((o) => o.value === value)?.value ?? c.default };
  });
  const stated = product ? Object.fromEntries(Object.keys(spec.fieldMap).map((input) => [input, statedValue(spec, input, product.fields)])) : null;
  const out = runLabModel(spec.key, values, Object.fromEntries(choices.map((c) => [c.key, c.value])), stated);
  const shown = (key: string) => !out.hide?.includes(key);
  const Figure = MODEL_FIGURES[spec.key];
  return (
    <LabFrame
      spec={spec}
      stage={stage}
      onStage={setStage}
      inCard={!!product}
      figure={<Figure f={out.figure} stage={stage} onStage={setStage} moving={moving} label={`${out.label}: ${out.value}. ${out.text}`} />}
      controls={(
        <>
          {Object.entries(spec.controls).filter(([key]) => shown(key)).map(([key, control]) => (
            <LabSlider key={key} control={control} value={values[key]} onChange={(v) => setValue(key, v)} />
          ))}
          {choices.filter((c) => shown(c.key)).map((c) => (
            <Pick key={c.key} label={c.label} value={c.value} options={c.options} onChange={(v) => setPicked((prev) => ({ ...prev, [c.key]: v }))} />
          ))}
        </>
      )}
      result={(
        <>
          <Verdict label={out.label} value={out.value}>{out.text}</Verdict>
          <dl className="border-t border-hairline">{out.readouts.map((r) => <LabReadout key={r.label} {...r} />)}</dl>
          {out.next && <div className="pt-4"><LabArticleLink lab={out.next.lab} query={new URLSearchParams(out.next.query)}>{out.next.label}</LabArticleLink></div>}
        </>
      )}
    />
  );
};
