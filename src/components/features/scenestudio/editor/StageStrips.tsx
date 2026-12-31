import React from 'react';
import { Camera, Footprints } from 'lucide-react';

import { StoreyStrip } from '@/components/features/scenestudio/SceneLevels';
import { OutsideStrip } from '@/components/features/scenestudio/SceneOutside';
import { sumArea } from '@/components/features/scenestudio/editor/StageOverlay';
import { areaLabel, count } from '@/components/features/scenestudio/editor/sceneWords';
import type { SceneAdding } from '@/components/features/scenestudio/editor/useSceneAdding';
import type { SceneDocument } from '@/components/features/scenestudio/editor/useSceneDocument';
import type { Stage } from '@/components/features/scenestudio/editor/useStage';
import type { Views } from '@/components/features/scenestudio/editor/useViews';
import { Button } from '@/components/core/ui/button';
import { levelAt, type LevelSummary } from '@/lib/scene/levels';
import { LIGHT_PRESETS } from '@/lib/scene/lightPresets';
import type { SceneData } from '@/services/sceneStudioService';

const SpaceCard: React.FC<{ title: string; meta: string; active: boolean; onOpen(): void; onStand?(): void }> = ({ title, meta, active, onOpen, onStand }) => (
  <div className={`flex w-48 shrink-0 items-stretch overflow-hidden rounded-md border bg-card ${active ? 'border-primary ring-1 ring-primary' : 'border-hairline'}`}>
    <button type="button" onClick={onOpen} className="min-w-0 flex-1 px-3 py-2 text-left hover:bg-surface-sunken">
      <span className="block truncate text-sm font-medium">{title}</span>
      <span className="block truncate text-[11px] text-muted-foreground">{meta}</span>
    </button>
    {onStand && (
      <button type="button" onClick={onStand} className="flex items-center border-l border-hairline px-2.5 text-muted-foreground hover:bg-surface-sunken hover:text-foreground" title="Walk in" aria-label={`Walk in ${title}`}>
        <Footprints className="h-4 w-4" />
      </button>
    )}
  </div>
);

export const StageStrips: React.FC<{ data: SceneData; doc: SceneDocument; stage: Stage; add: SceneAdding; tour: Views; storeys: LevelSummary[] }> = ({ data, doc: { objects, views, reading }, stage, add, tour, storeys }) => {
  const {
    webgl, showRender, setShowRender, night, sunHour, pickLight, levelView, setLevelView, focusRoomId, setFocusRoomId, walking, startWalk, exterior, setExterior, openRoof, setOpenRoof,
    touring, setTouring, autoRotate, setAutoRotate, labels, setLabels, clean, setClean, setEyeLevel, planView, go, goToRoom, wholeHome,
  } = stage;
  const { setNewView, setViewDialog } = tour;
  return (
    <>
      {data.rooms.length > 0 && !reading && webgl && !showRender && (
        <div className="flex items-center gap-1 overflow-x-auto rounded-md border border-hairline bg-card p-1">
          <span className="shrink-0 px-2 text-[11px] font-semibold text-muted-foreground">Light</span>
          {LIGHT_PRESETS.map((p) => (
            <Button key={p.label} size="sm" variant={(p.night ? night : !night && sunHour === p.hour) ? 'secondary' : 'ghost'} className="h-7 shrink-0 px-2.5 text-xs" onClick={() => pickLight(p.hour, !!p.night)}>{p.label}</Button>
          ))}
          <span className="mx-1 h-5 w-px shrink-0 bg-hairline" />
          <StoreyStrip
            levels={data.levels}
            view={levelView}
            disabled={walking}
            onView={(v) => { setLevelView(v); setFocusRoomId(null); setShowRender(false); }}
            onAdd={() => void add.addStorey()}
            onEdit={() => add.setStoreysOpen(true)}
            onAddStairs={() => void add.addStairs()}
          />
          <span className="mx-1 h-5 w-px shrink-0 bg-hairline" />
          <OutsideStrip
            exterior={exterior} openRoof={openRoof} hasRoof={data.roofs.length > 0} disabled={walking}
            onExterior={(v) => { setExterior(v); setShowRender(false); }} onOpenRoof={setOpenRoof} onEdit={() => add.setOutsideOpen(true)}
          />
          <span className="mx-1 h-5 w-px shrink-0 bg-hairline" />
          <span className="shrink-0 px-2 text-[11px] font-semibold text-muted-foreground">Views</span>
          {views.map((v) => (
            <Button key={v.id} size="sm" variant="ghost" className="h-7 shrink-0 px-2.5 text-xs" title={v.caption ?? undefined} onClick={() => { setTouring(false); setFocusRoomId(null); go((c) => c.flyTo(v.camera)); }}>{v.name}</Button>
          ))}
          <Button size="sm" variant="ghost" className="h-7 shrink-0 gap-1 px-2.5 text-xs" disabled={walking || planView} onClick={() => { setNewView({ name: '', caption: '' }); setViewDialog('new'); }}><Camera className="h-3.5 w-3.5" />Save View</Button>
          {views.length > 0 && <Button size="sm" variant="ghost" className="h-7 shrink-0 px-2.5 text-xs" onClick={() => setViewDialog('manage')}>Edit Views</Button>}
          <span className="mx-1 h-5 w-px shrink-0 bg-hairline" />
          <Button size="sm" variant={touring ? 'secondary' : 'ghost'} className="h-7 shrink-0 px-2.5 text-xs" disabled={walking} onClick={() => setTouring((t) => !t)}>{touring ? 'Stop Tour' : 'Play Tour'}</Button>
          <Button size="sm" variant={autoRotate ? 'secondary' : 'ghost'} className="h-7 shrink-0 px-2.5 text-xs" disabled={walking} onClick={() => setAutoRotate((a) => !a)}>Auto-Rotate</Button>
          <Button size="sm" variant={labels ? 'secondary' : 'ghost'} className="h-7 shrink-0 px-2.5 text-xs" onClick={() => setLabels((l) => !l)}>Labels</Button>
          <Button size="sm" variant={clean ? 'secondary' : 'ghost'} className="h-7 shrink-0 px-2.5 text-xs" onClick={() => setClean((c) => !c)}>Clean View</Button>
          <span className="ml-auto hidden shrink-0 px-2 text-[11px] text-muted-foreground xl:inline">Drag to orbit · scroll to zoom · right-drag to pan</span>
        </div>
      )}

      {data.rooms.length > 0 && !reading && (
        <div className="flex gap-2 overflow-x-auto pb-1">
          <SpaceCard
            title="Whole Home"
            meta={`${count(data.rooms.length, 'space')} · ${sumArea(storeys).toFixed(1)} m²`}
            active={focusRoomId === null}
            onOpen={wholeHome}
          />
          {data.rooms.filter((r) => levelView === 'all' || (r.level_index ?? 0) === levelView).map((r) => (
            <SpaceCard
              key={r.id}
              title={r.name}
              meta={`${data.levels.length > 1 ? `${levelAt(data.levels, r.level_index ?? 0).name} · ` : ''}${r.floor_void ? 'Open to below' : areaLabel(r.outline)} · ${count(objects.filter((o) => !o.removed_at && o.room_id === r.id).length, 'object')}`}
              active={focusRoomId === r.id}
              onOpen={() => { setEyeLevel(false); goToRoom(r.id, false); }}
              onStand={() => startWalk(r.id)}
            />
          ))}
        </div>
      )}
    </>
  );
};
