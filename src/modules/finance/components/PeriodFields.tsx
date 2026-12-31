import React, { useId, useState } from 'react';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { REPORT_PERIOD_LABEL, rangeForPeriod, type ReportPeriod } from '@/modules/finance/reportPeriod';

export interface PeriodRange {
  period: ReportPeriod;
  setPeriod: (p: ReportPeriod) => void;
  range: { from: string; to: string };
  setCustom: (range: { from: string; to: string }) => void;
}

export function usePeriodRange(initial: ReportPeriod): PeriodRange {
  const [period, setPeriod] = useState<ReportPeriod>(initial);
  const [custom, setCustom] = useState(() => rangeForPeriod(initial));
  return { period, setPeriod, range: period === 'custom' ? custom : rangeForPeriod(period), setCustom };
}

/** The period picker, plus From and To while Custom Range is chosen. Renders bare grid cells. */
export const PeriodFields: React.FC<{ value: PeriodRange }> = ({ value: { period, setPeriod, range, setCustom } }) => {
  const uid = useId();
  return (
    <>
      <div className="space-y-1">
        <Label htmlFor={`${uid}-period`} className="text-xs">Period</Label>
        <Select value={period} onValueChange={(v) => setPeriod(v as ReportPeriod)}>
          <SelectTrigger id={`${uid}-period`}><SelectValue /></SelectTrigger>
          <SelectContent>
            {(Object.keys(REPORT_PERIOD_LABEL) as ReportPeriod[]).map((p) => (
              <SelectItem key={p} value={p}>{REPORT_PERIOD_LABEL[p]}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {period === 'custom' && (
        <>
          <div className="space-y-1">
            <Label htmlFor={`${uid}-from`} className="text-xs">From</Label>
            <Input id={`${uid}-from`} type="date" value={range.from} onChange={(e) => setCustom({ ...range, from: e.target.value })} />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${uid}-to`} className="text-xs">To</Label>
            <Input id={`${uid}-to`} type="date" value={range.to} onChange={(e) => setCustom({ ...range, to: e.target.value })} />
          </div>
        </>
      )}
    </>
  );
};
