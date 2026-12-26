/** The client's scroll walkthrough (#539, #604 phase 8): the real plan, its rooms and units, ending on the render from its own camera. */
import React, { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Footprints } from 'lucide-react';

import { Button } from '@/components/core/ui/button';

import { planBounds, planFrame, pointInPolygon, polygonCentroid, toScene, type PlanOpening, type PlanRoom, type PlanWall } from '@/lib/scene/sceneGeometry';
import { fitFov, walkthroughStage, walkthroughStops, type Pose, type WalkRoom } from '@/lib/scene/walkthroughTimeline';
import { typingInto } from '@/lib/scene/tourShortcuts';
import { homeSignature, roomSignature } from '@/lib/scene/roomSignature';
import { cameraInRoom, walkableRooms } from '@/lib/scene/cameraRoom';
import type { SceneFacade, SceneObject, SceneObjectFinish, SceneProduct, SceneRoof, SceneSurface } from '@/services/sceneStudioService';
import type { TourView } from '@/lib/scene/homeTour';
import { currentPanoramas, panoramaHomeSignature } from '@/lib/scene/panorama';
import { levelAt, resolveLevels, type PlanLevel } from '@/lib/scene/levels';
import { choiceGroups, pickedChoices, withChoices, type Picked, type SceneChoice } from '@/lib/scene/clientChoices';
import type { SendChoices, TourChoices } from '@/components/features/scenestudio/WalkthroughChoices';
import { ExploreTour, useExplore } from '@/components/features/scenestudio/WalkthroughExplore';
import { LIGHT_PRESETS } from '@/lib/scene/lightPresets';
import type { SceneCanvasHandle, ScriptFrame } from '@/components/features/scenestudio/SceneCanvas';
import { FrontPressContext } from '@/components/features/scenestudio/frontPress';
import { WalkScrubber, type WalkScrubberHandle } from '@/components/features/scenestudio/WalkScrubber';
import type { SaveTourView } from '@/components/features/scenestudio/TourShortcuts';
import { ModelCredits } from '@/components/features/scenestudio/ModelCredits';
import type { AtlasLayout } from '@/lib/scene/lightmapAtlas';

const SceneCanvas = lazy(() => import('@/components/features/scenestudio/SceneCanvas').then((m) => ({ default: m.SceneCanvas })));

export interface WalkthroughPayload {
  name: string;
  floor_plan_id?: string | null;
  source_photo_url?: string | null;
  default_wall_height_mm: number;
  cabinet_hardware: string | null;
  rooms: Array<PlanRoom & { walk_order?: number | null }>;
  walls: PlanWall[];
  openings: PlanOpening[];
  objects: Array<SceneObject & { model_url?: string | null }>;
  surfaces: SceneSurface[];
  finishes: SceneObjectFinish[];
  products: Record<string, SceneProduct>;
  render: { image_url: string; camera: Pose | null } | null;
  renders?: Array<{ image_url: string; camera: Pose | null; source?: string | null; sig?: string | null; from_photo?: boolean }>;
  lightmap?: { url: string; intensity: number; atlas_sig: string; home_sig: string; room_gain?: Record<string, number> | null; atlas_layout?: AtlasLayout | null; sun_scale?: number | null } | null;
  levels?: PlanLevel[];
  roofs?: SceneRoof[];
  facades?: SceneFacade[];
  site_outline?: Array<[number, number]> | null;
  views?: TourView[];
  choices?: SceneChoice[];
}

export function payloadLevels(d: WalkthroughPayload): PlanLevel[] {
  const used = [...d.rooms, ...d.walls, ...d.objects].map((x) => x.level_index ?? 0);
  return resolveLevels(d.levels ?? [], used, d.default_wall_height_mm);
}

/** Pictures a room can end on: a Photo Mode picture of a room that has changed since is left out. */
export function currentRenders(d: WalkthroughPayload): NonNullable<WalkthroughPayload['renders']> {
  const f = planFrame(planBounds(d.rooms, d.walls));
  const levels = payloadLevels(d);
  return (d.renders ?? []).filter((r) => {
    if (r.source !== 'photo_mode') return true;
    const room = d.rooms.find((q) => cameraInRoom(r.camera?.position, q, levels, f));
    return !!room && r.sig === roomSignature(room.id, d.objects, d.surfaces, d.finishes);
  });
}

