/**
 * Heating-cost comparison tool (/tools/heating-cost)
 *
 * Pure client-side calculator — faithful port of the operator's heating-method
 * cost spreadsheet. Compares annual running cost across 6 heating technologies
 * for the same dwelling. Same engine backs the agent tool
 * `calculate_heating_cost_comparison`.
 */

import { useMemo, useState } from 'react';
import { Flame, Snowflake, Trophy, Zap } from 'lucide-react';

import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Badge } from '@/components/core/ui/badge';
import { Separator } from '@/components/core/ui/separator';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/core/ui/select';
import {
  computeHeatingCostComparison,
  HEATING_COST_DEFAULTS,
  type AcType,
  type HeatingMethodKey,
} from '@/lib/calculators/heatingCostComparison';
import { EMITTER_OPTIONS, emitterFlowTempC, type EmitterType } from '@/lib/calculators/heatPumpSizing';
import { seasonalCop } from '@/lib/labs/heatPump';
import { ToolsShell, ToolHeader } from './toolsShared';
import { formatMoney, formatNumber } from '@/utils/decimal';

const METHOD_ICON: Record<HeatingMethodKey, typeof Flame> = {
  oil: Flame,
  gas: Flame,
  ac: Snowflake,
  heat_pump: Zap,
  energy_fireplace: Flame,
  non_energy_fireplace: Flame,
};

