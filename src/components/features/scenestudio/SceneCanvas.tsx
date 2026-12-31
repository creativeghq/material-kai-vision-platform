import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber/legacy';
import { Edges, OrbitControls, PerformanceMonitor } from '@react-three/drei/legacy';
import { Html } from '@/components/features/scenestudio/SceneHtml';
import { FloorShadows } from '@/components/features/scenestudio/FloorShadows';
import { PlaceGuides, Tape, useTape } from '@/components/features/scenestudio/PlaceGuides';
import { snapPlace, type Placed } from '@/lib/scene/placeSnap';
import {
  ACESFilmicToneMapping, Color, DoubleSide, Material, Mesh, MeshBasicMaterial, OrthographicCamera, Path, Plane, Shape, Vector3,
  type Camera, type Object3D, type Texture, type PerspectiveCamera, type RectAreaLight, type Group, type Scene,
} from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three/addons/controls/OrbitControls.js';
import { Bloom, EffectComposer, ToneMapping, Vignette } from '@react-three/postprocessing';
import { N8AOPostPass } from 'n8ao';
import { ToneMappingMode } from 'postprocessing';
import { Ceiling, DoorOrWindow, FinishMaterial, ObjectShape, RoomLighting, type SlotFinishes } from '@/components/features/scenestudio/sceneDetail';
import { WallTrim } from '@/components/features/scenestudio/archTrimMesh';
import { WET_KINDS, trimFaces } from '@/lib/scene/archTrim';
import { LIVE_FINISH } from '@/lib/scene/photoFinish';
import { wallBehind, type Stand } from '@/lib/scene/homeTour';
import { litRoomAt, type LitRoom } from '@/lib/scene/roomLight';
import { PhotoMode } from '@/components/features/scenestudio/PhotoMode';
import { RestWhenStill } from '@/components/features/scenestudio/RestWhenStill';
import { bakeLight, isBaked, loadLightMap, setBakedLevel, showBakedLight, type Bake } from '@/components/features/scenestudio/bakedLight';
import type { AtlasLayout } from '@/lib/scene/lightmapAtlas';
import { AssetContext } from '@/components/features/scenestudio/assetContext';
import { FITTING_GLOW, FixtureGlow, NightContext } from '@/components/features/scenestudio/fixtures';
import { MeshModel } from '@/components/features/scenestudio/meshModel';
import { BAKED_SURFACES as BAKED_KINDS } from '@/components/features/scenestudio/bakedLight';
import type { Panorama } from '@/components/features/scenestudio/panoramaRender';
import { CabinetViewContext } from '@/components/features/scenestudio/cabinetMesh';
import { EYE_FOV, type Pose } from '@/lib/scene/walkthroughTimeline';
import type { ElevationShot } from '@/lib/scene/kitchenDrawings';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';
import {
  indexSurfaces, objectSlotFinishes, resolveFinish, splashFinish, surfaceKey, partColours, wallFaceFinish, zonesOn, type Finish, type SurfaceTarget,
} from '@/lib/scene/sceneSurfaces';
import type { PartColour } from '@/lib/scene/colourMatch';
import {
  effectiveSize, idColour, openingPlacement, planBounds, planFrame, pointInPolygon, polygonCentroid, rgbToHex,
  rotationToPlan, rotationToScene, toPlan, toScene, walkStep, wallPieces,
  type PlanFrame, type PlanOpening, type PlanRoom, type PlanWall,
} from '@/lib/scene/sceneGeometry';
import type { SceneCamera, SceneFacade, SceneObject, SceneObjectFinish, SceneProduct, SceneRoof, SceneSurface } from '@/services/sceneStudioService';
import { BoundaryMesh, Gate, PoolWater, POOL_DEPTH_M, RoofMesh, SiteGround } from '@/components/features/scenestudio/SceneExterior';
import { isBuildingWall, roofPlan, wallHeightOf, wallRunsOf, type WallRun, type WallSides } from '@/lib/scene/envelope';
import { pickModel, sceneModels, type SceneModel } from '@/services/sceneMaterialsService';
import { levelAt, slabUnder, type PlanLevel } from '@/lib/scene/levels';
import { isLevelStair, stairFootprintPlan, stairHeightAt, stairLayout, stairRise, toStairLocal, type StairLayout } from '@/lib/scene/stairs';

export type SceneTool = 'view' | 'move' | 'turn' | 'measure' | 'remove' | 'paint';

export type PaintScope = 'wall' | 'walls' | 'splash' | 'area';

export interface SceneLabel { key: string; roomId?: string; objectId?: string; title: string; detail?: string }

export interface CameraPose { position: [number, number, number]; target: [number, number, number]; fov: number }

export interface SceneCapture {
  colour: Blob;
  idPass: Blob;
  idMap: Record<string, string>;
  camera: CameraPose;
  width: number;
  height: number;
}

export interface SceneCanvasHandle {
  capture(opts?: { photoFrame?: boolean }): Promise<SceneCapture>;
  /** ID pass only, from the given pose, with the current layout. For object edits on an existing render. */
  captureIdPassAt(pose: CameraPose): Promise<{ idPass: Blob; idMap: Record<string, string> }>;
  /** False while the room the camera stands in is still taking its own light. */
  lit(): boolean;
  /** Lights every wall, floor and ceiling with the path tracer, once; the result is stored and read back while walking. */
  bakeLight(onProgress: (done: number) => void, stop: () => boolean): Promise<Bake>;
  /** Stands at the pose (so its walls and ceilings are the ones shown) and path traces everything around it. */
  panorama(pose: CameraPose, onProgress: (done: number) => void, stop: () => boolean): Promise<Panorama>;
  picture(): Promise<{ blob: Blob; camera: CameraPose }>;
  setPose(pose: CameraPose): void;
  aspect(): number;
  /** Colour and ID pass through an orthographic camera square-on to one kitchen elevation; the view on screen is left as it was. */
  captureOrtho(shot: ElevationShot): Promise<SceneCapture>;
  topView(): void;
  resetView(): void;
  focusRoom(roomId: string, eyeLevel: boolean): void;
  flyTo(pose: CameraPose): void;
  pose(): CameraPose;
  facing(): [number, number, number];
}

interface Props {
  rooms: PlanRoom[];
  walls: PlanWall[];
  openings: PlanOpening[];
  surfaces: SceneSurface[];
  finishes?: SceneObjectFinish[];
  objects: SceneObject[];
  products: Record<string, SceneProduct>;
  defaultWallHeightMm: number;
  viewCamera: SceneCamera | null;
  tool: SceneTool;
  wireframe: boolean;
  selectedId: string | null;
  onSelect(id: string | null): void;
  /** `commit` is false while dragging and true on release, so a drag is ONE undo step. */
  onMoveObject(id: string, patch: Partial<Pick<SceneObject, 'x_mm' | 'y_mm' | 'rotation_deg' | 'room_id'>>, commit: boolean): void;
  onRemoveObject(id: string): void;
  onPaint(target: SurfaceTarget): void;
  paintScope?: PaintScope;
  splashBand?: { fromMm: number; toMm: number };
  photo?: boolean;
  onPhotoProgress?(samples: number, settled: boolean, preparing: boolean): void;
  onFocusRoom?(roomId: string): void;
  walkRoomId?: string | null;
  onWalkEnd?(): void;
  /** A generated GLB mesh per object, drawn in place of its stand-in shape. */
  modelUrls?: Record<string, string>;
  /** Kitchen fronts: 0 closed … 1 open. */
  frontsOpen?: number;
  cabinetHardware?: string | null;
  /** Time of day for the sun, 6–20; null keeps the studio light. */
  sunHour?: number | null;
  /** Dark outside; the lamps, pendants and a ceiling light in every room without one are on. */
  night?: boolean;
  /** Read-only playback (the client walkthrough): camera, wall height and unit rise are read from this ref every frame. */
  script?: React.MutableRefObject<ScriptFrame | null>;
  /** How many furniture models are still loading; a failed one counts as done. */
  onAssets?(pending: number): void;
  /** Once: every furniture model is in, or there is none to wait for. */
  onReady?(): void;
  /** A stored bake of this home; ignored when the surfaces no longer match it. */
  lightmap?: LightMapRef | null;
  /** Names floating over each room; screen-only, never in a capture or a render. */
  labels?: SceneLabel[] | null;
  autoRotate?: boolean;
  /** Trades sharpness for speed on a slow device. */
  adaptive?: boolean;
  levels?: PlanLevel[];
  levelView?: number | 'all';
  roofs?: SceneRoof[];
  facades?: SceneFacade[];
  siteOutline?: Array<[number, number]> | null;
  exterior?: boolean;
  openRoof?: boolean;
  /** Presents the home as a model on a plain stage: wall tops drawn, and what hangs on a lowered wall lowered with it. */
  stage?: SceneStage | null;
  /** Where walking starts and looks; the room's far corner when omitted. */
  walkFrom?: Stand | null;
}

export interface SceneStage { backdrop: string; wallTop: string }

export interface LightMapRef { url: string; intensity: number; atlasSig: string; roomGain?: Record<string, number> | null; layout?: AtlasLayout | null; sunScale?: number | null }

export interface ScriptFrame { pose: Pose; walls: number; objects: number }

const ScriptDriver: React.FC<{ script: React.MutableRefObject<ScriptFrame | null>; walls: React.RefObject<Group>; objects: React.RefObject<Group> }> = ({ script, walls, objects }) => {
  useFrame(({ camera }) => {
    const f = script.current;
    if (!f) return;
    camera.position.set(...f.pose.position);
    camera.lookAt(...f.pose.target);
    const cam = camera as PerspectiveCamera;
    if (Math.abs(cam.fov - f.pose.fov) > 0.01) { cam.fov = f.pose.fov; cam.updateProjectionMatrix(); }
    if (walls.current) walls.current.scale.y = Math.max(0.001, f.walls);
    if (objects.current) { objects.current.scale.y = Math.max(0.001, f.objects); objects.current.visible = f.objects > 0.01; }
  });
  useEffect(() => () => {
    if (walls.current) walls.current.scale.y = 1;
    if (objects.current) { objects.current.scale.y = 1; objects.current.visible = true; }
  }, [walls, objects]);
  return null;
};

