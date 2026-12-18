/** `/embed/planner?key=…&product=…` — a merchant's visitor tries pieces in a 3D room at their real size (#341, #656). Nothing is saved. */
import React, { useId, Suspense, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Box, Hand, Loader2, Plus, RotateCw, Trash2 } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Label } from '@/components/core/ui/label';
import { MoneyInput } from '@/components/core/ui/money-input';
import { supabaseConfig } from '@/config/apis/supabaseConfig';
import type { SceneObject, SceneProduct } from '@/services/sceneStudioService';
import { boxRoom } from '@/lib/scene/sceneGeometry';
import type { SceneTool } from '@/components/features/scenestudio/SceneCanvas';

const SceneCanvas = React.lazy(() => import('@/components/features/scenestudio/SceneCanvas').then((m) => ({ default: m.SceneCanvas })));

interface EmbedProduct {
  product_id: string;
  name: string;
  image: string | null;
  model_url: string | null;
  size_mm: { width_mm: number; depth_mm: number; height_mm: number } | null;
}

/** Placeholder for a product nobody measured. Stated in the UI, never implied. */
const ASSUMED = { width_mm: 600, depth_mm: 600, height_mm: 750 };
const noop = () => undefined;

const webgl2 = () => {
  try { return !!document.createElement('canvas').getContext('webgl2'); } catch { return false; }
};

