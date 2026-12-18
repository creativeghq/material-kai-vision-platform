import React, { useEffect, useMemo, useState } from 'react';
import { DoorOpen, Trash2, Trees } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { FormField, FormGrid, FormSection } from '@/components/core/ui/form-layout';
import { ProductPicker } from '@/components/features/scenestudio/ScenePanels';
import {
  BOUNDARY_DEFAULTS, GARDEN_OBJECT_KINDS, GARDEN_OBJECT_LABELS, OUTDOOR_KINDS, OUTDOOR_KIND_LABELS, ROOF_SHAPES, ROOF_SHAPE_LABELS, WALL_KIND_LABELS,
  type OutdoorKind, type RoofShape, type WallKind,
} from '@/lib/scene/sceneReadSchema';
import { facadeAreaM2, HOUSE_SIDES, HOUSE_SIDE_LABELS, boundaryAlong, isBuildingWall, outdoorAreas, plotAround, roofPlan, zoneBeside, type HouseSide } from '@/lib/scene/envelope';
import type { PlanOpening, PlanRoom, PlanWall } from '@/lib/scene/sceneGeometry';
import type { PlanLevel } from '@/lib/scene/levels';
import { sceneModels, type SceneModel } from '@/services/sceneMaterialsService';
import { sceneStudioService, type RoofPatch, type SceneFacade, type SceneProduct, type SceneRoof } from '@/services/sceneStudioService';

type Boundary = Exclude<WallKind, 'wall'>;
const BOUNDARY_KINDS = Object.keys(BOUNDARY_DEFAULTS) as Boundary[];

export const OutsideStrip: React.FC<{ exterior: boolean; openRoof: boolean; hasRoof: boolean; disabled?: boolean; onExterior(v: boolean): void; onOpenRoof(v: boolean): void; onEdit(): void }> = ({
  exterior, openRoof, hasRoof, disabled, onExterior, onOpenRoof, onEdit,
}) => (
  <>
    <span className="shrink-0 px-2 text-[11px] font-semibold text-muted-foreground">Outside</span>
    <Button size="sm" variant={exterior ? 'secondary' : 'ghost'} className="h-7 shrink-0 px-2.5 text-xs" disabled={disabled} title="The house from outside: whole walls and the roof on" onClick={() => onExterior(!exterior)}>Exterior</Button>
    {exterior && hasRoof && <Button size="sm" variant={openRoof ? 'secondary' : 'ghost'} className="h-7 shrink-0 px-2.5 text-xs" onClick={() => onOpenRoof(!openRoof)}>Open roof</Button>}
    <Button size="sm" variant="ghost" className="h-7 shrink-0 gap-1 px-2.5 text-xs" disabled={disabled} onClick={onEdit}><Trees className="h-3.5 w-3.5" />Roof &amp; garden</Button>
  </>
);

const mToMm = (v: string): number | null => {
  const n = Number(v.replace(',', '.'));
  return Number.isFinite(n) && v.trim() ? Math.round(n * 1000) : null;
};

const ColourInput: React.FC<{ id: string; value: string | null; fallback: string; onChange(hex: string): void }> = ({ id, value, fallback, onChange }) => (
  <input id={id} type="color" className="h-9 w-full cursor-pointer rounded-sm border border-hairline bg-card" defaultValue={value ?? fallback} onBlur={(e) => { if (e.target.value !== value) onChange(e.target.value); }} />
);

const FinishRow: React.FC<{
  idPrefix: string; workspaceId: string; product: SceneProduct | undefined; colour: string | null; fallback: string; pickerTitle: string;
  onColour(hex: string): void; onProduct(p: SceneProduct): void; onClear(): void;
}> = ({ idPrefix, workspaceId, product, colour, fallback, pickerTitle, onColour, onProduct, onClear }) => {
  const [picking, setPicking] = useState(false);
  return (
    <div className="space-y-2">
      <FormGrid cols={3}>
        <FormField label="Colour" htmlFor={`${idPrefix}-colour`}>
          <ColourInput id={`${idPrefix}-colour`} value={colour} fallback={fallback} onChange={onColour} />
        </FormField>
        <FormField label="Product" htmlFor={`${idPrefix}-product`}>
          <Button id={`${idPrefix}-product`} variant="outline" className="w-full justify-start truncate" onClick={() => setPicking((v) => !v)}>{product?.name ?? 'From your catalogue'}</Button>
        </FormField>
        <FormField label="Reset" htmlFor={`${idPrefix}-clear`}>
          <Button id={`${idPrefix}-clear`} variant="ghost" className="w-full" disabled={!product && !colour} onClick={onClear}>Clear finish</Button>
        </FormField>
      </FormGrid>
      {picking && <ProductPicker workspaceId={workspaceId} title={pickerTitle} onCancel={() => setPicking(false)} onPick={(p) => { setPicking(false); onProduct(p); }} />}
    </div>
  );
};

