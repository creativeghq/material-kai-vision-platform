/** The editable 3D room, hosted in the interior designer's canvas (#564). Renders go back into the conversation. */
import React, { Suspense, lazy, useMemo, useState } from 'react';
import { Box, Box as BoxIcon, Eye, FileText, Layers, Loader2, Maximize2, Paintbrush, RefreshCw } from 'lucide-react';

import { RegionEditCanvas } from '@/components/features/ai/RegionEditCanvas';
import { AgentPicks } from '@/components/features/scenestudio/AgentPicks';
import { KitchenDrawingsDialog } from '@/components/features/scenestudio/KitchenDrawingsDialog';
import { ModelCredits } from '@/components/features/scenestudio/ModelCredits';
import { checkable } from '@/components/features/scenestudio/renderCheck';
import { RenderFidelityNotice } from '@/components/features/scenestudio/RenderFidelityNotice';
import { MaterialsPanel, renderMaterialRows } from '@/components/features/scenestudio/RenderMaterials';
import type { SceneCanvasHandle } from '@/components/features/scenestudio/SceneCanvas';
import { StoreysDialog } from '@/components/features/scenestudio/SceneLevels';
import { OutsideDialog } from '@/components/features/scenestudio/SceneOutside';
import { COLOUR_SWATCHES, PinnedProductsContext, StylePanel } from '@/components/features/scenestudio/ScenePanels';
import { PanoramaPreview, useViewPanoramas } from '@/components/features/scenestudio/ViewPanoramas';
import type { DrawingsSetKind, FrontsState, SceneEditorProps } from '@/components/features/scenestudio/editor/editorTypes';
import { PaintPanel } from '@/components/features/scenestudio/editor/PaintPanel';
import { MakeWithAi, type NewPiece } from '@/components/features/scenestudio/MakeWithAi';
import { RoomPanel } from '@/components/features/scenestudio/editor/RoomPanel';
import { SelectedObjectPanel } from '@/components/features/scenestudio/editor/SelectedObjectPanel';
import { StageOverlay } from '@/components/features/scenestudio/editor/StageOverlay';
import { StageStrips } from '@/components/features/scenestudio/editor/StageStrips';
import { ViewDialogs } from '@/components/features/scenestudio/editor/ViewDialogs';
import { areaLabel, count } from '@/components/features/scenestudio/editor/sceneWords';
import { useLightAndPhotos } from '@/components/features/scenestudio/editor/useLightAndPhotos';
import { useObjectModels } from '@/components/features/scenestudio/editor/useObjectModels';
import { usePaint } from '@/components/features/scenestudio/editor/usePaint';
import { useRenders } from '@/components/features/scenestudio/editor/useRenders';
import { useSceneAdding } from '@/components/features/scenestudio/editor/useSceneAdding';
import { useSceneDocument } from '@/components/features/scenestudio/editor/useSceneDocument';
import { useSceneIntent } from '@/components/features/scenestudio/editor/useSceneIntent';
import { useStage } from '@/components/features/scenestudio/editor/useStage';
import { useViews } from '@/components/features/scenestudio/editor/useViews';
import { useWalkthroughVideo } from '@/components/features/scenestudio/editor/useWalkthroughVideo';
import { HubEmptyState } from '@/components/core/hub/HubEmptyState';
import { HubMoreMenu } from '@/components/core/hub/HubMoreMenu';
import { HubSegmented } from '@/components/core/hub/HubSegmented';
import { Button } from '@/components/core/ui/button';
import { Card } from '@/components/core/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { DropdownMenuItem } from '@/components/core/ui/dropdown-menu';
import { DEFAULT_TILE_FLOOR } from '@/lib/installation/tileFloorTemplate';
import { floorSetOutGroups, type FloorSetOutGroup } from '@/lib/scene/floorSetOut';
import { objectKindLabel } from '@/lib/scene/sceneLabels';
import { levelSummaries } from '@/lib/scene/levels';
import { panoramaHomeSignature, type SightPlan } from '@/lib/scene/panorama';
import { sceneStudioService } from '@/services/sceneStudioService';

export type { SceneEditorProps, SceneIntent, SceneRenderedEvent } from '@/components/features/scenestudio/editor/editorTypes';

const SceneCanvas = lazy(() => import('@/components/features/scenestudio/SceneCanvas').then((m) => ({ default: m.SceneCanvas })));
const WalkthroughRecorder = lazy(() => import('@/components/features/scenestudio/WalkthroughRecorder'));
const TileDrawingsDialog = lazy(() => import('@/components/features/scenestudio/TileDrawingsDialog'));
const PlanView2D = lazy(() => import('@/components/features/scenestudio/PlanView2D'));

