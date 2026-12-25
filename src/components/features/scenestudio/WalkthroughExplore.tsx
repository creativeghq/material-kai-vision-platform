import React, { Suspense, lazy, useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
  Bookmark, Box, Check, ChevronLeft, ChevronRight, DoorOpen, EyeOff, Footprints, Image as ImageIcon, Keyboard, LayoutPanelTop, Loader2, Maximize, Minimize, Minus, Moon, Orbit, Palette, Plus, RotateCcw, Sun, X,
} from 'lucide-react';

import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/core/ui/dropdown-menu';
import { useFocusTrap } from '@/hooks/useFocusTrap';
import { cn } from '@/lib/utils';
import {
  TOUR_START, atStart, boxOf, endOn, hasFronts, inRoom, poseToFit, roomOfView, standIn, tourStep,
  type Stand, type TourAction, type TourHome, type TourMode, type TourObject, type TourState, type TourView,
} from '@/lib/scene/homeTour';
import { levelAt, type PlanLevel } from '@/lib/scene/levels';
import { LIGHT_PRESETS, type LightPreset } from '@/lib/scene/lightPresets';
import { planBounds, planFrame, type PlanOpening, type PlanRoom, type PlanWall } from '@/lib/scene/sceneGeometry';
import type { Pose } from '@/lib/scene/walkthroughTimeline';
import { ChoicesPanel, type TourChoices } from '@/components/features/scenestudio/WalkthroughChoices';
import type { SceneCanvasHandle } from '@/components/features/scenestudio/SceneCanvas';
import { PlanInset } from '@/components/features/scenestudio/PlanInset';
import { PanoramaEntry } from '@/components/features/scenestudio/PanoramaTour';
import type { SightPlan } from '@/lib/scene/panorama';
import { SaveViewForm, ShortcutSheet, ShowControls, useTourShortcuts, type SaveTourView } from '@/components/features/scenestudio/TourShortcuts';

const PlanView2D = lazy(() => import('@/components/features/scenestudio/PlanView2D'));
const PanoramaViewer = lazy(() => import('@/components/features/scenestudio/PanoramaViewer'));

/** How long the camera rests on a saved view before it fades into that view's path-traced 360° picture. */
const PANO_SETTLE_MS = 1800;

interface ExplorePlan {
  name: string;
  rooms: PlanRoom[];
  walls: PlanWall[];
  openings: PlanOpening[];
  objects: Array<TourObject & { id: string; label: string; rotation_deg: number }>;
  views: TourView[];
  levels: PlanLevel[];
  heightM: number;
  shots: Record<string, { image_url: string; camera: Pose }>;
}

export interface Explore {
  on: boolean;
  plan: ExplorePlan;
  sight: SightPlan;
  state: TourState;
  room: PlanRoom | undefined;
  view: TourView | undefined;
  light: LightPreset;
  fronts: boolean;
  canOpenFronts: boolean;
  finished: boolean;
  shot: string | undefined;
  walkRoomId: string | undefined;
  walkFrom: Stand | null;
  start(): void;
  close(): void;
  back(): void;
  go(action: TourAction): void;
  setLight(l: LightPreset): void;
  toggleFronts(): void;
  toggleFinished(): void;
  zoom(step: 1 | -1): void;
  turn(step: 1 | -1): void;
  look(): { position: Pose['position']; facing: Pose['position'] } | null;
  reset(): void;
}

