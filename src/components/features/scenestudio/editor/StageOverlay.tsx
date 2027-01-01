import React from 'react';
import { Aperture, Eye, FileText, Film, Footprints, Grid3x3, Hand, Loader2, Map as MapIcon, Move, Paintbrush, PersonStanding, RotateCw, Ruler, Sparkles, Trash2, Undo2, WandSparkles, X } from 'lucide-react';

import type { SceneTool } from '@/components/features/scenestudio/SceneCanvas';
import type { LightAndPhotos } from '@/components/features/scenestudio/editor/useLightAndPhotos';
import type { Renders } from '@/components/features/scenestudio/editor/useRenders';
import type { SceneDocument } from '@/components/features/scenestudio/editor/useSceneDocument';
import type { Stage } from '@/components/features/scenestudio/editor/useStage';
import type { Views } from '@/components/features/scenestudio/editor/useViews';
import { Button } from '@/components/core/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/core/ui/tooltip';
import { levelAt, type LevelSummary } from '@/lib/scene/levels';
import type { SceneData, SceneObject } from '@/services/sceneStudioService';

const TOOLS: Array<{ id: SceneTool; label: string; icon: React.ComponentType<{ className?: string }>; hint: string }> = [
  { id: 'view', label: 'View', icon: Eye, hint: 'Drag to turn the view · right-drag to pan · scroll to zoom · double-click a floor to go to that room · click an object to select it' },
  { id: 'move', label: 'Move', icon: Move, hint: 'Drag an object: it lines up with walls and furniture and shows the free space (hold Shift to place it freely) · right-drag to pan' },
  { id: 'turn', label: 'Turn', icon: RotateCw, hint: 'Drag around an object to turn it (15° steps, hold Shift for free) · right-drag to pan' },
  { id: 'measure', label: 'Measure', icon: Ruler, hint: 'Click two points to measure between them · Esc to clear' },
  { id: 'remove', label: 'Remove', icon: Trash2, hint: 'Click an object to take it out of the room — it waits in the tray to be put back' },
  { id: 'paint', label: 'Paint', icon: Paintbrush, hint: 'Pick a colour or product, then click a floor, a wall or a ceiling' },
];

const DockButton: React.FC<{ label: string; hint?: string; active?: boolean; disabled?: boolean; side?: 'right' | 'left' | 'top' | 'bottom'; onClick(): void; children: React.ReactNode }> = ({ label, hint, active, disabled, side = 'bottom', onClick, children }) => (
  <Tooltip>
    <TooltipTrigger asChild>
      <button
        type="button"
        aria-label={label}
        aria-pressed={active}
        disabled={disabled}
        onClick={onClick}
        className={`flex h-9 w-9 items-center justify-center rounded-sm transition-colors disabled:opacity-40 ${active ? 'bg-[hsl(var(--accent-soft))] text-[hsl(var(--accent-text))]' : 'text-foreground hover:bg-surface-sunken'}`}
      >
        {children}
      </button>
    </TooltipTrigger>
    <TooltipContent side={side} className="max-w-[220px]">
      <p className="text-xs font-semibold">{label}</p>
      {hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}
    </TooltipContent>
  </Tooltip>
);

export const sumArea = (storeys: LevelSummary[]) => storeys.reduce((sum, x) => sum + x.areaM2, 0);

const RoomSummary: React.FC<{ data: SceneData; objects: SceneObject[]; storeys: LevelSummary[]; levelView: Stage['levelView']; envelope: Views['envelope'] }> = ({ data, objects, storeys, levelView, envelope }) => {
  const spaces = storeys.reduce((n, x) => n + x.spaces, 0);
  return (
    <div className="pointer-events-none absolute left-3 top-14 max-w-[60%] rounded-md border border-hairline bg-card/95 px-3 py-2 shadow-overlay">
      <p className="truncate text-sm font-semibold">{data.scene.name}</p>
      <dl className="mt-1.5 flex gap-4">
        {[
          { value: `${sumArea(storeys).toFixed(1)} m²`, label: storeys.length > 1 ? 'Interior Area' : 'Floor Area' },
          storeys.length > 1
            ? { value: String(storeys.length), label: 'Storeys' }
            : { value: `${(levelAt(data.levels, 0).height_mm / 1000).toFixed(2)} m`, label: 'Ceiling' },
          { value: String(spaces), label: spaces === 1 ? 'Space' : 'Spaces' },
          { value: String(objects.filter((o) => !o.removed_at).length), label: 'Objects' },
        ].map((stat) => (
          <div key={stat.label} className="flex flex-col-reverse">
            <dt className="text-[11px] text-muted-foreground">{stat.label}</dt>
            <dd className="text-sm font-semibold tabular-nums">{stat.value}</dd>
          </div>
        ))}
      </dl>
      {envelope && (
        <p className="mt-1 text-[11px] tabular-nums text-muted-foreground">
          {[envelope.outdoorM2 > 0 && `Garden ${envelope.outdoorM2.toFixed(1)} m²`, envelope.roofM2 > 0 && `Roof ${envelope.roofM2.toFixed(1)} m²`, envelope.facadeM2 > 0 && `Outside Walls ${envelope.facadeM2.toFixed(1)} m²`].filter(Boolean).join(' · ')}
        </p>
      )}
      {storeys.length > 1 && (
        <div className="mt-1.5 grid grid-cols-[auto_auto_auto] gap-x-3 text-[11px] tabular-nums">
          {[...storeys].reverse().map((x) => (
            <React.Fragment key={x.level.level_index}>
              <span className={levelView === x.level.level_index ? 'font-semibold' : 'text-muted-foreground'}>{x.level.name}</span>
              <span className={`text-right ${levelView === x.level.level_index ? 'font-semibold' : 'text-muted-foreground'}`}>{x.areaM2.toFixed(1)} m²</span>
              <span className="text-right text-muted-foreground">{x.ceilingM.toFixed(2)} m{x.openToBelowM2 > 0 ? ` · ${x.openToBelowM2.toFixed(1)} m² open` : ''}</span>
            </React.Fragment>
          ))}
        </div>
      )}
    </div>
  );
};

