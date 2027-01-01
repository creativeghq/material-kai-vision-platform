import React from 'react';
import { Eraser, Grid3x3, Loader2, Sparkles, X } from 'lucide-react';

import { ClientChoices } from '@/components/features/scenestudio/ClientChoices';
import { LibraryFind } from '@/components/features/scenestudio/LibraryFind';
import { MakeWithAi } from '@/components/features/scenestudio/MakeWithAi';
import type { PaintScope } from '@/components/features/scenestudio/SceneCanvas';
import { ProductPicker } from '@/components/features/scenestudio/ScenePanels';
import { surfaceTargets } from '@/components/features/scenestudio/editor/choiceTargets';
import { creditsLabel, type ObjectModels } from '@/components/features/scenestudio/editor/useObjectModels';
import type { Paint } from '@/components/features/scenestudio/editor/usePaint';
import type { SceneDocument } from '@/components/features/scenestudio/editor/useSceneDocument';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/core/ui/tabs';
import type { FloorSetOutGroup } from '@/lib/scene/floorSetOut';
import { colourOptions } from '@/lib/scene/sceneSurfaces';
import type { SceneData } from '@/services/sceneStudioService';

const PAINT_SCOPES: Array<{ id: PaintScope; label: string }> = [
  { id: 'wall', label: 'This Wall' },
  { id: 'walls', label: 'All Walls' },
  { id: 'splash', label: 'Backsplash' },
  { id: 'area', label: 'Area' },
];

