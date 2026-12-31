import React, { Suspense, lazy, useRef, useState } from 'react';
import { Loader2, Orbit } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { Progress } from '@/components/core/ui/progress';
import { panoramaSignature, type SightPlan } from '@/lib/scene/panorama';
import { publicUrl, sceneStudioService, type SceneRow, type SceneView } from '@/services/sceneStudioService';
import type { SceneCanvasHandle } from '@/components/features/scenestudio/SceneCanvas';

const PanoramaViewer = lazy(() => import('@/components/features/scenestudio/PanoramaViewer'));

type Notify = (t: { title: string; description?: string; variant?: 'destructive' }) => void;

export function useViewPanoramas({ canvas, scene, views, setViews, homeSig, prepare, notify }: {
  canvas: React.RefObject<SceneCanvasHandle>; scene: Pick<SceneRow, 'workspace_id' | 'id'> | null; views: SceneView[];
  setViews: React.Dispatch<React.SetStateAction<SceneView[]>>; homeSig: string; prepare(): Promise<void>; notify: Notify;
}) {
  const [busy, setBusy] = useState<{ id: string; done: number } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const stop = useRef(false);
  const current = (v: SceneView) => !!v.panorama_path && v.panorama_sig === panoramaSignature(homeSig, v.camera);

  const renderOne = async (v: SceneView): Promise<boolean> => {
    if (!scene || !canvas.current) return false;
    setBusy({ id: v.id, done: 0 });
    const sig = panoramaSignature(homeSig, v.camera);
    try {
      const pano = await canvas.current.panorama(v.camera, (done) => setBusy({ id: v.id, done: Math.round(done * 100) }), () => stop.current);
      const saved = await sceneStudioService.saveViewPanorama(scene, v.id, pano.blob, sig);
      setViews((list) => list.map((x) => (x.id === v.id ? { ...x, ...saved } : x)));
      return true;
    } catch (e) {
      if (!stop.current) notify({ title: `The 360° view of ${v.name} could not be rendered`, description: e instanceof Error ? e.message : undefined, variant: 'destructive' });
      return false;
    }
  };

  const render = async (list: SceneView[]) => {
    if (busy || !list.length) return;
    stop.current = false;
    setBusy({ id: list[0].id, done: 0 });
    let made = 0;
    try {
      await prepare();
      await new Promise((r) => setTimeout(r, 400));
      for (const v of list) {
        if (stop.current) break;
        if (await renderOne(v)) made += 1;
      }
    } catch (e) {
      notify({ title: 'The 360° view could not be rendered', description: e instanceof Error ? e.message : undefined, variant: 'destructive' });
    } finally {
      setBusy(null);
    }
    if (made) notify({ title: made === 1 ? '360° view rendered' : `${made} 360° views rendered`, description: 'The shared walkthrough offers them until the room changes.' });
  };

  return {
    busy, open, setOpen, current,
    renderView: (v: SceneView) => void render([v]),
    renderStale: () => void render(views.filter((v) => !current(v))),
    stop: () => { stop.current = true; },
    staleCount: views.filter((v) => !current(v)).length,
  };
}

export type ViewPanoramas = ReturnType<typeof useViewPanoramas>;

export const ViewPanoramaRow: React.FC<{ view: SceneView; panoramas: ViewPanoramas; disabled?: boolean }> = ({ view, panoramas, disabled }) => {
  const { busy, current } = panoramas;
  const mine = busy?.id === view.id;
  const fresh = current(view);
  return (
    <div className="flex items-center gap-1 pl-6">
      {mine ? (
        <>
          <Progress value={busy.done} className="h-2 flex-1" aria-label={`Rendering the 360° view of ${view.name}`} />
          <Button size="sm" variant="ghost" className="h-8 shrink-0 text-xs" onClick={panoramas.stop}>Stop</Button>
        </>
      ) : (
        <>
          <span className="flex-1 text-[11px] text-muted-foreground">
            {fresh ? '360° view is current.' : view.panorama_path ? '360° view is out of date since a change; the client does not see it.' : 'No 360° view yet.'}
          </span>
          {fresh && <Button size="sm" variant="ghost" className="h-8 shrink-0 text-xs" onClick={() => panoramas.setOpen(view.id)}>Open</Button>}
          <Button size="sm" variant="outline" className="h-8 shrink-0 gap-1 text-xs" disabled={disabled || !!busy} onClick={() => panoramas.renderView(view)}>
            <Orbit className="h-3.5 w-3.5" />{view.panorama_path ? 'Render 360° Again' : 'Render 360°'}
          </Button>
        </>
      )}
    </div>
  );
};

export const PanoramaPreview: React.FC<{ views: SceneView[]; panoramas: ViewPanoramas; sight: SightPlan | null; title: string }> = ({ views, panoramas, sight, title }) => {
  const stops = views.filter(panoramas.current).map((v) => ({ id: v.id, name: v.name, camera: v.camera, panorama: { url: publicUrl(v.panorama_path!), sig: v.panorama_sig! } }));
  const start = stops.find((s) => s.id === panoramas.open);
  return (
    <Dialog open={!!start} onOpenChange={(o) => { if (!o) panoramas.setOpen(null); }}>
      <DialogContent className="max-w-5xl">
        <DialogHeader>
          <DialogTitle>360° Views</DialogTitle>
          <DialogDescription>What the client sees from each saved view. Drag to look around; the rings walk to the others.</DialogDescription>
        </DialogHeader>
        <div className="relative h-[65vh] overflow-hidden rounded-sm">
          {start && (
            <Suspense fallback={<div className="flex h-full items-center justify-center"><Loader2 className="h-5 w-5 animate-spin" /></div>}>
              <PanoramaViewer stops={stops} startId={start.id} sight={sight} title={title} onClose={() => panoramas.setOpen(null)} />
            </Suspense>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
};