export const StageOverlay: React.FC<{
  data: SceneData; doc: SceneDocument; stage: Stage; renders: Renders; light: LightAndPhotos; tour: Views; storeys: LevelSummary[]; onDrawings(): void; onRecord(): void; onMake(): void;
}> = ({ data, doc, stage, renders, light, tour, storeys, onDrawings, onRecord, onMake }) => {
  const { objects, canUndo, undo, resetLayout, emptyRoom, restoreObject, deleteForever } = doc;
  const {
    tool, setTool, wireframe, setWireframe, photo, setPhoto, togglePhoto, photoSamples, focusRoomId, setFocusRoomId, eyeLevel, setEyeLevel, clean, touring,
    walking, setWalkRoomId, startWalk, levelView, go, goToRoom, wholeHome,
  } = stage;
  const { photographing, stopPhotographs, takePhoto } = light;
  const { styleChoice, rendering, render } = renders;
  const removed = objects.filter((o) => o.removed_at);
  const toolHint = TOOLS.find((t) => t.id === tool)?.hint;
  return (
    <>
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_60%,rgba(0,0,0,0.10))]" />

      {!clean && !walking && <RoomSummary data={data} objects={objects} storeys={storeys} levelView={levelView} envelope={tour.envelope} />}

      {!walking && !clean && <div className="absolute left-3 top-1/2 flex -translate-y-1/2 flex-col gap-1 rounded-md border border-hairline bg-card p-1 shadow-overlay">
        {TOOLS.map((t) => (
          <DockButton key={t.id} side="right" label={t.label} hint={t.hint} active={tool === t.id} onClick={() => setTool(t.id)}>
            <t.icon className="h-4 w-4" />
          </DockButton>
        ))}
      </div>}

      {!clean && <div className="absolute right-3 top-3 flex gap-1 rounded-md border border-hairline bg-card p-1 shadow-overlay">
        <DockButton label={walking ? 'Stop Walking' : 'Walk'} hint="Walk through the rooms at eye height: WASD or arrows, drag to look, click the floor to go there" active={walking} onClick={() => (walking ? setWalkRoomId(undefined) : startWalk(null))}><PersonStanding className="h-4 w-4" /></DockButton>
        <DockButton label="Floor Plan" hint="Look straight down on the whole plan" onClick={() => { setFocusRoomId(null); go((c) => c.topView()); }}><MapIcon className="h-4 w-4" /></DockButton>
        <DockButton label="Reset View" hint="Back to the starting view" onClick={wholeHome}><Hand className="h-4 w-4" /></DockButton>
        <DockButton
          label={photo ? 'Photo Mode: on' : 'Photo Mode'}
          hint="Real bounced light and daylight through the windows. Stop moving and the view turns photographic in a few seconds. Free."
          active={photo}
          onClick={() => togglePhoto(!photo)}
        ><Aperture className="h-4 w-4" /></DockButton>
        <DockButton label="Drawings" hint="Dimensioned plan of the rooms (and the kitchen elevations), to print or save to the project" onClick={onDrawings}><FileText className="h-4 w-4" /></DockButton>
        <DockButton label="Walkthrough Video" hint="Record the walkthrough of the real plan as a video. Free." disabled={!data.rooms.length} onClick={onRecord}><Film className="h-4 w-4" /></DockButton>
        <DockButton label="Wireframe" hint="See through walls and furniture" active={wireframe} onClick={() => { setWireframe((w) => !w); setPhoto(false); }}><Grid3x3 className="h-4 w-4" /></DockButton>
        <DockButton
          label={eyeLevel ? 'Eye level: on' : 'Eye level: off'}
          hint="Stand in the space at eye height instead of looking down on it"
          active={eyeLevel}
          onClick={() => { const next = !eyeLevel; setEyeLevel(next); goToRoom(focusRoomId ?? data.rooms[0]?.id, next); }}
        ><Footprints className="h-4 w-4" /></DockButton>
      </div>}

      {photo && (
        <div className="pointer-events-none absolute left-1/2 top-3 flex -translate-x-1/2 items-center gap-1.5 rounded-sm border border-hairline bg-card px-2.5 py-1 text-xs shadow-overlay">
          <Aperture className="h-3.5 w-3.5 text-primary" />
          {photographing ? `Photographing ${photographing} · ` : ''}{photoSamples.preparing ? 'Photo Mode · Preparing the light (first time takes a moment)' : photoSamples.settled ? 'Photo Mode · Finished' : photoSamples.n < 2 ? 'Photo Mode · Hold still' : `Photo Mode · Refining ${photoSamples.n}`}
          <span className="pointer-events-auto ml-1.5 flex gap-1">
            {photographing
              ? <Button size="sm" variant="outline" className="h-6 px-2 text-xs" onClick={stopPhotographs}>Stop</Button>
              : <Button size="sm" variant="outline" className="h-6 px-2 text-xs" disabled={photoSamples.n < 24} onClick={() => void takePhoto()}>Save Picture</Button>}
          </span>
        </div>
      )}

      {!walking && !clean && <div className="absolute bottom-3 left-3 flex gap-1 rounded-md border border-hairline bg-card p-1 shadow-overlay">
        <DockButton side="top" label="Undo" hint="Ctrl+Z" disabled={!canUndo} onClick={() => void undo()}><Undo2 className="h-4 w-4" /></DockButton>
        <DockButton side="top" label="Reset Layout" hint="Put everything back where it was when the room was opened" onClick={resetLayout}><RotateCw className="h-4 w-4" /></DockButton>
        <DockButton side="top" label="Empty the Room" hint="Take every object out; they wait in the tray" disabled={!objects.some((o) => !o.removed_at)} onClick={emptyRoom}><Trash2 className="h-4 w-4" /></DockButton>
      </div>}

      {walking && (
        <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-md border border-hairline bg-card px-3 py-1.5 text-xs shadow-overlay">
          <span className="text-muted-foreground">WASD or arrows to walk · drag to look · click the floor to go there · Shift to hurry</span>
          <Button size="sm" variant="outline" className="h-7" onClick={() => setWalkRoomId(undefined)}>Stop · Esc</Button>
        </div>
      )}

      {touring && tour.tourStop && (
        <div className="pointer-events-none absolute bottom-3 left-1/2 w-max max-w-[60%] -translate-x-1/2 rounded-md border border-hairline bg-card/95 px-4 py-2 text-center shadow-overlay">
          <p className="text-sm font-semibold">{tour.tourStop.title}</p>
          {tour.tourStop.caption && <p className="text-xs text-muted-foreground">{tour.tourStop.caption}</p>}
          <p className="mt-0.5 text-[11px] tabular-nums text-muted-foreground">{tour.tourStop.n} of {tour.tourStop.of}</p>
        </div>
      )}

      {!walking && !touring && tool !== 'view' && toolHint && (
        <div className="pointer-events-none absolute bottom-16 left-1/2 max-w-[50%] -translate-x-1/2 rounded-md border border-hairline bg-card px-3 py-1.5 text-center text-xs text-muted-foreground shadow-overlay">{toolHint}</div>
      )}

      {removed.length > 0 && !clean && (
        <div className="absolute right-3 top-16 max-w-[240px] rounded-md border border-hairline bg-card p-2 shadow-overlay">
          <p className="mb-1.5 text-[11px] font-semibold text-muted-foreground">Removed · click to put back</p>
          <div className="flex max-h-40 flex-wrap gap-1 overflow-y-auto">
            {removed.map((o) => (
              <span key={o.id} className="inline-flex items-center rounded-sm border border-hairline bg-surface-sunken text-xs">
                <button type="button" onClick={() => restoreObject(o.id)} className="px-2 py-1 text-left hover:text-foreground">{o.label}</button>
                <button type="button" onClick={() => void deleteForever(o.id)} className="px-1.5 py-1 text-muted-foreground hover:text-destructive" aria-label={`Delete ${o.label} for good`} title="Delete for good"><X className="h-3 w-3" /></button>
              </span>
            ))}
          </div>
        </div>
      )}

      {!clean && <div className="absolute bottom-3 right-3 flex items-center gap-2">
        {styleChoice && <span className="rounded-md border border-hairline bg-card px-2.5 py-1.5 text-xs shadow-overlay">{styleChoice.label}</span>}
        {!walking && !touring && <Button variant="outline" className="gap-1.5 bg-card shadow-overlay" onClick={onMake}><WandSparkles className="h-4 w-4" />Make with AI</Button>}
        <Button className="gap-1.5 shadow-overlay" disabled={rendering} onClick={() => void render(styleChoice)}>
          {rendering ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
          {rendering ? 'Rendering' : 'Render'}
        </Button>
      </div>}
    </>
  );
};
