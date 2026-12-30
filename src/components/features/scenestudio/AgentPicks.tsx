import React, { useEffect, useState } from 'react';
import { Check, Loader2 } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { useToast } from '@/hooks/use-toast';
import { openPicks, type OpenPick, type PickOther, type PickUse } from '@/lib/scene/agentPicks';
import { SCENE_SLOT_LABELS } from '@/lib/scene/sceneReadSchema';
import { sceneLibraryService } from '@/services/sceneLibraryService';
import type { SceneObject, SceneObjectFinish, SceneSurface } from '@/services/sceneStudioService';
import { getErrorMessage } from '@/utils/errorText';

/** What the assistant put in the room on its own, each with the next best three to swap to. */
export const AgentPicks: React.FC<{
  floorPlanId: string;
  objects: SceneObject[]; finishes: SceneObjectFinish[]; surfaces: SceneSurface[];
  /** Changes whenever the room is read again, so new picks appear. */
  readKey: unknown;
  onPickObject(id: string): void;
  onApplied(): Promise<void> | void;
}> = ({ floorPlanId, objects, finishes, surfaces, readKey, onPickObject, onApplied }) => {
  const { toast } = useToast();
  const [uses, setUses] = useState<PickUse[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    sceneLibraryService.agentPicks(floorPlanId).then((u) => { if (live) setUses(u); }, (e) => console.error('agentPicks', e));
    return () => { live = false; };
  }, [floorPlanId, readKey]);

  const picks = openPicks(uses, { objects, finishes, surfaces }, (slot) => (SCENE_SLOT_LABELS as Record<string, string>)[slot] ?? slot);
  if (!picks.length) return null;

  const swap = async (p: OpenPick, o: PickOther) => {
    setBusy(`${p.key}|${o.key}`);
    try {
      for (const target of p.targets) {
        const res = await sceneLibraryService.use(floorPlanId, target, o);
        if (!res.success) throw new Error(res.error ?? 'It could not be placed.');
      }
      toast({ title: `${o.label} is in the room` });
    } catch (e) {
      toast({ title: 'It could not be swapped', description: getErrorMessage(e), variant: 'destructive' });
    } finally {
      await onApplied();
      setBusy(null);
    }
  };
  const keep = async (list: OpenPick[]) => {
    setBusy('keep');
    try {
      const ids = list.flatMap((p) => p.useIds);
      await sceneLibraryService.keepPicks(ids);
      setUses((u) => u.filter((x) => !ids.includes(x.id)));
    } catch (e) {
      toast({ title: 'Not saved', description: getErrorMessage(e), variant: 'destructive' });
    } finally { setBusy(null); }
  };

  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Picked for You ({picks.length})</CardTitle>
          <Button size="sm" variant="outline" className="gap-1.5" disabled={!!busy} onClick={() => void keep(picks)}><Check className="h-3.5 w-3.5" />Keep all</Button>
        </div>
        <p className="text-xs text-muted-foreground">Press a picture to swap it in. Your own products come first.</p>
      </CardHeader>
      <CardContent className="space-y-3">
        {picks.map((p) => (
          <div key={p.key} className="space-y-1.5 border-t border-hairline pt-2 first:border-0 first:pt-0">
            <div className="flex items-center gap-2">
              <button type="button" className="min-w-0 flex-1 text-left" disabled={!p.objectId} onClick={() => p.objectId && onPickObject(p.objectId)}>
                <span className="block truncate text-xs font-medium">{p.name}</span>
                <span className="block truncate text-[11px] text-muted-foreground first-letter:uppercase">{p.what}{p.targets.length > 1 ? ` × ${p.targets.length}` : ''} · {p.own ? 'your product' : 'free, not sold by you'}</span>
              </button>
              <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={!!busy} onClick={() => void keep([p])}><Check className="mr-1 h-3 w-3" />Keep</Button>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {p.others.map((o) => (
                <button key={o.key} type="button" disabled={!!busy} title={o.fits ? o.label : `${o.label} (a different size)`} aria-label={`Swap to ${o.label}`} onClick={() => void swap(p, o)}
                  className="relative overflow-hidden rounded-sm border border-hairline text-left hover:border-primary">
                  {o.thumbnail_url ? <img src={o.thumbnail_url} alt="" loading="lazy" className="aspect-square w-full object-cover" /> : <span className="block aspect-square w-full bg-surface-sunken" />}
                  {busy === `${p.key}|${o.key}` && <Loader2 className="absolute right-1 top-1 h-3.5 w-3.5 animate-spin" />}
                  {o.source === 'catalogue' && <span className="absolute left-0 top-0 bg-primary px-1 text-[10px] font-semibold text-primary-foreground">Yours</span>}
                  <span className="block truncate px-1 py-0.5 text-[10px]">{o.label}</span>
                </button>
              ))}
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
};