/** Shows a stored bake on the surfaces it was made for, and puts the live material back on any surface the moment its shape changes. */
const BakedLight: React.FC<{ lightmap: LightMapRef; ready(): boolean; rooms: LitRoom[] }> = ({ lightmap, ready, rooms }) => {
  const { scene } = useThree();
  const [map, setMap] = useState<Texture | null>(null);
  const shown = useRef(new Map<Mesh, Material | Material[]>());
  const tried = useRef(new WeakMap<object, string>());
  const tick = useRef(0);
  const eye = useRef<{ room: string | null; gain: number; sun: number }>({ room: null, gain: 1, sun: 0 });
  useEffect(() => {
    let live = true;
    loadLightMap(lightmap.url).then((t) => { if (live) setMap(t); else t.dispose(); }).catch(() => undefined);
    return () => { live = false; };
  }, [lightmap.url]);
  useEffect(() => () => {
    for (const [mesh, m] of shown.current) if (isBaked(mesh.material)) mesh.material = m;
    shown.current.clear();
    tried.current = new WeakMap();
    map?.dispose();
  }, [map]);
  useFrame(({ camera }, dt) => {
    if (!map) return;
    const e = eye.current;
    e.room = litRoomAt(rooms, e.room, camera.position.x, camera.position.y, camera.position.z)?.id ?? null;
    const want = (e.room && lightmap.roomGain?.[e.room]) || 1;
    const sunWant = e.room ? 1 : 0;
    if (Math.abs(want - e.gain) > 0.002 || Math.abs(sunWant - e.sun) > 0.002) {
      const k = Math.min(1, dt * 2.5);
      e.gain += (want - e.gain) * k;
      e.sun = Math.abs(sunWant - e.sun) > 0.002 ? e.sun + (sunWant - e.sun) * k : sunWant;
      for (const mesh of shown.current.keys()) for (const m of [mesh.material].flat()) setBakedLevel(m, lightmap.intensity, e.gain, e.sun);
    }
    if ((tick.current++ % 20) !== 0 || !ready()) return;
    for (const [mesh, m] of shown.current) {
      if (mesh.geometry.userData.lightAtlas !== undefined && isBaked(mesh.material)) continue;
      if (isBaked(mesh.material)) mesh.material = m;
      shown.current.delete(mesh);
    }
    const fresh: Array<[object, string]> = [];
    scene.updateMatrixWorld();
    scene.traverse((o) => {
      const m = o as Mesh;
      if (!m.isMesh || !BAKED_KINDS.has(m.userData?.surface) || isBaked(m.material)) return;
      const at = m.matrixWorld.elements.map((v) => v.toFixed(3)).join();
      if (tried.current.get(m.geometry) !== at) fresh.push([m.geometry, at]);
    });
    if (!fresh.length) return;
    fresh.forEach(([g, at]) => tried.current.set(g, at));
    const swapped = showBakedLight(scene, map, lightmap.intensity * eye.current.gain, lightmap.atlasSig, lightmap.layout, lightmap.sunScale == null ? null : { scale: lightmap.sunScale, level: eye.current.gain * eye.current.sun });
    swapped?.forEach((m, mesh) => { if (!isBaked(m)) shown.current.set(mesh, m); });
  });
  return null;
};

/** n8ao directly, not the copy in @react-three/postprocessing; gammaCorrection on blanks the frame. */
const AmbientOcclusion: React.FC = () => {
  const { scene, camera } = useThree();
  const pass = useMemo(() => {
    const p = new N8AOPostPass(scene, camera);
    Object.assign(p.configuration, { aoRadius: 0.5, distanceFalloff: 0.5, intensity: 2.6, halfRes: true, gammaCorrection: false });
    p.setQualityMode('Medium');
    // Its glass passes draw the scene with nearly everything hidden, which would wipe the shadow map.
    const draw = p.render.bind(p);
    p.render = (gl, ...rest) => {
      const auto = gl.shadowMap.autoUpdate;
      gl.shadowMap.autoUpdate = false;
      draw(gl, ...rest);
      gl.shadowMap.autoUpdate = auto;
    };
    return p;
  }, [scene, camera]);
  useEffect(() => () => pass.dispose(), [pass]);
  return <primitive object={pass} />;
};

/** The composer stays mounted (neither it nor N8AO frees its buffers on unmount, so remounting leaked GPU memory on every Photo Mode exit) and holds tone mapping at none; a direct render tone-maps itself. */
const DirectToneMapping: React.FC = () => {
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    const before = gl.toneMapping;
    gl.toneMapping = ACESFilmicToneMapping;
    return () => { gl.toneMapping = before; };
  }, [gl]);
  return null;
};

const MAX_CAPTURE_SIDE = 1536;
const MIN_DPR = 0.75;
const WALL_DEFAULT = '#efebe4';
const FLOOR_DEFAULT = '#a98f6f';
const SELECT_COLOUR = '#ff7a3d';

const KIND_COLOURS: Record<string, string> = {
  sofa: '#8d6e63', armchair: '#a1887f', chair: '#6d4c41', stool: '#6d4c41', dining_table: '#795548', coffee_table: '#795548',
  side_table: '#795548', desk: '#8d6e63', bed: '#d7ccc8', nightstand: '#8d6e63', wardrobe: '#bcaaa4', cabinet: '#bcaaa4',
  shelving: '#a1887f', tv_unit: '#5d4037', tv: '#212121', rug: '#c5a46e', lamp: '#f5f5f5', pendant: '#f5f5f5', plant: '#4c7a3d',
  artwork: '#b0a8a0', mirror: '#cfd8dc', curtain: '#e8e0d4', kitchen_base: '#eceff1', kitchen_wall: '#eceff1',
  kitchen_tall: '#eceff1', island: '#eceff1', appliance: '#9e9e9e', sink: '#e0e0e0', toilet: '#fafafa', bathtub: '#fafafa',
  shower: '#cfd8dc', vanity: '#d7ccc8', stairs: '#a1887f', fireplace: '#8d8d8d', radiator: '#f5f5f5', other: '#9e9aa6',
  pergola: '#8a6a4b', parasol: '#efe6d6', sun_lounger: '#e9e2d4', tree: '#4c7a3d', shrub: '#4c7a3d', planter: '#4c7a3d', garden_light: '#2b2a28',
};

type PlanPoly = Array<[number, number]>;

const shapeOf = (outline: PlanPoly, holes: PlanPoly[], frame: PlanFrame, flip: 1 | -1): Shape => {
  const s = new Shape();
  outline.forEach(([x, y], i) => {
    const [sx, sz] = toScene(x, y, frame);
    if (i === 0) s.moveTo(sx, flip * sz); else s.lineTo(sx, flip * sz);
  });
  s.closePath();
  for (const h of holes) {
    const path = new Path();
    h.forEach(([x, y], i) => {
      const [sx, sz] = toScene(x, y, frame);
      if (i === 0) path.moveTo(sx, flip * sz); else path.lineTo(sx, flip * sz);
    });
    path.closePath();
    s.holes.push(path);
  }
  return s;
};

const NO_HOLES: PlanPoly[] = [];
const SLAB_EDGE = '#dedad3';
const OUTDOOR_DEFAULT: Record<string, string> = {
  lawn: '#6f8f4e', paving: '#c9c1b2', deck: '#9a7653', gravel: '#bdb6a8', planting: '#5d4a38', pool: '#7cc4dc', terrace: '#d2c7b6', driveway: '#a9a59e',
};

const FloorMesh: React.FC<{
  base: number; slabM: number | null; floorHoles: PlanPoly[]; ceilingHoles: PlanPoly[];
  room: PlanRoom; frame: PlanFrame; surface?: SceneSurface; product?: SceneProduct; wireframe: boolean; ceilingHeight: number;
  ceiling: Finish | null; highlightFloor: boolean; highlightCeiling: boolean;
  onPick(e: ThreeEvent<MouseEvent>): void;
  onPickCeiling(e: ThreeEvent<MouseEvent>): void;
  onHover(surface: 'floor' | 'ceiling' | null): void;
  onDouble?(e: ThreeEvent<MouseEvent>): void;
  onAreaDown?(e: ThreeEvent<PointerEvent>): void;
  onAreaMove?(e: ThreeEvent<PointerEvent>): void;
}> = ({ base, slabM, floorHoles, ceilingHoles, room, frame, surface, product, wireframe, ceilingHeight, ceiling, highlightFloor, highlightCeiling, onPick, onPickCeiling, onHover, onDouble, onAreaDown, onAreaMove }) => {
  const shape = useMemo(() => shapeOf(room.outline, floorHoles, frame, -1), [room.outline, floorHoles, frame]);
  const ceilingShape = useMemo(() => shapeOf(room.outline, ceilingHoles, frame, 1), [room.outline, ceilingHoles, frame]);
  const finish = useMemo(() => resolveFinish(surface ?? null, product), [surface, product]);
  const open = !!room.floor_void;
  const outdoor = room.outdoor_kind ?? null;
  if (outdoor) {
    const pool = outdoor === 'pool';
    return (
      <group>
        {pool && <PoolWater outline={room.outline} frame={frame} wireframe={wireframe} />}
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, pool ? -POOL_DEPTH_M : 0.004, 0]} receiveShadow userData={{ surface: 'floor', roomId: room.id }}
          onClick={onPick} onPointerDown={onAreaDown} onPointerMove={onAreaMove} onPointerOver={() => onHover('floor')} onPointerOut={() => onHover(null)}>
          <shapeGeometry args={[shape]} />
          <FinishMaterial role={`zone:${outdoor}`} finish={finish} fallback={OUTDOOR_DEFAULT[outdoor] ?? '#b9b2a6'} w={1} h={1} wireframe={wireframe} highlight={highlightFloor} rough={0.9} />
        </mesh>
      </group>
    );
  }
  return (
    <group>
      {slabM && !open ? (
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -slabM, 0]} castShadow receiveShadow userData={{ slab: true }}>
          <extrudeGeometry args={[shape, { depth: slabM - 0.001, bevelEnabled: false }]} />
          <meshStandardMaterial color={SLAB_EDGE} roughness={0.9} wireframe={wireframe} />
        </mesh>
      ) : null}
      {!open && <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, 0.002, 0]}
        receiveShadow
        userData={{ surface: 'floor', roomId: room.id }}
        onClick={onPick}
        onDoubleClick={onDouble}
        onPointerDown={onAreaDown}
        onPointerMove={onAreaMove}
        onPointerOver={() => onHover('floor')}
        onPointerOut={() => onHover(null)}
      >
        <shapeGeometry args={[shape]} />
        <FinishMaterial role="surface:floor" finish={finish} fallback={FLOOR_DEFAULT} w={1} h={1} wireframe={wireframe} highlight={highlightFloor} rough={0.5} />
      </mesh>}
      <Ceiling height={ceilingHeight} base={base} roomId={room.id} onClick={onPickCeiling} onHover={(on) => onHover(on ? 'ceiling' : null)}>
        <shapeGeometry args={[ceilingShape]} />
        <FinishMaterial role="surface:ceiling" finish={ceiling} fallback="#f4f2ee" w={1} h={1} wireframe={wireframe} highlight={highlightCeiling} side={DoubleSide} />
      </Ceiling>
    </group>
  );
};

const FACADE_DEFAULT = '#efe9df';

interface WallOverlay {
  key: string; finish: Finish | null; fromM: number; toM: number; aFrom: number; aTo: number; lift: number;
  highlight?: boolean; preview?: boolean; onClick?(e: ThreeEvent<MouseEvent>): void;
}

const LOW_WALL_DOT = 0.35;
const wallIsLow = (camera: Camera, centre: Vector3, outward: Vector3, base: number, tmp: Vector3) =>
  tmp.copy(camera.position).sub(centre).setY(0).normalize().dot(outward) > LOW_WALL_DOT && camera.position.y - base > 1.9;

function outwardOf(wall: PlanWall, exterior: WallSides['exterior']): Vector3 {
  const len = Math.hypot(wall.x2_mm - wall.x1_mm, wall.y2_mm - wall.y1_mm) || 1;
  const sign = exterior === 'plus' ? 1 : exterior === 'minus' ? -1 : 0;
  return new Vector3((-(wall.y2_mm - wall.y1_mm) / len) * sign, 0, ((wall.x2_mm - wall.x1_mm) / len) * sign);
}

const OnWall: React.FC<{ wall: PlanWall | undefined; sides: WallSides | undefined; base: number; centre: Vector3; children: React.ReactNode }> = ({ wall, sides, base, centre, children }) => {
  const group = useRef<Group>(null);
  const outward = useMemo(() => (wall && sides?.exterior ? outwardOf(wall, sides.exterior) : null), [wall, sides?.exterior]);
  const tmp = useMemo(() => new Vector3(), []);
  useFrame(({ camera }) => { if (group.current) group.current.visible = !outward || !wallIsLow(camera, centre, outward, base, tmp); });
  return <group ref={group}>{children}</group>;
};

