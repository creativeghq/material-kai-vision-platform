/**
 * The deterministic surface visualizer (#447 Phase 1): one scene, one surface, one product, drawn
 * at true scale in the browser. Nothing here calls a model; "Render photoreal" is the one opt-in
 * step that does, and it starts from the finished composition.
 */
import React, { useId, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, Link2, Sparkles, Loader2, Play, RotateCw, BookmarkPlus, ShoppingCart } from 'lucide-react';
import { TileInstallStudioDialog } from '@/components/features/installation/TileInstallStudioDialog';
import { Button } from '@/components/core/ui/button';
import { Label } from '@/components/core/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { edgeError } from '@/utils/edgeError';
import { STANDARD_GROUT_COLORS } from '@/constants/groutColors';
import {
  patternWarning, normalizeFormat, PATTERNS, PATTERN_LABELS, hexToRgb,
  serializeRenderState, DEFAULT_RENDER_STATE, computeCoverage, wastageFor, compareSurfaceFidelity,
  pinPointForSurface, orderQuantityForUnit,
  type Pattern, type Raster, type RenderState, type Pt, type WastageRates, type Fidelity,
} from '@/lib/surfaceRenderer';
import { roomViewService } from '@/services/roomViewService';
import { AddToQuoteModal } from '@/modules/quotes/components/AddToQuoteModal';
import { quotesService, type QuoteSampleRender } from '@/modules/quotes/services/QuotesService';
import { unitSuffix } from '@/lib/units';
import { SaveToMoodboardDialog } from './SaveToMoodboardDialog';
import { tileFormatLabel } from '@/components/features/visualizer/surfaceFormat';
import { NoneYet } from '@/components/core/hub/NoneYet';
import { visualizerService, SURFACE_KIND_LABELS, type VisualizerScene, type VisualizerSurface, type SurfaceProduct } from '@/services/visualizerService';
import { loadRaster, loadMaskFor, drawRaster, rasterToBlob } from './raster';
import { renderSurfaceAsync } from './renderSurfaceAsync';
import { CoveragePanel } from './CoveragePanel';
import { getErrorMessage } from '@/utils/errorText';

interface Props {
  scene: VisualizerScene;
  surfaces: VisualizerSurface[];
  products: SurfaceProduct[];
  workspaceId: string;
  initialState?: Partial<RenderState>;
  /** Fewer controls, no photoreal step — for the chat card. */
  compact?: boolean;
  /** Bumped when an allowance is saved. Re-reads the rates WITHOUT remounting, which would throw
   *  away a photoreal render the operator just spent credits on. */
  ratesVersion?: number;
  onStateChange?: (state: RenderState) => void;
  /** A quote line this picture becomes the sample render of, as soon as it is drawn. */
  attachToQuoteItemId?: string | null;
}

const ROTATIONS = [0, 45, 90];

