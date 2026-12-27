import React, { useState } from 'react';
import { Check, Library, Loader2 } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Card, CardContent } from '@/components/core/ui/card';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { LIBRARY_PROPS, sceneLibraryService, type LibraryCandidate, type LibraryProp, type LibraryTarget } from '@/services/sceneLibraryService';

export interface LibraryOption { label: string; target: LibraryTarget; model?: boolean }

interface Props {
  floorPlanId: string;
  options: LibraryOption[];
  /** Where styling props go: a room, and the piece they sit on. */
  props?: { roomId: string; onObjectId?: string | null } | null;
  onApplied(): Promise<void> | void;
  /** Step after the library: nothing fits, so the piece is made 3D the usual way. */
  onNoModel?(): void;
}

const CREDIT: Record<string, string> = {
  'Poly Haven': 'https://polyhaven.com', ambientCG: 'https://ambientcg.com', 'Amazon Berkeley Objects': 'https://amazon-berkeley-objects.s3.amazonaws.com/index.html',
  'Aether Assets': 'https://huggingface.co/datasets/StarAtNyte1/aether-assets', Objaverse: 'https://objaverse.allenai.org',
  'NVIDIA SimReady': 'https://huggingface.co/datasets/nvidia/simready-assets',
  RoboCasa: 'https://github.com/robocasa/robocasa',
  IKEA: 'https://www.ikea.com',
  ArtVIP: 'https://x-humanoid-artvip.github.io/',
  '3D-FUTURE': 'https://tianchi.aliyun.com/specials/promotion/alibaba-3d-future',
  GRScenes: 'https://huggingface.co/datasets/InternRobotics/InternScenes',
  Coohom: 'https://www.coohom.com/model-library',
  HSSD: 'https://3dlg-hcvc.github.io/hssd/',
  'imagine.io': 'https://huggingface.co/datasets/imagine-io/PhysicalAI-Simready-Kitchen-Assets',
};

