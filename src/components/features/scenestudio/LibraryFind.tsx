import React, { useState } from 'react';
import { Box as BoxIcon, Check, Library, Loader2, PencilRuler } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Card, CardContent } from '@/components/core/ui/card';
import { Label } from '@/components/core/ui/label';
import { Textarea } from '@/components/core/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { LIBRARY_PROPS, sceneLibraryService, type LibraryCandidate, type LibraryProp, type LibraryTarget, type OwnStock } from '@/services/sceneLibraryService';
import { getErrorMessage } from '@/utils/errorText';

export interface LibraryOption { label: string; target: LibraryTarget; model?: boolean; /** Already dressed with a free model, while the workspace now sells this many of its kind. */ ownReady?: number; /** No library for this piece: it can only be made from words. */ describeOnly?: boolean; described?: string }

interface Props {
  floorPlanId: string;
  options: LibraryOption[];
  /** Where styling props go: a room, and the piece they sit on. */
  props?: { roomId: string; onObjectId?: string | null } | null;
  onApplied(): Promise<void> | void;
  /** Makes these products 3D, each charged once; resolves to how many were started. */
  onMakeOwn?(productIds: string[], kind: string): Promise<number>;
  makeCredits?: number | null;
  /** Step after the library: nothing fits, so the piece is made 3D the usual way. */
  onNoModel?(): void;
  onDescribe?(description: string): Promise<void>;
  describeCredits?: { model: number | null; material: number | null };
  sizeMm?: { width_mm: number; depth_mm: number; height_mm: number };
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
export const LibraryFind: React.FC<Props> = ({ floorPlanId, options, props, onApplied, onNoModel, onMakeOwn, makeCredits, onDescribe, describeCredits, sizeMm }) => {
  const { toast } = useToast();
  const [index, setIndex] = useState(0);
  const [list, setList] = useState<{ key: string; candidates: LibraryCandidate[]; used: string | null; credit: string[]; own: OwnStock | null } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const option = options[Math.min(index, options.length - 1)];
  const [words, setWords] = useState<Record<string, string>>({});
  const wordsKey = option ? JSON.stringify(option.target) : '';
  const text = words[wordsKey] ?? option?.described ?? '';
  const describePrice = (option?.model ? describeCredits?.model : describeCredits?.material) ?? null;
  const canDescribe = !!option && !option.ownReady && (option.model ? !!onDescribe : !!describeCredits);

  const apply = async (target: LibraryTarget, pick: LibraryCandidate | null, what: string) => {
    const res = await sceneLibraryService.use(floorPlanId, target, pick);
    if (!res.success) {
      toast({ title: `No library ${what} fits`, description: res.error, variant: res.status === 'library_unreachable' ? 'destructive' : undefined });
      return false;
    }
    await onApplied();
    toast({ title: `${res.asset?.label ?? 'Library item'} is in the room`, description: res.asset?.source === 'catalogue' ? 'Your own product, at its real size.' : res.asset?.reused ? 'Reused from the library copy already stored.' : 'Downloaded once and stored for every room.' });
    return true;
  };

  const find = async () => {
    if (!option) return;
    setBusy('find');
    try {
      const found = await sceneLibraryService.search(floorPlanId, option.target);
      const auto = found.candidates.find((c) => c.key === found.auto_pick) ?? null;
      setList({ key: option.label, candidates: found.candidates, used: null, credit: found.credit, own: found.own ?? null });
      if (found.unreachable.length && !found.candidates.length) toast({ title: 'The library could not be reached', description: `${found.unreachable.join(' and ')} did not answer.`, variant: 'destructive' });
      else if (option.ownReady) return;
      else if (auto && (await apply(option.target, auto, option.model ? 'model' : 'material'))) setList((l) => (l ? { ...l, used: auto.key } : l));
      else if (!auto && option.model && onNoModel && !found.own?.retired) toast({ title: 'No library model clearly fits', description: 'Pick one below, or make it 3D from the render.' });
    } catch (e) {
      toast({ title: 'The library could not be searched', description: getErrorMessage(e), variant: 'destructive' });
    } finally { setBusy(null); }
  };

  const choose = async (c: LibraryCandidate) => {
    if (!option) return;
    setBusy(c.key);
    try { if (await apply(option.target, c, option.model ? 'model' : 'material')) setList((l) => (l ? { ...l, used: c.key } : l)); }
    catch (e) { toast({ title: 'The library item could not be used', description: getErrorMessage(e), variant: 'destructive' }); }
    finally { setBusy(null); }
  };

  const describe = async () => {
    if (!option || text.trim().length < 3) return;
    setBusy('describe');
    try {
      if (option.model) { await onDescribe?.(text.trim()); return; }
      const res = await sceneLibraryService.make(floorPlanId, option.target, text.trim());
      await onApplied();
      toast({ title: `${res.asset?.label ?? 'The material'} is in the room`, description: res.charged ? `${res.credits_used} credits used. It is kept, so the same words are free next time.` : 'Made before, so nothing was charged.' });
    } catch (e) { toast({ title: 'It could not be made', description: getErrorMessage(e), variant: 'destructive' }); }
    finally { setBusy(null); }
  };

  const addProp = async (prop: LibraryProp) => {
    if (!props) return;
    setBusy(prop);
    try { await apply({ kind: 'prop', room_id: props.roomId, prop, on_object_id: props.onObjectId ?? null }, null, LIBRARY_PROPS[prop].toLowerCase()); }
    catch (e) { toast({ title: 'The prop could not be added', description: getErrorMessage(e), variant: 'destructive' }); }
    finally { setBusy(null); }
  };

  const makeOwn = async (stock: OwnStock) => {
    if (!onMakeOwn) return;
    setBusy('make');
    try {
      const started = await onMakeOwn(stock.make_next, stock.kind);
      setList((l) => (l?.own ? { ...l, own: { ...l.own, can_make: 0 } } : l));
      toast({ title: started ? `${started} of your products are being made in 3D` : 'No 3D model could be started', description: started ? 'Each takes about a minute. Search again to see them.' : undefined, variant: started ? undefined : 'destructive' });
    } catch (e) { toast({ title: 'The 3D models could not be started', description: getErrorMessage(e), variant: 'destructive' }); }
    finally { setBusy(null); }
  };

  if (!options.length && !props) return null;
  const shown = list && list.key === option?.label ? list : null;
  const own = shown?.own ?? null;
  const freeShown = !!shown?.candidates.some((c) => c.source !== 'catalogue');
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
            {!!option?.ownReady && <p>You now sell {option.ownReady} like this with a 3D model. This one is a free model.</p>}
            {!option?.describeOnly && <Button size="sm" variant="outline" className="w-full gap-1.5" disabled={!!busy} onClick={() => void find()}>
              {busy === 'find' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Library className="h-3.5 w-3.5" />}
              {option?.ownReady ? 'See Yours' : option?.model ? 'Find a Matching Model' : 'Find a Matching Material'}
            </Button>}
            {shown && (shown.candidates.length ? (
              <div className="grid grid-cols-4 gap-1">
                {shown.candidates.map((c) => (
                  <button key={c.key} type="button" title={c.source === 'catalogue' ? `${c.label} (your product)` : c.source === 'generated' ? `${c.label} (made from your description)` : `${c.label} (${c.license})`} disabled={!!busy} onClick={() => void choose(c)}
                    className={cn('relative overflow-hidden rounded-sm border text-left', shown.used === c.key ? 'border-primary ring-2 ring-primary/40' : 'border-hairline')}>
                    {c.thumbnail_url ? <img src={c.thumbnail_url} alt="" className="aspect-square w-full object-cover" /> : <span className="block aspect-square w-full bg-surface-sunken" />}
                    {busy === c.key && <Loader2 className="absolute right-1 top-1 h-3 w-3 animate-spin" />}
                    {shown.used === c.key && <Check className="absolute right-1 top-1 h-3 w-3 text-primary" />}
                    {c.source === 'catalogue' && <span className="absolute left-0 top-0 bg-primary px-1 text-[10px] font-semibold text-primary-foreground">Yours</span>}
                    <span className="block truncate px-1 py-0.5 text-[10px]">{c.label}</span>
                  </button>
                ))}
              </div>
            ) : <p className="text-muted-foreground">Nothing in the library is close.</p>)}
            {own && own.ready > 0 && !own.fits && <p>None of your {own.ready} fits here.{freeShown ? ' The free models below are not products you sell.' : ''}</p>}
            {own && own.can_make > 0 && onMakeOwn && (
              <div className="space-y-1 rounded-sm border border-hairline bg-surface-sunken p-2">
                <p>{own.ready} of your {own.products} are ready in 3D.</p>
                <Button size="sm" variant="outline" className="w-full gap-1.5" disabled={!!busy || !makeCredits} onClick={() => void makeOwn(own)}>
                  {busy === 'make' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <BoxIcon className="h-3.5 w-3.5" />}
                  Make {own.make_next.length} in 3D{makeCredits ? ` (${makeCredits * own.make_next.length} credits)` : ''}
                </Button>
              </div>
            )}
            {shown && !shown.used && option?.model && onNoModel && (
              <Button size="sm" variant="ghost" className="h-7 w-full text-xs" onClick={onNoModel}>Make It 3D Instead</Button>
            )}
            {canDescribe && (
              <div className="space-y-1.5 border-t border-hairline pt-2">
                <Label htmlFor="describe-it">{option.described ? 'Make It Again from Other Words' : option.model ? 'Describe the Piece You Want' : 'Describe the Material You Want'}</Label>
                <Textarea id="describe-it" rows={3} maxLength={option.model ? 600 : 200} value={text} onChange={(e) => setWords((w) => ({ ...w, [wordsKey]: e.target.value }))}
                  placeholder={option.model ? 'White wardrobe with two panelled doors over two drawers, brass knobs' : 'Dark green stone with thin white veins'} />
                <Button size="sm" variant="outline" className="w-full gap-1.5" disabled={!!busy || text.trim().length < 3 || describePrice == null} onClick={() => void describe()}>
                  {busy === 'describe' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <PencilRuler className="h-3.5 w-3.5" />}
                  {busy === 'describe' ? 'Making It…' : `${option.model ? 'Make This Piece' : 'Make This Material'}${describePrice ? ` (${describePrice} credits)` : ''}`}
                </Button>
                <p className="text-[11px] text-muted-foreground">
                  {option.model
                    ? `Made at ${sizeMm ? [sizeMm.width_mm, sizeMm.depth_mm, sizeMm.height_mm].map((v) => Math.round(v / 10)).join(' × ') : ''} cm, the size set above. Straight and round shapes work; sofas, plants and carved pieces do not. Checked before it appears, refunded if it does not pass.`
                    : 'Checked as it will be laid, then kept for your rooms. Refunded if it does not pass. It is a picture of a material, not something you sell.'}
                </p>
              </div>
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
          Your own products come first. Free ones are powered by{' '}
          {(shown?.credit.length ? shown.credit : (option && !option.model ? ['Poly Haven', 'ambientCG'] : ['Amazon Berkeley Objects'])).map((c, i) => (
            <React.Fragment key={c}>{i > 0 && ', '}<a href={CREDIT[c]} target="_blank" rel="noreferrer" className="underline">{c}</a></React.Fragment>
          ))}. {option?.model || !options.length ? 'Models are for styling, not products you sell; most are CC BY 4.0, modified; HSSD models are used with permission.' : 'Materials are CC0.'}
        </p>
      </CardContent>
    </Card>
  );
};
