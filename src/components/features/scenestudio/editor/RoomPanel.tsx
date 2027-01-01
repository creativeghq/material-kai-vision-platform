import React, { useId } from 'react';
import { Aperture, Box as BoxIcon, FileText, Loader2, Package, Plus, RefreshCw, Sun } from 'lucide-react';

import { ClientChoices, type LayoutPreview } from '@/components/features/scenestudio/ClientChoices';
import { KitchenPrice } from '@/components/features/scenestudio/KitchenPrice';
import { LayoutThumb } from '@/components/features/scenestudio/LayoutThumb';
import { MakeWithAi, type NewPiece } from '@/components/features/scenestudio/MakeWithAi';
import { ReadyMadeLinePrice } from '@/components/features/scenestudio/ReadyMadeLinePrice';
import { ProductPicker } from '@/components/features/scenestudio/ScenePanels';
import { SceneQuote } from '@/components/features/scenestudio/SceneQuote';
import { layoutTargets } from '@/components/features/scenestudio/editor/choiceTargets';
import { count } from '@/components/features/scenestudio/editor/sceneWords';
import type { LightAndPhotos } from '@/components/features/scenestudio/editor/useLightAndPhotos';
import { creditsLabel, type ObjectModels } from '@/components/features/scenestudio/editor/useObjectModels';
import type { SceneAdding } from '@/components/features/scenestudio/editor/useSceneAdding';
import type { SceneDocument } from '@/components/features/scenestudio/editor/useSceneDocument';
import type { Stage } from '@/components/features/scenestudio/editor/useStage';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Progress } from '@/components/core/ui/progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { CABINET_HARDWARE, CABINET_HARDWARE_OPTIONS } from '@/config/cabinetHardware';
import { ROOM_STYLES, ROOM_STYLE_LABELS, isRoomStyle } from '@/config/roomStyles';
import { CLIENT_LOOKS, CLIENT_LOOK_LABELS } from '@/config/sceneClientLook';
import type { SceneChoice } from '@/lib/scene/clientChoices';
import { KITCHEN_KINDS } from '@/lib/scene/kitchenComposition';
import { polygonAreaM2 } from '@/lib/scene/levels';
import { placeLayout } from '@/lib/scene/roomLayout';
import { SCENE_READ_STATUS, SCENE_SOURCE_LABEL, objectKindLabel } from '@/lib/scene/sceneLabels';
import { SCENE_OBJECT_KINDS } from '@/lib/scene/sceneReadSchema';
import { sceneStudioService, type SceneData } from '@/services/sceneStudioService';

const AddToRoom: React.FC<{ workspaceId: string; add: SceneAdding }> = ({ workspaceId, add: { adding, setAdding, newObj, setNewObj, addObject } }) => (
  <div className="space-y-2 border-t border-hairline pt-3">
    <span className="font-semibold text-foreground text-xs">Add to the room</span>
    {adding === 'product' ? (
      <ProductPicker workspaceId={workspaceId} title="Add a product" onCancel={() => setAdding(null)} onPick={(p) => void addObject({ label: p.name.slice(0, 200), kind: 'other', product: p })} />
    ) : adding === 'form' ? (
      <div className="space-y-2">
        <Input placeholder="Name, e.g. Oak sideboard" value={newObj.label} onChange={(e) => setNewObj({ ...newObj, label: e.target.value })} />
        <Select value={newObj.kind} onValueChange={(v) => setNewObj({ ...newObj, kind: v })}>
          <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
          <SelectContent>{SCENE_OBJECT_KINDS.map((k) => <SelectItem key={k} value={k}>{objectKindLabel(k)}</SelectItem>)}</SelectContent>
        </Select>
        <div className="flex gap-1.5">
          <Button size="sm" variant="outline" className="flex-1" onClick={() => setAdding(null)}>Cancel</Button>
          <Button size="sm" className="flex-1" disabled={!newObj.label.trim()} onClick={() => void addObject({ label: newObj.label.trim(), kind: newObj.kind })}>Add</Button>
        </div>
      </div>
    ) : (
      <div className="flex gap-1.5">
        <Button variant="outline" size="sm" className="flex-1 gap-1" onClick={() => setAdding('product')}><Package className="h-3.5 w-3.5" />Product</Button>
        <Button variant="outline" size="sm" className="flex-1 gap-1" onClick={() => setAdding('form')}><Plus className="h-3.5 w-3.5" />Object</Button>
      </div>
    )}
  </div>
);