export default function EmbedPlannerPage() {
  const uid = useId();
  const [params] = useSearchParams();
  const apiKey = params.get('key') ?? '';
  const initialProduct = params.get('product');

  const [products, setProducts] = useState<EmbedProduct[]>([]);
  const [objects, setObjects] = useState<SceneObject[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tool, setTool] = useState<SceneTool>('move');
  const [room, setRoom] = useState({ widthM: 5, depthM: 4, heightM: 2.7 });
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState('');
  const canRender = useMemo(() => typeof document !== 'undefined' && webgl2(), []);

  useEffect(() => {
    if (!apiKey) {
      setFailure('This planner link is missing its key.');
      setLoading(false);
      return;
    }
    let cancelled = false;
    const url = `${supabaseConfig.projectUrl.replace(/\/$/, '')}/functions/v1/products-3d-api?action=list&key=${encodeURIComponent(apiKey)}&limit=60`;
    fetch(url)
      .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then((body) => {
        if (cancelled) return;
        const rows = Array.isArray(body?.products) ? body.products as Array<Record<string, unknown>> : [];
        setProducts(rows.map((p) => {
          const w = Number(p.width_m); const dd = Number(p.depth_m); const hh = Number(p.height_m);
          return {
            product_id: String(p.product_id ?? ''),
            name: String(p.name ?? 'Product'),
            image: Array.isArray(p.images) ? (p.images[0] as string) ?? null : null,
            model_url: typeof p.model_url === 'string' ? p.model_url : null,
            size_mm: w > 0 && dd > 0 && hh > 0 ? { width_mm: w * 1000, depth_mm: dd * 1000, height_mm: hh * 1000 } : null,
          };
        }).filter((p) => p.product_id));
      })
      .catch(() => { if (!cancelled) setFailure('Could not load the catalogue.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [apiKey]);

  const byId = useMemo(() => new Map(products.map((p) => [p.product_id, p])), [products]);
  const sceneProducts = useMemo<Record<string, SceneProduct>>(() => Object.fromEntries(products.map((p) => [p.product_id, {
    id: p.product_id, name: p.name, imageUrl: p.image, attributes: null, metadata: null, statedSizeMm: p.size_mm, modelUrl: p.model_url,
  }])), [products]);
  const modelUrls = useMemo(() => Object.fromEntries(objects.flatMap((o) => {
    const url = o.product_id ? byId.get(o.product_id)?.model_url : null;
    return url ? [[o.id, url]] : [];
  })), [objects, byId]);
  const shell = useMemo(() => boxRoom(room.widthM, room.depthM, room.heightM), [room]);

  const place = (p: EmbedProduct) => {
    const size = p.size_mm ?? ASSUMED;
    const id = `local-${crypto.randomUUID()}`;
    setObjects((cur) => [...cur, {
      id, floor_plan_id: '', room_id: 'room', kind: 'other', label: p.name, product_id: p.product_id,
      x_mm: (room.widthM * 1000) / 2, y_mm: (room.depthM * 1000) / 2, rotation_deg: 0, ...size, elevation_mm: 0,
      size_source: p.size_mm ? 'manual' : 'estimated', colour_hex: null, source: 'placed', removed_at: null, level_index: 0,
    }]);
    setSelectedId(id);
  };

  useEffect(() => {
    if (!initialProduct || products.length === 0 || objects.length > 0) return;
    const p = byId.get(initialProduct);
    if (p) place(p);
    // Once, on arrival: re-running would stack copies on the same spot.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialProduct, products]);

  const assumed = objects.filter((o) => o.size_source === 'estimated').length;
  const noModel = objects.filter((o) => !modelUrls[o.id]).length;
  const setSize = (k: keyof typeof room, v: number | null, min: number) => {
    const next = { ...room, [k]: Math.min(50, Math.max(min, v || min)) };
    setRoom(next);
    setObjects((cur) => cur.map((o) => ({ ...o, x_mm: Math.min(o.x_mm, next.widthM * 1000), y_mm: Math.min(o.y_mm, next.depthM * 1000) })));
  };

  if (loading) {
    return <div className="flex min-h-screen items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  }

  return (
    <div className="container mx-auto max-w-6xl space-y-4 p-6">
      <div>
        <h1 className="flex items-center gap-2 text-xl font-semibold"><Box className="h-5 w-5 text-primary" /> Plan your room</h1>
        <p className="mt-1 text-sm text-muted-foreground">Set your room&apos;s size and place the pieces in 3D at their real size. Nothing is saved.</p>
      </div>

      {failure && <p className="text-sm text-destructive">{failure}</p>}

      <div className="flex flex-wrap items-end gap-3">
        <div className="w-28"><Label htmlFor={`${uid}-width-m`} className="text-xs">Room Width (m)</Label><MoneyInput id={`${uid}-width-m`} displayDecimals={null} value={room.widthM} onValueChange={(v) => setSize('widthM', v, 1)} /></div>
        <div className="w-28"><Label htmlFor={`${uid}-depth-m`} className="text-xs">Room Depth (m)</Label><MoneyInput id={`${uid}-depth-m`} displayDecimals={null} value={room.depthM} onValueChange={(v) => setSize('depthM', v, 1)} /></div>
        <div className="w-28"><Label htmlFor={`${uid}-height-m`} className="text-xs">Ceiling Height (m)</Label><MoneyInput id={`${uid}-height-m`} displayDecimals={null} value={room.heightM} onValueChange={(v) => setSize('heightM', v, 2)} /></div>
        <div className="flex gap-1">
          <Button variant={tool === 'move' ? 'secondary' : 'outline'} className="gap-1" onClick={() => setTool('move')}><Hand className="h-3.5 w-3.5" />Move</Button>
          <Button variant={tool === 'turn' ? 'secondary' : 'outline'} className="gap-1" onClick={() => setTool('turn')}><RotateCw className="h-3.5 w-3.5" />Turn</Button>
          <Button variant="outline" className="gap-1" disabled={!selectedId} onClick={() => { setObjects((cur) => cur.filter((o) => o.id !== selectedId)); setSelectedId(null); }}>
            <Trash2 className="h-3.5 w-3.5" />Remove
          </Button>
        </div>
      </div>

      <div className="relative h-[60vh] min-h-[380px] overflow-hidden rounded-sm border border-hairline bg-card">
        {canRender ? (
          <Suspense fallback={<div className="flex h-full items-center justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>}>
            <SceneCanvas
              rooms={shell.rooms}
              walls={shell.walls}
              openings={[]}
              surfaces={[]}
              objects={objects}
              products={sceneProducts}
              defaultWallHeightMm={Math.round(room.heightM * 1000)}
              viewCamera={null}
              tool={tool}
              wireframe={false}
              selectedId={selectedId}
              onSelect={setSelectedId}
              onMoveObject={(id, patch) => setObjects((cur) => cur.map((o) => (o.id === id ? { ...o, ...patch } : o)))}
              onRemoveObject={(id) => setObjects((cur) => cur.filter((o) => o.id !== id))}
              onPaint={noop}
              modelUrls={modelUrls}
              adaptive
            />
          </Suspense>
        ) : (
          <p className="flex h-full items-center justify-center p-6 text-sm text-muted-foreground">This browser cannot draw 3D. Try a recent Chrome, Edge, Safari or Firefox.</p>
        )}
      </div>

      <p className="text-xs text-muted-foreground">
        {objects.length} item{objects.length === 1 ? '' : 's'}
        {assumed > 0 && ` · ${assumed} shown at an assumed 60 × 60 cm: nobody has measured ${assumed === 1 ? 'it' : 'them'} yet`}
        {noModel > 0 && ` · ${noModel} drawn as a plain block: no 3D model yet`}
      </p>

      <div>
        <span className="font-semibold text-foreground text-xs">Add a Piece</span>
        <div className="mt-1 flex flex-wrap gap-2">
          {products.map((p) => (
            <Button key={p.product_id} size="sm" variant="outline" className="text-xs" onClick={() => place(p)}>
              <Plus className="mr-1 h-3 w-3" />{p.name}
            </Button>
          ))}
          {products.length === 0 && !failure && <span className="text-xs text-muted-foreground">Nothing published to plan with yet.</span>}
        </div>
      </div>
    </div>
  );
}