/** Touring the home the page is already showing: same canvas, so nothing is loaded twice. */
export function useExplore(plan: ExplorePlan, canvas: React.RefObject<SceneCanvasHandle>, still: boolean): Explore {
  const { rooms, walls, objects, views, levels, heightM, shots } = plan;
  const frame = useMemo(() => planFrame(planBounds(rooms, walls)), [rooms, walls]);
  const home = useMemo<TourHome>(() => ({ rooms, views, frame }), [rooms, views, frame]);
  const [on, setOn] = useState(false);
  const [state, go] = useReducer((s: TourState, a: TourAction | { type: 'open' }) => (a.type === 'open' ? TOUR_START : tourStep(s, a, home)), TOUR_START);
  const [light, setLight] = useState(LIGHT_PRESETS[0]);
  const [fronts, setFronts] = useState(false);
  const [finished, setFinished] = useState(false);
  const [again, setAgain] = useState(0);
  const { mode, place } = state;
  const room = place.kind === 'room' ? rooms.find((r) => r.id === place.id) : undefined;
  const view = place.kind === 'view' ? views.find((v) => v.id === place.id) : undefined;
  const walking = on && mode === 'walk' && !!room;

  useEffect(() => {
    if (!on) return;
    const roots = [document.documentElement, document.body];
    const prev = roots.map((r) => [r.style.overflow, r.style.scrollbarGutter]);
    roots.forEach((r) => { r.style.overflow = 'hidden'; r.style.scrollbarGutter = 'auto'; });
    return () => roots.forEach((r, i) => { [r.style.overflow, r.style.scrollbarGutter] = prev[i]; });
  }, [on]);

  const walkFrom = useMemo(
    () => (walking && room ? { ...standIn(room, objects, frame, shots[room.id]?.camera) } : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [walking, room, frame, shots, again],
  );

  const place3d = useCallback((aspect: number): Pose => {
    if (view) return view.camera;
    const whole = boxOf(rooms.map((r) => r.outline), frame, 0, heightM);
    const fromEnd = endOn(whole, aspect);
    if (!room) return poseToFit(whole, aspect, fromEnd);
    const storey = levelAt(levels, room.level_index ?? 0);
    const base = storey.elevation_mm / 1000;
    return poseToFit(boxOf([room.outline], frame, base, base + (room.height_mm ?? storey.height_mm) / 1000), aspect, fromEnd);
  }, [view, room, rooms, frame, heightM, levels]);

  const first = useRef(true);
  useEffect(() => {
    if (!on) { first.current = true; return; }
    if (mode !== 'home') return;
    const jump = first.current || still;
    let t = 0;
    const move = () => {
      const c = canvas.current;
      if (!c) { t = window.setTimeout(move, 60); return; }
      first.current = false;
      if (jump) c.setPose(place3d(c.aspect())); else c.flyTo(place3d(c.aspect()));
    };
    t = window.setTimeout(move, 60);
    return () => clearTimeout(t);
  }, [on, mode, place3d, still, again, canvas]);

  const zoom = (step: 1 | -1) => {
    const c = canvas.current;
    if (!c) return;
    const p = c.pose();
    const d = p.position.map((v, i) => v - p.target[i]);
    if (walking) { c.setPose({ ...p, fov: Math.min(90, Math.max(30, p.fov - step * 10)), target: [p.position[0], p.position[1] - 0.5, p.position[2] - 1] }); return; }
    const k = step > 0 ? 0.78 : 1.28;
    const to: Pose = { ...p, position: p.position.map((_, i) => p.target[i] + d[i] * k) as Pose['position'] };
    if (still) c.setPose(to); else c.flyTo(to);
  };

  const sight = useMemo<SightPlan>(() => ({ walls, openings: plan.openings, levels, frame }), [walls, plan.openings, levels, frame]);

  return {
    on, plan, sight, state, room, view, light, fronts, finished, walkFrom,
    canOpenFronts: useMemo(() => {
      const at = room ?? rooms.find((r) => r.id === roomOfView(view, home));
      return hasFronts(at ? objects.filter((o) => inRoom(o, at)) : objects);
    }, [objects, room, rooms, view, home]),
    shot: room && mode !== 'plan' ? shots[room.id]?.image_url : undefined,
    walkRoomId: walking ? room!.id : undefined,
    start: () => { go({ type: 'open' }); setFinished(false); setLight(LIGHT_PRESETS[0]); setFronts(false); setOn(true); },
    close: () => { if (document.fullscreenElement) void document.exitFullscreen(); setOn(false); },
    back: () => { if (finished) setFinished(false); else if (!atStart(state)) { go({ type: 'home' }); if (mode === 'plan') go({ type: 'mode', mode: 'home' }); } else setOn(false); },
    go: (a) => { setFinished(false); go(a); if (a.type !== 'mode') setAgain((n) => n + 1); },
    setLight,
    toggleFronts: () => setFronts((v) => !v),
    toggleFinished: () => setFinished((v) => !v),
    zoom,
    turn: (step) => {
      const c = canvas.current;
      if (!c || walking) return;
      const p = c.pose();
      const [a, s] = [Math.cos(step * 0.26), Math.sin(step * 0.26)];
      const [dx, dz] = [p.position[0] - p.target[0], p.position[2] - p.target[2]];
      const to: Pose = { ...p, position: [p.target[0] + dx * a + dz * s, p.position[1], p.target[2] - dx * s + dz * a] };
      if (still) c.setPose(to); else c.flyTo(to);
    },
    look: () => {
      const c = canvas.current;
      return c ? { position: c.pose().position, facing: c.facing() } : null;
    },
    reset: () => setAgain((n) => n + 1),
  };
}

const PANEL = 'pointer-events-auto rounded-md border border-hairline bg-card/95 shadow-overlay backdrop-blur-sm';
const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const ICON = cn('inline-flex h-10 w-10 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground [&_svg]:h-[18px] [&_svg]:w-[18px]', FOCUS);

const MODES: Array<{ id: TourMode; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'home', label: '3D View', icon: Box }, { id: 'walk', label: 'Walk', icon: Footprints }, { id: 'plan', label: 'Plan', icon: LayoutPanelTop },
];