const FurnitureModels: React.FC<{ models: ObjectModels }> = ({ models: { batchProgress, batchReady, batchCost, batchCandidates, visibleIds, inRender, setBatchOpen } }) => (
  <div className="space-y-1.5 border-t border-hairline pt-3">
    <span className="font-semibold text-foreground text-xs">Photo-Real Furniture</span>
    {batchProgress ? (
      <p className="flex items-center gap-1.5 text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" />Starting {batchProgress.done} of {batchProgress.total}…</p>
    ) : (
      <Button variant="outline" size="sm" className="w-full gap-1.5" disabled={!batchReady.length} onClick={() => setBatchOpen(true)}>
        <BoxIcon className="h-3.5 w-3.5" />Make All Furniture 3D{batchReady.length ? creditsLabel(batchCost) : ''}
      </Button>
    )}
    {visibleIds === null && batchCandidates.length > 0 ? (
      <p className="text-[11px] text-muted-foreground">Checking which pieces your renders show…</p>
    ) : batchCandidates.length > batchReady.length && (
      <p className="text-[11px] text-muted-foreground">{count(batchCandidates.length - batchReady.length, 'piece')} not visible in any render: {batchCandidates.filter((o) => !inRender(o)).map((o) => o.label).slice(0, 4).join(', ')}. Render a view that shows them to include them.</p>
    )}
  </div>
);