const WallMesh: React.FC<{
  top?: string;
  wall: PlanWall; openings: PlanOpening[]; frame: PlanFrame; heightMm: number; sides: WallRun; base: number; facade: Finish | null; wetRooms: ReadonlySet<string>;
  finishOf(roomId: string | null): Finish | null; overlaysOf(roomId: string | null): WallOverlay[];
  highlightOf(roomId: string | null): boolean;
  wireframe: boolean; cutaway: boolean; centre: Vector3;
  onPick(e: ThreeEvent<MouseEvent>, roomId: string | null): void;
  onHover(roomId: string | null): void;
  onAreaDown?(e: ThreeEvent<PointerEvent>, roomId: string | null): void;
  onAreaMove?(e: ThreeEvent<PointerEvent>, roomId: string | null): void;
}> = ({ wall, openings, frame, heightMm, sides, base, facade, wetRooms, finishOf, overlaysOf, highlightOf, wireframe, cutaway, centre, onPick, onHover, onAreaDown, onAreaMove, top = WALL_DEFAULT }) => {
  const pieces = useMemo(() => wallPieces(wall, openings, frame, heightMm, sides), [wall, openings, frame, heightMm, sides]);
  const faces = useMemo(() => trimFaces(sides, wetRooms), [sides, wetRooms]);
  const [low, setLow] = useState(false);
  const outward = useMemo(() => outwardOf(wall, sides.exterior), [wall, sides.exterior]);
  const tmp = useMemo(() => new Vector3(), []);
  useFrame(({ camera }) => {
    if (!cutaway || sides.exterior === null) { if (low) setLow(false); return; }
    const shouldBeLow = wallIsLow(camera, centre, outward, base, tmp);
    if (shouldBeLow !== low) setLow(shouldBeLow);
  });
  const plusFinish = finishOf(sides.plus);
  const minusFinish = finishOf(sides.minus);
  const plusOverlays = overlaysOf(sides.plus);
  const minusOverlays = overlaysOf(sides.minus);
  const plusLit = highlightOf(sides.plus);
  const minusLit = highlightOf(sides.minus);
  const sideOf = (e: ThreeEvent<PointerEvent | MouseEvent>) => {
    const idx = e.face?.materialIndex;
    return idx === 4 ? sides.plus : idx === 5 ? sides.minus : (sides.plus ?? sides.minus);
  };
  const cap = 0.12;
  return (
    <group>
      <WallTrim wall={wall} openings={openings} frame={frame} heightMm={heightMm} run={sides} faces={faces} wireframe={wireframe} visible={!low} />
      {pieces.map((p, i) => {
        const h = low ? Math.min(p.height, Math.max(0, cap - (p.center[1] - p.height / 2))) : p.height;
        if (h <= 0.001) return null;
        const y = low ? (p.center[1] - p.height / 2) + h / 2 : p.center[1];
        return (
          <React.Fragment key={i}>
          <mesh
            position={[p.center[0], y, p.center[2]]}
            rotation={[0, p.rotationY, 0]}
            castShadow
            receiveShadow
            userData={{ surface: 'walls', wallId: wall.id }}
            onClick={(e) => onPick(e, sideOf(e))}
            onPointerDown={(e) => onAreaDown?.(e, sideOf(e))}
            onPointerMove={(e) => { onHover(sideOf(e)); onAreaMove?.(e, sideOf(e)); }}
            onPointerOut={() => onHover(null)}
          >
            <boxGeometry args={[p.length, h, p.thickness]} />
            <meshStandardMaterial attach="material-0" color={WALL_DEFAULT} roughness={0.95} wireframe={wireframe} />
            <meshStandardMaterial attach="material-1" color={WALL_DEFAULT} roughness={0.95} wireframe={wireframe} />
            <meshStandardMaterial attach="material-2" color={low && top === WALL_DEFAULT ? '#ffffff' : top} roughness={0.95} wireframe={wireframe} />
            <meshStandardMaterial attach="material-3" color={WALL_DEFAULT} roughness={0.95} wireframe={wireframe} />
            {sides.exterior === 'plus'
              ? <FinishMaterial attach="material-4" finish={facade} role="surface:facade" fallback={FACADE_DEFAULT} w={p.length} h={h} offX={p.start} offY={p.bottom + base} wireframe={wireframe} />
              : <FinishMaterial attach="material-4" finish={plusFinish} fallback={WALL_DEFAULT} w={p.length} h={h} offX={p.start} offY={p.bottom} wireframe={wireframe} highlight={plusLit} />}
            {sides.exterior === 'minus'
              ? <FinishMaterial attach="material-5" finish={facade} role="surface:facade" fallback={FACADE_DEFAULT} w={p.length} h={h} offX={p.wallLength - p.start - p.length} offY={p.bottom + base} wireframe={wireframe} />
              : <FinishMaterial attach="material-5" finish={minusFinish} fallback={WALL_DEFAULT} w={p.length} h={h} offX={p.wallLength - p.start - p.length} offY={p.bottom} wireframe={wireframe} highlight={minusLit} />}
          </mesh>
          {!low && ([[plusOverlays, 1, sides.plus], [minusOverlays, -1, sides.minus]] as const).flatMap(([list, dir, roomId]) => list.map((o) => {
            const lo = Math.max(o.fromM, p.bottom);
            const hi = Math.min(o.toM, p.bottom + p.height);
            const a0 = Math.max(o.aFrom, p.start);
            const a1 = Math.min(o.aTo, p.start + p.length);
            if (hi - lo < 0.01 || a1 - a0 < 0.01) return null;
            const lx = (a0 + a1) / 2 - (p.start + p.length / 2);
            const along = dir === 1 ? a0 : p.wallLength - a1;
            return (
              <group key={`${dir}-${o.key}`} position={[p.center[0], 0, p.center[2]]} rotation={[0, p.rotationY, 0]}>
                <mesh
                  position={[lx, (lo + hi) / 2, dir * (p.thickness / 2 + o.lift)]}
                  rotation={[0, dir === 1 ? 0 : Math.PI, 0]}
                  castShadow={!o.preview}
                  receiveShadow
                  userData={o.preview ? { helper: true } : { surface: 'zone', wallId: wall.id }}
                  onClick={(e) => { if (o.onClick) o.onClick(e); else onPick(e, roomId); }}
                  onPointerDown={(e) => onAreaDown?.(e, roomId)}
                  onPointerMove={(e) => { e.stopPropagation(); onHover(roomId); onAreaMove?.(e, roomId); }}
                  onPointerOut={() => onHover(null)}
                >
                  <boxGeometry args={[a1 - a0, hi - lo, 0.006]} />
                  {o.preview
                    ? <meshBasicMaterial attach="material" color="#3d7bff" transparent opacity={0.35} depthWrite={false} />
                    : <FinishMaterial attach="material" finish={o.finish} fallback={WALL_DEFAULT} w={a1 - a0} h={hi - lo} offX={along} offY={lo} wireframe={wireframe} highlight={o.highlight ?? highlightOf(roomId)} />}
                </mesh>
              </group>
            );
          }))}
          </React.Fragment>
        );
      })}
    </group>
  );
};

const WOOD_TREAD = '#9c7550';

const StairMesh: React.FC<{ layout: StairLayout; colour: string; finish?: Finish | null; wireframe: boolean; userData: Record<string, unknown> }> = ({ layout, colour, finish = null, wireframe, userData }) => (
  <group>
    {layout.blocks.map((b, i) => {
      const h = (b.y1 - b.y0) / 1000;
      if (h <= 0.001) return null;
      const step = b.kind === 'tread' || b.kind === 'landing';
      return (
        <mesh key={i} position={[b.cx / 1000, (b.y0 + b.y1) / 2000, b.cz / 1000]} rotation={[0, b.rot, 0]} castShadow receiveShadow userData={userData}>
          <boxGeometry args={[b.sx / 1000, h, b.sz / 1000]} />
          {step
            ? <FinishMaterial finish={finish} fallback={colour} w={b.sx / 1000} h={b.sz / 1000} wireframe={wireframe} role="kind:stairs" rough={0.55} />
            : <meshStandardMaterial color={b.kind === 'column' ? '#3b3a38' : '#f2efe9'} roughness={b.kind === 'column' ? 0.4 : 0.85} metalness={b.kind === 'column' ? 0.5 : 0} wireframe={wireframe} />}
        </mesh>
      );
    })}
  </group>
);

const OpeningMesh: React.FC<{ wall: PlanWall; opening: PlanOpening; frame: PlanFrame; wireframe: boolean; outside: 1 | -1 | 0 }> = ({ wall, opening, frame, wireframe, outside }) => {
  const p = useMemo(() => openingPlacement(wall, opening, frame), [wall, opening, frame]);
  const thickness = Math.max(wall.thickness_mm, 20) / 1000;
  if (opening.kind === 'opening') return null;
  if (opening.kind === 'gate') return <group position={p.center} rotation={[0, p.rotationY, 0]}><Gate width={p.width} height={p.height} wireframe={wireframe} /></group>;
  return (
    <group position={p.center} rotation={[0, p.rotationY, 0]}>
      <DoorOrWindow kind={opening.kind === 'window' ? 'window' : 'door'} width={p.width} height={p.height} depth={thickness} wireframe={wireframe} outside={outside} />
    </group>
  );
};