const coarse = () => typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;

export function exploreHint(mode: TourMode, touch: boolean): string {
  if (mode === 'plan') return '';
  if (mode === 'walk') return touch ? 'Drag to look around. Tap the floor to walk there.' : 'Drag to look. Click the floor or use W A S D to walk.';
  return touch ? 'Drag to turn. Pinch to zoom.' : 'Drag to turn. Scroll to zoom. Double-click a floor to go there.';
}

const Chip: React.FC<{ active: boolean; onClick(): void; children: React.ReactNode }> = ({ active, onClick, children }) => {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (active) ref.current?.scrollIntoView?.({ block: 'nearest', inline: 'center' }); }, [active]);
  return (
    <button ref={ref} type="button" aria-pressed={active} onClick={onClick}
      className={cn('h-10 shrink-0 whitespace-nowrap rounded-sm px-3.5 text-sm transition-colors', FOCUS, active ? 'bg-primary font-semibold text-primary-foreground' : 'text-foreground hover:bg-surface-hover')}>
      {children}
    </button>
  );
};

const PlaceBar: React.FC<{ explore: Explore }> = ({ explore }) => {
  const { plan: { rooms, views }, state: { place }, go } = explore;
  const strip = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ left: false, right: false });
  const measure = useCallback(() => {
    const el = strip.current;
    if (el) setEdge({ left: el.scrollLeft > 4, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 4 });
  }, []);
  useEffect(() => {
    measure();
    const ro = new ResizeObserver(measure);
    if (strip.current) ro.observe(strip.current);
    return () => ro.disconnect();
  }, [measure, rooms, views]);
  const slide = (dir: 1 | -1) => strip.current?.scrollBy({ left: dir * strip.current.clientWidth * 0.7, behavior: 'smooth' });
  const is = (kind: 'room' | 'view', id: string) => place.kind === kind && place.id === id;
  return (
    <nav aria-label="Rooms and Views" className={cn(PANEL, 'flex max-w-full items-center p-1')}>
      {edge.left && <button type="button" className={cn(ICON, 'hidden shrink-0 sm:inline-flex')} aria-label="Scroll Left" onClick={() => slide(-1)}><ChevronLeft /></button>}
      <div ref={strip} onScroll={measure} className="flex min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <Chip active={place.kind === 'home'} onClick={() => go({ type: 'home' })}>Whole Home</Chip>
        {rooms.map((r) => <Chip key={r.id} active={is('room', r.id)} onClick={() => go({ type: 'room', id: r.id })}>{r.name}</Chip>)}
        {views.length > 0 && <span aria-hidden className="mx-2 h-5 w-px shrink-0 bg-hairline" />}
        {views.map((v) => <Chip key={v.id} active={is('view', v.id)} onClick={() => go({ type: 'view', id: v.id })}>{v.name}</Chip>)}
      </div>
      {edge.right && <button type="button" className={cn(ICON, 'hidden shrink-0 sm:inline-flex')} aria-label="Scroll Right" onClick={() => slide(1)}><ChevronRight /></button>}
    </nav>
  );
};