export const SurfaceVisualizer: React.FC<Props> = ({
  scene, surfaces, products, workspaceId, initialState, compact = false, ratesVersion = 0, onStateChange, attachToQuoteItemId = null,
}) => {
  const uid = useId();
  const { toast } = useToast();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // A key or id carried over from another scene's URL must not select nothing: fall back to the first.
  const [surfaceKey, setSurfaceKey] = useState<string | null>(() => {
    const wanted = initialState?.surfaceKey;
    return wanted && surfaces.some((s) => s.key === wanted) ? wanted : surfaces[0]?.key ?? null;
  });
  const [productId, setProductId] = useState<string | null>(() => {
    const wanted = initialState?.productId;
    return wanted && products.some((p) => p.id === wanted) ? wanted : products[0]?.id ?? null;
  });
  const linkedProductMissing = !!initialState?.productId && !products.some((p) => p.id === initialState.productId);
  const [pattern, setPattern] = useState<Pattern>(initialState?.pattern ?? DEFAULT_RENDER_STATE.pattern);
  const [groutWidthMm, setGroutWidthMm] = useState(initialState?.groutWidthMm ?? DEFAULT_RENDER_STATE.groutWidthMm);
  const [groutColorHex, setGroutColorHex] = useState(initialState?.groutColorHex ?? DEFAULT_RENDER_STATE.groutColorHex);
  const [rotationDeg, setRotationDeg] = useState(initialState?.rotationDeg ?? 0);

  const [base, setBase] = useState<Raster | null>(null);
  const [mask, setMask] = useState<Raster | null>(null);
  const [maskFailed, setMaskFailed] = useState<string | null>(null);
  const [face, setFace] = useState<Raster | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [rendering, setRendering] = useState(false);
  const [rendered, setRendered] = useState<Raster | null>(null);
  const [photoreal, setPhotoreal] = useState<{ url: string; credits: number; fidelity: Fidelity } | null>(null);
  const [photorealBusy, setPhotorealBusy] = useState(false);
  const [wastage, setWastage] = useState<WastageRates>({});
  const [installOpen, setInstallOpen] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const [quoteOpen, setQuoteOpen] = useState(false);

  const surface = useMemo(() => surfaces.find((s) => s.key === surfaceKey) ?? null, [surfaces, surfaceKey]);
  const product = useMemo(() => products.find((p) => p.id === productId) ?? null, [products, productId]);
  const format = useMemo(
    () => (product ? normalizeFormat(product.texture.tileWidthM * 100, product.texture.tileLengthM * 100) : null),
    [product],
  );

  const state: RenderState = useMemo(() => ({
    sceneId: scene.id, surfaceKey, productId, pattern, groutWidthMm, groutColorHex, rotationDeg,
  }), [scene.id, surfaceKey, productId, pattern, groutWidthMm, groutColorHex, rotationDeg]);
  useEffect(() => { onStateChange?.(state); }, [state, onStateChange]);

  // The allowances this workspace has recorded. A failed read leaves the map EMPTY, which reports
  // "not set" — never a rate we invented, and never silence.
  useEffect(() => {
    let live = true;
    visualizerService.wastageRates(workspaceId)
      .then((r) => { if (live) setWastage(r); })
      .catch(() => { if (live) setWastage({}); });
    return () => { live = false; };
  }, [workspaceId, ratesVersion]);

  // The photo, once per scene.
  useEffect(() => {
    let live = true;
    setBase(null);
    setLoadError(null);
    loadRaster(scene.imageUrl, compact ? 900 : 1400)
      .then((r) => { if (live) setBase(r); })
      .catch((e: Error) => { if (live) setLoadError(`Scene photo: ${e.message}`); });
    return () => { live = false; };
  }, [scene.imageUrl, compact]);

  // The mask, at the photo's working size.
  useEffect(() => {
    let live = true;
    setMask(null);
    setMaskFailed(null);
    const url = surface?.maskUrl;
    if (!url || !base) return;
    loadMaskFor(url, base.width, base.height)
      .then((m) => { if (live) setMask(m); })
      .catch(() => { if (live) setMaskFailed(url); });
    return () => { live = false; };
  }, [surface?.maskUrl, base]);

  const maskPending = !!surface?.maskUrl && !mask && maskFailed !== surface.maskUrl;

  // The product face.
  useEffect(() => {
    let live = true;
    setFace(null);
    if (!product?.texture.url) return;
    loadRaster(product.texture.url, 512)
      .then((r) => { if (live) setFace(r); })
      .catch((e: Error) => { if (live) setLoadError(`Product photo: ${e.message}`); });
    return () => { live = false; };
  }, [product?.texture.url]);

  // The render. Deferred a tick so a quick run of changes starts one worker, not several.
  useEffect(() => {
    if (!base || !surface || !face || !format || maskPending) { setRendered(null); return; }
    let live = true;
    const abort = new AbortController();
    setRendering(true);
    const handle = window.setTimeout(async () => {
      try {
        const quad = surface.quad.map((p: Pt) => ({ x: p.x * base.width, y: p.y * base.height })) as [Pt, Pt, Pt, Pt];
        const out = await renderSurfaceAsync([
          base,
          { quad, widthCm: surface.width_cm, depthCm: surface.depth_cm, mask },
          {
            face,
            format,
            pattern,
            groutWidthMm,
            groutColor: hexToRgb(groutColorHex),
            rotationDeg,
          },
          { supersample: compact ? 1 : 2 },
        ], abort.signal);
        if (live) { setRendered(out); setPhotoreal(null); }
      } catch (e) {
        if (live) setLoadError(e instanceof Error ? e.message : 'Render failed');
      } finally {
        if (live) setRendering(false);
      }
    }, 30);
    return () => { live = false; window.clearTimeout(handle); abort.abort(); };
  }, [base, mask, maskPending, face, surface, format, pattern, groutWidthMm, groutColorHex, rotationDeg, compact]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const r = rendered ?? base;
    if (r) drawRaster(canvas, r);
  }, [rendered, base]);

  const warning = format && patternWarning(format, pattern);
  const coverage = useMemo(() => (surface ? computeCoverage({
    surfaceWidthCm: surface.width_cm,
    surfaceDepthCm: surface.depth_cm,
    format,
    formatAssumed: product?.texture.formatSource === 'default',
    groutCm: groutWidthMm / 10,
    pattern,
    rotationDeg,
    wastagePercent: wastageFor(wastage, pattern),
    m2PerBox: product?.texture.packM2 ?? null,
  }) : null), [surface, format, product, groutWidthMm, pattern, rotationDeg, wastage]);

  const order = coverage && product ? orderQuantityForUnit(coverage, product.unit) : null;

  /** One surface, saved on a moodboard as a room view: the same sheet the moodboard's own editor makes. */
  const saveToMoodboard = useCallback(async (board: { id: string; room_id: string | null }, title: string): Promise<string> => {
    if (!rendered || !surface || !product || !base) throw new Error('Nothing rendered yet');
    const png = await rasterToBlob(rendered);
    const painted = (p: Pt) => {
      if (!mask) return true;
      const x = Math.min(mask.width - 1, Math.max(0, Math.floor(p.x * mask.width)));
      const y = Math.min(mask.height - 1, Math.max(0, Math.floor(p.y * mask.height)));
      const k = (y * mask.width + x) * 4;
      return 0.2126 * mask.data[k] + 0.7152 * mask.data[k + 1] + 0.0722 * mask.data[k + 2] > 127;
    };
    const at = pinPointForSurface(surface.quad, painted);
    const res = await roomViewService.save({
      moodboardId: board.id,
      title,
      png,
      roomId: board.room_id,
      data: {
        scene_id: scene.id,
        scene_name: scene.name,
        rendered_at: new Date().toISOString(),
        layers: [{
          surface_key: surface.key,
          surface_kind: surface.kind,
          surface_label: SURFACE_KIND_LABELS[surface.kind],
          width_cm: surface.width_cm,
          depth_cm: surface.depth_cm,
          product_id: product.id,
          product_name: product.name,
          pattern,
          pattern_label: PATTERN_LABELS[pattern],
          grout_width_mm: groutWidthMm,
          grout_color_hex: groutColorHex,
          rotation_deg: rotationDeg,
          format_label: tileFormatLabel(product.texture),
          format_assumed: product.texture.formatSource === 'default',
        }],
        pins: [{ surface_key: surface.key, product_id: product.id, x: Math.round(at.x * 1e4) / 1e4, y: Math.round(at.y * 1e4) / 1e4 }],
      },
    });
    return res.sheetId;
  }, [rendered, surface, product, base, mask, scene, pattern, groutWidthMm, groutColorHex, rotationDeg]);

  const makeSample = useCallback(async (): Promise<QuoteSampleRender | null> => {
    if (!rendered || !product) return null;
    return quotesService.uploadSampleRender(await rasterToBlob(rendered), {
      scene: scene.name, surface: surface ? SURFACE_KIND_LABELS[surface.kind] : null, pattern: PATTERN_LABELS[pattern],
      grout_mm: groutWidthMm, format: tileFormatLabel(product.texture),
    });
  }, [rendered, product, scene.name, surface, pattern, groutWidthMm]);

  const attached = useRef<string | null>(null);
  useEffect(() => {
    if (!attachToQuoteItemId || !rendered || rendering || maskPending || maskFailed || attached.current === attachToQuoteItemId) return;
    attached.current = attachToQuoteItemId;
    void makeSample()
      .then((sample) => (sample ? quotesService.setSampleRender(attachToQuoteItemId, sample) : undefined))
      .then(() => toast({ title: 'Sample render attached', description: 'It prints on its own page of the quote PDF.' }))
      .catch((e: unknown) => {
        attached.current = null;
        toast({ title: 'The sample render was not attached', description: getErrorMessage(e), variant: 'destructive' });
      });
  }, [attachToQuoteItemId, rendered, rendering, maskPending, maskFailed, makeSample, toast]);

  const download = useCallback(async () => {
    if (!rendered) return;
    const blob = await rasterToBlob(rendered);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${scene.name}-${product?.name ?? 'surface'}.png`.replace(/[^\w.-]+/g, '_');
    a.click();
    URL.revokeObjectURL(a.href);
  }, [rendered, scene.name, product?.name]);

  const copyLink = useCallback(async () => {
    const url = `${window.location.origin}/visualizer?${serializeRenderState(state).toString()}`;
    await navigator.clipboard.writeText(url);
    toast({ title: 'Link copied', description: 'Anyone in the workspace can open this exact render.' });
  }, [state, toast]);

  /** The one model step: the finished composition, asked to become a photograph and change nothing. */
  const renderPhotoreal = useCallback(async () => {
    if (!rendered) return;
    setPhotorealBusy(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not signed in');
      const blob = await rasterToBlob(rendered);
      const path = `u/${user.id}/visualizer/${Date.now()}.png`;
      const { error: upErr } = await supabase.storage.from('generation-images').upload(path, blob, { contentType: 'image/png', upsert: true });
      if (upErr) throw upErr;
      const compositeUrl = supabase.storage.from('generation-images').getPublicUrl(path).data.publicUrl;
      const { data: body, error } = await supabase.functions.invoke('generate-interior-gemini', {
        body: {
          mode: 'image-edit',
          reference_image_url: compositeUrl,
          edit_instruction:
            'Make this image photographic. Keep every surface, its tile pattern, joints and colour, every object, ' +
            'the room and the camera exactly as they are; only refine lighting, reflections, shadows and material realism.',
          model_tier: 'fast',
          workspace_id: workspaceId,
        },
      });
      if (error) throw await edgeError(error, 'Photoreal render failed');
      if (!body?.success || !body?.image_url) throw new Error(body?.error || 'Generation returned no image');

      // "Change nothing" is a request with no enforcement, so the surface is MEASURED on both
      // images. An unreadable result reports `unmeasured`, never "held".
      let fidelity: Fidelity = { verdict: 'unmeasured', deltaE: null };
      if (surface) {
        try {
          const theirs = await loadRaster(body.image_url, 1400);
          fidelity = compareSurfaceFidelity(rendered, theirs, surface.quad as [Pt, Pt, Pt, Pt]);
        } catch {
          fidelity = { verdict: 'unmeasured', deltaE: null };
        }
      }
      setPhotoreal({ url: body.image_url, credits: Number(body.credits_used ?? 0), fidelity });
    } catch (e) {
      toast({ title: 'Photoreal render failed', description: getErrorMessage(e), variant: 'destructive' });
    } finally {
      setPhotorealBusy(false);
    }
  }, [rendered, workspaceId, surface, toast]);

  return (
    <div className={compact ? 'grid gap-3' : 'grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]'}>
      <div className="min-w-0">
        <div className="relative overflow-hidden rounded-lg border border-border/60 bg-muted/20">
          <canvas ref={canvasRef} className="block h-auto w-full" aria-label={`${scene.name}, ${product?.name ?? 'no product'} on the ${surface ? SURFACE_KIND_LABELS[surface.kind] : 'surface'}`} />
          {(rendering || (!base && !loadError)) && (
            <div className="absolute right-2 top-2 flex items-center gap-1 rounded-sm bg-background/80 px-2 py-1 text-[11px] text-muted-foreground">
              <Loader2 className="h-3 w-3 animate-spin" /> {base ? 'Rendering' : 'Loading photo'}
            </div>
          )}
        </div>
        {loadError && <p className="mt-2 text-xs text-destructive">{loadError}</p>}
        {maskFailed && <p className="mt-2 text-xs text-destructive">The cut-out that keeps furniture in front could not be loaded, so the finish covers the whole rectangle.{attachToQuoteItemId ? ' The sample was not attached to the quote; reload to try again.' : ''}</p>}
        {photoreal && (
          <div className="mt-3">
            <p className="mb-1 text-[11px] font-medium text-muted-foreground">AI render · {photoreal.credits} credits · a model's interpretation, not the exact product</p>
            {photoreal.fidelity.verdict === 'shifted' && (
              <p className="mb-1 text-[11px] text-[hsl(var(--accent-text))]">
                The model shifted this surface's colour (ΔE {photoreal.fidelity.deltaE}). The deterministic render above is the accurate one — quote from that.
              </p>
            )}
            {photoreal.fidelity.verdict === 'held' && (
              <p className="mb-1 text-[11px] text-muted-foreground">
                Colour held (ΔE {photoreal.fidelity.deltaE}).
              </p>
            )}
            {photoreal.fidelity.verdict === 'unmeasured' && (
              <p className="mb-1 text-[11px] text-muted-foreground">
                Colour could not be checked on this result.
              </p>
            )}
            <img src={photoreal.url} alt="Photoreal AI render of the composition" className="w-full rounded-lg border border-border/60" />
          </div>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" onClick={() => setInstallOpen(true)} disabled={!surface || !product}>
            <Play className="mr-1.5 h-3.5 w-3.5" />See It Installed
          </Button>
          <Button size="sm" variant="outline" onClick={() => setSaveOpen(true)} disabled={!rendered}>
            <BookmarkPlus className="mr-1.5 h-3.5 w-3.5" />Save to Moodboard
          </Button>
        </div>
        <SaveToMoodboardDialog
          open={saveOpen}
          onOpenChange={setSaveOpen}
          defaultTitle={product ? `${product.name} · ${scene.name}` : scene.name}
          onSave={saveToMoodboard}
        />
        {quoteOpen && product && order && (
          <AddToQuoteModal
            productId={product.id}
            productName={product.name}
            productImage={product.texture.url ?? undefined}
            defaultQuantity={order.quantity}
            visualizerState={serializeRenderState(state).toString()}
            sampleRender={makeSample}
            defaultNotes={`${surface ? SURFACE_KIND_LABELS[surface.kind] : 'Surface'}, ${PATTERN_LABELS[pattern]}, ${groutWidthMm} mm joint (${coverage?.wastagePercent}% cutting allowance)`}
            onClose={() => setQuoteOpen(false)}
            onSuccess={(name) => { toast({ title: 'Added to quote', description: `${product.name} added to "${name}"` }); setQuoteOpen(false); }}
          />
        )}
        <TileInstallStudioDialog
          open={installOpen}
          onOpenChange={setInstallOpen}
          design={surface && product ? { scene, surface, product, pattern, groutWidthMm, groutColorHex, rotationDeg, wastage } : null}
        />
        {!compact && (
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={download} disabled={!rendered}><Download className="mr-1.5 h-3.5 w-3.5" />Download</Button>
            <Button size="sm" variant="outline" onClick={copyLink} disabled={!rendered}><Link2 className="mr-1.5 h-3.5 w-3.5" />Copy Link</Button>
            <Button size="sm" variant="secondary" onClick={renderPhotoreal} disabled={!rendered || photorealBusy}>
              {photorealBusy ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Sparkles className="mr-1.5 h-3.5 w-3.5" />}
              Render Photoreal (AI)
            </Button>
          </div>
        )}
      </div>

      <div className="grid content-start gap-3">
        <div>
          <Label htmlFor={`${uid}-surface-key`} className="text-xs">Surface</Label>
          <Select value={surfaceKey ?? ''} onValueChange={setSurfaceKey}>
            <SelectTrigger id={`${uid}-surface-key`} className="h-8 text-xs"><SelectValue placeholder="Pick a surface" /></SelectTrigger>
            <SelectContent>
              {surfaces.map((s) => (
                <SelectItem key={s.key} value={s.key}>
                  {SURFACE_KIND_LABELS[s.kind]} · {Math.round(s.width_cm / 100 * 10) / 10} × {Math.round(s.depth_cm / 100 * 10) / 10} m
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {surfaces.length === 0 && <p className="mt-1 text-[11px] text-muted-foreground">This scene has no surfaces yet.</p>}
        </div>
        <div>
          <Label htmlFor={`${uid}-product-id`} className="text-xs">Product</Label>
          <Select value={productId ?? ''} onValueChange={setProductId}>
            <SelectTrigger id={`${uid}-product-id`} className="h-8 text-xs"><SelectValue placeholder="Pick a product" /></SelectTrigger>
            <SelectContent>
              {products.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
            </SelectContent>
          </Select>
          {product && (
            <p className="mt-1 text-[11px] text-muted-foreground">{tileFormatLabel(product.texture)}</p>
          )}
          {products.length === 0 && (
            <p className="mt-1 text-[11px] text-muted-foreground"><NoneYet>No product in this workspace has an image to tile yet.</NoneYet></p>
          )}
          {linkedProductMissing && (
            <p className="mt-1 text-[11px] text-[hsl(var(--accent-text))]">The linked product has no image to tile, so another is shown.</p>
          )}
        </div>
        <div>
          <Label htmlFor={`${uid}-pattern`} className="text-xs">Pattern</Label>
          <Select value={pattern} onValueChange={(v) => setPattern(v as Pattern)}>
            <SelectTrigger id={`${uid}-pattern`} className="h-8 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              {PATTERNS.map((p) => <SelectItem key={p} value={p}>{PATTERN_LABELS[p]}</SelectItem>)}
            </SelectContent>
          </Select>
          {warning && <p className="mt-1 text-[11px] text-[hsl(var(--accent-text))]">{warning}</p>}
        </div>
        <div>
          <Label className="text-xs">Joint {groutWidthMm} mm</Label>
          <input
            type="range" min={0} max={10} step={0.5} value={groutWidthMm}
            onChange={(e) => setGroutWidthMm(Number(e.target.value))}
            className="mt-1 w-full" aria-label="Joint width in millimetres"
          />
          <div className="mt-1 flex flex-wrap items-center gap-1">
            {STANDARD_GROUT_COLORS.slice(0, 8).map((c) => {
              const hex = c.hex.toLowerCase();
              return (
                <button
                  key={c.name} type="button" title={c.name} aria-label={`Joint colour ${c.name}`}
                  onClick={() => setGroutColorHex(hex)}
                  className={`h-5 w-5 rounded-sm border ${groutColorHex === hex ? 'border-foreground' : 'border-border'}`}
                  style={{ backgroundColor: hex }}
                />
              );
            })}
            <input type="color" value={groutColorHex} onChange={(e) => setGroutColorHex(e.target.value)} aria-label="Joint colour" className="h-6 w-8 cursor-pointer border-0 bg-transparent p-0" />
          </div>
        </div>
        <div>
          <span className="font-semibold text-foreground text-xs">Rotation</span>
          <div className="mt-1 flex gap-1">
            {ROTATIONS.map((r) => (
              <Button key={r} size="sm" variant={rotationDeg === r ? 'secondary' : 'outline'} className="h-7 px-2 text-xs" onClick={() => setRotationDeg(r)}>
                <RotateCw className="mr-1 h-3 w-3" />{r}°
              </Button>
            ))}
          </div>
        </div>
        {coverage && (
          <CoveragePanel
            coverage={coverage}
            compact={compact}
            priceLine={order ? (
              <Button size="sm" variant="outline" className="mt-1 h-7 w-full text-xs" onClick={() => setQuoteOpen(true)}>
                <ShoppingCart className="mr-1.5 h-3.5 w-3.5" />Add {order.quantity} {unitSuffix(order.unit)} to a Quote
              </Button>
            ) : (
              <p className="mt-1 text-[11px] text-muted-foreground">
                This product's selling unit is not recorded as m², box or piece, so this cannot become a quote line yet.
              </p>
            )}
          />
        )}
      </div>
    </div>
  );
};