const ObjectMesh: React.FC<{
  obj: SceneObject; idHex: string; frame: PlanFrame; product?: SceneProduct; selected: boolean; wireframe: boolean;
  tool: SceneTool; floorPlane: Plane; controls: React.MutableRefObject<OrbitControlsImpl | null>;
  onSelect(): void; onMove: Props['onMoveObject']; onRemove(): void; modelUrl?: string; finishes?: SlotFinishes;
  base: number; stair?: StairLayout | null; snap(obj: SceneObject, x_mm: number, y_mm: number): { x_mm: number; y_mm: number };
}> = ({ obj, idHex, frame, product, selected, wireframe, tool, floorPlane, controls, onSelect, onMove, onRemove, modelUrl, finishes, base, stair, snap }) => {
  const size = effectiveSize(obj, product);
  const w = stair ? stair.footprint.w / 1000 : size.width_mm / 1000;
  const d = stair ? stair.footprint.d / 1000 : size.depth_mm / 1000;
  const h = stair ? stair.riseMm / 1000 : size.height_mm / 1000;
  const elev = base + (stair ? 0 : (obj.elevation_mm ?? 0) / 1000);
  const [x, z] = toScene(obj.x_mm, obj.y_mm, frame);
  const colour = obj.colour_hex ?? KIND_COLOURS[obj.kind] ?? KIND_COLOURS.other;
  const drag = useRef<{ dx: number; dz: number; startAngle: number; startRot: number; last: Partial<SceneObject> } | null>(null);
  const hit = useMemo(() => new Vector3(), []);
  const colourKey = JSON.stringify(partColours(obj, finishes));
  const colours = useMemo(() => JSON.parse(colourKey) as PartColour[], [colourKey]);

  const begin = (e: ThreeEvent<PointerEvent>) => {
    if (tool !== 'move' && tool !== 'turn') return;
    e.stopPropagation();
    onSelect();
    if (!e.ray.intersectPlane(floorPlane, hit)) return;
    (e.target as Element | null)?.setPointerCapture?.(e.pointerId);
    if (controls.current) controls.current.enabled = false;
    drag.current = {
      dx: hit.x - x, dz: hit.z - z,
      startAngle: Math.atan2(hit.z - z, hit.x - x),
      startRot: rotationToScene(obj.rotation_deg),
      last: {},
    };
  };
  const moveDrag = (e: ThreeEvent<PointerEvent>) => {
    const s = drag.current;
    if (!s || !e.ray.intersectPlane(floorPlane, hit)) return;
    e.stopPropagation();
    if (tool === 'move') {
      const [px, py] = toPlan(hit.x - s.dx, hit.z - s.dz, frame);
      const free = { x_mm: Math.round(px / 10) * 10, y_mm: Math.round(py / 10) * 10 };
      s.last = e.shiftKey || stair ? free : snap(obj, free.x_mm, free.y_mm);
    } else {
      const angle = Math.atan2(hit.z - z, hit.x - x);
      let deg = rotationToPlan(s.startRot - (angle - s.startAngle));
      if (!e.shiftKey) deg = (Math.round(deg / 15) * 15) % 360;
      s.last = { rotation_deg: deg };
    }
    onMove(obj.id, s.last, false);
  };
  const end = (e: ThreeEvent<PointerEvent>) => {
    const s = drag.current;
    if (!s) return;
    drag.current = null;
    (e.target as Element | null)?.releasePointerCapture?.(e.pointerId);
    if (controls.current) controls.current.enabled = true;
    if (Object.keys(s.last).length) onMove(obj.id, s.last, true);
  };

  const body = (() => {
    const edges = selected ? <Edges {...{ userData: { helper: true } }} color={SELECT_COLOUR} lineWidth={2} /> : null;
    const common = { castShadow: true, receiveShadow: true, userData: { objectId: obj.id, idHex } };
    const shape = stair
      ? <StairMesh layout={stair} colour={obj.colour_hex ?? WOOD_TREAD} finish={finishes?.body ?? null} wireframe={wireframe} userData={common.userData} />
      : <ObjectShape kind={obj.kind} w={w} d={d} h={h} colour={colour} wireframe={wireframe} common={common} finishes={finishes} layout={obj.kitchen_layout} elevated={obj.elevation_mm > 300} />;
    return (
      <group>
        <mesh userData={common.userData} position={[0, h / 2, 0]}>
          <boxGeometry args={[w, h, d]} />
          <meshBasicMaterial visible={false} />
          {edges}
        </mesh>
        {modelUrl && !wireframe && !stair
          ? <MeshModel url={modelUrl} w={w} d={d} h={h} objectId={obj.id} idHex={idHex} colours={colours} keep={<FixtureGlow kind={obj.kind} w={w} h={h} />}>{shape}</MeshModel>
          : shape}
      </group>
    );
  })();

  return (
    <group
      position={[x, elev, z]}
      rotation={[0, rotationToScene(obj.rotation_deg), 0]}
      onClick={(e) => {
        if (tool === 'measure') return;
        e.stopPropagation();
        if (tool === 'remove') onRemove(); else onSelect();
      }}
      onPointerDown={begin}
      onPointerMove={moveDrag}
      onPointerUp={end}
    >
      {body}
    </group>
  );
};

const MAX_ID_COLOURS = 120;

function surfaceIdKey(u: Record<string, unknown> | undefined): string | null {
  if (!u) return null;
  if ((u.surface === 'walls' || u.surface === 'zone') && typeof u.wallId === 'string') return `wall:${u.wallId}`;
  if ((u.surface === 'floor' || u.surface === 'zone') && typeof u.roomId === 'string') return `floor:${u.roomId}`;
  if (u.surface === 'ceiling' && typeof u.ceilingRoom === 'string') return `ceiling:${u.ceilingRoom}`;
  return null;
}

const Bridge = forwardRef<SceneCanvasHandle, {
  controls: React.MutableRefObject<OrbitControlsImpl | null>; span: number; initial: CameraPose; idHexById: Record<string, string>;
  rooms: PlanRoom[]; frame: PlanFrame; lit: React.MutableRefObject<boolean>; wallsUp(): boolean;
  baseOf(levelIndex: number | undefined): number; topBase: number; ceilingOf(room: PlanRoom): number;
  indoorAt(x: number, y: number, z: number): boolean;
}>(({ controls, span, initial, idHexById, rooms, frame, lit, wallsUp, baseOf, topBase, ceilingOf, indoorAt }, ref) => {
  const { gl, scene, camera, size } = useThree();
  const flight = useRef<{ from: CameraPose; to: CameraPose; t: number } | null>(null);

  const setPose = (pose: CameraPose) => {
    camera.position.set(...pose.position);
    (camera as PerspectiveCamera).fov = pose.fov;
    (camera as PerspectiveCamera).updateProjectionMatrix();
    controls.current?.target.set(...pose.target);
    controls.current?.update();
    camera.lookAt(...pose.target);
  };
  const currentPose = (): CameraPose => {
    const t = controls.current?.target ?? new Vector3();
    return { position: camera.position.toArray() as [number, number, number], target: [t.x, t.y, t.z], fov: (camera as PerspectiveCamera).fov };
  };

  const flyTo = (to: CameraPose) => { flight.current = { from: currentPose(), to, t: 0 }; };
  useFrame((_, delta) => {
    const f = flight.current;
    if (!f) return;
    f.t = Math.min(1, f.t + delta / 0.9);
    const k = f.t < 0.5 ? 4 * f.t ** 3 : 1 - (-2 * f.t + 2) ** 3 / 2;
    const mix = (a: number[], b: number[]) => a.map((v, i) => v + (b[i] - v) * k) as [number, number, number];
    setPose({ position: mix(f.from.position, f.to.position), target: mix(f.from.target, f.to.target), fov: f.from.fov + (f.to.fov - f.from.fov) * k });
    if (f.t >= 1) flight.current = null;
  });

  const roomPose = (roomId: string, eyeLevel: boolean): CameraPose | null => {
    const room = rooms.find((r) => r.id === roomId);
    if (!room || room.outline.length < 3) return null;
    const pts = room.outline.map(([x, y]) => toScene(x, y, frame));
    const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length;
    const cz = pts.reduce((a, p) => a + p[1], 0) / pts.length;
    const y0 = baseOf(room.level_index);
    if (eyeLevel) {
      const far = pts.reduce((best, p) => (Math.hypot(p[0] - cx, p[1] - cz) > Math.hypot(best[0] - cx, best[1] - cz) ? p : best), pts[0]);
      return { position: [cx + (far[0] - cx) * 0.72, y0 + 1.6, cz + (far[1] - cz) * 0.72], target: [cx, y0 + 1.1, cz], fov: EYE_FOV };
    }
    const w = Math.max(...pts.map((p) => p[0])) - Math.min(...pts.map((p) => p[0]));
    const d = Math.max(...pts.map((p) => p[1])) - Math.min(...pts.map((p) => p[1]));
    const s = Math.max(w, d, 2);
    return { position: [cx + s * 0.7, y0 + s * 1.15, cz + s * 0.85], target: [cx, y0 + 0.3, cz], fov: 45 };
  };

  const snapshot = (smooth: boolean): HTMLCanvasElement => {
    const src = gl.domElement;
    const scale = Math.min(1, MAX_CAPTURE_SIDE / Math.max(src.width, src.height));
    const out = document.createElement('canvas');
    out.width = Math.round(src.width * scale);
    out.height = Math.round(src.height * scale);
    const ctx = out.getContext('2d')!;
    ctx.imageSmoothingEnabled = smooth;
    ctx.drawImage(src, 0, 0, out.width, out.height);
    return out;
  };
  const toBlob = (c: HTMLCanvasElement, type: string) =>
    new Promise<Blob>((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('Capture failed'))), type, 0.92));

  const withHelpersHidden = <T,>(fn: () => T): T => {
    const hidden: Object3D[] = [];
    scene.traverse((o) => { if (o.userData?.helper && o.visible) { hidden.push(o); o.visible = false; } });
    try { return fn(); } finally { hidden.forEach((o) => { o.visible = true; }); }
  };

  const renderIdPass = (cam: Camera = camera): HTMLCanvasElement => {
    const swapped: Array<[Mesh, Material | Material[]]> = [];
    const black = new MeshBasicMaterial({ color: '#000000', toneMapped: false });
    const made: Material[] = [black];
    const prevBackground = scene.background;
    const prevFog = scene.fog;
    const shadows: Object3D[] = [];
    scene.traverse((o) => { if (o.userData?.contactShadow && o.visible) { shadows.push(o); o.visible = false; } });
    scene.traverse((o) => {
      const mesh = o as Mesh;
      if (!mesh.isMesh || mesh.userData?.contactShadow) return;
      swapped.push([mesh, mesh.material]);
      const hex = idHexById[(mesh.userData?.objectId as string | undefined) ?? surfaceIdKey(mesh.userData) ?? ''] ?? null;
      if (hex) {
        const m = new MeshBasicMaterial({ color: new Color(hex), toneMapped: false, side: DoubleSide });
        made.push(m);
        mesh.material = m;
      } else {
        mesh.material = black;
      }
    });
    scene.background = new Color('#000000');
    scene.fog = null;
    try {
      gl.render(scene, cam);
      return snapshot(false);
    } finally {
      swapped.forEach(([mesh, mat]) => { mesh.material = mat; });
      shadows.forEach((o) => { o.visible = true; });
      made.forEach((m) => m.dispose());
      scene.background = prevBackground;
      scene.fog = prevFog;
      gl.render(scene, camera);
    }
  };

  const idMap = () => Object.fromEntries(Object.entries(idHexById).map(([id, hex]) => [hex, id]));

  useImperativeHandle(ref, () => ({
    async capture(opts) {
      const photoCanvas = opts?.photoFrame ? snapshot(true) : null;
      const { colourCanvas, idCanvas } = photoCanvas
        ? { colourCanvas: photoCanvas, idCanvas: withHelpersHidden(() => renderIdPass()) }
        : withHelpersHidden(() => {
          const tone = gl.toneMapping;
          gl.toneMapping = ACESFilmicToneMapping;
          gl.render(scene, camera);
          gl.toneMapping = tone;
          return { colourCanvas: snapshot(true), idCanvas: renderIdPass() };
        });
      return {
        colour: await toBlob(colourCanvas, 'image/jpeg'),
        idPass: await toBlob(idCanvas, 'image/png'),
        idMap: idMap(),
        camera: currentPose(),
        width: colourCanvas.width,
        height: colourCanvas.height,
      };
    },
    aspect() { return gl.domElement.width / Math.max(1, gl.domElement.height); },
    async captureOrtho(shot) {
      const [px, pz] = toScene(shot.position[0], shot.position[1], frame);
      const [tx, tz] = toScene(shot.target[0], shot.target[1], frame);
      const y = shot.eye_mm / 1000;
      const cam = new OrthographicCamera(-shot.half_w_mm / 1000, shot.half_w_mm / 1000, shot.half_h_mm / 1000, -shot.half_h_mm / 1000, shot.near_mm / 1000, shot.far_mm / 1000);
      cam.position.set(px, y, pz);
      cam.up.set(0, 1, 0);
      cam.lookAt(tx, y, tz);
      cam.updateProjectionMatrix();
      cam.updateMatrixWorld();
      const { colourCanvas, idCanvas } = withHelpersHidden(() => {
        const tone = gl.toneMapping;
        gl.toneMapping = ACESFilmicToneMapping;
        gl.render(scene, cam);
        gl.toneMapping = tone;
        const colourCanvas = snapshot(true);
        const idCanvas = renderIdPass(cam);
        return { colourCanvas, idCanvas };
      });
      return {
        colour: await toBlob(colourCanvas, 'image/jpeg'),
        idPass: await toBlob(idCanvas, 'image/png'),
        idMap: idMap(),
        camera: { position: [px, y, pz], target: [tx, y, tz], fov: 0 },
        width: colourCanvas.width,
        height: colourCanvas.height,
      };
    },
    async captureIdPassAt(pose) {
      const before = currentPose();
      setPose(pose);
      try {
        const idCanvas = withHelpersHidden(() => renderIdPass());
        return { idPass: await toBlob(idCanvas, 'image/png'), idMap: idMap() };
      } finally {
        setPose(before);
      }
    },
    lit() { return lit.current; },
    async bakeLight(onProgress, stop) {
      if (!wallsUp()) throw new Error('Wait until the walls are up.');
      return bakeLight(gl, scene, rooms.filter((r) => r.outline.length > 2 && !r.outdoor_kind && !r.floor_void).map((r) => ({
        id: r.id, outline: r.outline.map(([x, y]) => toScene(x, y, frame)), floorY: baseOf(r.level_index), ceilingY: baseOf(r.level_index) + ceilingOf(r),
      })), onProgress, stop);
    },
    async panorama(pose, onProgress, stop) {
      if (!wallsUp()) throw new Error('Wait until the walls are up.');
      flight.current = null;
      setPose(pose);
      for (let i = 0; i < 8; i++) await new Promise((r) => requestAnimationFrame(r));
      const at = new Vector3(...pose.position);
      const { renderPanorama } = await import('@/components/features/scenestudio/panoramaRender');
      return renderPanorama(gl, scene as Scene, at, { indoor: indoorAt(at.x, at.y, at.z), onProgress, stop });
    },
    async picture() {
      const src = gl.domElement;
      const out = document.createElement('canvas');
      out.width = src.width; out.height = src.height;
      const ctx = out.getContext('2d')!;
      const traced = (scene.userData.tracedPicture as (() => Promise<Blob>) | undefined)?.();
      if (traced) { const under = await createImageBitmap(await traced); ctx.drawImage(under, 0, 0, out.width, out.height); under.close(); }
      ctx.drawImage(src, 0, 0);
      return { blob: await toBlob(out, 'image/jpeg'), camera: currentPose() };
    },
    setPose(pose) { flight.current = null; setPose(pose); },
    topView() { flyTo({ position: [0, topBase + span * 1.35, 0.01], target: [0, topBase, 0], fov: 45 }); },
    resetView() { flyTo(initial); },
    focusRoom(roomId, eyeLevel) { const pose = roomPose(roomId, eyeLevel); if (pose) flyTo(pose); },
    flyTo(pose) { flyTo(pose); },
    pose() { return currentPose(); },
    facing() { return camera.getWorldDirection(new Vector3()).toArray() as [number, number, number]; },
  }), [gl, scene, camera, size, idHexById, span, initial, rooms, frame, baseOf, topBase, indoorAt]);

  return null;
});
Bridge.displayName = 'SceneCanvasBridge';

