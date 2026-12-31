import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Brush, ExternalLink, Images, Loader2, Package, Plus, Sparkles, Trash2, X } from 'lucide-react';

import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import { Card } from '@/components/core/ui/card';
import { Input } from '@/components/core/ui/input';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { HubEmptyState, HubPanel, HubProperty, HubPropertyList, HubRecordIdentity, HubRecordPage } from '@/components/core/hub';
import { RegionEditCanvas } from '@/components/features/ai/RegionEditCanvas';
import { NoneYet } from '@/components/core/hub/NoneYet';
import { cn } from '@/lib/utils';

import {
  REGION_EDIT_CREDITS, addVariants, addZone, deleteScene, deleteZone, getScene, needsRender, publicUrl, removeVariant, renderVariant,
  searchProducts, setSceneStatus, type ProductChip, type SceneDetail, type VariantRow, type ZoneRow,
} from '../services/showroomScenesService';
import { finishKey } from '../finishes';
import { getErrorMessage } from '@/utils/errorText';

const STATUS_TONE: Record<string, 'success' | 'warning' | 'error' | 'neutral' | 'info'> = {
  ok: 'success', claimed: 'info', failed: 'error', pending: 'neutral',
};
const STATUS_LABEL: Record<string, string> = { ok: 'Rendered', claimed: 'Rendering', failed: 'Failed', pending: 'Not rendered' };

const errText = (e: unknown) => (getErrorMessage(e));

