import React from 'react';
import { Loader2, ShieldCheck, Wand2 } from 'lucide-react';

import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { flaggedRegions, type FidelityRegion, type FidelityVerdict } from '@/lib/scene/renderFidelity';

import { regionNames } from './renderCheck';

export const RenderFidelityNotice: React.FC<{
  verdict: FidelityVerdict | null | undefined;
  checkable: boolean;
  checking: boolean;
  fixingKey: string | null;
  onCheck(): void;
  onFix(region: FidelityRegion, name: string): void;
}> = ({ verdict, checkable, checking, fixingKey, onCheck, onFix }) => {
  if (!checkable) return null;
  if (checking) {
    return <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" />Checking the render against the design…</p>;
  }
  if (!verdict) {
    return (
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">Not checked against the design yet.</span>
        <Button size="sm" variant="outline" className="h-7 gap-1.5 text-xs" onClick={onCheck}><ShieldCheck className="h-3.5 w-3.5" />Check</Button>
      </div>
    );
  }
  if (verdict.verdict === 'faithful') return <Badge variant="success">Matches the Design</Badge>;
  if (verdict.verdict === 'unchecked') {
    return <p className="text-xs text-muted-foreground"><Badge variant="neutral" className="mr-1.5">Not compared</Badge>{verdict.note ?? 'This render could not be compared with its 3D view.'}</p>;
  }
  const flagged = flaggedRegions(verdict);
  const names = regionNames(flagged);
  return (
    <div className="space-y-1.5">
      <p className="text-xs"><Badge variant="warning" className="mr-1.5">Differs from the Design</Badge>{names.join(', ')}</p>
      <p className="text-[11px] text-muted-foreground">The render changed these parts of the room. Fix repaints only that part from the design; it uses one image edit's credits.</p>
      <div className="flex flex-wrap gap-1">
        {flagged.map((r, i) => (
          <Button key={r.key} size="sm" variant="outline" className="h-7 gap-1.5 text-xs" disabled={!!fixingKey} onClick={() => onFix(r, names[i])}>
            {fixingKey === r.key ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5" />}Fix {names[i]}
          </Button>
        ))}
      </div>
    </div>
  );
};
