import { useEffect, useRef } from 'react';

import type { DrawingsSetKind, SceneIntent } from '@/components/features/scenestudio/editor/editorTypes';
import type { LightAndPhotos } from '@/components/features/scenestudio/editor/useLightAndPhotos';
import type { Renders } from '@/components/features/scenestudio/editor/useRenders';
import type { SceneDocument } from '@/components/features/scenestudio/editor/useSceneDocument';
import type { Stage } from '@/components/features/scenestudio/editor/useStage';
import { KITCHEN_KINDS } from '@/lib/scene/kitchenComposition';

const INTENT_FRESH_MS = 120_000;

interface Doing {
  stage: Stage; renders: Renders; light: LightAndPhotos;
  openDrawings(set: DrawingsSetKind, autoSave: boolean): void;
  setRecording(r: { auto: boolean }): void;
}

export function useSceneIntent(intent: SceneIntent | undefined, { data, objects, reading, loadedFor, setSelectedId, toast }: SceneDocument, doing: Doing) {
  const latest = useRef(doing);
  latest.current = doing;
  const later = (ms: number, act: (now: Doing) => Promise<unknown>) => { window.setTimeout(() => void act(latest.current), ms); };

  const handledIntent = useRef<number | null>(null);
  useEffect(() => {
    if (!intent || !data || loadedFor !== intent.nonce || handledIntent.current === intent.nonce) return;
    const { stage, openDrawings, setRecording } = latest.current;
    const { setFronts, pickLight, levelView, setLevelView, setExterior, exteriorRef, setOpenRoof, setShowRender, setPlanView, setWalkRoomId, setEyeLevel, setTouring, startWalk, goToRoom, wholeHome } = stage;
    handledIntent.current = intent.nonce;
    if (intent.fronts) setFronts(intent.fronts);
    if (intent.sun_hour != null) pickLight(Math.min(20, Math.max(6, intent.sun_hour)));
    if (intent.night) pickLight(null, true);
    const roomLevel = intent.room_id ? data.rooms.find((r) => r.id === intent.room_id)?.level_index : undefined;
    if (intent.level !== undefined) setLevelView(intent.level);
    if (intent.exterior) { setExterior(true); exteriorRef.current = true; setOpenRoof(false); }
    else if (roomLevel !== undefined && levelView !== 'all' && roomLevel > levelView) setLevelView(roomLevel);
    const fresh = Date.now() - intent.nonce < INTENT_FRESH_MS;
    if (intent.mode === 'drawings') {
      if (intent.set === 'elevations' && intent.render && fresh) {
        later(1500, async (now) => { if (await now.renders.renderElevations(await now.renders.chooseStyle(intent.style))) now.openDrawings('elevations', !!intent.save); });
        return;
      }
      openDrawings(intent.set ?? 'drawings', !!intent.save && fresh); return;
    }
    if (intent.mode === 'plan') { setShowRender(false); setPlanView(true); return; }
    if (intent.mode === 'record_walkthrough') { setRecording({ auto: fresh }); return; }
    const obj = intent.object_id ? objects.find((o) => o.id === intent.object_id) : undefined;
    const roomId = intent.room_id ?? obj?.room_id ?? undefined;
    if (intent.mode === 'render') {
      if (!fresh) return;
      const renderSoon = (ms: number, fromPhoto = false) =>
        later(ms, async (now) => now.renders.render(await now.renders.chooseStyle(intent.style, intent.style_reference_url), { fromPhoto }));
      if (intent.from_photo) {
        setWalkRoomId(undefined);
        wholeHome();
        renderSoon(2200, true);
        return;
      }
      if (intent.exterior) {
        setWalkRoomId(undefined);
        wholeHome();
      } else if (roomId) {
        setEyeLevel(true);
        goToRoom(roomId, true);
      }
      renderSoon(roomId ? 2200 : 1500);
      return;
    }
    if (intent.mode === 'walk') { startWalk(roomId ?? null); return; }
    if (intent.mode === 'tour') { setTouring(true); return; }
    if (intent.mode === 'bake_light') { if (fresh) later(1500, async (now) => now.light.bake()); return; }
    if (intent.mode === 'photograph') { if (fresh) later(1500, (now) => now.light.photographRooms()); return; }
    if (roomId) goToRoom(roomId, false);
    if (obj) setSelectedId(obj.id);
    if (intent.mode === 'make_3d' && obj) {
      toast({ title: `${obj.label} is selected`, description: 'Press Make 3D in the panel below the room to confirm; the price is on the button.' });
    }
    if (intent.mode === 'find_similar' && obj) {
      toast({ title: `${obj.label} is selected`, description: 'Search for a photo, or upload one, under Find Something Similar in its panel.' });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one run per request, on the room loaded for it
  }, [intent, data, loadedFor]);

  const dueHandled = useRef(false);
  useEffect(() => {
    if (reading) { dueHandled.current = false; return; }
    if (dueHandled.current || !data?.scene.extract_notes?.drawings_due || !objects.some((o) => !o.removed_at && KITCHEN_KINDS.has(o.kind))) return;
    dueHandled.current = true;
    latest.current.openDrawings('drawings', true);
  }, [reading, data, objects]);

}