export const PaintPanel: React.FC<{
  data: SceneData; doc: SceneDocument; paint: Paint; models: ObjectModels; focusRoomId: string | null; floorSetOuts: FloorSetOutGroup[]; onSetOut(g: FloorSetOutGroup): void;
}> = ({ data, doc, paint, models, focusRoomId, floorSetOuts, onSetOut }) => {
  const { scene } = data;
  const { products, load, offerChoice, withdrawChoice } = doc;
  const { surfaceCats, paintProduct, pickProduct, paintOption, setPaintOption, makingTexture, makeTexture, paintScope, setPaintScope, erasing, setErasing, splashTopCm, setSplashTopCm } = paint;
  const colours = paintProduct ? colourOptions(paintProduct) : [];
  const libraryRoom = data.rooms.find((r) => r.id === focusRoomId && !r.outdoor_kind) ?? data.rooms.find((r) => !r.outdoor_kind && !r.floor_void) ?? null;
  return (
    <div className="space-y-3">
    <Card>
      <CardHeader className="pb-2"><CardTitle>Paint</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <div className="space-y-1">
          <span className="font-semibold text-foreground text-xs">Walls</span>
          <div className="grid grid-cols-2 gap-1">
            {PAINT_SCOPES.map((sc) => (
              <Button key={sc.id} size="sm" variant={paintScope === sc.id ? 'secondary' : 'outline'} className="h-8 px-1 text-xs" onClick={() => setPaintScope(sc.id)}>{sc.label}</Button>
            ))}
          </div>
          {paintScope === 'area' && (
            <p className="pt-1 text-[11px] text-muted-foreground">Drag a rectangle on a wall or a floor: it becomes its own area with this finish. Click an area to repaint it; the eraser removes it.</p>
          )}
          {paintScope === 'splash' && (
            <div className="flex items-center gap-2 pt-1">
              <Label htmlFor="splash-top" className="text-xs">Backsplash From 90 cm Up To</Label>
              <Input id="splash-top" className="h-8 w-20" inputMode="numeric" value={splashTopCm} onChange={(e) => setSplashTopCm(e.target.value.replace(/[^0-9]/g, ''))} />
              <span className="text-xs text-muted-foreground">cm</span>
            </div>
          )}
          <p className="text-[11px] text-muted-foreground">Floors and ceilings are painted by clicking them; stand inside a room to reach its ceiling.</p>
        </div>
        <Button size="sm" variant={erasing ? 'secondary' : 'outline'} className="w-full gap-1.5" onClick={() => setErasing((v) => !v)}>
          <Eraser className="h-3.5 w-3.5" />{erasing ? 'Removing Finishes: Click a Surface' : 'Remove a Finish'}
        </Button>
        <Tabs defaultValue="materials">
          <TabsList className="h-8">
            <TabsTrigger value="materials" className="text-xs">Materials</TabsTrigger>
            <TabsTrigger value="colours" className="text-xs">Colours</TabsTrigger>
          </TabsList>
          <TabsContent value="materials" className="mt-2 space-y-2">
            {paintProduct ? (
              <div className="flex items-center gap-2 rounded-sm border border-primary p-1.5">
                {paintProduct.imageUrl && <img src={paintProduct.imageUrl} alt={paintProduct.name} className="h-8 w-8 rounded-sm object-cover" />}
                <span className="min-w-0 flex-1 truncate text-xs">{paintProduct.name}</span>
                <Button variant="ghost" size="sm" className="h-6 w-6 p-0" onClick={() => pickProduct(null)} aria-label="Clear product"><X className="h-3.5 w-3.5" /></Button>
              </div>
            ) : (
              <p className="text-[11px] text-muted-foreground">Pick what you sell: paint, wall covering, tile, flooring or board.</p>
            )}
            {surfaceCats === null ? (
              <p className="flex items-center gap-1 text-xs text-muted-foreground"><Loader2 className="h-3 w-3 animate-spin" />Loading</p>
            ) : surfaceCats === 'failed' ? (
              <p className="text-xs text-destructive">Your surfaces could not be loaded. Open the room again to retry.</p>
            ) : (
              <ProductPicker
                workspaceId={scene.workspace_id}
                title="Surfaces From Your Catalogue"
                categoryIds={surfaceCats}
                emptyText="Nothing in your catalogue is sold for walls, floors or ceilings yet. Add paints, tiles or flooring to your catalogue to use them here."
                onPick={pickProduct}
              />
            )}
            {floorSetOuts.length > 0 && (
              <div className="space-y-1 border-t border-hairline pt-2">
                <p className="text-[11px] text-muted-foreground">Tiled floors: where to start and every cut.</p>
                {floorSetOuts.map((g) => (
                  <Button key={g.product_id} size="sm" variant="outline" className="h-auto w-full justify-start gap-1.5 py-1.5 text-left text-xs" onClick={() => onSetOut(g)}>
                    <Grid3x3 className="h-3.5 w-3.5 shrink-0" />
                    <span className="min-w-0 truncate">Setting Out · {g.rooms.map((r) => r.label).join(', ')}</span>
                  </Button>
                ))}
              </div>
            )}
          </TabsContent>
          <TabsContent value="colours" className="mt-2 space-y-2">
            {colours.length > 0 ? (
              <>
                <div className="grid grid-cols-4 gap-1.5">
                  {colours.map((o) => (
                    <button
                      key={o.hex}
                      type="button"
                      title={o.name}
                      onClick={() => setPaintOption(paintOption === o.hex ? null : o.hex)}
                      className={`overflow-hidden rounded-sm border text-left ${paintOption === o.hex ? 'border-primary ring-2 ring-primary/40' : 'border-hairline'}`}
                    >
                      <span className="block aspect-square w-full" style={{ backgroundColor: o.hex }}>
                        {o.swatch_url && <img src={o.swatch_url} alt="" className="h-full w-full object-cover" />}
                      </span>
                      <span className="block truncate px-1 py-0.5 text-[10px]">{o.name}</span>
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-muted-foreground">{paintOption ? colours.find((o) => o.hex === paintOption)?.name : 'No colour picked: the product photo is used.'}</p>
              </>
            ) : (
              <p className="text-[11px] text-muted-foreground">{paintProduct ? `${paintProduct.name} is sold in one colour.` : 'Choose a material first. Its colours come from the product you sell.'}</p>
            )}
          </TabsContent>
        </Tabs>
        {paintProduct && (paintOption ? colours.some((o) => o.hex === paintOption && o.swatch_url) : true) && (
          (paintOption ? paintProduct.colourTextures?.[paintOption] : paintProduct.albedoUrl)
            ? <p className="text-[11px] text-muted-foreground">Laid with its clean texture.</p>
            : (
              <div className="space-y-1 rounded-sm border border-hairline bg-surface-sunken p-2">
                <p className="text-[11px] text-muted-foreground">{paintOption ? 'The catalogue swatch of this colour is very small, so a library material in the same tone is laid. A clean texture is this colour itself, made once and kept on the product for every room.' : 'Laid from the product photo, which may show a whole room. A clean texture is one flat piece of the material, made once and kept on the product for every room.'}</p>
                <Button size="sm" variant="outline" className="w-full gap-1.5" disabled={makingTexture} onClick={() => void makeTexture(paintProduct, paintOption)}>
                  {makingTexture ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                  {makingTexture ? 'Making the Texture…' : `Make a Clean Texture${creditsLabel(models.credits3d.texture)}`}
                </Button>
              </div>
            )
        )}
        <p className="text-xs text-muted-foreground">Then click a floor, a wall or a ceiling; what will change lights up blue. Tiles are laid at their real size, with joints.</p>
      </CardContent>
    </Card>
    {libraryRoom && (
      <MakeWithAi
        key={`make-room-${libraryRoom.id}`}
        floorPlanId={scene.id}
        credits={models.credits3d}
        surfaces={models.roomLibraryOptions(libraryRoom.id).map((o) => ({ ...o, label: `${o.label} · ${libraryRoom.name}` }))}
        onApplied={load}
      />
    )}
    {libraryRoom && (
      <LibraryFind
        key={`library-room-${libraryRoom.id}`}
        floorPlanId={scene.id}
        options={models.roomLibraryOptions(libraryRoom.id).map((o) => ({ ...o, label: `${o.label} · ${libraryRoom.name}` }))}
        props={{ roomId: libraryRoom.id }}
        onApplied={load}
      />
    )}
    <ClientChoices
      targets={surfaceTargets(data, doc)}
      choices={data.choices}
      products={products}
      empty="Paint a floor, the walls or a ceiling, then offer that finish to the client here."
      onOffer={offerChoice}
      onWithdraw={(c) => void withdrawChoice(c)}
    />
    </div>
  );
};
