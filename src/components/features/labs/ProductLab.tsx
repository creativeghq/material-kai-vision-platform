import React, { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { labInputsFrom, parseLabSpec, type LabSpec } from '@/lib/labs/labSpec';
import { HeatPumpLab } from './HeatPumpLab';

/** The product a lab opened on. `fields` are the registry fields this viewer was already given. */
export interface LabProduct { name: string; fields: Record<string, unknown> }

export interface LabProps {
  spec: LabSpec;
  values: Record<string, number>;
  setValue: (key: string, value: number) => void;
  params: URLSearchParams;
  product?: LabProduct;
}

export const ProductLab: React.FC<{ metadata: unknown; product?: LabProduct }> = ({ metadata, product }) => {
  const [params] = useSearchParams();
  const spec = useMemo(() => parseLabSpec(metadata), [metadata]);
  const [changed, setChanged] = useState<Record<string, number>>({});
  if (!spec) return <p className="text-sm text-muted-foreground">The interactive figure is not available right now. The text below still applies.</p>;
  return (
    <HeatPumpLab
      spec={spec}
      values={{ ...labInputsFrom(spec, params), ...changed }}
      setValue={(key, value) => setChanged((prev) => ({ ...prev, [key]: value }))}
      params={params}
      product={product}
    />
  );
};