const FRONTS_OPEN: Record<FrontsState, number> = { closed: 0, half: 0.5, open: 1 };

export default function SceneEditor({ sceneId: id, pinned = [], onRendered, onDrawingSetSaved, onWalkthroughVideo, onBeforeAfter, intent }: SceneEditorProps) {
  const doc = useSceneDocument(id, intent?.nonce);
  const { data, loadError, objects, surfaces, finishes, products, renders, views, setViews, selectedId, setSelectedId, reading, stalledRead, load, fail, toast, onMoveObject, removeObject, patchScene } = doc;
  const stage = useStage(doc);
  const {
    canvasRef, webgl, tool, setTool, wireframe, fronts, sunHour, night, showRender, setShowRender, photo, setPhoto, setPhotoSamples, focusRoomId, eyeLevel, labels, autoRotate, clean,
    touring, setTouring, walkRoomId, setWalkRoomId, walking, levelView, setLevelView, exterior, planView, setPlanView, openRoof, in3d, go, goToRoom, clearStage,
  } = stage;
  const paint = usePaint(id, doc);
  const add = useSceneAdding(id, doc, stage);
  const models = useObjectModels(id, doc);
  const { credits3d, batchReady, batchPaid, batchCost, batchOpen, setBatchOpen, runBatch } = models;
  const pictures = useRenders(id, doc, stage, paint.paintProduct, { onRendered, onBeforeAfter });
  const {
    activeRender, activeRenderId, show, styles, styleChoice, pickStyle, colourPlan, setColourPlan, viewed, references, rendering, checkingIds, fixingKey, runCheck, fixRegion,
    render, renderElevations, elevationProgress, areaEditing, setAreaEditing, applyArea,
  } = pictures;
  const light = useLightAndPhotos(id, doc, stage, onRendered);
  const { planFrameNow, homeSigNow, lightmap, lightCurrent, baking, photographing } = light;
  const tour = useViews(doc, stage);
  const { recording, setRecording, walkthroughPayload, saveWalkthrough } = useWalkthroughVideo(doc, models.modelUrls, lightmap, onWalkthroughVideo);

  const [drawings, setDrawings] = useState<{ open: boolean; set: DrawingsSetKind; autoSave: boolean }>({ open: false, set: 'drawings', autoSave: false });
  const openDrawings = (set: DrawingsSetKind, autoSave: boolean) => setDrawings({ open: true, set, autoSave });
  useSceneIntent(intent, doc, { stage, renders: pictures, light, openDrawings, setRecording });

  const [setOutGroup, setSetOutGroup] = useState<FloorSetOutGroup | null>(null);
  const floorSetOuts = useMemo(() => (data ? floorSetOutGroups(data.rooms, surfaces, products) : []), [data, surfaces, products]);
  const panoramaSight = useMemo<SightPlan | null>(() => (data && planFrameNow ? { walls: data.walls, openings: data.openings, levels: data.levels, frame: planFrameNow } : null), [data, planFrameNow]);
  const panoramas = useViewPanoramas({
    canvas: canvasRef, scene: data?.scene ?? null, views, setViews, homeSig: data ? panoramaHomeSignature(homeSigNow, data.walls, data.openings) : '', notify: toast,
    prepare: async () => { clearStage(); await in3d(); },
  });
  const [makeOpen, setMakeOpen] = useState(false);
  const openMake = (fresh = false) => {
    setShowRender(false);
    if (fresh || !selectedId || !document.getElementById('make-with-ai')) { setSelectedId(null); setTool('view'); setMakeOpen(true); }
    window.setTimeout(() => {
      const card = document.getElementById('make-with-ai');
      card?.scrollIntoView({ block: 'start' });
      card?.querySelector('textarea')?.focus({ preventScroll: true });
    }, 50);
  };
  const [rereadOpen, setRereadOpen] = useState(false);
  const readAgain = async () => {
    try { await sceneStudioService.read(id); void load(); } catch (e) { fail('The image could not be read again', e); }
  };
  const storeys = useMemo(() => (data ? levelSummaries(data.levels, data.rooms) : []), [data]);
  const sceneLabels = useMemo(() => [
    ...(data?.rooms ?? []).map((r) => ({ key: `room-${r.id}`, roomId: r.id, title: r.name, detail: areaLabel(r.outline) })),
    ...objects.filter((o) => o.callout && !o.removed_at).map((o) => ({ key: `object-${o.id}`, objectId: o.id, title: o.label, detail: o.callout_note ?? undefined })),
  ], [data, objects]);

  if (loadError) {
    return <Card><HubEmptyState icon={Box} title="This 3D room could not be opened" description={loadError} /></Card>;
  }
  if (!data) {
    return <p className="flex items-center gap-2 p-4 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading the 3D room</p>;
  }

  const { scene } = data;
  const noRoom = data.rooms.length === 0 && data.walls.length === 0;
  const selected = objects.find((o) => o.id === selectedId && !o.removed_at) ?? null;

  const making = objects.filter((o) => !o.removed_at && models.inProgress(o));
  const describedRooms = data.rooms.filter((r) => !r.floor_void);
  const makeNew = async ({ description, kind, roomId, ...size }: NewPiece) => {
    const created = await add.addObject({ label: kind === 'other' ? description.slice(0, 40) : objectKindLabel(kind), kind, roomId, size });
    if (!created) return false;
    setMakeOpen(false);
    return models.makeDescribed(created, description);
  };

  const sidePanel = selected ? (
    <SelectedObjectPanel selected={selected} data={data} doc={doc} models={models} renders={pictures} paint={paint} onMakeNew={() => openMake(true)} />
  ) : tool === 'paint' ? (
    <PaintPanel data={data} doc={doc} paint={paint} models={models} focusRoomId={focusRoomId} floorSetOuts={floorSetOuts} onSetOut={setSetOutGroup} />
  ) : (
    <RoomPanel
      data={data} doc={doc} stage={stage} add={add} models={models} light={light} noRoom={noRoom}
      onReadAgain={() => setRereadOpen(true)} onDrawings={() => openDrawings(drawings.set, false)} onMake={() => openMake()}
    />
  );

  const viewingRender = showRender && activeRender ? activeRender : null;
  const editing = !viewingRender && (!!selected || tool === 'paint');
  const materialRows = renderMaterialRows(objects, finishes, surfaces, products, data.rooms);
  const pickSurface = () => { setShowRender(false); setSelectedId(null); setTool('paint'); };
  const materialsPanel = viewingRender ? (
    <MaterialsPanel
      title={viewingRender.style_label ?? 'Render'}
      subtitle="What this render is made of"
      plan={viewingRender.colour_plan ?? []}
      rows={materialRows}
      onPickObject={(id) => { setShowRender(false); setSelectedId(id); }}
      onPickSurface={pickSurface}
      notice={(
        <RenderFidelityNotice
          verdict={viewingRender.fidelity}
          checkable={checkable(viewingRender)}
          checking={checkingIds.has(viewingRender.id)}
          fixingKey={fixingKey}
          onCheck={() => void runCheck(viewingRender)}
          onFix={(region, name) => void fixRegion(viewingRender, region, name)}
        />
      )}
      actions={(
        <>
          <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setShowRender(false)}><Layers className="h-3.5 w-3.5" />Back to 3D</Button>
          <Button size="sm" variant="ghost" className="gap-1.5" onClick={() => go((c) => c.setPose(viewingRender.camera as unknown as Parameters<SceneCanvasHandle['setPose']>[0]))}><Eye className="h-3.5 w-3.5" />Edit from This View</Button>
          <HubMoreMenu>
            <DropdownMenuItem onSelect={() => setAreaEditing(true)}><Paintbrush />Change an Area</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => openDrawings(drawings.set, false)}><FileText />Drawings</DropdownMenuItem>
            <DropdownMenuItem asChild><a href={viewingRender.image_url} target="_blank" rel="noreferrer"><Maximize2 />Full Size</a></DropdownMenuItem>
          </HubMoreMenu>
        </>
      )}
    />
  ) : (
    <MaterialsPanel title="Materials" subtitle="What this room is made of. Click one to change it." rows={materialRows} onPickObject={setSelectedId} onPickSurface={pickSurface} />
  );

  return (
    <PinnedProductsContext.Provider value={pinned}>
      {setOutGroup && (
        <Suspense fallback={null}>
          <TileDrawingsDialog
            open
            onOpenChange={(o) => { if (!o) setSetOutGroup(null); }}
            project={`${scene.name} · ${setOutGroup.tileLabel}`}
            input={{
              rooms: setOutGroup.rooms, tileLengthMm: setOutGroup.tileLengthMm, tileWidthMm: setOutGroup.tileWidthMm,
              pattern: DEFAULT_TILE_FLOOR.pattern, jointMm: DEFAULT_TILE_FLOOR.jointMm, tileLabel: setOutGroup.tileLabel,
            }}
          />
        </Suspense>
      )}
      <KitchenDrawingsDialog
        open={drawings.open}
        onOpenChange={(open) => setDrawings((d) => ({ ...d, open, autoSave: open && d.autoSave }))}
        data={data}
        objects={objects}
        autoSave={drawings.autoSave}
        set={drawings.set}
        onSetChange={(set) => setDrawings((d) => ({ ...d, set }))}
        elevationRenders={renders.filter((r) => r.kind === 'elevation')}
        onRenderElevations={() => void renderElevations(styleChoice)}
        elevationProgress={elevationProgress}
        onSaved={(saved) => {
          setDrawings((d) => ({ ...d, autoSave: false }));
          onDrawingSetSaved?.(saved);
          const notes = data.scene.extract_notes;
          if (saved.set !== 'drawings' || !notes?.drawings_due) return;
          patchScene({ extract_notes: { ...notes, drawings_due: false } });
          void sceneStudioService.drawingsMade(scene.id, notes).catch((e) => fail('The room could not be marked as drawn', e));
        }}
      />
      <ViewDialogs views={views} tour={tour} stage={stage} panoramas={panoramas} unavailable={!webgl || baking !== null || !!photographing} />
      <PanoramaPreview views={views} panoramas={panoramas} sight={panoramaSight} title={scene.name} />
      <OutsideDialog
        open={add.outsideOpen}
        sceneId={scene.id}
        workspaceId={scene.workspace_id}
        levels={data.levels}
        rooms={data.rooms}
        walls={data.walls}
        openings={data.openings}
        roofs={data.roofs}
        facades={data.facades}
        products={products}
        siteOutline={data.scene.site_outline}
        onClose={() => add.setOutsideOpen(false)}
        onChanged={add.outsideChange}
        onAddGarden={(kind, label) => void add.addGarden(kind, label)}
      />
      <StoreysDialog
        open={add.storeysOpen}
        levels={data.levels}
        rooms={data.rooms}
        onClose={() => add.setStoreysOpen(false)}
        onSaveLevel={(l) => add.storeyChange(() => sceneStudioService.saveLevel(scene.id, l))}
        onDeleteLevel={(i) => add.storeyChange(async () => { await sceneStudioService.deleteLevel(scene.id, i); setLevelView('all'); })}
        onOpenToBelow={(roomId, v) => add.storeyChange(() => sceneStudioService.setRoomOpenToBelow(roomId, v))}
        onRoomHeight={(roomId, h) => add.storeyChange(() => sceneStudioService.setRoomHeight(roomId, h))}
      />
      <Dialog open={!!recording} onOpenChange={(o) => { if (!o) setRecording(null); }}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>Walkthrough Video</DialogTitle>
            <DialogDescription>The plan from above, the walls and units rising, then each room at eye level, recorded from the 3D room itself.</DialogDescription>
          </DialogHeader>
          {recording && (
            <Suspense fallback={<div className="h-48" />}>
              <WalkthroughRecorder
                data={walkthroughPayload()}
                autoStart={recording.auto}
                onCancel={() => setRecording(null)}
                onRecorded={(blob) => void saveWalkthrough(blob)}
              />
            </Suspense>
          )}
        </DialogContent>
      </Dialog>
      <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-3">
        <div className="relative h-[64vh] min-h-[440px] overflow-hidden rounded-md border border-hairline bg-surface-sunken" onPointerDown={() => { if (touring) setTouring(false); }}>
          {!reading && !noRoom && (
            <div className="absolute left-3 top-3 z-20" onPointerDown={(e) => e.stopPropagation()}>
              <HubSegmented aria-label="View" value={planView ? '2d' : '3d'} className="bg-card"
                options={[{ value: '3d', label: '3D' }, { value: '2d', label: '2D Plan' }]}
                onChange={(v) => { setPlanView(v === '2d'); if (v === '2d') { setWalkRoomId(undefined); setTouring(false); setPhoto(false); } }} />
            </div>
          )}
          {reading ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 px-4 text-center text-sm text-muted-foreground">
              <Loader2 className="h-6 w-6 animate-spin" />Reading the image into rooms, walls and furniture. This takes about a minute.
            </div>
          ) : noRoom ? (
            <HubEmptyState
              icon={Box}
              title={stalledRead ? 'The image was never finished reading' : scene.extract_status === 'failed' ? 'The image could not be read' : 'No room yet'}
              description={stalledRead ? 'Read it again; the credits of the attempt that stopped are returned.' : scene.extract_status === 'failed' ? (scene.extract_error ?? undefined) : 'Add a rectangular room to start.'}
              action={stalledRead ? <Button onClick={() => void readAgain()}>Read Again</Button> : <Button onClick={async () => { try { await sceneStudioService.addRectRoom(scene.id, 5000, 4000, 'Room'); void load(); } catch (e) { fail('The room could not be added', e); } }}>Add a 5 × 4 m Room</Button>}
            />
          ) : planView ? (
            <Suspense fallback={<div className="flex h-full items-center justify-center"><Loader2 className="h-5 w-5 animate-spin" /></div>}>
              <PlanView2D
                rooms={data.rooms}
                walls={data.walls}
                openings={data.openings}
                objects={objects}
                levels={data.levels}
                title={scene.name}
                level={levelView}
                focusId={selectedId}
              />
            </Suspense>
          ) : !webgl ? (
            <HubEmptyState icon={Box} title="3D is not available in this browser" description="This device does not support WebGL 2. Open the conversation on a computer to edit the room in 3D." />
          ) : (
            <Suspense fallback={<div className="flex h-full items-center justify-center"><Loader2 className="h-5 w-5 animate-spin" /></div>}>
              <SceneCanvas
                ref={canvasRef}
                rooms={data.rooms}
                walls={data.walls}
                openings={data.openings}
                surfaces={viewed.surfaces}
                finishes={viewed.finishes}
                objects={viewed.objects}
                products={products}
                defaultWallHeightMm={scene.default_wall_height_mm}
                viewCamera={scene.view_camera}
                tool={tool}
                wireframe={wireframe}
                selectedId={selectedId}
                onSelect={setSelectedId}
                onMoveObject={onMoveObject}
                onRemoveObject={removeObject}
                onPaint={(target) => void paint.paint(target)}
                paintScope={paint.paintScope}
                splashBand={paint.splashBand}
                photo={photo}
                onPhotoProgress={(n, settled, preparing) => setPhotoSamples((p) => (p.n === n && p.settled === settled && p.preparing === preparing ? p : { n, settled, preparing }))}
                onFocusRoom={(roomId) => goToRoom(roomId, eyeLevel)}
                modelUrls={models.modelUrls}
                frontsOpen={FRONTS_OPEN[fronts]}
                sunHour={sunHour}
                night={night}
                cabinetHardware={scene.cabinet_hardware}
                lightmap={lightCurrent && !photo && !night ? lightmap : null}
                walkRoomId={walkRoomId}
                onWalkEnd={() => setWalkRoomId(undefined)}
                labels={labels && !clean && !walking && !photo ? sceneLabels : null}
                autoRotate={autoRotate && !walking && !touring}
                levels={data.levels}
                levelView={walking ? 'all' : levelView}
                roofs={data.roofs}
                facades={data.facades}
                siteOutline={data.scene.site_outline}
                exterior={exterior && !walking}
                openRoof={openRoof}
              />
            </Suspense>
          )}

          {!reading && !noRoom && webgl && !showRender && !planView && (
            <StageOverlay
              data={data} doc={doc} stage={stage} renders={pictures} light={light} tour={tour} storeys={storeys}
              onDrawings={() => openDrawings(drawings.set, false)} onRecord={() => setRecording({ auto: false })} onMake={() => openMake()}
            />
          )}

          {rendering && !showRender && (
            <div className="pointer-events-none absolute left-1/2 top-4 -translate-x-1/2 rounded-md border border-hairline bg-card px-3 py-1.5 text-xs shadow-overlay">
              <Loader2 className="mr-1.5 inline h-3.5 w-3.5 animate-spin" />Rendering{styleChoice ? ` in ${styleChoice.label}` : ''}…
            </div>
          )}

          {making.length > 0 && !rendering && !showRender && (
            <div role="status" className="pointer-events-none absolute left-1/2 top-16 -translate-x-1/2 rounded-md border border-hairline bg-card px-3 py-1.5 text-xs shadow-overlay">
              <Loader2 className="mr-1.5 inline h-3.5 w-3.5 animate-spin" />Making {making.length === 1 ? making[0].label : count(making.length, 'piece')}. Ready in about a minute.
            </div>
          )}

          {showRender && activeRender && (
            <div className="absolute inset-0 bg-background">
              <img src={activeRender.image_url} alt={activeRender.style_label ?? 'Render'} className="h-full w-full object-contain" />
            </div>
          )}
        </div>

        <StageStrips data={data} doc={doc} stage={stage} add={add} tour={tour} storeys={storeys} />

        {areaEditing && activeRender && (
          <RegionEditCanvas
            imageUrl={activeRender.image_url}
            colours={[...new Set([...colourPlan.map((p) => p.hex), ...COLOUR_SWATCHES])]}
            onClose={() => setAreaEditing(false)}
            onApply={applyArea}
          />
        )}

        <Dialog open={rereadOpen} onOpenChange={setRereadOpen}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>Read the Image Again</DialogTitle>
              <DialogDescription>
                This uses credits and starts the room over: its rooms, walls, finishes and the furniture found in the image are replaced, along with the 3D models made for that furniture.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setRereadOpen(false)}>Cancel</Button>
              <Button className="gap-1.5" onClick={() => { setRereadOpen(false); void readAgain(); }}><RefreshCw className="h-4 w-4" />Read Again</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={batchOpen} onOpenChange={setBatchOpen}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>Make All Furniture 3D</DialogTitle>
              <DialogDescription>
                {count(batchReady.length, 'piece')} of furniture become photo-real 3D models: {batchReady.map((o) => o.label).slice(0, 8).join(', ')}{batchReady.length > 8 ? '…' : ''}.{batchPaid.length < batchReady.length ? ` Matching pieces share one model, so ${count(batchPaid.length, 'model is', 'models are')} made.` : ''} {batchCost == null ? 'Each is charged separately' : `Each costs ${credits3d.standard} credits, ${batchCost} credits in total`}; anything that fails is refunded. They appear in the room over the next minutes.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setBatchOpen(false)}>Cancel</Button>
              <Button className="gap-1.5" onClick={() => void runBatch()}><BoxIcon className="h-4 w-4" />Make {count(batchReady.length, 'piece')} 3D</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {renders.length > 0 && (
          <div className="flex gap-2 overflow-x-auto pb-1">
            {renders.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => show(r)}
                className={`w-32 shrink-0 overflow-hidden rounded-sm border text-left ${r.id === activeRenderId ? 'border-primary ring-2 ring-primary' : 'border-hairline'}`}
              >
                <img src={r.image_url} alt={r.style_label ?? 'Render'} className="aspect-[4/3] w-full object-cover" loading="lazy" />
                <span className="block truncate px-1.5 py-1 text-[11px]">
                  {r.kind === 'object_edit' ? `Edit: ${objects.find((o) => o.id === r.edited_object_id)?.label ?? 'object'}` : (r.style_label ?? 'Render')}
                </span>
              </button>
            ))}
          </div>
        )}
        </div>

        <aside aria-label="Materials and styles" className="relative min-w-0">
          <div className="custom-scrollbar space-y-3 md:absolute md:inset-0 md:overflow-y-auto">
            {makeOpen && !editing && !viewingRender && (
              <MakeWithAi
                key={`make-${focusRoomId ?? 'home'}`}
                floorPlanId={scene.id}
                credits={credits3d}
                add={{ rooms: describedRooms, roomId: focusRoomId, onMake: makeNew }}
                surfaces={describedRooms.filter((r) => !r.outdoor_kind && (!focusRoomId || r.id === focusRoomId)).flatMap((r) => models.roomLibraryOptions(r.id).map((o) => ({ ...o, label: `${o.label} · ${r.name}` })))}
                onApplied={load}
                onClose={() => setMakeOpen(false)}
              />
            )}
            {!editing && !viewingRender && <AgentPicks floorPlanId={scene.id} objects={objects} finishes={finishes} surfaces={surfaces} readKey={data} onPickObject={setSelectedId} onApplied={load} />}
            {editing ? sidePanel : materialsPanel}
            <ModelCredits objects={objects} />
            <StylePanel
              styles={styles} references={references} active={styleChoice} busy={rendering} disabled={rendering || reading || noRoom}
              onPick={pickStyle} plan={colourPlan} onPlanChange={setColourPlan} onRender={() => void render(styleChoice)}
            />
            {!editing && sidePanel}
          </div>
        </aside>
      </div>
    </PinnedProductsContext.Provider>
  );
}