const Toggle: React.FC<{ on: boolean; label: string; icon: React.ReactNode; onClick(): void }> = ({ on, label, icon, onClick }) => (
  <button type="button" aria-pressed={on} aria-label={label} onClick={onClick}
    className={cn('flex h-10 items-center gap-2.5 rounded-sm px-3 text-sm transition-colors [&_svg]:h-[18px] [&_svg]:w-[18px]', FOCUS, on ? 'bg-primary/15 font-medium text-primary' : 'text-foreground hover:bg-surface-hover')}>
    {icon}<span className="hidden sm:inline">{label}</span>
  </button>
);

const LightMenu: React.FC<{ explore: Explore }> = ({ explore }) => (
  <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <button type="button" className={cn(ICON, 'sm:w-auto sm:gap-2 sm:px-3')} aria-label={`Light: ${explore.light.label}`}>
        {explore.light.night ? <Moon /> : <Sun />}<span className="hidden text-sm sm:inline">{explore.light.label}</span>
      </button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" className="min-w-[10rem]">
      {LIGHT_PRESETS.map((l) => (
        <DropdownMenuItem key={l.label} role="menuitemradio" aria-checked={l === explore.light} className="h-9 justify-between" onSelect={() => explore.setLight(l)}>
          {l.label}{l === explore.light && <Check className="h-4 w-4 text-primary" />}
        </DropdownMenuItem>
      ))}
    </DropdownMenuContent>
  </DropdownMenu>
);