type Shot = { image_url: string; camera: Pose };

const noop = () => undefined;
const MODELS_WAIT_MS = 20_000;
const WALL_TOP = '#4a423b';

export function walkPlanOf(
  ordered: PlanRoom[], walls: PlanWall[], objects: SceneObject[], renders: Shot[] = [], levels: PlanLevel[] = [],
): { span: number; walk: WalkRoom[]; shots: Array<Shot | null> } {
  const b = planBounds(ordered, walls);
  const f = planFrame(b);
  const shots: Array<Shot | null> = [];
  const walk: WalkRoom[] = walkableRooms(ordered).map((r) => {
    const storey = levelAt(levels, r.level_index ?? 0);
    const base = storey.elevation_mm / 1000;
    const shot = renders.find((x) => cameraInRoom(x.camera.position, r, levels, f)) ?? null;
    shots.push(shot);
    const [cx, cy] = polygonCentroid(r.outline);
    const far = r.outline.reduce((best, p) => (Math.hypot(p[0] - cx, p[1] - cy) > Math.hypot(best[0] - cx, best[1] - cy) ? p : best), r.outline[0]);
    const inside = objects.filter((o) => !o.removed_at && (o.room_id === r.id || (!o.room_id && pointInPolygon(o.x_mm, o.y_mm, r.outline))));
    const focus = inside.length
      ? toScene(inside.reduce((s, o) => s + o.x_mm, 0) / inside.length, inside.reduce((s, o) => s + o.y_mm, 0) / inside.length, f)
      : null;
    return { centre: toScene(cx, cy, f), far: toScene(far[0], far[1], f), focus, corners: r.outline.map((p) => toScene(p[0], p[1], f)), shot: shot?.camera ?? null, base };
  });
  return { span: Math.max((b.maxX - b.minX) / 1000, (b.maxY - b.minY) / 1000, 2), walk, shots };
}

/** Everything a walkthrough of this plan shows; the scroll page, the explorer and the recorder all read this one answer. */
export function useWalkthrough(data: WalkthroughPayload) {
  return useMemo(() => {
    const levels = payloadLevels(data);
    const ordered = [...data.rooms].sort((a, b) => (levelAt(levels, a.level_index ?? 0).elevation_mm - levelAt(levels, b.level_index ?? 0).elevation_mm) || (a.walk_order ?? 0) - (b.walk_order ?? 0))
      .filter((r) => r.outline.length >= 3 && !r.floor_void);
    const current = currentRenders(data);
    const { span, walk, shots } = walkPlanOf(
      ordered, data.walls, data.objects, current.filter((r): r is Shot => !!r.camera?.position), levels,
    );
    const hero = data.render && (!data.renders || current.some((r) => r.image_url === data.render!.image_url)) ? data.render : null;
    const heroInRoom = !!hero && shots.some((x) => x?.image_url === hero.image_url);
    const heightM = levels.reduce((m, l) => Math.max(m, (l.elevation_mm + l.height_mm) / 1000), data.default_wall_height_mm / 1000);
    const outside = (data.roofs?.length || data.rooms.some((r) => r.outdoor_kind) || (data.site_outline?.length ?? 0) >= 3) ? { heightM } : null;
    return {
      levels, heightM, ordered, span, walk, shots, hero, heroInRoom, outside,
      finalPose: heroInRoom ? null : hero?.camera ?? null,
      names: walkableRooms(ordered).map((r) => r.name),
      shotsByRoom: Object.fromEntries(walkableRooms(ordered).flatMap((r, i) => (shots[i] ? [[r.id, shots[i]!]] : []))) as Record<string, Shot>,
      lightmap: data.lightmap && data.lightmap.home_sig === homeSignature(data.rooms.map((r) => r.id), data.objects, data.surfaces, data.finishes)
        ? { url: data.lightmap.url, intensity: data.lightmap.intensity, atlasSig: data.lightmap.atlas_sig, roomGain: data.lightmap.room_gain ?? null, layout: data.lightmap.atlas_layout ?? null, sunScale: data.lightmap.sun_scale ?? null } : null,
      modelUrls: Object.fromEntries(data.objects.filter((o) => o.model_url).map((o) => [o.id, o.model_url as string])) as Record<string, string>,
    };
  }, [data]);
}

