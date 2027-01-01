import React from 'react';
import { Box as BoxIcon, Loader2, Sparkles } from 'lucide-react';

import { ClientChoices } from '@/components/features/scenestudio/ClientChoices';
import { KitchenRunEditor } from '@/components/features/scenestudio/KitchenRunEditor';
import { LibraryFind } from '@/components/features/scenestudio/LibraryFind';
import { MakeWithAi } from '@/components/features/scenestudio/MakeWithAi';
import { StairCard } from '@/components/features/scenestudio/SceneLevels';
import { ObjectInspector } from '@/components/features/scenestudio/ScenePanels';
import { SimilarItem } from '@/components/features/scenestudio/SimilarItem';
import { SlotMaterials } from '@/components/features/scenestudio/SlotMaterials';
import { objectTargets } from '@/components/features/scenestudio/editor/choiceTargets';
import { count } from '@/components/features/scenestudio/editor/sceneWords';
import { creditsLabel, type ObjectModels } from '@/components/features/scenestudio/editor/useObjectModels';
import type { Paint } from '@/components/features/scenestudio/editor/usePaint';
import type { Renders } from '@/components/features/scenestudio/editor/useRenders';
import type { SceneDocument } from '@/components/features/scenestudio/editor/useSceneDocument';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent } from '@/components/core/ui/card';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { KITCHEN_KINDS } from '@/lib/scene/kitchenComposition';
import { canFindSimilar } from '@/lib/scene/sceneReadSchema';
import { modelStalled } from '@/lib/scene/sceneUndo';
import { STAIR_DEFAULT_GOING_MM, stairLayout, stairRise } from '@/lib/scene/stairs';
import { sceneStudioService, type SceneData, type SceneObject } from '@/services/sceneStudioService';

const PROP_HOSTS: ReadonlySet<string> = new Set(['bed', 'sofa', 'armchair', 'coffee_table', 'side_table', 'dining_table', 'desk', 'nightstand', 'shelving', 'tv_unit', 'cabinet', 'island', 'kitchen_base']);