const FullScreen: React.FC = () => {
  const [full, setFull] = useState(() => !!document.fullscreenElement);
  useEffect(() => {
    const on = () => setFull(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);
  if (!document.fullscreenEnabled) return null;
  return (
    <button type="button" className={ICON} aria-label={full ? 'Leave Full Screen' : 'Full Screen'}
      onClick={() => void (full ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => undefined)}>
      {full ? <Minimize /> : <Maximize />}
    </button>
  );
};

/** Everything that floats over the home while it is toured. */
export const ExploreTour: React.FC<{ explore: Explore; root: React.RefObject<HTMLDivElement>; ready: boolean; choices: TourChoices | null; saveView?: SaveTourView | null }> = ({ explore, root, ready, choices, saveView = null }) => {
  const { plan, state, room, view, finished } = explore;
  const [choosing, setChoosing] = useState(false);
  const changed = !!choices && Object.keys(choices.picked).length > 0;
  const shot = changed ? undefined : explore.shot;
  const { mode } = state;
  useFocusTrap(root, true);
  const back = useRef(explore.back);
  back.current = explore.back;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) back.current(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const [sheet, setSheet] = useState(false);
  const [saving, setSaving] = useState(false);
  const [bare, setBare] = useState(false);
  const [inset, setInset] = useState(() => typeof window === 'undefined' || window.innerWidth >= 640);
  const canSave = !!saveView && mode !== 'plan';
  useTourShortcuts(explore, {
    sheet: () => { setSaving(false); setSheet((v) => !v); }, inset: () => setInset((v) => !v), chrome: () => setBare((v) => !v),
    save: canSave ? () => { setSheet(false); setBare(false); setSaving(true); } : null,
    closeSheet: sheet ? () => setSheet(false) : saving ? () => setSaving(false) : null,
  });
  const [hint, setHint] = useState(true);
  useEffect(() => { setHint(true); const t = setTimeout(() => setHint(false), 6000); return () => clearTimeout(t); }, [mode]);

  const pano = !changed && mode === 'home' && view?.panorama ? view : undefined;
  const [immersed, setImmersed] = useState(false);
  const [panoReady, setPanoReady] = useState(false);
  useEffect(() => {
    setImmersed(false); setPanoReady(false);
    if (!pano) return;
    const t = setTimeout(() => setImmersed(true), PANO_SETTLE_MS);
    return () => clearTimeout(t);
  }, [pano?.id]); // eslint-disable-line react-hooks/exhaustive-deps -- a new view, not a new object for the same one, restarts the wait
  const photo = immersed && panoReady;

  const title = view?.name ?? room?.name ?? (mode === 'plan' ? 'Floor Plan' : 'Whole Home');
  const tip = exploreHint(mode, coarse());
  const toggles = mode !== 'plan' && (explore.canOpenFronts || shot || choices || pano);
  return (
    <>
      <div role="status" className={cn('absolute inset-0 flex flex-col items-center justify-center gap-3 bg-background text-sm text-muted-foreground transition-opacity duration-500 motion-reduce:transition-none', ready && 'pointer-events-none opacity-0')}>
        {!ready && <><Loader2 className="h-6 w-6 animate-spin motion-reduce:animate-none" />Preparing Your Home</>}
      </div>
      {mode === 'plan' && (
        <div className="absolute inset-0 bg-[#faf9f6] pb-20 pt-32 sm:px-2 sm:pt-20 max-sm:[&_[data-testid=plan-view-2d]>div:nth-child(2)]:hidden">
          <Suspense fallback={<div className="flex h-full items-center justify-center"><Loader2 className="h-5 w-5 animate-spin text-neutral-500" /></div>}>
            <PlanView2D key={`${room?.level_index ?? 'all'}-${!!room}`} rooms={plan.rooms} walls={plan.walls} openings={plan.openings} objects={plan.objects} levels={plan.levels} title={plan.name} level={room?.level_index} focusId={room?.id ?? null} />
          </Suspense>
        </div>
      )}
      {pano && (
        <div data-testid="view-photo" className={cn('absolute inset-0 transition-opacity duration-1000 motion-reduce:transition-none', photo ? 'opacity-100' : 'pointer-events-none opacity-0')}>
          <Suspense fallback={null}>
            <PanoramaViewer key={pano.id} stops={[pano]} startId={pano.id} sight={explore.sight} title={plan.name} startFov={pano.camera.fov} chrome={false}
              onLoaded={() => setPanoReady(true)} onClose={() => setImmersed(false)} />
          </Suspense>
        </div>
      )}
      {finished && shot && <img src={shot} alt={`The finished ${room?.name ?? 'room'}`} className="absolute inset-0 h-full w-full bg-background object-contain" />}

      {bare && <ShowControls onShow={() => setBare(false)} />}
      <div className={cn('pointer-events-none absolute inset-0 flex flex-col justify-between p-3 sm:p-5', bare && 'hidden')}>
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
          <div className={cn(PANEL, 'min-w-0 max-w-full justify-self-start px-4 py-2.5 sm:max-w-[20rem]')} aria-live="polite">
            <p className="truncate text-xs text-muted-foreground">{plan.name}</p>
            <h2 className="truncate font-heading text-lg leading-tight sm:text-2xl">{title}</h2>
            {view?.caption && <p className="mt-0.5 text-sm text-muted-foreground">{view.caption}</p>}
          </div>
          <div role="group" aria-label="How to See the Home" className={cn(PANEL, 'col-span-2 row-start-2 flex justify-self-center p-1 sm:col-span-1 sm:col-start-2 sm:row-start-1')}>
            {MODES.map(({ id, label, icon: Icon }) => (
              <button key={id} type="button" aria-pressed={mode === id} onClick={() => explore.go({ type: 'mode', mode: id })}
                className={cn('flex h-10 items-center gap-2 rounded-sm px-3.5 text-sm transition-colors sm:px-4', FOCUS, mode === id ? 'bg-primary font-semibold text-primary-foreground' : 'text-foreground hover:bg-surface-hover')}>
                <Icon className="h-[18px] w-[18px]" />{label}
              </button>
            ))}
          </div>
          <div className={cn(PANEL, 'flex justify-self-end p-1 sm:col-start-3')}>
            {mode !== 'plan' && <LightMenu explore={explore} />}
            {!changed && <PanoramaEntry views={plan.views} viewId={view?.id} sight={explore.sight} root={root} title={plan.name} />}
            {canSave && <button type="button" className={ICON} aria-label="Save View" aria-keyshortcuts="V" aria-pressed={saving} onClick={() => { setSheet(false); setSaving((v) => !v); }}><Bookmark /></button>}
            {!coarse() && <button type="button" className={cn(ICON, 'max-sm:hidden')} aria-label="Keyboard Shortcuts" aria-keyshortcuts="?" aria-pressed={sheet} onClick={() => { setSaving(false); setSheet((v) => !v); }}><Keyboard /></button>}
            <button type="button" className={cn(ICON, 'max-sm:hidden')} aria-label="Hide Controls" aria-keyshortcuts="H" onClick={() => setBare(true)}><EyeOff /></button>
            <FullScreen />
            <button type="button" className={ICON} aria-label="Close" onClick={explore.close}><X /></button>
          </div>
        </div>

        <div className="flex min-h-0 flex-1 items-center justify-between">
          {toggles ? (
            <div className="flex min-h-0 items-end gap-2 self-stretch py-3">
            <div role="group" aria-label="Show" className={cn(PANEL, 'flex flex-col gap-0.5 self-center p-1', choosing && 'max-sm:self-start')}>
              {choices && <Toggle on={choosing} label="Your Choices" icon={<Palette />} onClick={() => setChoosing((v) => !v)} />}
              {explore.canOpenFronts && <Toggle on={explore.fronts} label="Open Cabinets" icon={<DoorOpen />} onClick={explore.toggleFronts} />}
              {shot && <Toggle on={finished} label="See It Finished" icon={<ImageIcon />} onClick={explore.toggleFinished} />}
              {pano && <Toggle on={photo} label="Photo View" icon={<Orbit />} onClick={() => setImmersed((v) => !(v && panoReady))} />}
            </div>
            {choices && choosing && <ChoicesPanel choices={choices} roomId={room?.id} className={cn(PANEL, 'flex flex-col max-sm:absolute max-sm:inset-x-3 max-sm:bottom-20 max-sm:max-h-[36vh] sm:max-h-full sm:w-72 sm:self-center')} />}
            </div>
          ) : <span />}
          {mode !== 'plan' && !finished && !photo && (
            <div role="group" aria-label="Zoom" className={cn(PANEL, 'flex flex-col p-1', choices && choosing && 'max-sm:hidden')}>
              <button type="button" className={ICON} aria-label="Zoom In" onClick={() => explore.zoom(1)}><Plus /></button>
              <button type="button" className={ICON} aria-label="Zoom Out" onClick={() => explore.zoom(-1)}><Minus /></button>
              <button type="button" className={ICON} aria-label="Reset View" onClick={explore.reset}><RotateCcw /></button>
            </div>
          )}
        </div>

        {(sheet || saving) && (
          <div className="pointer-events-none absolute inset-x-3 top-32 bottom-24 flex items-start justify-center sm:top-24">
            {sheet && <ShortcutSheet walking={mode === 'walk'} canSave={canSave} onClose={() => setSheet(false)} />}
            {saving && saveView && <SaveViewForm save={saveView} suggested={room?.name ?? view?.name ?? plan.name} onDone={() => setSaving(false)} />}
          </div>
        )}

        <div className="flex flex-col items-center gap-2">
          {mode !== 'plan' && !finished && (
            <div className="flex w-full justify-end">
              <PlanInset explore={explore} open={inset} onToggle={() => setInset((v) => !v)} className={inset ? 'w-40 sm:w-56' : 'w-auto'} />
            </div>
          )}
          {tip && !finished && <p className={cn('rounded-sm bg-card/90 px-3 py-1.5 text-center text-xs text-muted-foreground transition-opacity duration-500', !hint && 'opacity-0')}>{tip}</p>}
          <PlaceBar explore={explore} />
        </div>
      </div>
    </>
  );
};