/** Null unless the visitor is signed in and may edit this design: the same capability the views table's insert policy asks. */
function useEditorSaveView(floorPlanId: string | null | undefined, canvas: React.RefObject<SceneCanvasHandle>, walking: boolean, nextOrder: number, onSaved: (v: TourView) => void): SaveTourView | null {
  const [can, setCan] = useState(false);
  useEffect(() => {
    if (!floorPlanId) return;
    let live = true;
    void (async () => {
      const { supabase } = await import('@/integrations/supabase/client');
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;
      const { data } = await supabase.from('floor_plans').select('id').eq('id', floorPlanId).maybeSingle();
      if (live) setCan(!!data);
    })().catch(() => undefined);
    return () => { live = false; };
  }, [floorPlanId]);
  const latest = useRef({ walking, nextOrder, onSaved });
  latest.current = { walking, nextOrder, onSaved };
  return useMemo(() => (can && floorPlanId ? async (name: string) => {
    const c = canvas.current;
    if (!c) throw new Error('The view is not ready yet.');
    const p = c.pose();
    const d = c.facing();
    const camera: Pose = latest.current.walking ? { ...p, target: [p.position[0] + d[0] * 2, p.position[1] + d[1] * 2, p.position[2] + d[2] * 2] } : p;
    const { sceneStudioService } = await import('@/services/sceneStudioService');
    const saved = await sceneStudioService.addView(floorPlanId, { name, caption: null, camera, sort_order: latest.current.nextOrder });
    latest.current.onSaved({ id: saved.id, name: saved.name, caption: saved.caption, sort_order: saved.sort_order, camera: saved.camera });
  } : null), [can, floorPlanId, canvas]);
}

const webgl2 = () => {
  try { return !!document.createElement('canvas').getContext('webgl2'); } catch { return false; }
};