export default function HeatingCostPage() {
  const [area, setArea] = useState('200');
  const [specific, setSpecific] = useState('132');
  const [elecPrice, setElecPrice] = useState(String(HEATING_COST_DEFAULTS.electricityPricePerKwh));
  const [oilPrice, setOilPrice] = useState(String(HEATING_COST_DEFAULTS.oilPricePerLitre));
  const [gasPrice, setGasPrice] = useState(String(HEATING_COST_DEFAULTS.gasPricePerKwh));
  const [woodPrice, setWoodPrice] = useState(String(HEATING_COST_DEFAULTS.woodPricePerKg));
  const [emitter, setEmitter] = useState<EmitterType>('low_temp_radiator');
  const [typedCop, setTypedCop] = useState<string | null>(null);
  const hpCop = typedCop ?? String(seasonalCop(emitterFlowTempC(emitter)));
  const [acType, setAcType] = useState<AcType>('inverter');

  const result = useMemo(() => {
    const a = parseFloat(area);
    const s = parseFloat(specific);
    if (!a || a <= 0 || !s || s <= 0) return null;
    const prices = [elecPrice, oilPrice, gasPrice, woodPrice, hpCop].map((v) => parseFloat(v));
    if (prices.some((p) => !Number.isFinite(p) || p <= 0)) return null;
    const [electricityPricePerKwh, oilPricePerLitre, gasPricePerKwh, woodPricePerKg, heatPumpCop] = prices;
    return computeHeatingCostComparison({
      floorAreaM2: a,
      specificEnergyKwhM2Yr: s,
      electricityPricePerKwh,
      oilPricePerLitre,
      gasPricePerKwh,
      woodPricePerKg,
      heatPumpCop,
      acType,
    });
  }, [area, specific, elecPrice, oilPrice, gasPrice, woodPrice, hpCop, acType]);

  const maxCost = result ? Math.max(...result.methods.map((m) => m.annualCostEur)) : 0;

  return (
    <ToolsShell>
      <ToolHeader icon={Flame} title="Heating Cost Comparison">
        Compare the annual running cost of six heating methods for the same home. Enter the area and the building's energy intensity, adjust prices, and see which is cheapest.
      </ToolHeader>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
        {/* Inputs */}
        <Card className="dashboard-card lg:col-span-2">
          <CardHeader>
            <CardTitle>Inputs</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label htmlFor="area">Area (m²)</Label>
                <Input id="area" type="number" inputMode="decimal" min={1} value={area} onChange={(e) => setArea(e.target.value)} />
              </div>
              <div>
                <Label htmlFor="specific">kWh/m²·yr</Label>
                <Input id="specific" type="number" inputMode="decimal" min={1} value={specific} onChange={(e) => setSpecific(e.target.value)} />
              </div>
            </div>
            <p className="text-xs text-muted-foreground -mt-2">
              Energy intensity from the building's energy performance certificate (PEA). Typical: ~40–60 well-insulated, ~70–90 partial, ~90–120 uninsulated.
            </p>

            <Separator />
            <div className="text-xs font-medium text-muted-foreground">Unit prices</div>
            <div className="grid grid-cols-2 gap-4">
              <PriceInput id="elec" label="Electricity €/kWh" value={elecPrice} onChange={setElecPrice} />
              <PriceInput id="gas" label="Gas €/kWh" value={gasPrice} onChange={setGasPrice} />
              <PriceInput id="oil" label="Oil €/L" value={oilPrice} onChange={setOilPrice} />
              <PriceInput id="wood" label="Wood €/kg" value={woodPrice} onChange={setWoodPrice} />
            </div>

            <Separator />
            <div>
              <Label htmlFor="hc-emitter">Heat Pump Feeds</Label>
              <Select value={emitter} onValueChange={(v) => { setEmitter(v as EmitterType); setTypedCop(null); }}>
                <SelectTrigger id="hc-emitter">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {EMITTER_OPTIONS.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                </SelectContent>
              </Select>
              <p className="mt-1.5 text-xs text-muted-foreground">
                Cooler water means a better COP. The COP below is typical for this system over a season; type your own if you know it.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label htmlFor="hpcop">Heat-Pump COP</Label>
                <Input id="hpcop" type="number" inputMode="decimal" min={1} step={0.1} value={hpCop} onChange={(e) => setTypedCop(e.target.value)} />
              </div>
              <div>
                <Label htmlFor="hc-ac-type">A/C type</Label>
                <Select value={acType} onValueChange={(v) => setAcType(v as AcType)}>
                  <SelectTrigger id="hc-ac-type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="inverter">Inverter (COP 3)</SelectItem>
                    <SelectItem value="simple">Basic (COP 2)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Results */}
        <div className="lg:col-span-3 space-y-4">
          {result ? (
            <>
              <Card className="dashboard-card border-primary/30">
                <CardContent className="p-4 flex items-center gap-3">
                  <div className="rounded-full bg-primary/10 p-2.5">
                    <Trophy className="h-5 w-5 text-primary" />
                  </div>
                  <div>
                    <div className="text-xs text-muted-foreground font-medium">Cheapest method</div>
                    <div className="text-lg font-semibold">
                      {result.cheapest.label} ·{' '}
                      <span className="text-primary tabular-nums">{eur(result.cheapest.annualCostEur)}/yr</span>
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card className="dashboard-card overflow-hidden">
                <CardContent className="p-0 divide-y divide-hairline">
                  {result.methods.map((m) => {
                    const Icon = METHOD_ICON[m.key];
                    const barPct = maxCost > 0 ? (m.annualCostEur / maxCost) * 100 : 0;
                    return (
                      <div key={m.key} className="p-3.5">
                        <div className="flex items-center gap-3">
                          <div className={`rounded-lg p-2 ${m.rank === 1 ? 'bg-primary/15' : 'bg-muted'}`}>
                            <Icon className={`h-4 w-4 ${m.rank === 1 ? 'text-primary' : 'text-muted-foreground'}`} />
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="font-medium truncate">{m.label}</span>
                              {m.rank === 1 && (
                                <Badge variant="outline" className="text-xs border-primary/40 text-primary h-5">
                                  best
                                </Badge>
                              )}
                              {m.pctVsCheapest > 0 && (
                                <span className="text-xs text-muted-foreground">+{m.pctVsCheapest}%</span>
                              )}
                            </div>
                            <div className="text-xs text-muted-foreground tabular-nums">
                              {formatNumber(m.unitsPerYear)} {m.unitLabel}/yr
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <div className="text-base font-semibold tabular-nums">{eur(m.annualCostEur)}</div>
                            <div className="text-xs text-muted-foreground">per year</div>
                          </div>
                        </div>
                        <div className="mt-2 h-1.5 rounded-full bg-muted overflow-hidden">
                          <div
                            className={`h-full rounded-full ${m.rank === 1 ? 'bg-[hsl(var(--accent-text))]' : 'bg-muted-foreground/30'}`}
                            style={{ width: `${barPct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </CardContent>
              </Card>

              <p className="text-xs text-muted-foreground leading-relaxed">
                Estimate based on {formatNumber(result.usefulDemandKwh)} kWh/yr useful demand
                ({formatNumber(result.deliveredEnergyKwh)} kWh delivered after distribution losses). Running
                cost only — excludes equipment purchase, installation and maintenance.
              </p>
            </>
          ) : (
            <Card className="dashboard-card">
              <CardContent className="p-6 text-sm text-muted-foreground text-center">
                Enter the area, the energy intensity and every unit price (each above zero) to compare methods.
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </ToolsShell>
  );
}

function PriceInput({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div>
      <Label htmlFor={id} className="text-xs">{label}</Label>
      <Input id={id} type="number" inputMode="decimal" min={0} step={0.001} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

function eur(v: number): string {
  try {
    return formatMoney(v, 'EUR', { decimals: 0, maxDecimals: 0 });
  } catch {
    return `€${Math.round(v)}`;
  }
}