interface WalkStair { obj: SceneObject; layout: StairLayout; lower: number; upper: number }

/** First-person walking: WASD or arrows, drag to look, click the floor to glide there; walls block, doors let you through, stairs climb. */
const WalkController: React.FC<{
  start: [number, number]; facing: [number, number]; walls: PlanWall[]; openings: PlanOpening[]; frame: PlanFrame;
  controls: React.MutableRefObject<OrbitControlsImpl | null>; onExit(): void;
  startLevel: number; baseOf(levelIndex: number | undefined): number; stairs: WalkStair[];
  voids: Array<{ level: number; outline: Array<[number, number]> }>;
}> = ({ start, facing, walls, openings, frame, controls, onExit, startLevel, baseOf, stairs, voids }) => {
  const { camera, gl } = useThree();
  const keys = useRef(new Set<string>());
  const look = useRef({ yaw: 0, pitch: 0 });
  const glide = useRef<[number, number] | null>(null);
  const level = useRef(startLevel);
  const exitRef = useRef(onExit);
  exitRef.current = onExit;
  const EYE = 1.6;
  const wallsOn = useMemo(() => {
    const by = new Map<number, PlanWall[]>();
    for (const w of walls) { const k = w.level_index ?? 0; by.set(k, [...(by.get(k) ?? []), w]); }
    return by;
  }, [walls]);
  const onStair = (px: number, py: number) => {
    for (const st of stairs) {
      if (st.lower !== level.current && st.upper !== level.current) continue;
      const [lx, lz] = toStairLocal(px, py, st.obj);
      const hit = stairHeightAt(st.layout, lx, lz);
      if (hit) return { st, ...hit };
    }
    return null;
  };

  useEffect(() => {
    const orbit = controls.current;
    if (orbit) orbit.enabled = false;
    level.current = startLevel;
    camera.position.set(start[0], baseOf(startLevel) + EYE, start[1]);
    look.current = { yaw: Math.atan2(-(facing[0] - start[0]), -(facing[1] - start[1])), pitch: -0.05 };
    (camera as PerspectiveCamera).fov = EYE_FOV;
    (camera as PerspectiveCamera).updateProjectionMatrix();

    const el = gl.domElement;
    let drag: { x: number; y: number; moved: boolean } | null = null;
    const onDown = (e: PointerEvent) => { drag = { x: e.clientX, y: e.clientY, moved: false }; el.setPointerCapture?.(e.pointerId); };
    const onMove = (e: PointerEvent) => {
      if (!drag) return;
      const dx = e.clientX - drag.x; const dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      look.current.yaw -= dx * 0.004;
      look.current.pitch = Math.max(-1.2, Math.min(1.2, look.current.pitch - dy * 0.004));
      drag.x = e.clientX; drag.y = e.clientY;
    };
    const onUp = (e: PointerEvent) => {
      const wasClick = drag && !drag.moved;
      drag = null;
      if (!wasClick) return;
      const r = el.getBoundingClientRect();
      const ndc = new Vector3(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1, 0.5).unproject(camera);
      const dir = ndc.sub(camera.position).normalize();
      if (dir.y >= -0.01) return;
      const t = -(camera.position.y - baseOf(level.current)) / dir.y;
      glide.current = [camera.position.x + dir.x * t, camera.position.z + dir.z * t];
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'Escape') { exitRef.current(); return; }
      const k = e.key.toLowerCase();
      if (['w', 'a', 's', 'd', 'q', 'e', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'shift'].includes(k)) {
        e.preventDefault();
        if (e.type === 'keydown') keys.current.add(k); else keys.current.delete(k);
        glide.current = null;
      }
    };
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    return () => {
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
      keys.current.clear();
      if (orbit) {
        const ahead = new Vector3(0, 0, -2).applyEuler(camera.rotation).add(camera.position);
        orbit.target.set(ahead.x, Math.max(0.5, ahead.y), ahead.z);
        orbit.enabled = true;
        orbit.update();
      }
    };
  }, [camera, gl, controls, start, facing, startLevel, baseOf]);

  useFrame((_, dt) => {
    const k = keys.current;
    if (k.has('q') !== k.has('e')) look.current.yaw += (k.has('q') ? 1.6 : -1.6) * Math.min(dt, 0.05);
    const { yaw, pitch } = look.current;
    let mx = 0; let mz = 0;
    if (k.has('w') || k.has('arrowup')) mz -= 1;
    if (k.has('s') || k.has('arrowdown')) mz += 1;
    if (k.has('a') || k.has('arrowleft')) mx -= 1;
    if (k.has('d') || k.has('arrowright')) mx += 1;
    const speed = (k.has('shift') ? 3 : 1.4) * Math.min(dt, 0.05);
    let nx = camera.position.x; let nz = camera.position.z;
    if (mx || mz) {
      const len = Math.hypot(mx, mz);
      const sx = (mx / len) * speed; const sz = (mz / len) * speed;
      nx += sx * Math.cos(yaw) + sz * Math.sin(yaw);
      nz += -sx * Math.sin(yaw) + sz * Math.cos(yaw);
    } else if (glide.current) {
      const [gx, gz] = glide.current;
      const dx = gx - nx; const dz = gz - nz; const dist = Math.hypot(dx, dz);
      if (dist < 0.05) glide.current = null;
      else { const step = Math.min(dist, 1.6 * Math.min(dt, 0.05)); nx += (dx / dist) * step; nz += (dz / dist) * step; }
    }
    let x = camera.position.x; let z = camera.position.z;
    if (nx !== x || nz !== z) {
      const from = toPlan(x, z, frame);
      const to = toPlan(nx, nz, frame);
      const climbing = onStair(to[0], to[1]);
      const stepped = climbing ? to : walkStep(from, to, wallsOn.get(level.current) ?? [], openings);
      const overVoid = !climbing && voids.some((v) => v.level === level.current && pointInPolygon(stepped[0], stepped[1], v.outline));
      const [px, py] = overVoid ? from : stepped;
      if (px === from[0] && py === from[1]) glide.current = null;
      [x, z] = toScene(px, py, frame);
    }
    const [hx, hy] = toPlan(x, z, frame);
    const stair = onStair(hx, hy);
    if (stair) level.current = stair.t > 0.5 ? stair.st.upper : stair.st.lower;
    const want = (stair ? baseOf(stair.st.lower) + stair.h / 1000 : baseOf(level.current)) + EYE;
    const y = camera.position.y + (want - camera.position.y) * Math.min(1, Math.min(dt, 0.05) * 12);
    camera.position.set(x, Math.abs(want - y) < 0.002 ? want : y, z);
    camera.rotation.set(pitch, yaw, 0, 'YXZ');
  });

  return null;
};

let rectLightsReady = false;

/** Daylight coming in through one window: a soft area light in the opening, aimed straight into the room: tilted, its edge cuts across a curtain hung in front of it. */
const WindowLight: React.FC<{ roomId: string | null; pos: [number, number, number]; look: [number, number, number]; width: number; height: number }> = ({ roomId, pos, look, width, height }) => {
  const ref = useRef<RectAreaLight>(null);
  if (!rectLightsReady) { RectAreaLightUniformsLib.init(); rectLightsReady = true; }
  useEffect(() => { ref.current?.lookAt(look[0], look[1], look[2]); }, [look]);
  return <rectAreaLight ref={ref} position={pos} width={width} height={height} intensity={2.2} color="#fff6e8" userData={{ windowRoom: roomId }} />;
};