export const ScrollWalkthrough: React.FC<{ data: WalkthroughPayload; onSendChoices: SendChoices | null }> = ({ data, onSendChoices }) => {
  const section = useRef<HTMLDivElement>(null);
  const dip = useRef<HTMLDivElement>(null);
  const photo = useRef<HTMLImageElement>(null);
  const scrub = useRef<WalkScrubberHandle>(null);
  const progress = useRef(0);
  const shotImgs = useRef<Array<HTMLImageElement | null>>([]);
  const canvas = useRef<SceneCanvasHandle>(null);
  const script = useRef<ScriptFrame | null>(null);
  const reduced = useMemo(() => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches, []);
  const canRender = useMemo(() => typeof document !== 'undefined' && webgl2(), []);

  const plan = useWalkthrough(data);
  const { levels, heightM, ordered, walk, shots, hero, heroInRoom, names, shotsByRoom, modelUrls, lightmap } = plan;
  const [outsideView, setOutsideView] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState<Picked>({});
  const groups = useMemo(() => choiceGroups(data.choices ?? [], data, data.rooms), [data]);
  const chosen = useMemo(() => withChoices(data, pickedChoices(groups, picked)), [data, groups, picked]);
  const [savedViews, setSavedViews] = useState<TourView[]>([]);
  const tourPlan = useMemo(() => ({
    name: data.name, rooms: ordered, walls: data.walls, openings: data.openings, objects: chosen.objects, views: [...currentPanoramas(data.views ?? [], panoramaHomeSignature(homeSignature(data.rooms.map((r) => r.id), data.objects, data.surfaces, data.finishes), data.walls, data.openings)), ...savedViews], levels, heightM, shots: shotsByRoom,
  }), [data, chosen.objects, ordered, levels, heightM, shotsByRoom, savedViews]);
  const explore = useExplore(tourPlan, canvas, reduced);
  const exploring = explore.on;
  const saveView = useEditorSaveView(data.floor_plan_id, canvas, explore.state.mode === 'walk', (tourPlan.views.at(-1)?.sort_order ?? 0) + 10, (v) => setSavedViews((list) => [...list, v]));
  const stops = useMemo(() => walkthroughStops(plan), [plan]);
  const [playing, setPlaying] = useState(false);
  const seek = useCallback((p: number) => {
    const el = section.current;
    if (!el) return;
    const top = el.getBoundingClientRect().top + window.scrollY;
    window.scrollTo({ top: top + p * Math.max(0, el.offsetHeight - window.innerHeight), behavior: 'instant' as ScrollBehavior });
  }, []);
  const togglePlay = useCallback(() => setPlaying((v) => !v), []);
  useEffect(() => {
    if (!playing || exploring) return;
    const seconds = 6 + 5 * Math.max(1, walk.length);
    if (progress.current >= 0.999) seek(0);
    let last = performance.now();
    let p = progress.current >= 0.999 ? 0 : progress.current;
    let raf = requestAnimationFrame(function step(t) {
      p = Math.min(1, p + (t - last) / 1000 / seconds);
      last = t;
      seek(p);
      if (p >= 1) { setPlaying(false); return; }
      raf = requestAnimationFrame(step);
    });
    const stop = (e: Event) => { if (!(e.target instanceof Element && e.target.closest('[data-walk-scrubber]'))) setPlaying(false); };
    const onKey = (e: KeyboardEvent) => { if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(e.key) && !typingInto(e.target)) stop(e); };
    window.addEventListener('wheel', stop, { passive: true });
    window.addEventListener('touchstart', stop, { passive: true });
    window.addEventListener('keydown', onKey);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('wheel', stop); window.removeEventListener('touchstart', stop); window.removeEventListener('keydown', onKey); };
  }, [playing, exploring, walk.length, seek]);
  useEffect(() => {
    if (exploring) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== ' ' || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || typingInto(e.target)) return;
      if (e.target instanceof HTMLElement && e.target.closest('button, a, [role="slider"], [role="button"]')) return;
      const r = section.current?.getBoundingClientRect();
      if (!r || r.top > 1 || r.bottom < window.innerHeight - 1) return;
      e.preventDefault();
      togglePlay();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [exploring, togglePlay]);
  const shown = exploring ? chosen : data;
  const choices: TourChoices | null = onSendChoices && groups.length ? {
    groups, picked, design: data, products: data.products, send: onSendChoices,
    pick: (key, id) => setPicked(({ [key]: _, ...rest }) => (id ? { ...rest, [key]: id } : rest)),
  } : null;
  const [ready, setReady] = useState(false);
  const onReady = useCallback(() => setReady(true), []);
  useEffect(() => {
    if (!exploring || ready) return;
    const t = setTimeout(onReady, MODELS_WAIT_MS);
    return () => clearTimeout(t);
  }, [exploring, ready, onReady]);
  const trigger = useRef<HTMLButtonElement>(null);
  const toured = useRef(false);
  useEffect(() => {
    if (toured.current && !exploring) trigger.current?.focus({ preventScroll: true });
    toured.current = exploring;
  }, [exploring]);

  useLayoutEffect(() => {
    const el = section.current;
    if (!el?.parentElement) return;
    const fit = () => {
      el.style.width = `${document.documentElement.clientWidth}px`;
      el.style.marginLeft = `${-el.parentElement!.getBoundingClientRect().left}px`;
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [reduced, canRender]);

  useEffect(() => {
    if (reduced || !canRender || exploring) return;
    let raf = 0;
    const tick = () => {
      raf = 0;
      const el = section.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const p = Math.min(1, Math.max(0, -rect.top / Math.max(1, rect.height - window.innerHeight)));
      const st = walkthroughStage(p, plan);
      const f = st.frame;
      const aspect = window.innerWidth / Math.max(1, window.innerHeight);
      script.current = { pose: { ...f.pose, fov: fitFov(f.pose.fov, aspect) }, walls: f.walls, objects: f.objects };
      setOutsideView(f.exterior);
      if (dip.current) dip.current.style.opacity = String(st.dip);
      const fit = aspect < 1.5 ? 'contain' : 'cover';
      if (photo.current) { photo.current.style.opacity = String(st.hero); photo.current.style.objectFit = fit; }
      shotImgs.current.forEach((img, i) => { if (img) { img.style.opacity = String(i === st.shotRoom ? st.shotOpacity : 0); img.style.objectFit = fit; } });
      progress.current = p;
      scrub.current?.set(p, st.caption);
    };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(tick); };
    tick();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => { window.removeEventListener('scroll', onScroll); window.removeEventListener('resize', onScroll); if (raf) cancelAnimationFrame(raf); };
  }, [reduced, canRender, plan, exploring]);

  if (reduced && canRender && !exploring) {
    return (
      <div className="relative">
        {hero && <img src={hero.image_url} alt={`The design of ${data.name}`} className="w-full rounded-sm border border-hairline" />}
        <Button ref={trigger} size="sm" variant="outline" className={hero ? 'absolute right-4 top-4 shadow-overlay' : ''} onClick={explore.start}><Footprints className="h-4 w-4" />Walk around</Button>
      </div>
    );
  }
  if (!canRender) {
    return hero
      ? <img src={hero.image_url} alt={`The design of ${data.name}`} className="w-full rounded-sm border border-hairline" />
      : <p className="text-sm text-muted-foreground">This device cannot show the 3D walkthrough. Rooms: {names.join(', ')}.</p>;
  }

  return (
    <div ref={section} style={{ height: reduced ? undefined : `${(walk.length + 3) * 100}vh` }} className="relative">
      <div
        ref={stage}
        className={exploring ? 'fixed inset-0 z-50 flex flex-col bg-background' : 'sticky top-0 flex h-screen w-full flex-col overflow-hidden bg-surface-sunken'}
        {...(exploring ? { role: 'dialog', 'aria-modal': true, 'aria-label': `Walk around ${data.name}` } : {})}
      >
        <div key="stage" className="relative min-h-0 flex-1">
          <Suspense fallback={null}>
            <FrontPressContext.Provider value={exploring ? 'click' : 'pin'}>
            <SceneCanvas
              ref={canvas}
              rooms={data.rooms}
              walls={data.walls}
              openings={data.openings}
              surfaces={shown.surfaces}
              finishes={shown.finishes}
              objects={shown.objects}
              products={data.products}
              defaultWallHeightMm={data.default_wall_height_mm}
              viewCamera={null}
              tool="view"
              wireframe={false}
              selectedId={null}
              onSelect={noop}
              onMoveObject={noop}
              onRemoveObject={noop}
              onPaint={noop}
              cabinetHardware={data.cabinet_hardware}
              modelUrls={modelUrls}
              script={exploring ? undefined : script}
              walkRoomId={explore.walkRoomId}
              onReady={onReady}
              walkFrom={explore.walkFrom}
              onFocusRoom={exploring ? (id) => explore.go({ type: 'room', id }) : undefined}
              stage={exploring ? { backdrop: explore.light.backdrop, wallTop: WALL_TOP } : null}
              sunHour={exploring ? explore.light.hour : null}
              night={exploring && !!explore.light.night}
              frontsOpen={exploring && explore.fronts ? 1 : 0}
              adaptive
              lightmap={(exploring && explore.light !== LIGHT_PRESETS[0]) || shown.objects !== data.objects ? null : lightmap}
              levels={levels}
              roofs={data.roofs}
              facades={data.facades}
              siteOutline={data.site_outline}
              exterior={!exploring && outsideView}
            />
            </FrontPressContext.Provider>
          </Suspense>
          {exploring ? (
            <ExploreTour explore={explore} root={stage} ready={ready} choices={choices} saveView={saveView} />
          ) : (
            <>
              {shots.map((x, i) => x && (
                <img key={i} ref={(el) => { shotImgs.current[i] = el; }} src={x.image_url} alt="" className="pointer-events-none absolute inset-0 h-full w-full bg-background object-cover" style={{ opacity: 0 }} />
              ))}
              <div ref={dip} className="pointer-events-none absolute inset-0 bg-background" style={{ opacity: 0 }} />
              {hero && !heroInRoom && (
                <img ref={photo} src={hero.image_url} alt="" className="pointer-events-none absolute inset-0 h-full w-full bg-background object-cover" style={{ opacity: 0 }} />
              )}
              <WalkScrubber ref={scrub} stops={stops} playing={playing} onTogglePlay={togglePlay} onSeek={seek} onScrub={() => setPlaying(false)}
                className="absolute inset-x-3 bottom-3 sm:inset-x-6 sm:bottom-6 sm:mx-auto sm:max-w-3xl" />
              <ModelCredits objects={data.objects} className="absolute left-4 top-4 max-h-[40vh] max-w-xs overflow-y-auto rounded-sm bg-card px-2 py-1" />
              <Button ref={trigger} size="sm" variant="secondary" className="absolute right-4 top-4 gap-1.5 bg-card shadow-overlay" onClick={explore.start}>
                <Footprints className="h-4 w-4" />Walk around
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export default ScrollWalkthrough;