export const RoomPanel: React.FC<{
  data: SceneData; doc: SceneDocument; stage: Stage; add: SceneAdding; models: ObjectModels; light: LightAndPhotos; noRoom: boolean; onReadAgain(): void; onDrawings(): void;
}> = ({ data, doc, stage, add, models, light, noRoom, onReadAgain, onDrawings }) => {
  const uid = useId();
  const { scene } = data;
  const notes = scene.extract_notes ?? {};
  const { objects, surfaces, finishes, products, reading, productsSaved, changeObjects, offerChoice, withdrawChoice, patchScene, changeScene } = doc;
  const { sunHour, night, pickLight, fronts, setFronts, focusRoomId, webgl } = stage;
  const { lightmap, lightCurrent, baking, bake, stopBake, photographing, photographRooms } = light;
  const { setAdding } = add;
  const indoor = data.rooms.filter((r) => !r.floor_void);
  const makeNew = async ({ description, kind, roomId, ...size }: NewPiece) => {
    const label = kind === 'other' ? description.slice(0, 40) : objectKindLabel(kind);
    const created = await add.addObject({ label, kind, roomId, size });
    return created ? models.makeDescribed(created, description) : false;
  };
  const layoutPreview: LayoutPreview = (roomId, layout) => {
    const room = data.rooms.find((x) => x.id === roomId);
    return room ? <LayoutThumb outline={room.outline} roomId={roomId} objects={objects} layout={layout} className="h-12 w-12" /> : null;
  };

  return (
    <div className="space-y-3">
    {indoor.length > 0 && (
      <MakeWithAi
        key={`make-${focusRoomId ?? 'home'}`}
        floorPlanId={scene.id}
        credits={models.credits3d}
        add={{ rooms: indoor, roomId: focusRoomId, onMake: makeNew }}
        surfaces={indoor.filter((r) => !r.outdoor_kind && (!focusRoomId || r.id === focusRoomId)).flatMap((r) => models.roomLibraryOptions(r.id).map((o) => ({ ...o, label: `${o.label} · ${r.name}` })))}
        onApplied={doc.load}
      />
    )}
    <ClientChoices
      targets={layoutTargets(data, doc, focusRoomId)}
      choices={data.choices}
      products={products}
      empty="Open a room from the list below the view, arrange its furniture, then offer that layout to the client here."
      onOffer={offerChoice}
      onWithdraw={(c) => void withdrawChoice(c)}
      onPlace={(c: SceneChoice) => changeObjects((list) => placeLayout(list, c.layout!, c.room_id!))}
      preview={layoutPreview}
    />
    <Card>
      <CardHeader className="pb-2"><CardTitle>This Room</CardTitle></CardHeader>
      <CardContent className="space-y-3 text-xs">
        <div className="flex flex-wrap gap-1.5">
          <Badge variant="neutral">{SCENE_SOURCE_LABEL[scene.source_kind]}</Badge>
          <Badge variant={SCENE_READ_STATUS[scene.extract_status].variant}>{SCENE_READ_STATUS[scene.extract_status].label}</Badge>
          {notes.scale_basis && <Badge variant={notes.scale_basis === 'printed_dimensions' ? 'success' : 'warning'}>{notes.scale_basis === 'printed_dimensions' ? 'Printed Dimensions' : notes.scale_basis === 'typical_sizes' ? 'Sizes Estimated' : 'Scale Assumed'}</Badge>}
        </div>
        <p className="text-muted-foreground">
          {count(data.rooms.length, 'room')} · {count(data.walls.length, 'wall')} · {count(data.openings.length, 'door or window', 'doors and windows')} · {count(objects.filter((o) => !o.removed_at).length, 'object')}
        </p>
        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <Label htmlFor="scene-sun" className="text-xs">Time of Day</Label>
            <button type="button" className="text-[11px] text-muted-foreground hover:text-foreground" onClick={() => pickLight(null)}>
              {night ? 'Night · Reset' : sunHour == null ? 'Studio Light' : `${String(Math.floor(sunHour)).padStart(2, '0')}:${sunHour % 1 ? '30' : '00'} · reset`}
            </button>
          </div>
          <input
            id="scene-sun"
            type="range"
            min={6}
            max={20}
            step={0.5}
            value={sunHour ?? 13}
            onChange={(e) => pickLight(Number(e.target.value))}
            className="w-full accent-primary"
          />
        </div>
        {(notes.assumptions?.length ?? 0) > 0 && (
          <div className="space-y-1">
            <span className="font-semibold text-foreground text-xs">What was assumed</span>
            <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">{notes.assumptions!.map((a) => <li key={a}>{a}</li>)}</ul>
          </div>
        )}
        {scene.extract_status === 'failed' && <p className="text-destructive">{scene.extract_error}</p>}
        {scene.source_storage_path && (
          <Button variant="outline" size="sm" className="w-full gap-1.5" disabled={reading} onClick={onReadAgain}>
            <RefreshCw className="h-3.5 w-3.5" />Read the Image Again
          </Button>
        )}
        <AddToRoom workspaceId={scene.workspace_id} add={add} />
        {objects.some((o) => !o.removed_at && KITCHEN_KINDS.has(o.kind)) && (
          <div className="space-y-2 border-t border-hairline pt-3">
            <span className="font-semibold text-foreground text-xs">Kitchen Fronts</span>
            <div className="grid grid-cols-3 gap-1">
              {(['closed', 'half', 'open'] as const).map((f) => (
                <Button key={f} size="sm" variant={fronts === f ? 'secondary' : 'outline'} className="h-7 text-xs" onClick={() => setFronts(f)}>
                  {f === 'closed' ? 'Closed' : f === 'half' ? 'Half Open' : 'Open'}
                </Button>
              ))}
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${uid}-cabinet-hardware`} className="text-xs">Handles</Label>
              <Select
                value={scene.cabinet_hardware ?? 'bar_handles'}
                onValueChange={(v) => void changeScene('cabinet_hardware', v, (sid) => sceneStudioService.setCabinetHardware(sid, v), 'The handles could not be saved')}
              >
                <SelectTrigger id={`${uid}-cabinet-hardware`} className="h-8 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {CABINET_HARDWARE.map((k) => <SelectItem key={k} value={k} className="text-xs">{CABINET_HARDWARE_OPTIONS[k].label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <Button size="sm" variant="outline" className="w-full gap-1.5" onClick={onDrawings}>
              <FileText className="h-3.5 w-3.5" />Drawings
            </Button>
          </div>
        )}
        <KitchenPrice
          scene={scene}
          objects={objects}
          onSceneChange={patchScene}
        />
        <ReadyMadeLinePrice objects={objects} />
        <SceneQuote
          sceneId={scene.id}
          workspaceId={scene.workspace_id}
          inProject={!!scene.project_id}
          contentKey={`${productsSaved}|${data.rooms.map((r) => `${r.id}:${polygonAreaM2(r.outline)}`).join(',')}|${surfaces.map((x) => `${x.id}:${x.product_id ?? ''}:${x.colour_hex ?? ''}:${x.band_to_mm ?? ''}`).join(',')}|${finishes.map((f) => `${f.object_id}:${f.slot}:${f.product_id ?? ''}:${f.colour_hex ?? ''}`).join(',')}|${objects.filter((o) => !o.removed_at && o.product_id).map((o) => `${o.id}:${o.product_id}`).join(',')}|${data.roofs.map((r) => `${r.level_index}:${r.product_id ?? ''}:${r.shape}:${r.pitch_deg}:${r.overhang_mm}`).join(',')}|${data.facades.map((f) => `${f.wall_id ?? ''}:${f.product_id ?? ''}`).join(',')}`}
          onAddProduct={() => setAdding('product')}
        />
        <div className="space-y-1.5 border-t border-hairline pt-3">
          <Label htmlFor={`${uid}-room-style`} className="text-xs">Style</Label>
          <Select value={scene.room_style ?? 'follow'} onValueChange={(v) => { const style = isRoomStyle(v) ? v : null; void changeScene('room_style', style, (sid) => sceneStudioService.setRoomStyle(sid, style), 'The style could not be saved'); }}>
            <SelectTrigger id={`${uid}-room-style`} className="h-8 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="follow" className="text-xs">Follow the Room</SelectItem>
              {ROOM_STYLES.map((k) => <SelectItem key={k} value={k} className="text-xs">{ROOM_STYLE_LABELS[k]}</SelectItem>)}
            </SelectContent>
          </Select>
          <p className="text-[11px] text-muted-foreground">Free library models are matched to this style. Pieces already in the room stay.</p>
        </div>
        <div className="space-y-1.5 border-t border-hairline pt-3">
          <Label htmlFor={`${uid}-client-look`} className="text-xs">Client Sees</Label>
          <Select value={scene.client_look} onValueChange={(v) => { const look = CLIENT_LOOKS.find((k) => k === v); if (look) void changeScene('client_look', look, (sid) => sceneStudioService.setClientLook(sid, look), 'What the client sees could not be saved'); }}>
            <SelectTrigger id={`${uid}-client-look`} className="h-8 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>{CLIENT_LOOKS.map((k) => <SelectItem key={k} value={k} className="text-xs">{CLIENT_LOOK_LABELS[k]}</SelectItem>)}</SelectContent>
          </Select>
          <Button variant="outline" size="sm" className="w-full gap-1.5" disabled={!!photographing || !webgl || noRoom} onClick={() => void photographRooms()}>
            <Aperture className="h-3.5 w-3.5" />Photograph All Rooms
          </Button>
          <p className="text-[11px] text-muted-foreground">One Photo Mode picture per room, free, a few minutes; keep this tab in front. The shared walkthrough ends each room on its own picture.</p>
          {baking !== null ? (
            <div className="flex items-center gap-2">
              <Progress value={baking} className="h-2 flex-1" />
              <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={stopBake}>Stop</Button>
            </div>
          ) : (
            <Button variant="outline" size="sm" className="w-full gap-1.5" disabled={!!photographing || !webgl || noRoom} onClick={bake}>
              <Sun className="h-3.5 w-3.5" />{lightmap ? 'Bake Light Again' : 'Bake Light'}
            </Button>
          )}
          <p className="text-[11px] text-muted-foreground">
            {lightCurrent ? 'Light is baked: walls, floors and ceilings show real daylight and shadows while walking.'
              : lightmap ? 'The baked light is out of date since a change; it bakes again by itself once you pause for a moment.'
                : 'Lights every wall, floor and ceiling with real daylight once (free, about five minutes; keep this tab in front), so walking looks like the pictures.'}
          </p>
        </div>
        <FurnitureModels models={models} />
        <p className="text-[11px] text-muted-foreground">Built-ins (kitchen, wardrobes fitted to walls) stay as true-size models; free-standing furniture can become photo-real.</p>
      </CardContent>
    </Card>
    </div>
  );
};