const ProductPicker: React.FC<{ open: boolean; workspaceId: string; onClose: () => void; onAdd: (finishes: ProductChip[]) => Promise<void> }> = ({ open, workspaceId, onClose, onAdd }) => {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<ProductChip[]>([]);
  const [picked, setPicked] = useState<Map<string, ProductChip>>(new Map());
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (!open) { setQ(''); setHits([]); setPicked(new Map()); } }, [open]);
  useEffect(() => {
    if (!open || !q.trim()) { setHits([]); return; }
    const t = setTimeout(() => { searchProducts(workspaceId, q).then(setHits).catch(() => setHits([])); }, 300);
    return () => clearTimeout(t);
  }, [q, open, workspaceId]);

  const toggle = (chip: ProductChip) => setPicked((p) => { const n = new Map(p); if (!n.delete(chip.key)) n.set(chip.key, chip); return n; });

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-w-xl">
        <DialogHeader><DialogTitle>Add Products</DialogTitle></DialogHeader>
        <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your products by name" />
        <div className="grid max-h-80 grid-cols-3 gap-2 overflow-y-auto">
          {hits.map((p) => (
            <button
              key={p.key}
              type="button"
              aria-pressed={picked.has(p.key)}
              onClick={() => toggle(p)}
              className={cn('overflow-hidden rounded-sm border text-left', picked.has(p.key) ? 'border-primary bg-primary/10' : 'border-hairline')}
            >
              {p.imageUrl
                ? <img src={p.imageUrl} alt="" loading="lazy" className="aspect-square w-full object-cover" />
                : <div className="flex aspect-square items-center justify-center bg-surface-sunken"><Package className="h-5 w-5 text-muted-foreground" /></div>}
              <span className="block truncate px-1.5 py-1 text-[11px]">{p.name}</span>
            </button>
          ))}
          {q.trim() && hits.length === 0 && <p className="col-span-3 py-6 text-center text-sm text-muted-foreground">No products match.</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}><X />Cancel</Button>
          <Button
            disabled={busy || picked.size === 0}
            onClick={async () => { setBusy(true); try { await onAdd([...picked.values()]); onClose(); } finally { setBusy(false); } }}
          >
            {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}Add {picked.size || ''} {picked.size === 1 ? 'Product' : 'Products'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export const ShowroomSceneDetailPage: React.FC = () => {
  const { sceneId } = useParams<{ sceneId: string }>();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [detail, setDetail] = useState<SceneDetail | null | undefined>(undefined);
  const [painting, setPainting] = useState(false);
  const [pickerZone, setPickerZone] = useState<ZoneRow | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number; current: string } | null>(null);
  const [confirmRender, setConfirmRender] = useState(false);

  const load = useCallback(async () => {
    if (!sceneId) return;
    try { setDetail(await getScene(sceneId)); } catch (e) { setDetail(null); toast({ title: 'Could not load the scene', description: errText(e), variant: 'destructive' }); }
  }, [sceneId, toast]);
  useEffect(() => { void load(); }, [load]);

  const toRender = useMemo(() => (detail?.variants ?? []).filter((v) => needsRender(v)), [detail]);

  if (detail === undefined) return <div className="flex min-h-screen items-center justify-center"><Loader2 className="h-5 w-5 animate-spin" /></div>;
  if (detail === null) {
    return (
      <div className="min-h-screen p-6">
        <HubEmptyState icon={Images} title="Scene not found" description="It may have been deleted." action={<Button onClick={() => navigate('/showroom-scenes')}>Back to Scenes</Button>} />
      </div>
    );
  }

  const { scene, zones, variants, products } = detail;
  const baseUrl = publicUrl(scene.storage_bucket, scene.storage_object_path);
  const published = scene.status === 'published';
  const okCount = variants.filter((v) => v.cache_status === 'ok').length;
  const shareUrl = `${window.location.origin}/showroom/${scene.id}`;

  const run = async (fn: () => Promise<unknown>, failTitle: string) => {
    try { await fn(); await load(); } catch (e) { toast({ title: failTitle, description: errText(e), variant: 'destructive' }); }
  };

  const renderAll = async () => {
    setConfirmRender(false);
    const jobs = toRender.map((v) => ({ v, zone: zones.find((z) => z.id === v.zone_id), product: products[finishKey(v.product_id, v.color)] }))
      .filter((j): j is { v: VariantRow; zone: ZoneRow; product: ProductChip } => !!j.zone && !!j.product);
    let done = 0;
    for (const j of jobs) {
      setProgress({ done, total: jobs.length, current: `${j.product.name} · ${j.zone.label}` });
      try { await renderVariant(scene, j.zone, j.v, j.product); }
      catch (e) {
        toast({ title: `${j.product.name} did not render`, description: errText(e), variant: 'destructive' });
        if (/credit/i.test(errText(e))) break;
      }
      done++;
      await load();
    }
    setProgress(null);
    await load();
  };

  return (
    <HubRecordPage
      icon={Images}
      title={scene.name}
      subtitle={scene.category ?? undefined}
      breadcrumbs={[{ label: 'Showroom Scenes', to: '/showroom-scenes' }, { label: scene.name }]}
      actions={(
        <>
          {published && <Button variant="outline" size="sm" asChild><a href={shareUrl} target="_blank" rel="noreferrer"><ExternalLink className="mr-1.5 h-4 w-4" />View Public Page</a></Button>}
          <Button
            size="sm"
            variant={published ? 'outline' : 'default'}
            disabled={!published && okCount === 0}
            onClick={() => run(() => setSceneStatus(scene.id, published ? 'draft' : 'published'), 'Could not change the status')}
          >
            {published ? 'Unpublish' : 'Publish'}
          </Button>
        </>
      )}
      left={(
        <>
          <HubPanel title="Scene">
            <HubRecordIdentity
              name={scene.name}
              subtitle={scene.category ?? 'No category'}
              meta={<Badge variant={published ? 'success' : 'neutral'}>{published ? 'Published' : 'Draft'}</Badge>}
            />
            <HubPropertyList>
              <HubProperty label="Areas">{zones.length}</HubProperty>
              <HubProperty label="Rendered">{`${okCount} of ${variants.length}`}</HubProperty>
              <HubProperty label="Cost per Render">{`${REGION_EDIT_CREDITS} credits`}</HubProperty>
            </HubPropertyList>
            {!published && okCount === 0 && <p className="mt-2 text-xs text-muted-foreground">Render at least one variant to publish.</p>}
          </HubPanel>
          <HubPanel title="Danger zone">
            <Button
              variant="outline"
              size="sm"
              className="w-full"
              onClick={() => { if (window.confirm('Delete this scene and all its renders?')) void run(async () => { await deleteScene(scene.id); navigate('/showroom-scenes'); }, 'Could not delete the scene'); }}
            >
              <Trash2 className="mr-1.5 h-4 w-4" />Delete Scene
            </Button>
          </HubPanel>
        </>
      )}
      overlays={(
        <>
          {painting && (
            <RegionEditCanvas
              imageUrl={baseUrl}
              markOnly={{ placeholder: 'Name this area, e.g. Back wall', applyLabel: 'Save area' }}
              onClose={() => setPainting(false)}
              onApply={async (r) => {
                try { await addZone(scene, r.prompt, r.maskDataUrl); setPainting(false); await load(); }
                catch (e) { toast({ title: 'Could not save the area', description: errText(e), variant: 'destructive' }); }
              }}
            />
          )}
          <ProductPicker
            open={!!pickerZone}
            workspaceId={scene.workspace_id}
            onClose={() => setPickerZone(null)}
            onAdd={async (finishes) => { if (pickerZone) await run(() => addVariants(scene, pickerZone.id, finishes), 'Could not add products'); }}
          />
        </>
      )}
    >
      <Card className="relative overflow-hidden">
        <img src={baseUrl} alt={scene.name} className="block w-full" />
        {zones.map((z) => (
          <span
            key={z.id}
            title={z.label}
            style={{ left: `${z.hotspot_x}%`, top: `${z.hotspot_y}%` }}
            className="absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-primary shadow-overlay"
          />
        ))}
      </Card>

      <Card className="mt-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline px-4 py-3">
          <div>
            <h2 className="font-sans text-sm font-semibold">Areas &amp; finishes</h2>
            <p className="text-xs text-muted-foreground">Paint an area once, then add the products to show in it.</p>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => setPainting(true)}><Brush className="mr-1.5 h-4 w-4" />Mark an Area</Button>
            <Button size="sm" disabled={toRender.length === 0 || !!progress} onClick={() => setConfirmRender(true)}>
              {progress ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Sparkles className="mr-1.5 h-4 w-4" />}
              Render {toRender.length || ''}
            </Button>
          </div>
        </div>

        {confirmRender && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline bg-surface-sunken px-4 py-3 text-sm">
            <span>Render {toRender.length} {toRender.length === 1 ? 'variant' : 'variants'} for <strong>{toRender.length * REGION_EDIT_CREDITS} credits</strong>? Each is edited from the original photo.</span>
            <span className="flex gap-2">
              <Button variant="outline" size="sm" onClick={() => setConfirmRender(false)}><X />Cancel</Button>
              <Button size="sm" onClick={() => void renderAll()}>Render Now</Button>
            </span>
          </div>
        )}
        {progress && (
          <div className="border-b border-hairline px-4 py-2 text-xs text-muted-foreground">
            Rendering {progress.done + 1} of {progress.total}: {progress.current}
          </div>
        )}

        {zones.length === 0 ? (
          <HubEmptyState
            icon={Brush}
            title="No areas yet"
            description="Mark the surface that changes, like a wall or the floor."
            action={<Button onClick={() => setPainting(true)}><Brush className="mr-1.5 h-4 w-4" />Mark an Area</Button>}
          />
        ) : (
          <div className="divide-y divide-hairline">
            {zones.map((z) => {
              const zv = variants.filter((v) => v.zone_id === z.id);
              return (
                <section key={z.id} className="p-4">
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <h3 className="font-sans text-sm font-semibold">{z.label}</h3>
                    <div className="flex gap-2">
                      <Button variant="outline" size="sm" onClick={() => setPickerZone(z)}><Plus className="mr-1.5 h-4 w-4" />Add Products</Button>
                      <Button variant="ghost" size="sm" aria-label={`Delete ${z.label}`} onClick={() => { if (window.confirm(`Delete ${z.label} and its ${zv.length} renders?`)) void run(() => deleteZone(z.id), 'Could not delete the area'); }}><Trash2 className="h-4 w-4" /></Button>
                    </div>
                  </div>
                  {zv.length === 0 ? (
                    <p className="text-sm text-muted-foreground"><NoneYet>No products in this area yet.</NoneYet></p>
                  ) : (
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-5">
                      {zv.map((v) => {
                        const p = products[finishKey(v.product_id, v.color)];
                        return (
                          <div key={v.id} className="overflow-hidden rounded-sm border border-hairline">
                            {v.cache_status === 'ok' && v.render_object_path
                              ? <img src={publicUrl(v.render_bucket ?? 'generation-images', v.render_object_path)} alt="" loading="lazy" className="aspect-[4/3] w-full object-cover" />
                              : <div className="flex aspect-[4/3] items-center justify-center bg-surface-sunken">
                                {p?.imageUrl ? <img src={p.imageUrl} alt="" loading="lazy" className="h-full w-full object-cover opacity-60" /> : <Package className="h-5 w-5 text-muted-foreground" />}
                              </div>}
                            <div className="flex items-center justify-between gap-1 px-2 py-1.5">
                              <span className="truncate text-xs">{p?.name ?? 'Product'}</span>
                              {v.cache_status === 'claimed' && needsRender(v)
                                ? <Badge variant="warning">Not finished</Badge>
                                : <Badge variant={STATUS_TONE[v.cache_status] ?? 'neutral'}>{STATUS_LABEL[v.cache_status] ?? v.cache_status}</Badge>}
                            </div>
                            {v.error && <p className="truncate px-2 pb-1.5 text-[11px] text-destructive" title={v.error}>{v.error}</p>}
                            <button type="button" className="w-full border-t border-hairline py-1 text-[11px] text-muted-foreground hover:bg-surface-sunken" onClick={() => void run(() => removeVariant(v.id), 'Could not remove it')}>Remove</button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        )}
      </Card>
    </HubRecordPage>
  );
};

export default ShowroomSceneDetailPage;