/** Where the catalogue has nothing: the closest free library material or model, picked automatically, with the others to choose from. */
export const LibraryFind: React.FC<Props> = ({ floorPlanId, options, props, onApplied, onNoModel }) => {
  const { toast } = useToast();
  const [index, setIndex] = useState(0);
  const [list, setList] = useState<{ key: string; candidates: LibraryCandidate[]; used: string | null; credit: string[] } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const option = options[Math.min(index, options.length - 1)];

  const apply = async (target: LibraryTarget, pick: LibraryCandidate | null, what: string) => {
    const res = await sceneLibraryService.use(floorPlanId, target, pick);
    if (!res.success) {
      toast({ title: `No library ${what} fits`, description: res.error, variant: res.status === 'library_unreachable' ? 'destructive' : undefined });
      return false;
    }
    await onApplied();
    toast({ title: `${res.asset?.label ?? 'Library item'} is in the room`, description: res.asset?.reused ? 'Reused from the library copy already stored.' : 'Downloaded once and stored for every room.' });
    return true;
  };

  const find = async () => {
    if (!option) return;
    setBusy('find');
    try {
      const found = await sceneLibraryService.search(floorPlanId, option.target);
      const auto = found.candidates.find((c) => c.key === found.auto_pick) ?? null;
      setList({ key: option.label, candidates: found.candidates, used: null, credit: found.credit });
      if (found.unreachable.length && !found.candidates.length) toast({ title: 'The library could not be reached', description: `${found.unreachable.join(' and ')} did not answer.`, variant: 'destructive' });
      else if (auto && (await apply(option.target, auto, option.model ? 'model' : 'material'))) setList((l) => (l ? { ...l, used: auto.key } : l));
      else if (!auto && option.model && onNoModel) toast({ title: 'No library model clearly fits', description: 'Pick one below, or make it 3D from the render.' });
    } catch (e) {
      toast({ title: 'The library could not be searched', description: e instanceof Error ? e.message : String(e), variant: 'destructive' });
    } finally { setBusy(null); }
  };

  const choose = async (c: LibraryCandidate) => {
    if (!option) return;
    setBusy(c.key);
    try { if (await apply(option.target, c, option.model ? 'model' : 'material')) setList((l) => (l ? { ...l, used: c.key } : l)); }
    catch (e) { toast({ title: 'The library item could not be used', description: e instanceof Error ? e.message : String(e), variant: 'destructive' }); }
    finally { setBusy(null); }
  };

  const addProp = async (prop: LibraryProp) => {
    if (!props) return;
    setBusy(prop);
    try { await apply({ kind: 'prop', room_id: props.roomId, prop, on_object_id: props.onObjectId ?? null }, null, LIBRARY_PROPS[prop].toLowerCase()); }
    catch (e) { toast({ title: 'The prop could not be added', description: e instanceof Error ? e.message : String(e), variant: 'destructive' }); }
    finally { setBusy(null); }
  };

  if (!options.length && !props) return null;
  const shown = list && list.key === option?.label ? list : null;
  return (
    <Card>
      <CardContent className="space-y-2 p-3 text-xs">
        <span className="flex items-center gap-1.5 font-semibold text-foreground text-xs"><Library className="h-3.5 w-3.5" />Free Library</span>
        {options.length > 0 && (
          <>
            {options.length > 1 && (
              <div className="flex flex-wrap gap-1">
                {options.map((o, i) => (
                  <Button key={o.label} size="sm" variant={i === index ? 'secondary' : 'outline'} className="h-7 px-2 text-xs" onClick={() => setIndex(i)}>{o.label}</Button>
                ))}
              </div>
            )}
            <Button size="sm" variant="outline" className="w-full gap-1.5" disabled={!!busy} onClick={() => void find()}>
              {busy === 'find' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Library className="h-3.5 w-3.5" />}
              {option?.model ? 'Find a Matching Model' : 'Find a Matching Material'}
            </Button>
            {shown && (shown.candidates.length ? (
              <div className="grid grid-cols-4 gap-1">
                {shown.candidates.map((c) => (
                  <button key={c.key} type="button" title={`${c.label} (${c.license})`} disabled={!!busy} onClick={() => void choose(c)}
                    className={cn('relative overflow-hidden rounded-sm border text-left', shown.used === c.key ? 'border-primary ring-2 ring-primary/40' : 'border-hairline')}>
                    {c.thumbnail_url ? <img src={c.thumbnail_url} alt="" className="aspect-square w-full object-cover" /> : <span className="block aspect-square w-full bg-surface-sunken" />}
                    {busy === c.key && <Loader2 className="absolute right-1 top-1 h-3 w-3 animate-spin" />}
                    {shown.used === c.key && <Check className="absolute right-1 top-1 h-3 w-3 text-primary" />}
                    <span className="block truncate px-1 py-0.5 text-[10px]">{c.label}</span>
                  </button>
                ))}
              </div>
            ) : <p className="text-muted-foreground">Nothing in the library is close.</p>)}
            {shown && !shown.used && option?.model && onNoModel && (
              <Button size="sm" variant="ghost" className="h-7 w-full text-xs" onClick={onNoModel}>Make it 3D instead</Button>
            )}
          </>
        )}
        {props && (
          <div className="space-y-1 border-t border-hairline pt-2">
            <span className="text-muted-foreground">Add styling props</span>
            <div className="flex flex-wrap gap-1">
              {(Object.keys(LIBRARY_PROPS) as LibraryProp[]).map((p) => (
                <Button key={p} size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={!!busy} onClick={() => void addProp(p)}>
                  {busy === p && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}{LIBRARY_PROPS[p]}
                </Button>
              ))}
            </div>
          </div>
        )}
        <p className="text-[11px] text-muted-foreground">
          Used only where your catalogue has nothing. Powered by{' '}
          {(shown?.credit ?? (option && !option.model ? ['Poly Haven', 'ambientCG'] : ['Amazon Berkeley Objects'])).map((c, i) => (
            <React.Fragment key={c}>{i > 0 && ', '}<a href={CREDIT[c]} target="_blank" rel="noreferrer" className="underline">{c}</a></React.Fragment>
          ))}. {option?.model || !options.length ? 'Models are for styling, not products you sell; most are CC BY 4.0, modified; HSSD models are used with permission.' : 'Materials are CC0.'}
        </p>
      </CardContent>
    </Card>
  );
};