const ModelCard: React.FC<{ selected: SceneObject; models: ObjectModels }> = ({ selected, models }) => {
  const { making3d, make3d, credits3d, staleModels, describeFinishes, twinsOf, inProgress, shareModel } = models;
  const premium = selected.product_id ? (
    <>
      <Button size="sm" variant="outline" className="w-full gap-1.5" disabled={making3d === selected.id} onClick={() => void make3d(selected, false, true)}>
        {making3d === selected.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
        Premium Generation{creditsLabel(credits3d.premium)}
      </Button>
      <p className="text-muted-foreground">
        Sharper stitching, seams and metal, for close-up renders. Made from a product photo on a plain white background; any other photo is refunded.
      </p>
    </>
  ) : null;
  return (
    <Card>
      <CardContent className="space-y-2 p-3 text-xs">
        {selected.model_status === 'ready' && staleModels.has(selected.id) ? (
          <>
            <p className="flex items-center gap-1.5"><BoxIcon className="h-3.5 w-3.5" />The 3D model is previewed in the new materials.</p>
            <Button size="sm" variant="outline" className="w-full gap-1.5" disabled={making3d === selected.id} onClick={() => void make3d(selected)}>
              {making3d === selected.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <BoxIcon className="h-3.5 w-3.5" />}
              Make 3D in These Materials{creditsLabel(credits3d.standard)}
            </Button>
            <p className="text-muted-foreground">The preview re-tints the model; this remakes it photo-real in {describeFinishes(selected) || 'its original finish'}, once, then keeps it for every room.</p>
            {premium}
          </>
        ) : selected.model_status === 'ready' ? (
          <>
            <p className="flex items-center gap-1.5"><BoxIcon className="h-3.5 w-3.5" />Shown as a photo-real 3D model{selected.model_finish ? `, ${selected.model_finish}` : ''}.</p>
            {selected.model_quality?.colour?.warning && <p className="text-[hsl(var(--accent-text))]">{selected.model_quality.colour.warning} It could not be brought close to the photo it was made from.</p>}
            {twinsOf(selected).some((t) => t.model_storage_path !== selected.model_storage_path && !inProgress(t)) && (
              <Button size="sm" variant="outline" className="w-full gap-1.5" onClick={() => void shareModel(selected)}>
                <BoxIcon className="h-3.5 w-3.5" />Use This Model for the Other {count(twinsOf(selected).length, selected.label)}
              </Button>
            )}
            {selected.model_error && <p className="text-destructive">The last attempt did not work and was refunded: {selected.model_error} The earlier model is kept.</p>}
            {premium}
          </>
        ) : inProgress(selected) ? (
          <p className="flex items-center gap-1.5 text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" />Making the 3D model. It appears in the room in about a minute.</p>
        ) : (
          <>
            {modelStalled(selected) && <p className="text-destructive">The last attempt never finished. Press Make 3D: its credits are returned first.</p>}
            {selected.model_status === 'failed' && <p className="text-destructive">The last attempt failed and was refunded{selected.model_error ? `: ${selected.model_error}` : '.'}</p>}
            <Button size="sm" variant="outline" className="w-full gap-1.5" disabled={making3d === selected.id} onClick={() => void make3d(selected)}>
              {making3d === selected.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <BoxIcon className="h-3.5 w-3.5" />}
              Make 3D{creditsLabel(credits3d.standard)}
            </Button>
            <p className="text-muted-foreground">{selected.product_id ? 'Made from the product photo, once, then kept for every room.' : 'Made from how it looks in the current render.'}</p>
            {premium}
          </>
        )}
      </CardContent>
    </Card>
  );
};

export const SelectedObjectPanel: React.FC<{ selected: SceneObject; data: SceneData; doc: SceneDocument; models: ObjectModels; renders: Renders; paint: Paint; onMakeNew(): void }> = ({ selected, data, doc, models, renders, paint, onMakeNew }) => {
  const { scene } = data;
  const { products, finishes, patchObject, setObjectProduct, removeObject, setSelectedId, setSlot, resetSlot, setCallout, load, offerChoice, withdrawChoice } = doc;
  const { credits3d, making3d, make3d, makeDescribed, describable, describedAs, makeOwn3d, describeFinishes, inProgress, libraryOptions, modelUrls } = models;
  return (
    <div className="space-y-3">
    <ObjectInspector
      obj={selected}
      product={selected.product_id ? products[selected.product_id] : undefined}
      workspaceId={scene.workspace_id}
      hasRender={!!renders.activeRender}
      applyBusy={renders.applying}
      changedSinceRender={renders.changedSinceRender(selected)}
      onChange={(patch) => patchObject(selected.id, patch)}
      onProduct={(p) => setObjectProduct(selected.id, p)}
      onApplyToRender={() => void renders.applyToRender(selected)}
      onDelete={() => removeObject(selected.id)}
      onClose={() => setSelectedId(null)}
      materials={(
        <SlotMaterials
          obj={selected}
          rows={finishes}
          products={products}
          workspaceId={scene.workspace_id}
          makingTexture={paint.makingTexture}
          onSet={(slot, patch) => void setSlot(selected, slot, patch)}
          onReset={(slot) => void resetSlot(selected, slot)}
          onMakeTexture={(p, hex) => void paint.makeTexture(p, hex)}
        />
      )}
    />
    <ModelCard selected={selected} models={models} />
    <MakeWithAi
      key={`make-${selected.id}`}
      floorPlanId={scene.id}
      credits={credits3d}
      piece={describable(selected) ? { ...selected, described: describedAs(selected), made: !!modelUrls[selected.id] && selected.model_quality?.made_from === 'description', onMake: (text) => makeDescribed(selected, text) } : undefined}
      surfaces={libraryOptions(selected).filter((o) => !o.model)}
      onApplied={load}
      onNew={onMakeNew}
    />
    <Card>
      <CardContent className="space-y-2 p-3 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold text-foreground text-xs">Label in 3D</span>
          <Button size="sm" variant={selected.callout ? 'secondary' : 'outline'} className="h-7 text-xs" onClick={() => void setCallout(selected, !selected.callout, selected.callout_note ?? null)}>
            {selected.callout ? 'Shown' : 'Show Label'}
          </Button>
        </div>
        <div className="space-y-1">
          <Label htmlFor={`callout-${selected.id}`} className="text-xs">Note (Optional)</Label>
          <Input
            key={selected.id}
            id={`callout-${selected.id}`}
            defaultValue={selected.callout_note ?? ''}
            maxLength={80}
            placeholder="e.g. Pivot door"
            onBlur={(e) => {
              const note = e.target.value.trim() || null;
              if (note !== (selected.callout_note ?? null)) void setCallout(selected, selected.callout || !!note, note);
            }}
          />
        </div>
        <p className="text-muted-foreground">Floats over the object with its name, like the room labels. Not part of renders.</p>
      </CardContent>
    </Card>
    {selected.kind === 'stairs' && data.levels.length > 1 && (
      <StairCard obj={selected} levels={data.levels} onChange={(patch) => {
        const next = { ...selected, ...patch };
        const shape = next.stair_shape ?? 'straight';
        const rise = next.stair_to_level == null ? next.height_mm : stairRise(next, data.levels);
        const layout = stairLayout(shape, next.width_mm, next.stair_going_mm ?? STAIR_DEFAULT_GOING_MM, rise);
        patchObject(selected.id, { ...patch, depth_mm: layout.footprint.d, height_mm: layout.riseMm, size_source: 'manual' });
      }} />
    )}
    {KITCHEN_KINDS.has(selected.kind) && (
      <Card>
        <CardContent className="p-3">
          <KitchenRunEditor key={selected.id} obj={selected} walls={data.walls} openings={data.openings} onChange={(layout) => patchObject(selected.id, { kitchen_layout: layout })} />
        </CardContent>
      </Card>
    )}
    <LibraryFind
      key={`library-${selected.id}`}
      floorPlanId={scene.id}
      options={libraryOptions(selected)}
      props={selected.room_id && PROP_HOSTS.has(selected.kind) ? { roomId: selected.room_id, onObjectId: selected.id } : null}
      onApplied={load}
      onMakeOwn={makeOwn3d}
      makeCredits={credits3d.standard}
      onNoModel={canFindSimilar(selected) || selected.kind === 'appliance' ? () => void make3d(selected) : undefined}
    />
    {canFindSimilar(selected) && (
      <SimilarItem
        key={selected.id}
        obj={selected}
        workspaceId={scene.workspace_id}
        finish={describeFinishes(selected) || (selected.colour_hex ? `colour ${selected.colour_hex}` : '')}
        credits={creditsLabel(credits3d.standard)}
        busy={making3d === selected.id || inProgress(selected)}
        onUpload={(f) => sceneStudioService.uploadCapture(scene, f, `reference-${selected.id.slice(0, 8)}`)}
        onMake={(reference) => void make3d(selected, false, false, reference)}
      />
    )}
    {!selected.product_id && (
      <ClientChoices
        key={`choices-${selected.id}`}
        targets={objectTargets(selected, doc, !!models.modelUrls[selected.id])}
        choices={data.choices}
        products={products}
        empty="Choose a material above, then offer it to the client here."
        onOffer={offerChoice}
        onWithdraw={(c) => void withdrawChoice(c)}
      />
    )}
    </div>
  );
};
