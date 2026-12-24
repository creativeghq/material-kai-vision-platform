/**
 * Interior design cost calculator (/tools/interior-design-cost)
 *
 * Pure client-side. Same engine backs the agent and embed tool
 * `calculate_interior_design_cost`.
 */

import { useMemo, useState } from 'react';
import { Sofa } from 'lucide-react';

import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/core/ui/select';
import { InteriorCostResultCard } from '@/components/features/ai/InteriorCostResultCard';
import {
  computeInteriorDesignCost,
  INTERIOR_PACKAGES,
  INTERIOR_PROPERTY_LABELS,
  type InteriorPackage,
  type InteriorPropertyType,
} from '@/lib/calculators/interiorDesignCost';
import { ToolsShell, ToolHeader } from './toolsShared';

export default function InteriorDesignCostPage() {
  const [area, setArea] = useState('80');
  const [propertyType, setPropertyType] = useState<InteriorPropertyType>('apartment');
  const [pkg, setPkg] = useState<InteriorPackage>('full');

  const result = useMemo(() => {
    const areaM2 = parseFloat(area);
    return areaM2 > 0 ? computeInteriorDesignCost({ areaM2, propertyType, pkg }) : null;
  }, [area, propertyType, pkg]);

  return (
    <ToolsShell>
      <ToolHeader icon={Sofa} title="Interior Design Cost">
        See what an interior design project costs to start from, by area, property type and how much of the work you want covered. No phone number or email needed.
      </ToolHeader>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
        <Card className="dashboard-card lg:col-span-2">
          <CardHeader>
            <CardTitle>Inputs</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <Label htmlFor="property-type">Property Type</Label>
              <Select value={propertyType} onValueChange={(v) => setPropertyType(v as InteriorPropertyType)}>
                <SelectTrigger id="property-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(INTERIOR_PROPERTY_LABELS).map(([key, label]) => (
                    <SelectItem key={key} value={key}>{label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="area">Area (m²)</Label>
              <Input id="area" type="number" inputMode="decimal" min={1} value={area} onChange={(e) => setArea(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="package">Package</Label>
              <Select value={pkg} onValueChange={(v) => setPkg(v as InteriorPackage)}>
                <SelectTrigger id="package">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {INTERIOR_PACKAGES.map((p) => (
                    <SelectItem key={p.key} value={p.key}>{p.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[11px] text-muted-foreground mt-1.5">
                {INTERIOR_PACKAGES.find((p) => p.key === pkg)?.includes}.
              </p>
            </div>
          </CardContent>
        </Card>

        <div className="lg:col-span-3">
          {result ? (
            <InteriorCostResultCard result={result} />
          ) : (
            <Card className="dashboard-card">
              <CardContent className="p-6 text-sm text-muted-foreground text-center">
                Enter an area above zero to see the estimate.
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </ToolsShell>
  );
}