export const OutsideDialog: React.FC<{
  open: boolean; sceneId: string; workspaceId: string; levels: PlanLevel[]; rooms: PlanRoom[]; walls: PlanWall[]; openings: PlanOpening[];
  roofs: SceneRoof[]; facades: SceneFacade[]; products: Record<string, SceneProduct>; siteOutline: Array<[number, number]> | null;
  onClose(): void; onChanged(work: () => Promise<void>, product?: SceneProduct): Promise<void>; onAddGarden(kind: string, label: string): void;
}> = ({ open, sceneId, workspaceId, levels, rooms, walls, openings, roofs, facades, products, siteOutline, onClose, onChanged, onAddGarden }) => {
  const [zone, setZone] = useState<{ kind: OutdoorKind; side: HouseSide; depth: string }>({ kind: 'terrace', side: 'front', depth: '3' });
  const [margin, setMargin] = useState('5');
  const [fence, setFence] = useState<Boundary>('fence');
  const [library, setLibrary] = useState<SceneModel[]>([]);
  useEffect(() => {
    if (!open) return;
    let live = true;
    sceneModels().then((m) => { if (live) setLibrary(m); }).catch(() => undefined);
    return () => { live = false; };
  }, [open]);

  const indoor = rooms.filter((r) => !r.outdoor_kind);
  const zones = rooms.filter((r) => r.outdoor_kind);
  const boundaries = walls.filter((w) => !isBuildingWall(w));
  const fenced = !!siteOutline && !!boundaryAlong(siteOutline, walls);
  const roofable = levels.filter((l) => roofPlan({ level_index: l.level_index, shape: 'flat', pitch_deg: 0, overhang_mm: 0, ridge_axis: null, parapet_mm: 0, outline: null }, levels, rooms));
  const facadeAll = facades.find((f) => f.wall_id === null) ?? null;
  const facadeM2 = useMemo(() => facadeAreaM2(walls, openings, rooms, levels), [walls, openings, rooms, levels]);
  const areas = useMemo(() => outdoorAreas(rooms), [rooms]);
  const roofOf = (i: number) => roofs.find((r) => r.level_index === i) ?? null;
  const saveRoof = (i: number, patch: RoofPatch, product?: SceneProduct) => onChanged(() => sceneStudioService.saveRoof(sceneId, i, patch), product);


  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Roof &amp; Garden</DialogTitle>
          <DialogDescription>The outside of the house: its roof, the finish on its outside walls, the plot it stands on and what grows there. Everything is measured from the plan.</DialogDescription>
        </DialogHeader>
        <div className="custom-scrollbar max-h-[64vh] space-y-5 overflow-y-auto pr-1">
          <FormSection title="Roof" description={roofable.length ? 'A roof covers the parts of a storey with nothing built above them.' : 'Draw a room first; the roof is laid over the rooms.'}>
            {[...roofable].reverse().map((l) => {
              const r = roofOf(l.level_index);
              const plan = r ? roofPlan(r, levels, rooms) : null;
              const id = `roof-${l.level_index}`;
              return (
                <div key={l.level_index} className="space-y-2 rounded-sm border border-hairline p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold">Over {l.name}</span>
                    {plan && <span className="text-xs tabular-nums text-muted-foreground">{plan.planAreaM2.toFixed(1)} m² on plan · {plan.slopeAreaM2.toFixed(1)} m² of roofing · ridge {(plan.riseMm / 1000).toFixed(2)} m</span>}
                  </div>
                  <FormGrid cols={3}>
                    <FormField label="Shape" htmlFor={`${id}-shape`}>
                      <Select value={r?.shape ?? 'none'} onValueChange={(v) => void (v === 'none' ? onChanged(() => sceneStudioService.deleteRoof(sceneId, l.level_index)) : saveRoof(l.level_index, { shape: v as RoofShape, pitch_deg: (v !== 'flat' && r?.pitch_deg) || (v === 'flat' ? 0 : v === 'shed' ? 15 : 30) }))}>
                        <SelectTrigger id={`${id}-shape`}><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">No Roof</SelectItem>
                          {ROOF_SHAPES.map((s) => <SelectItem key={s} value={s}>{ROOF_SHAPE_LABELS[s]}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </FormField>
                    {r && r.shape !== 'flat' && (
                      <>
                        <FormField label="Pitch (°)" htmlFor={`${id}-pitch`}>
                          <Input id={`${id}-pitch`} inputMode="decimal" defaultValue={String(r.pitch_deg)} onBlur={(e) => { const v = Number(e.target.value); if (Number.isFinite(v) && v !== r.pitch_deg) void saveRoof(l.level_index, { pitch_deg: v }); }} />
                        </FormField>
                        <FormField label="Overhang (m)" htmlFor={`${id}-over`}>
                          <Input id={`${id}-over`} inputMode="decimal" defaultValue={(r.overhang_mm / 1000).toFixed(2)} onBlur={(e) => { const v = mToMm(e.target.value); if (v != null && v !== r.overhang_mm) void saveRoof(l.level_index, { overhang_mm: v }); }} />
                        </FormField>
                        <FormField label="Ridge" htmlFor={`${id}-ridge`}>
                          <Select value={r.ridge_axis ?? 'auto'} onValueChange={(v) => void saveRoof(l.level_index, { ridge_axis: v === 'auto' ? null : (v as 'x' | 'y') })}>
                            <SelectTrigger id={`${id}-ridge`}><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="auto">Along The Longer Side</SelectItem>
                              <SelectItem value="x">Left To Right</SelectItem>
                              <SelectItem value="y">Front To Back</SelectItem>
                            </SelectContent>
                          </Select>
                        </FormField>
                      </>
                    )}
                    {r?.shape === 'flat' && (
                      <FormField label="Parapet (m)" htmlFor={`${id}-parapet`}>
                        <Input id={`${id}-parapet`} inputMode="decimal" defaultValue={(r.parapet_mm / 1000).toFixed(2)} onBlur={(e) => { const v = mToMm(e.target.value); if (v != null && v !== r.parapet_mm) void saveRoof(l.level_index, { parapet_mm: v }); }} />
                      </FormField>
                    )}
                  </FormGrid>
                  {r && (
                    <FinishRow
                      idPrefix={`${id}-fin`} workspaceId={workspaceId} product={r.product_id ? products[r.product_id] : undefined} colour={r.colour_hex} fallback="#9a5a3c" pickerTitle="Roofing From Your Catalogue"
                      onColour={(hex) => void saveRoof(l.level_index, { colour_hex: hex })}
                      onProduct={(p) => void saveRoof(l.level_index, { product_id: p.id }, p)}
                      onClear={() => void saveRoof(l.level_index, { product_id: null, colour_hex: null })}
                    />
                  )}
                </div>
              );
            })}
          </FormSection>

          <FormSection title="Outside Walls" description={`${facadeM2.toFixed(1)} m² of outside wall, net of doors and windows.`}>
            <FinishRow
              idPrefix="facade" workspaceId={workspaceId} product={facadeAll?.product_id ? products[facadeAll.product_id] : undefined} colour={facadeAll?.colour_hex ?? null} fallback="#efe9df" pickerTitle="Cladding Or Render From Your Catalogue"
              onColour={(hex) => void onChanged(() => sceneStudioService.saveFacade(sceneId, null, { product_id: facadeAll?.product_id ?? null, colour_hex: hex }))}
              onProduct={(p) => void onChanged(() => sceneStudioService.saveFacade(sceneId, null, { product_id: p.id, colour_hex: null }), p)}
              onClear={() => void onChanged(() => sceneStudioService.clearFacade(sceneId, null))}
            />
          </FormSection>

          <FormSection title="Plot" description={siteOutline ? 'The plot is drawn; redraw it to change the margin.' : 'The land around the house, drawn as a margin around it.'}>
            <FormGrid cols={3}>
              <FormField label="Margin Around The House (m)" htmlFor="site-margin">
                <Input id="site-margin" inputMode="decimal" value={margin} onChange={(e) => setMargin(e.target.value)} />
              </FormField>
              <FormField label="Plot" htmlFor="site-draw">
                <Button id="site-draw" variant="outline" className="w-full" disabled={!indoor.length} onClick={() => void onChanged(() => sceneStudioService.setSiteOutline(sceneId, plotAround(rooms, walls, mToMm(margin) ?? 5000)))}>{siteOutline ? 'Redraw plot' : 'Draw plot'}</Button>
              </FormField>
              {siteOutline && (
                <FormField label="Remove" htmlFor="site-clear">
                  <Button id="site-clear" variant="ghost" className="w-full" onClick={() => void onChanged(() => sceneStudioService.setSiteOutline(sceneId, null))}>Remove plot</Button>
                </FormField>
              )}
            </FormGrid>
          </FormSection>

          <FormSection title="Garden Zones" description={areas.length ? areas.map((a) => `${OUTDOOR_KIND_LABELS[a.kind as OutdoorKind] ?? a.kind} ${a.areaM2.toFixed(1)} m²`).join(' · ') : 'Lawn, paving, a deck or a pool beside the house.'}>
            <FormGrid cols={3}>
              <FormField label="Kind" htmlFor="zone-kind">
                <Select value={zone.kind} onValueChange={(v) => setZone((z) => ({ ...z, kind: v as OutdoorKind }))}>
                  <SelectTrigger id="zone-kind"><SelectValue /></SelectTrigger>
                  <SelectContent>{OUTDOOR_KINDS.map((k) => <SelectItem key={k} value={k}>{OUTDOOR_KIND_LABELS[k]}</SelectItem>)}</SelectContent>
                </Select>
              </FormField>
              <FormField label="Side Of The House" htmlFor="zone-side">
                <Select value={zone.side} onValueChange={(v) => setZone((z) => ({ ...z, side: v as HouseSide }))}>
                  <SelectTrigger id="zone-side"><SelectValue /></SelectTrigger>
                  <SelectContent>{HOUSE_SIDES.map((s) => <SelectItem key={s} value={s}>{HOUSE_SIDE_LABELS[s]}</SelectItem>)}</SelectContent>
                </Select>
              </FormField>
              <FormField label="Depth (m)" htmlFor="zone-depth">
                <Input id="zone-depth" inputMode="decimal" value={zone.depth} onChange={(e) => setZone((z) => ({ ...z, depth: e.target.value }))} />
              </FormField>
            </FormGrid>
            <Button variant="outline" size="sm" disabled={!indoor.length || !(mToMm(zone.depth) ?? 0)} onClick={() => {
              const taken = zones.filter((z) => z.name.startsWith(OUTDOOR_KIND_LABELS[zone.kind])).length;
              void onChanged(async () => { await sceneStudioService.addZone(sceneId, { kind: zone.kind, name: `${OUTDOOR_KIND_LABELS[zone.kind]}${taken ? ` ${taken + 1}` : ''}`, level_index: 0, outline: zoneBeside(rooms, walls, zone.side, mToMm(zone.depth) ?? 3000) ?? [] }); });
            }}>Add zone</Button>
            {zones.map((z) => (
              <div key={z.id} className="flex items-center gap-2 rounded-sm border border-hairline px-2 py-1.5 text-sm">
                <span className="min-w-0 flex-1 truncate">{z.name}</span>
                <Select value={z.outdoor_kind ?? 'lawn'} onValueChange={(v) => void onChanged(() => sceneStudioService.setRoomOutdoor(z.id, v as OutdoorKind))}>
                  <SelectTrigger aria-label={`Kind of ${z.name}`} className="h-8 w-36"><SelectValue /></SelectTrigger>
                  <SelectContent>{OUTDOOR_KINDS.map((k) => <SelectItem key={k} value={k}>{OUTDOOR_KIND_LABELS[k]}</SelectItem>)}</SelectContent>
                </Select>
                <Button size="sm" variant="ghost" className="h-8 w-8 p-0" aria-label={`Remove ${z.name}`} onClick={() => void onChanged(() => sceneStudioService.deleteZone(z.id))}><Trash2 className="h-3.5 w-3.5" /></Button>
              </div>
            ))}
            {indoor.some((r) => /terrace|balcony|veranda|patio|βεράντα|μπαλκόνι|αυλή/i.test(r.name)) && (
              <p className="text-xs text-muted-foreground">Spaces named like a terrace or balcony are still counted as inside: {indoor.filter((r) => /terrace|balcony|veranda|patio|βεράντα|μπαλκόνι|αυλή/i.test(r.name)).map((r) => (
                <Button key={r.id} variant="link" className="h-auto p-0 px-1 text-xs" onClick={() => void onChanged(() => sceneStudioService.setRoomOutdoor(r.id, 'terrace'))}>make {r.name} outside</Button>
              ))}</p>
            )}
          </FormSection>

          <FormSection title="Fences And Hedges" description={siteOutline ? 'Run one around the plot, then add a gate where you come in.' : 'Draw the plot first to run a fence around it.'}>
            <FormGrid cols={3}>
              <FormField label="Kind" htmlFor="fence-kind">
                <Select value={fence} onValueChange={(v) => setFence(v as Boundary)}>
                  <SelectTrigger id="fence-kind"><SelectValue /></SelectTrigger>
                  <SelectContent>{BOUNDARY_KINDS.map((k) => <SelectItem key={k} value={k}>{WALL_KIND_LABELS[k]} · {(BOUNDARY_DEFAULTS[k].height_mm / 1000).toFixed(1)} m</SelectItem>)}</SelectContent>
                </Select>
              </FormField>
              <FormField label="Around The Plot" htmlFor="fence-run">
                <Button id="fence-run" variant="outline" className="w-full" disabled={!siteOutline || fenced} title={fenced ? 'One already runs around this plot; change or remove it below' : undefined} onClick={() => void onChanged(() => sceneStudioService.addBoundary(sceneId, fence, siteOutline!, 0, true))}>Run {WALL_KIND_LABELS[fence].toLowerCase()}</Button>
              </FormField>
            </FormGrid>
            {boundaries.map((w) => {
              const len = Math.hypot(w.x2_mm - w.x1_mm, w.y2_mm - w.y1_mm) / 1000;
              const gated = openings.some((o) => o.wall_id === w.id && o.kind === 'gate');
              return (
                <div key={w.id} className="flex items-center gap-2 rounded-sm border border-hairline px-2 py-1.5 text-sm">
                  <span className="min-w-0 flex-1 truncate">{len.toFixed(1)} m{gated ? ' · gate' : ''}</span>
                  <Select value={w.wall_kind ?? 'fence'} onValueChange={(v) => void onChanged(() => sceneStudioService.setWallKind(w.id, v as WallKind))}>
                    <SelectTrigger aria-label="Kind of this run" className="h-8 w-32"><SelectValue /></SelectTrigger>
                    <SelectContent>{BOUNDARY_KINDS.map((k) => <SelectItem key={k} value={k}>{WALL_KIND_LABELS[k]}</SelectItem>)}</SelectContent>
                  </Select>
                  {!gated && w.wall_kind !== 'hedge' && <Button size="sm" variant="ghost" className="h-8 gap-1 px-2 text-xs" onClick={() => void onChanged(() => sceneStudioService.addGate(sceneId, w))}><DoorOpen className="h-3.5 w-3.5" />Gate</Button>}
                  <Button size="sm" variant="ghost" className="h-8 w-8 p-0" aria-label="Remove this run" onClick={() => void onChanged(() => sceneStudioService.deleteBoundary(w.id))}><Trash2 className="h-3.5 w-3.5" /></Button>
                </div>
              );
            })}
          </FormSection>

          <FormSection title="Plants And Garden Furniture" description="Placed in the garden at real size; move them with the Move tool.">
            {library.length > 0 && (
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                {library.map((m) => (
                  <button key={m.key} type="button" className="overflow-hidden rounded-sm border border-hairline text-left hover:border-primary" onClick={() => onAddGarden(m.kind, m.label)}>
                    {m.previewUrl ? <img src={m.previewUrl} alt={m.label} className="aspect-square w-full bg-white object-contain" loading="lazy" /> : <div className="aspect-square w-full bg-surface-sunken" />}
                    <span className="block truncate px-1.5 py-1 text-[11px]">{m.label}</span>
                  </button>
                ))}
              </div>
            )}
            <div className="flex flex-wrap gap-1.5">
              {GARDEN_OBJECT_KINDS.filter((k) => !library.some((m) => m.kind === k) || k === 'shrub' || k === 'planter').map((k) => (
                <Button key={k} size="sm" variant="outline" className="h-8 text-xs" onClick={() => onAddGarden(k, GARDEN_OBJECT_LABELS[k])}>{GARDEN_OBJECT_LABELS[k]}</Button>
              ))}
            </div>
          </FormSection>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