export const SceneCanvas = forwardRef<SceneCanvasHandle, Props>((props, ref) => {
  const {
    rooms, walls, openings, surfaces, finishes = [], objects, products, defaultWallHeightMm, viewCamera, tool, wireframe, selectedId,
    onSelect, onMoveObject, onRemoveObject, onPaint, onFocusRoom, modelUrls = {}, walkRoomId, onWalkEnd,
    paintScope = 'wall', splashBand = { fromMm: 900, toMm: 1500 }, photo = false, onPhotoProgress,
    frontsOpen = 0, cabinetHardware, sunHour = null, script, onAssets, adaptive = false, lightmap = null, labels = null, autoRotate = false, night = false,
    levelView = 'all', roofs = [], facades = [], siteOutline = null, exterior = false, openRoof = false, stage = null, walkFrom = null,
  } = props;
  const levels = useMemo<PlanLevel[]>(
    () => (props.levels?.length ? props.levels : [{ id: null, level_index: 0, name: 'Ground Floor', elevation_mm: 0, height_mm: defaultWallHeightMm }]),
    [props.levels, defaultWallHeightMm],
  );
  const lowestLevel = Math.min(...levels.map((l) => l.level_index));
  const baseOf = useCallback((i: number | undefined) => levelAt(levels, i ?? 0).elevation_mm / 1000, [levels]);
  const heightOf = useCallback((i: number | undefined) => levelAt(levels, i ?? 0).height_mm, [levels]);
  const shown = useCallback((i: number | undefined) => levelView === 'all' || (i ?? 0) <= levelView, [levelView]);
  const topShown = Math.max(...levels.map((l) => l.level_index).filter((i) => shown(i)), lowestLevel);
  const stairs = useMemo(() => objects.filter((o) => !o.removed_at && isLevelStair(o)).map((o) => {
    const from = o.level_index ?? 0;
    const to = o.stair_to_level!;
    const layout = stairLayout(o.stair_shape!, o.width_mm, o.stair_going_mm ?? 250, stairRise(o, levels));
    return { obj: o, layout, lower: Math.min(from, to), upper: Math.max(from, to), hole: stairFootprintPlan(o, layout) };
  }), [objects, levels]);
  // Stable per room: a new holes array rebuilds the floor/ceiling geometry, and BakedLight drops its bake for an edited surface.
  const roomHoles = useMemo(() => new Map(rooms.map((room) => {
    const li = room.level_index ?? 0;
    const of = (upperFace: boolean) => stairs
      .filter((st) => (upperFace ? li > st.lower && li <= st.upper : li >= st.lower && li < st.upper))
      .filter((st) => pointInPolygon(st.obj.x_mm, st.obj.y_mm, room.outline))
      .map((st) => st.hole);
    return [room.id, { floor: of(true), ceiling: of(false) }];
  })), [rooms, stairs]);
  const loading = useRef(new Set<string>());
  const reportAssets = useRef(onAssets);
  const quiet = useRef(0);
  const [loaded, setLoaded] = useState(false);
  const sharp = Math.min(window.devicePixelRatio || 1, 2);
  const [dpr, setDpr] = useState(sharp);
  reportAssets.current = onAssets;
  const track = useCallback((key: string, on: boolean) => {
    if (on) loading.current.add(key); else loading.current.delete(key);
    reportAssets.current?.(loading.current.size);
    clearTimeout(quiet.current);
    quiet.current = window.setTimeout(() => { if (!loading.current.size) setLoaded(true); }, 500);
  }, []);
  useEffect(() => {
    quiet.current = window.setTimeout(() => { if (!loading.current.size) setLoaded(true); }, 4000);
    return () => clearTimeout(quiet.current);
  }, []);
  const { onReady } = props;
  useEffect(() => { if (loaded) onReady?.(); }, [loaded, onReady]);
  const drawn = useRef<Group>(null);
  const wallsGroup = useRef<Group>(null);
  const lit = useRef(true);
  const objectsGroup = useRef<Group>(null);
  const cabinetView = useMemo(() => ({ open: frontsOpen, hardware: cabinetHardware ?? 'bar_handles' }), [frontsOpen, cabinetHardware]);
  const bounds = useMemo(() => planBounds(rooms, walls), [rooms, walls]);
  const frame = useMemo(() => planFrame(bounds), [bounds]);
  const walkPose = useMemo(() => {
    if (walkRoomId === undefined) return null;
    const room = rooms.find((r) => r.id === walkRoomId) ?? rooms.find((r) => (r.level_index ?? 0) === lowestLevel && !r.floor_void) ?? rooms[0];
    if (!room || room.outline.length < 3) return null;
    const pts = room.outline.map(([px, py]) => toScene(px, py, frame));
    const cx = pts.reduce((a, q) => a + q[0], 0) / pts.length;
    const cz = pts.reduce((a, q) => a + q[1], 0) / pts.length;
    const far = pts.reduce((best, q) => (Math.hypot(q[0] - cx, q[1] - cz) > Math.hypot(best[0] - cx, best[1] - cz) ? q : best), pts[0]);
    if (walkFrom) return { ...walkFrom, level: room.level_index ?? 0 };
    return { start: [cx + (far[0] - cx) * 0.6, cz + (far[1] - cz) * 0.6] as [number, number], facing: [cx, cz] as [number, number], level: room.level_index ?? 0 };
  }, [walkRoomId, walkFrom, rooms, frame, lowestLevel]);
  const span = Math.max((bounds.maxX - bounds.minX) / 1000, (bounds.maxY - bounds.minY) / 1000, 2);
  const siteSpan = useMemo(() => {
    if (!siteOutline?.length) return span;
    const xs = siteOutline.map((p) => p[0]); const ys = siteOutline.map((p) => p[1]);
    return Math.max(span, (Math.max(...xs) - Math.min(...xs)) / 1000, (Math.max(...ys) - Math.min(...ys)) / 1000);
  }, [siteOutline, span]);
  const roofPlans = useMemo(() => roofs.flatMap((r) => {
    const plan = roofPlan(r, levels, rooms);
    return plan ? [{ roof: r, plan }] : [];
  }), [roofs, levels, rooms]);
  const facadeOf = useCallback((wallId: string | null) => {
    const f = facades.find((x) => x.wall_id === wallId) ?? facades.find((x) => x.wall_id === null);
    return f ? resolveFinish(f, f.product_id ? products[f.product_id] : undefined) : null;
  }, [facades, products]);
  const voidOutlines = useMemo(() => rooms.filter((r) => r.floor_void || r.outdoor_kind === 'pool').map((r) => ({ level: r.level_index ?? 0, outline: r.outline })), [rooms]);
  const poolOutlines = useMemo(() => rooms.filter((r) => r.outdoor_kind === 'pool' && (r.level_index ?? 0) === lowestLevel).map((r) => r.outline), [rooms, lowestLevel]);
  const [library, setLibrary] = useState<SceneModel[]>([]);
  const wantsPlants = objects.some((o) => o.kind === 'tree' || o.kind === 'shrub' || o.kind === 'planter');
  useEffect(() => {
    if (!wantsPlants) return;
    let live = true;
    sceneModels().then((m) => { if (live) setLibrary(m); }).catch(() => undefined);
    return () => { live = false; };
  }, [wantsPlants]);
  const plantUrl = useCallback((o: SceneObject) => (o.product_id ? null : pickModel(library, o.kind, o.label ?? '')?.url ?? null), [library]);
  const centre = useMemo(() => new Vector3(0, 0, 0), []);
  const controls = useRef<OrbitControlsImpl | null>(null);
  const floorPlanes = useMemo(() => new Map(levels.map((l) => [l.level_index, new Plane(new Vector3(0, 1, 0), -l.elevation_mm / 1000)])), [levels]);

  const initial = useMemo<CameraPose>(() => {
    if (viewCamera && (viewCamera.x_mm || viewCamera.y_mm)) {
      const [px, pz] = toScene(viewCamera.x_mm, viewCamera.y_mm, frame);
      const [tx, tz] = toScene(viewCamera.look_x_mm, viewCamera.look_y_mm, frame);
      return { position: [px, viewCamera.height_mm / 1000, pz], target: [tx, 0.9, tz], fov: viewCamera.fov_deg };
    }
    return { position: [span * 0.85, span * 0.95, span * 0.95], target: [0, 0.3, 0], fov: 45 };
  }, [viewCamera, frame, span]);

  const surfaceIndex = useMemo(() => indexSurfaces(surfaces), [surfaces]);
  const finishesByObject = useMemo(
    () => Object.fromEntries(objects.map((o) => [o.id, objectSlotFinishes(o, finishes, products)])),
    [objects, finishes, products],
  );
  const roomSurface = (roomId: string, surface: 'floor' | 'ceiling') => surfaceIndex.get(surfaceKey({ room_id: roomId, surface }));
  const finishOfSurface = (sf: SceneSurface | null | undefined) => resolveFinish(sf ?? null, sf?.product_id ? products[sf.product_id] : undefined);

  const [hover, setHover] = useState<string | null>(null);
  const hoverAt = (key: string | null) => setHover((h) => (h === key ? h : key));
  const wallTarget = (roomId: string, wallId: string): SurfaceTarget | null =>
    paintScope === 'area' ? null
    : paintScope === 'walls' ? { roomId, surface: 'walls' }
      : paintScope === 'splash' ? { roomId, surface: 'splash', wallId, fromMm: splashBand.fromMm, toMm: splashBand.toMm }
        : { roomId, surface: 'wall', wallId };
  const [drag, setDrag] = useState<{ roomId: string; wallId: string | null; start: [number, number]; end: [number, number] } | null>(null);
  const dragRef = useRef(drag);
  dragRef.current = drag;
  const dragRect = (d: { start: [number, number]; end: [number, number] }) => ({
    u0: Math.min(d.start[0], d.end[0]), u1: Math.max(d.start[0], d.end[0]), v0: Math.min(d.start[1], d.end[1]), v1: Math.max(d.start[1], d.end[1]),
  });
  const uvAt = (point: Vector3, wall: PlanWall | null): [number, number] => {
    if (!wall) return toPlan(point.x, point.z, frame);
    const [sx, sz] = toScene(wall.x1_mm, wall.y1_mm, frame);
    const len = Math.hypot(wall.x2_mm - wall.x1_mm, wall.y2_mm - wall.y1_mm) || 1;
    const dx = (wall.x2_mm - wall.x1_mm) / len; const dz = (wall.y2_mm - wall.y1_mm) / len;
    return [Math.round(((point.x - sx) * dx + (point.z - sz) * dz) * 1000), Math.round((point.y - baseOf(wall.level_index)) * 1000)];
  };
  const beginArea = (e: ThreeEvent<PointerEvent>, roomId: string, wall: PlanWall | null) => {
    if (tool !== 'paint' || paintScope !== 'area' || e.button !== 0) return;
    e.stopPropagation();
    if (controls.current) controls.current.enabled = false;
    const uv = uvAt(e.point, wall);
    setDrag({ roomId, wallId: wall?.id ?? null, start: uv, end: uv });
  };
  const moveArea = (e: ThreeEvent<PointerEvent>, roomId: string, wall: PlanWall | null) => {
    const d = dragRef.current;
    if (!d || d.roomId !== roomId || d.wallId !== (wall?.id ?? null)) return;
    const uv = uvAt(e.point, wall);
    setDrag({ ...d, end: uv });
  };
  useEffect(() => {
    const up = () => {
      const d = dragRef.current;
      if (!d) return;
      setDrag(null);
      if (controls.current) controls.current.enabled = true;
      const r = dragRect(d);
      if (r.u1 - r.u0 < 50 || r.v1 - r.v0 < 50) return;
      onPaint({ roomId: d.roomId, surface: 'zone', wallId: d.wallId, zoneKey: crypto.randomUUID(), ...r });
    };
    window.addEventListener('pointerup', up);
    return () => window.removeEventListener('pointerup', up);
  }, [onPaint]);
  const zoneTarget = (z: SceneSurface): SurfaceTarget => ({
    roomId: z.room_id, surface: 'zone', wallId: z.wall_id ?? null, zoneKey: z.zone_key ?? '',
    u0: z.zone_u0_mm ?? 0, u1: z.zone_u1_mm ?? 0, v0: z.zone_v0_mm ?? 0, v1: z.zone_v1_mm ?? 0,
  });
  const floorZones = surfaces.filter((z) => z.surface === 'zone' && !z.wall_id);

  const wallHoverKey = (roomId: string, wallId: string) => (paintScope === 'walls' ? `walls:${roomId}` : `wall:${roomId}:${wallId}`);

  const wallRuns = useMemo(() => new Map(walls.map((w) => [w.id, wallRunsOf(w, rooms)])), [walls, rooms]);
  const wetRooms = useMemo(() => new Set(objects.filter((o) => WET_KINDS.has(o.kind) && o.room_id).map((o) => o.room_id as string)), [objects]);
  const outsideOf = (w: PlanWall, o: PlanOpening): 1 | -1 | 0 => {
    const at = o.offset_mm + o.width_mm / 2;
    const ext = (wallRuns.get(w.id) ?? []).find((r) => at >= r.from && at <= r.to)?.exterior;
    return ext === 'plus' ? 1 : ext === 'minus' ? -1 : 0;
  };
  const wallHeightMm = useCallback((w: PlanWall) => wallHeightOf(w, wallRuns.get(w.id) ?? [], rooms, heightOf(w.level_index)), [wallRuns, rooms, heightOf]);
  const runAt = useCallback((wall: PlanWall | undefined, x: number, y: number) => {
    if (!wall) return undefined;
    const len = Math.hypot(wall.x2_mm - wall.x1_mm, wall.y2_mm - wall.y1_mm) || 1;
    const along = ((x - wall.x1_mm) * (wall.x2_mm - wall.x1_mm) + (y - wall.y1_mm) * (wall.y2_mm - wall.y1_mm)) / len;
    const runs = wallRuns.get(wall.id) ?? [];
    return runs.find((r) => along <= r.to) ?? runs[runs.length - 1];
  }, [wallRuns]);
  const roomCeilingM = (r: PlanRoom) => (r.height_mm ?? heightOf(r.level_index)) / 1000;
  const indoorAt = useCallback((x: number, y: number, z: number) => {
    const [px, py] = toPlan(x, z, frame);
    return rooms.some((r) => !r.outdoor_kind && r.outline.length > 2 && y >= baseOf(r.level_index) && y < baseOf(r.level_index) + (r.height_mm ?? heightOf(r.level_index)) / 1000
      && pointInPolygon(px, py, r.outline));
  }, [rooms, frame, baseOf, heightOf]);

  const hungOn = useMemo(() => new Map(stage ? objects.map((o) => [o.id, wallBehind(o, walls.filter((w) => (w.level_index ?? 0) === (o.level_index ?? 0)))]) : []), [stage, objects, walls]);
  const openingPlan = (wall: PlanWall, o: PlanOpening): [number, number] => {
    const [x, , z] = openingPlacement(wall, o, frame).center;
    return toPlan(x, z, frame);
  };
  const hung = (wallId: string | null | undefined, li: number | undefined, at: [number, number], node: React.ReactElement) => {
    const on = stage && wallId && !exterior && (li ?? 0) === topShown ? wallId : null;
    const wall = on ? walls.find((w) => w.id === on) : undefined;
    return <OnWall wall={wall} sides={runAt(wall, at[0], at[1])} base={baseOf(li)} centre={centre}>{node}</OnWall>;
  };

  const idHexById = useMemo(() => {
    const out: Record<string, string> = {};
    objects.forEach((o, i) => { out[o.id] = rgbToHex(idColour(i + 1)); });
    const surfaces = [...walls.map((w) => `wall:${w.id}`), ...rooms.flatMap((r) => [`floor:${r.id}`, `ceiling:${r.id}`])];
    surfaces.slice(0, Math.max(0, MAX_ID_COLOURS - objects.length)).forEach((key, k) => { out[key] = rgbToHex(idColour(objects.length + 1 + k)); });
    return out;
  }, [objects, walls, rooms]);

  const windowLights = useMemo(() => openings.flatMap((o) => {
    if (o.kind !== 'window') return [];
    const wall = walls.find((w) => w.id === o.wall_id);
    if (!wall || !shown(wall.level_index)) return [];
    const p0 = openingPlacement(wall, o, frame);
    const sides = runAt(wall, ...toPlan(p0.center[0], p0.center[2], frame));
    if (!sides?.exterior) return [];
    const p = { ...p0, center: [p0.center[0], p0.center[1] + baseOf(wall.level_index), p0.center[2]] as [number, number, number] };
    const len = Math.hypot(wall.x2_mm - wall.x1_mm, wall.y2_mm - wall.y1_mm) || 1;
    const sign = sides.exterior === 'minus' ? 1 : -1;
    const nx = (-(wall.y2_mm - wall.y1_mm) / len) * sign;
    const nz = ((wall.x2_mm - wall.x1_mm) / len) * sign;
    const inset = Math.max(wall.thickness_mm, 20) / 2000 + 0.03;
    const pos: [number, number, number] = [p.center[0] + nx * inset, p.center[1], p.center[2] + nz * inset];
    const look: [number, number, number] = [pos[0] + nx, pos[1], pos[2] + nz];
    const roomId = sides.exterior === 'minus' ? sides.plus : sides.minus;
    return [{ id: o.id, roomId, pos, look, width: p.width, height: p.height }];
  }), [openings, walls, runAt, frame, shown, baseOf]);
  const litRooms = useMemo<LitRoom[]>(() => rooms.filter((r) => r.outline.length > 2 && !r.outdoor_kind && shown(r.level_index)).map((r) => ({
    id: r.id, outline: r.outline.map(([x, y]) => toScene(x, y, frame)), centre: toScene(...polygonCentroid(r.outline), frame),
    height: (r.height_mm ?? heightOf(r.level_index)) / 1000, base: baseOf(r.level_index),
  })), [rooms, frame, shown, heightOf, baseOf]);
  const lightVersion = useMemo(() => ({ surfaces, finishes, objects, products, sunHour, night }), [surfaces, finishes, objects, products, sunHour, night]);
  const ceilingLights = useMemo(() => {
    if (!night) return [];
    const fitted = new Set(objects.filter((o) => !o.removed_at && (o.kind === 'lamp' || o.kind === 'pendant')).map((o) => o.room_id));
    return litRooms.filter((r) => !fitted.has(r.id));
  }, [night, objects, litRooms]);
  const lightReady = useCallback(() => !!drawn.current?.visible && (wallsGroup.current?.scale.y ?? 0) > 0.99, []);
  const bakedReady = useCallback(() => !!drawn.current?.visible, []);

  const roomOfPoint = (xMm: number, yMm: number, levelIndex: number) =>
    rooms.find((r) => (r.level_index ?? 0) === levelIndex && pointInPolygon(xMm, yMm, r.outline))?.id ?? null;
  const roomById = useMemo(() => new Map(rooms.map((r) => [r.id, r])), [rooms]);
  const tape = useTape(tool === 'measure');
  const placed = useMemo(() => new Map(objects.filter((o) => !o.removed_at).map((o): [string, Placed & { level: number }] => {
    const stair = stairs.find((s) => s.obj.id === o.id)?.layout;
    const size = stair ? { width_mm: stair.footprint.w, depth_mm: stair.footprint.d, height_mm: stair.riseMm } : effectiveSize(o, o.product_id ? products[o.product_id] : undefined);
    return [o.id, { id: o.id, kind: o.kind, label: o.label, x_mm: o.x_mm, y_mm: o.y_mm, rotation_deg: o.rotation_deg, elevation_mm: o.elevation_mm ?? 0, level: o.level_index ?? 0, ...size }];
  })), [objects, products, stairs]);
  const besides = (id: string, level: number) => [...placed.values()].filter((o) => o.id !== id && o.level === level);
  const snap = (obj: SceneObject, x_mm: number, y_mm: number) => {
    const level = obj.level_index ?? 0;
    const me = placed.get(obj.id);
    const outline = roomById.get(roomOfPoint(x_mm, y_mm, level) ?? '')?.outline;
    return me && outline ? snapPlace({ ...me, x_mm, y_mm }, outline, besides(obj.id, level)) : { x_mm, y_mm };
  };
  const moving = (() => {
    const me = tool === 'move' && selectedId && !walkPose && !script && !photo ? placed.get(selectedId) : null;
    const outline = me && roomById.get(roomOfPoint(me.x_mm, me.y_mm, me.level) ?? '')?.outline;
    return me && outline && shown(me.level) ? { item: me, outline, others: besides(me.id, me.level), base: baseOf(me.level) } : null;
  })();

  const floorOf = (room: PlanRoom) => {
    const li = room.level_index ?? 0;
    const slab = slabUnder(levels, li);
    return (
      <group key={room.id} position={[0, baseOf(li), 0]} visible={shown(li)}>
        <FloorMesh
          room={room}
          frame={frame}
          base={baseOf(li)}
          slabM={slab && slab > 0 ? slab / 1000 : null}
          floorHoles={roomHoles.get(room.id)?.floor ?? NO_HOLES}
          ceilingHoles={roomHoles.get(room.id)?.ceiling ?? NO_HOLES}
          ceilingHeight={roomCeilingM(room)}
          surface={roomSurface(room.id, 'floor')}
          product={products[roomSurface(room.id, 'floor')?.product_id ?? '']}
          ceiling={finishOfSurface(roomSurface(room.id, 'ceiling'))}
          highlightFloor={tool === 'paint' && hover === `floor:${room.id}`}
          highlightCeiling={tool === 'paint' && hover === `ceiling:${room.id}`}
          wireframe={wireframe}
          onHover={(sf) => { if (tool === 'paint') hoverAt(sf ? `${sf}:${room.id}` : null); }}
          onPick={(e) => {
            if (tool !== 'paint' || paintScope === 'area') return;
            e.stopPropagation();
            onPaint({ roomId: room.id, surface: 'floor' });
          }}
          onAreaDown={(e) => beginArea(e, room.id, null)}
          onAreaMove={(e) => moveArea(e, room.id, null)}
          onPickCeiling={(e) => {
            if (tool !== 'paint') return;
            e.stopPropagation();
            onPaint({ roomId: room.id, surface: 'ceiling' });
          }}
          onDouble={(e) => {
            if (tool !== 'view' || !onFocusRoom) return;
            e.stopPropagation();
            onFocusRoom(room.id);
          }}
        />
      </group>
    );
  };

  return (
    <Canvas
      dpr={adaptive ? dpr : [1, 2]}
      resize={{ offsetSize: true }}
      gl={{ shadows: 'percentage', preserveDrawingBuffer: true, antialias: true }}
      camera={{ position: initial.position, fov: initial.fov, near: 0.05, far: 500 }}
      onPointerMissed={() => onSelect(null)}
      style={{ touchAction: 'none' }}
    >
      <color attach="background" args={[stage?.backdrop ?? (night ? '#141821' : '#e9e6e1')]} />
      {adaptive && loaded && !photo && <PerformanceMonitor onChange={({ factor }) => setDpr(Math.round((MIN_DPR + (sharp - MIN_DPR) * factor) * 4) / 4)} factor={1} flipflops={4} onFallback={() => setDpr(Math.min(1, sharp))} />}
      <RestWhenStill busy={!!photo || !!script || !loaded} />
      {lightmap && !photo && !wireframe && <BakedLight lightmap={lightmap} ready={bakedReady} rooms={litRooms} />}
      <RoomLighting span={span} sunHour={sunHour} night={night} rooms={litRooms} version={lightVersion} solid={lightReady} lit={lit} loaded={loaded} />
      {!wireframe && !night && windowLights.map(({ id, ...l }) => <WindowLight key={id} {...l} />)}
      {!wireframe && ceilingLights.map((r) => (
        <pointLight key={`ceiling-${r.id}`} position={[r.centre[0], (r.base ?? 0) + r.height - 0.25, r.centre[1]]} color={FITTING_GLOW} intensity={6} distance={7} decay={2} />
      ))}
      {photo && !wireframe && <PhotoMode night={night} indoorAt={indoorAt} onProgress={(n, settled, preparing) => onPhotoProgress?.(n, settled, preparing)} />}
      <AssetContext.Provider value={track}>
      <group ref={drawn} {...tape.handlers}>
      <FloorShadows size={span * 1.6} />
      {(exterior || siteOutline || rooms.some((r) => r.outdoor_kind)) && (
        <SiteGround outline={siteOutline} holes={poolOutlines} frame={frame} span={siteSpan} lawn={null} wireframe={wireframe} />
      )}
      {rooms.filter((r) => (r.level_index ?? 0) === lowestLevel).map(floorOf)}
      {[...floorZones.map((z) => ({ z, r: { u0: z.zone_u0_mm ?? 0, u1: z.zone_u1_mm ?? 0, v0: z.zone_v0_mm ?? 0, v1: z.zone_v1_mm ?? 0 } })),
        ...(drag && !drag.wallId ? [{ z: null, r: dragRect(drag) }] : [])].map(({ z, r }) => {
        const [x0, z0] = toScene(r.u0, r.v0, frame);
        const [x1, z1] = toScene(r.u1, r.v1, frame);
        const w = x1 - x0; const d = z1 - z0;
        if (w < 0.01 || d < 0.01) return null;
        const zoneLevel = roomById.get(z?.room_id ?? drag?.roomId ?? '')?.level_index ?? 0;
        if (!shown(zoneLevel)) return null;
        return (
          <mesh
            key={z?.id ?? 'floor-preview'}
            rotation={[-Math.PI / 2, 0, 0]}
            position={[(x0 + x1) / 2, baseOf(zoneLevel) + (z ? 0.004 : 0.006), (z0 + z1) / 2]}
            receiveShadow
            userData={z ? { surface: 'zone', roomId: z.room_id } : { helper: true }}
            onClick={(e) => { if (!z || tool !== 'paint') return; e.stopPropagation(); onPaint(zoneTarget(z)); }}
            onPointerDown={(e) => { if (z) beginArea(e, z.room_id, null); }}
            onPointerMove={(e) => { if (z) { moveArea(e, z.room_id, null); if (tool === 'paint') hoverAt(`zone:${z.id}`); } }}
            onPointerOut={() => hoverAt(null)}
          >
            <planeGeometry args={[w, d]} />
            {z
              ? <FinishMaterial finish={finishOfSurface(z)} role="surface:floor" fallback="#cfc6b8" w={w} h={d} wireframe={wireframe} highlight={tool === 'paint' && hover === `zone:${z.id}`} />
              : <meshBasicMaterial color="#3d7bff" transparent opacity={0.35} depthWrite={false} />}
          </mesh>
        );
      })}
      <group ref={wallsGroup}>
      {rooms.filter((r) => (r.level_index ?? 0) !== lowestLevel).map(floorOf)}
      {walls.filter((w) => !isBuildingWall(w)).map((wall) => (
        <group key={wall.id} position={[0, baseOf(wall.level_index), 0]} visible={shown(wall.level_index)}>
          <BoundaryMesh wall={wall} openings={openings} frame={frame} facade={facadeOf(null)} wireframe={wireframe} />
        </group>
      ))}
      {exterior && !openRoof && roofPlans.filter(({ roof }) => levelView === 'all' || roof.level_index < levelView).map(({ roof, plan }) => (
        <RoofMesh key={roof.id} plan={plan} frame={frame} roof={resolveFinish(roof, roof.product_id ? products[roof.product_id] : undefined)} facade={facadeOf(null)} wireframe={wireframe} />
      ))}
      {walls.filter(isBuildingWall).map((wall) => (
        <group key={wall.id} position={[0, baseOf(wall.level_index), 0]} visible={shown(wall.level_index)}>
        {(wallRuns.get(wall.id) ?? []).map((run) => <WallMesh
          key={run.from}
          wall={wall}
          openings={openings}
          frame={frame}
          heightMm={wallHeightMm(wall)}
          base={baseOf(wall.level_index)}
          sides={run}
          wetRooms={wetRooms}
          facade={facadeOf(wall.id)}
          finishOf={(roomId) => finishOfSurface(wallFaceFinish(surfaceIndex, roomId, wall.id))}
          overlaysOf={(roomId) => {
            const out: WallOverlay[] = [];
            const sf = splashFinish(surfaceIndex, roomId, wall.id);
            const f = finishOfSurface(sf);
            if (sf && f) out.push({ key: 'splash', finish: f, fromM: (sf.band_from_mm ?? 0) / 1000, toM: (sf.band_to_mm ?? 0) / 1000, aFrom: 0, aTo: 1e6, lift: 0.004 });
            for (const z of zonesOn(surfaces, roomId, wall.id)) {
              out.push({
                key: z.id, finish: finishOfSurface(z), lift: 0.007,
                fromM: (z.zone_v0_mm ?? 0) / 1000, toM: (z.zone_v1_mm ?? 0) / 1000, aFrom: (z.zone_u0_mm ?? 0) / 1000, aTo: (z.zone_u1_mm ?? 0) / 1000,
                highlight: tool === 'paint' && hover === `zone:${z.id}`,
                onClick: (e) => { if (tool !== 'paint') return; e.stopPropagation(); onPaint(zoneTarget(z)); },
              });
            }
            if (drag && drag.wallId === wall.id && drag.roomId === roomId) {
              const r = dragRect(drag);
              out.push({ key: 'preview', finish: null, preview: true, lift: 0.01, fromM: r.v0 / 1000, toM: r.v1 / 1000, aFrom: r.u0 / 1000, aTo: r.u1 / 1000 });
            }
            return out;
          }}
          highlightOf={(roomId) => tool === 'paint' && !!roomId && hover === wallHoverKey(roomId, wall.id)}
          wireframe={wireframe}
          cutaway={!exterior && (wall.level_index ?? 0) === topShown}
          top={stage?.wallTop}
          centre={centre}
          onHover={(roomId) => { if (tool === 'paint') hoverAt(roomId ? wallHoverKey(roomId, wall.id) : null); }}
          onPick={(e, roomId) => {
            if (tool !== 'paint' || !roomId) return;
            e.stopPropagation();
            const t = wallTarget(roomId, wall.id);
            if (t) onPaint(t);
          }}
          onAreaDown={(e, roomId) => { if (roomId) beginArea(e, roomId, wall); }}
          onAreaMove={(e, roomId) => { if (roomId) moveArea(e, roomId, wall); }}
        />)}
        </group>
      ))}
      {openings.map((o) => {
        const wall = walls.find((w) => w.id === o.wall_id);
        return wall ? (
          <group key={o.id} position={[0, baseOf(wall.level_index), 0]} visible={shown(wall.level_index)}>
            {hung(wall.id, wall.level_index, openingPlan(wall, o), <OpeningMesh wall={wall} opening={o} frame={frame} wireframe={wireframe} outside={outsideOf(wall, o)} />)}
          </group>
        ) : null;
      })}
      </group>
      <NightContext.Provider value={night}><CabinetViewContext.Provider value={cabinetView}>
      <group ref={objectsGroup}>
      {objects.filter((o) => !o.removed_at).map((o) => {
        const li = o.level_index ?? 0;
        const st = stairs.find((x) => x.obj.id === o.id);
        return (
        <group key={o.id} visible={shown(st ? st.lower : li)}>
        {hung(hungOn.get(o.id), li, [o.x_mm, o.y_mm], <ObjectMesh
          obj={o}
          base={baseOf(st ? st.lower : li)}
          stair={st?.layout ?? null}
          idHex={idHexById[o.id]}
          frame={frame}
          product={o.product_id ? products[o.product_id] : undefined}
          selected={selectedId === o.id}
          wireframe={wireframe}
          tool={tool}
          snap={snap}
          floorPlane={floorPlanes.get(li) ?? floorPlanes.get(0)!}
          controls={controls}
          onSelect={() => onSelect(o.id)}
          onMove={(id, patch, commit) => {
            const next = { ...patch };
            if (patch.x_mm !== undefined && patch.y_mm !== undefined) next.room_id = roomOfPoint(patch.x_mm, patch.y_mm, li);
            onMoveObject(id, next, commit);
          }}
          onRemove={() => onRemoveObject(o.id)}
          modelUrl={modelUrls[o.id] ?? plantUrl(o) ?? undefined}
          finishes={finishesByObject[o.id]}
        />)}
        </group>
        );
      })}
      </group>
      </CabinetViewContext.Provider></NightContext.Provider>
      </group>
      </AssetContext.Provider>
      <Tape from={tape.from} to={tape.to} />
      {moving && <PlaceGuides {...moving} frame={frame} />}
      {script && <ScriptDriver script={script} walls={wallsGroup} objects={objectsGroup} />}
      {labels?.map((l) => {
        const room = l.roomId ? litRooms.find((r) => r.id === l.roomId) : null;
        const obj = l.objectId ? objects.find((o) => o.id === l.objectId && shown(o.level_index)) : null;
        const at: [number, number, number] | null = room
          ? [room.centre[0], (room.base ?? 0) + room.height + 0.25, room.centre[1]]
          : obj ? (() => { const [x, z] = toScene(obj.x_mm, obj.y_mm, frame); return [x, baseOf(obj.level_index) + (obj.elevation_mm + obj.height_mm) / 1000 + 0.15, z] as [number, number, number]; })() : null;
        if (!at) return null;
        return (
          <Html key={l.key} position={at} center zIndexRange={[20, 0]} style={{ pointerEvents: 'none' }}>
            <div className="flex items-center gap-1.5 whitespace-nowrap rounded-sm border border-hairline bg-card/95 px-2 py-1 text-xs shadow-overlay">
              <span className="h-1.5 w-1.5 rounded-full bg-[hsl(var(--accent-text))]" />
              <span className="font-medium">{l.title}</span>
              {l.detail && <span className="text-muted-foreground">{l.detail}</span>}
            </div>
          </Html>
        );
      })}
      <OrbitControls
        ref={controls}
        makeDefault
        enabled={!script}
        autoRotate={autoRotate && !script}
        autoRotateSpeed={0.6}
        enableDamping
        enableRotate={tool !== 'move' && tool !== 'turn'}
        target={initial.target}
        maxPolarAngle={Math.PI / 2 - 0.02}
        minDistance={0.5}
        maxDistance={span * 4}
      />
      <Bridge ref={ref} controls={controls} span={span} initial={initial} idHexById={idHexById} rooms={rooms} frame={frame} lit={lit} wallsUp={lightReady} baseOf={baseOf} topBase={baseOf(topShown)} ceilingOf={roomCeilingM} indoorAt={indoorAt} />
      <EffectComposer multisampling={4} enabled={!wireframe && !photo}>
        <AmbientOcclusion />
        {walkPose ? <Bloom mipmapBlur intensity={LIVE_FINISH.bloom.intensity} luminanceThreshold={LIVE_FINISH.bloom.threshold} luminanceSmoothing={LIVE_FINISH.bloom.smoothing} levels={LIVE_FINISH.bloom.levels} radius={LIVE_FINISH.bloom.radius} /> : <></>}
        {walkPose ? <Vignette offset={LIVE_FINISH.vignette.offset} darkness={LIVE_FINISH.vignette.darkness} /> : <></>}
        <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
      </EffectComposer>
      {wireframe && !photo && <DirectToneMapping />}
      {walkPose && (
        <WalkController
          start={walkPose.start} facing={walkPose.facing} walls={walls} openings={openings} frame={frame}
          controls={controls} onExit={() => onWalkEnd?.()}
          startLevel={walkPose.level} baseOf={baseOf} stairs={stairs} voids={voidOutlines}
        />
      )}
    </Canvas>
  );
});
SceneCanvas.displayName = 'SceneCanvas';
