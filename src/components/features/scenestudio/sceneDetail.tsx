/** What makes the 3D room read as a real interior: light, default surfaces, and real shapes for every object kind. */
import React, { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber/legacy';
import {
  BackSide, Box3, Color, CubeCamera, DoubleSide, HalfFloatType, NoToneMapping, PMREMGenerator, RepeatWrapping, SRGBColorSpace, TextureLoader, Vector2, Vector3,
  WebGLCubeRenderTarget, WebGLRenderTarget, type Group, type Mesh, type Object3D, type Texture,
} from 'three';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { DARK, STEEL, STONE, WHITE, objectParts } from '@/lib/scene/objectParts';
import type { SceneObjectSlot } from '@/lib/scene/sceneReadSchema';
import type { Finish } from '@/lib/scene/sceneSurfaces';
import { useLook } from '@/components/features/scenestudio/surfaceMaps';
import { litRoomAt, type LitRoom } from '@/lib/scene/roomLight';
import { sunAt } from '@/lib/scene/sun';
import { KITCHEN_KINDS, type KitchenLayout } from '@/lib/scene/kitchenComposition';
import type { BoardSlot } from '@/lib/scene/cabinetPanels';
import { CabinetViewContext, buildKitchenGeometry, type BoardMeshes, type FittingGroup } from '@/components/features/scenestudio/cabinetMesh';
import { MovingFront, useFrontToggles } from '@/components/features/scenestudio/MovingFront';
import { Curtain, GardenLight, Hob, HoodVisor, Lamp, OvenFace, Parasol, Pendant, Pergola, Picture, PlantStandIn, SinkBowl, SunLounger, worktopGeometry, type Common } from '@/components/features/scenestudio/fixtures';
import { bowlFor, slabAround } from '@/lib/scene/fixturePlan';
import { partGeometry } from '@/lib/scene/partGeometry';
import { EasedBox, TRIM_LOOK, trimGeometries } from '@/components/features/scenestudio/archTrimMesh';
import { doorsShut } from '@/components/features/scenestudio/doorsShut';
import { worktopPlates } from '@/lib/scene/archTrim';
import { LIVE_FINISH } from '@/lib/scene/photoFinish';
import { boxProjected, setRoomBox } from '@/components/features/scenestudio/boxProjection';

const INTERIOR_ENV = '/env/interior.hdr';
const OUTDOOR = '/env/garden.webp';
/** The view wraps twice around the home, so a window holds twice the pixels; opposite windows see the same garden. */
const OUTDOOR_REPEAT = 2;
const DAY_VIEW = new Color(LIVE_FINISH.outdoorGain, LIVE_FINISH.outdoorGain, LIVE_FINISH.outdoorGain);
const NIGHT_VIEW = new Color('#1f2636');

/** The view through the windows, shown only from inside the home. */
const Outdoors: React.FC<{ span: number; night: boolean }> = ({ span, night }) => {
  const ref = useRef<Group>(null);
  const ground = useRef<Mesh>(null);
  const { scene, gl } = useThree();
  const [map, setMap] = useState<Texture | null>(null);
  useEffect(() => {
    let live = true;
    new TextureLoader().loadAsync(OUTDOOR).then((t) => {
      t.colorSpace = SRGBColorSpace;
      t.anisotropy = gl.capabilities.getMaxAnisotropy();
      t.wrapS = RepeatWrapping;
      t.repeat.x = OUTDOOR_REPEAT;
      if (live) setMap(t); else t.dispose();
    }).catch(() => undefined);
    return () => { live = false; };
  }, [gl]);
  useEffect(() => () => map?.dispose(), [map]);
  useFrame(({ camera }) => {
    const { x, y, z } = camera.position;
    const inside = y < 2.6 && Math.abs(x) < span / 2 && Math.abs(z) < span / 2;
    if (!ref.current || ref.current.visible === inside) return;
    ref.current.visible = inside;
    const home = new Box3();
    scene.traverse((o) => { if (o.userData?.surface === 'floor') home.expandByObject(o); });
    if (!ground.current || home.isEmpty()) return;
    home.getCenter(ground.current.position).setY(-0.02);
    const size = home.getSize(new Vector3());
    ground.current.scale.set(size.x, size.z, 1);
  });
  return map && (
    <group ref={ref} visible={false} userData={{ outdoors: true }}>
      <mesh userData={{ helper: true, outdoors: true }} raycast={() => null} position={[0, 1.5, 0]}>
        <sphereGeometry args={[60, 48, 24]} />
        <meshBasicMaterial map={map} color={night ? NIGHT_VIEW : DAY_VIEW} side={BackSide} depthWrite={false} fog={false} />
      </mesh>
      <mesh ref={ground} userData={{ helper: true, ground: true }} raycast={() => null} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[1, 1]} />
        <meshStandardMaterial color={night ? '#2a2c30' : '#8f8678'} roughness={0.9} />
      </mesh>
    </group>
  );
};

const PROBE_AGES_S = [0.5, 3, 8];

/** Shows only the window light of one room (all of them for null); area lights cast no shadows and would shine through the walls. */
function showWindowsOf(scene: Object3D, room: string | null) {
  scene.traverse((o) => { if ('windowRoom' in o.userData) o.visible = room === null || o.userData.windowRoom === room; });
}

/** Lights the room the camera stands in with what that room itself looks like, so the floor warms the walls and the window side stays brighter. */
function useRoomLight(rooms: LitRoom[], version: unknown, solid: () => boolean, lit?: React.MutableRefObject<boolean>, loaded = false, night = false) {
  const { gl, scene, camera } = useThree();
  const base = useRef<Texture | null>(null);
  const own = useRef(new Set<Texture>());
  const probes = useRef(new Map<string, WebGLRenderTarget>());
  const probeAt = useRef(new Map<string, Vector3>());
  const state = useRef<{ room: string | null; since: number | null; shot: number; version: unknown }>({ room: null, since: null, shot: 0, version });
  const pmrem = useMemo(() => new PMREMGenerator(gl), [gl]);
  // The same size as the interior map's: any other makes every material rebuild on entering a room.
  const cube = useMemo(() => new WebGLCubeRenderTarget(128, { type: HalfFloatType, generateMipmaps: false }), []);
  const eye = useMemo(() => new CubeCamera(0.05, 100, cube), [cube]);

  useEffect(() => {
    let live = true;
    const mine = own.current;
    const shots = probes.current;
    const use = (env: Texture) => {
      mine.add(env);
      const before = base.current;
      base.current = env;
      if (!scene.environment || scene.environment === before) { scene.environment = env; scene.environmentIntensity = BASE_LIGHT; }
      if (before) { mine.delete(before); before.dispose(); }
    };
    use(pmrem.fromScene(new RoomEnvironment(), 0.04).texture);
    new RGBELoader().loadAsync(INTERIOR_ENV).then((hdr) => {
      if (live) use(pmrem.fromEquirectangular(hdr).texture);
      hdr.dispose();
    }).catch(() => undefined);
    return () => {
      live = false;
      if (scene.environment && mine.has(scene.environment)) scene.environment = null;
      mine.forEach((env) => env.dispose());
      shots.forEach((s) => s.dispose());
      mine.clear(); shots.clear();
      base.current = null;
      pmrem.dispose();
      cube.dispose();
    };
  }, [scene, pmrem, cube]);

  const capture = (room: LitRoom) => {
    const was: Array<[Object3D, boolean]> = [];
    const set = (o: Object3D, on: boolean) => { if (o.visible !== on) { was.push([o, o.visible]); o.visible = on; } };
    const before = { tone: gl.toneMapping, env: scene.environment, k: scene.environmentIntensity };
    try {
      scene.traverse((o) => {
        if (o.userData?.outdoors || o.userData?.surface === 'ceiling') set(o, true);
        else if (o.userData?.contactShadow || o.userData?.helper) set(o, false);
        if ('windowRoom' in o.userData) set(o, o.userData.windowRoom === room.id);
      });
      gl.toneMapping = NoToneMapping;
      scene.environment = base.current;
      scene.environmentIntensity = BASE_LIGHT;
      eye.position.set(room.centre[0], (room.base ?? 0) + Math.min(1.4, room.height / 2), room.centre[1]);
      eye.update(gl, scene);
      const target = pmrem.fromCubemap(cube.texture);
      const old = probes.current.get(room.id);
      if (old) { own.current.delete(old.texture); old.dispose(); }
      own.current.add(target.texture);
      probes.current.set(room.id, target);
      probeAt.current.set(room.id, eye.position.clone());
    } finally {
      gl.toneMapping = before.tone;
      scene.environment = before.env;
      scene.environmentIntensity = before.k;
      for (const [o, on] of was) o.visible = on;
    }
  };

  useEffect(() => {
    if (!loaded || !base.current) return;
    let live = true;
    const target = new WebGLRenderTarget(4, 4, { type: HalfFloatType });
    const was: Array<[Object3D, boolean]> = [];
    const show = (o: Object3D, on: boolean) => { if (o.visible !== on) { was.push([o, o.visible]); o.visible = on; } };
    const before = gl.getRenderTarget();
    const counts = new Set<number>();
    const textures = new Set<Texture>();
    try {
      gl.setRenderTarget(target);
      for (const room of [null, ...rooms]) {
        let lights = 0;
        scene.traverse((o) => { if ('windowRoom' in o.userData && (room === null || o.userData.windowRoom === room.id)) lights += 1; });
        if (counts.has(lights)) continue;
        counts.add(lights);
        scene.traverse((o) => {
          if (o.userData?.outdoors || o.userData?.surface === 'ceiling') show(o, true);
          if ('windowRoom' in o.userData) show(o, room === null || o.userData.windowRoom === room.id);
        });
        gl.compile(scene, camera);
      }
    } finally {
      gl.setRenderTarget(before);
      for (const [o, on] of was.reverse()) o.visible = on;
    }
    scene.traverse((o) => {
      const mats = (o as Mesh).isMesh ? (o as Mesh).material : null;
      for (const m of Array.isArray(mats) ? mats : mats ? [mats] : []) {
        for (const v of Object.values(m)) if (v && (v as Texture).isTexture && (v as Texture).image) textures.add(v as Texture);
      }
    });
    const queue = [...textures];
    const next = () => {
      const t = queue.shift();
      if (!live || !t) { target.dispose(); return; }
      gl.initTexture(t);
      requestAnimationFrame(next);
    };
    requestAnimationFrame(next);
    return () => { live = false; };
  }, [loaded, gl, scene, camera, rooms]);

  useFrame(({ camera, elapsed }) => {
    if (lit) lit.current = true;
    if (scene.environment && !own.current.has(scene.environment)) return;
    const s = state.current;
    const changed = s.version !== version;
    if (changed) { s.version = version; s.since = null; s.shot = 0; }
    const { x, y, z } = camera.position;
    const room = litRoomAt(rooms, s.room, x, y, z);
    const id = room?.id ?? null;
    if (id !== s.room || changed) { s.room = id; showWindowsOf(scene, id); }
    if (room && solid()) {
      s.since ??= elapsed;
      const due = s.shot < PROBE_AGES_S.length && elapsed - s.since >= PROBE_AGES_S[s.shot];
      if (due) { s.shot += 1; rooms.forEach(capture); } else if (!probes.current.has(room.id)) capture(room);
      if (lit) lit.current = s.shot >= PROBE_AGES_S.length;
    }
    const probe = room ? probes.current.get(room.id) : null;
    setRoomBox(probe ? room : null, room ? probeAt.current.get(room.id) ?? null : null);
    scene.environment = probe?.texture ?? base.current;
    scene.environmentIntensity = (probe ? ROOM_LIGHT : BASE_LIGHT) * (night ? NIGHT_ENV : 1);
  });
}

/** The scene sun also stands in for the sun the daylight sky's clamp removes, so it carries that sky's sun patches. */
const SUN_STRENGTH = 2.3;
const BASE_LIGHT = 0.75;
const ROOM_LIGHT = 0.95;
export const NIGHT_ENV = 0.12;

export const RoomLighting: React.FC<{ span: number; sunHour?: number | null; night?: boolean; rooms: LitRoom[]; version: unknown; solid(): boolean; lit?: React.MutableRefObject<boolean>; loaded?: boolean }> = ({ span, sunHour, night = false, rooms, version, solid, lit, loaded }) => {
  useRoomLight(rooms, version, solid, lit, loaded, night);
  const s = Math.max(span, 4);
  const sun = night ? { position: [-s * 0.5, s * 1.4, s * 0.6] as [number, number, number], colour: '#a9bdf0', intensity: 0.1, sky: 0.12 } : sunHour == null ? null : sunAt(sunHour, span);
  return (
    <>
      <Outdoors span={span} night={night} />
      <hemisphereLight args={night ? ['#5a6b94', '#1b1712', 0.05] : ['#fff7ec', '#bfae97', (sun?.sky ?? 0.35) * 0.4]} />
      <directionalLight
        position={sun?.position ?? [s * 0.55, s * 1.1, s * 0.35]}
        intensity={(sun?.intensity ?? 1.7) * SUN_STRENGTH}
        color={sun?.colour ?? '#fff1dc'}
        castShadow
        shadow-mapSize={[4096, 4096]}
        shadow-bias={-0.0004}
        shadow-normalBias={0.02}
        shadow-camera-left={-s}
        shadow-camera-right={s}
        shadow-camera-top={s}
        shadow-camera-bottom={-s}
        shadow-camera-near={0.5}
        shadow-camera-far={s * 4}
      />
    </>
  );
};

/** The ceiling of a room, shown only while the camera is below it (standing or walking inside). */
export const Ceiling: React.FC<{
  height: number; base?: number; roomId?: string; children: React.ReactNode; onClick?(e: ThreeEvent<MouseEvent>): void; onHover?(on: boolean): void;
}> = ({ height, base = 0, roomId, children, onClick, onHover }) => {
  const ref = useRef<Mesh>(null);
  useFrame(({ camera }) => {
    if (ref.current) ref.current.visible = camera.position.y < base + height - 0.05 && camera.position.y > base;
  });
  return (
    <mesh
      ref={ref}
      rotation={[Math.PI / 2, 0, 0]}
      position={[0, height, 0]}
      visible={false}
      castShadow
      userData={{ surface: 'ceiling', ceilingRoom: roomId }}
      onClick={(e) => { if (ref.current?.visible) onClick?.(e); }}
      onPointerOver={() => { if (ref.current?.visible) onHover?.(true); }}
      onPointerOut={() => onHover?.(false)}
    >
      {children}
    </mesh>
  );
};

/** One material slot drawn in its finish at real size: the product's own look, or the library material it calls for. */
export const FinishMaterial: React.FC<{
  attach?: string; finish: Finish | null; fallback: string; w: number; h: number; offX?: number; offY?: number;
  wireframe: boolean; highlight?: boolean; side?: typeof DoubleSide; role?: string | null; rough?: number; metal?: number;
}> = ({ attach, finish, fallback, w, h, offX = 0, offY = 0, wireframe, highlight, side, role = 'surface:wall', rough, metal = 0 }) => {
  const look = useLook(finish, { role, fallback, rough }, w, h, offX, offY);
  const colour = useMemo(() => (look ? new Color().setRGB(...look.colour) : new Color(finish?.hex ?? fallback)), [look, finish?.hex, fallback]);
  const relief = useMemo(() => new Vector2(look?.normalScale ?? 1, look?.normalScale ?? 1), [look?.normalScale]);
  return (
    <meshPhysicalMaterial
      specularIntensity={role === 'surface:floor' ? FLOOR_SHEEN : 1}
      key={look ? `m${look.map ? 1 : 0}${look.normalMap ? 1 : 0}${look.glossy ? 'g' : ''}` : 'n'}
      ref={look?.glossy ? (m) => { boxProjected(m); } : undefined}
      attach={attach}
      color={colour}
      map={look?.map ?? null}
      normalMap={look?.normalMap ?? null}
      normalScale={relief}
      roughnessMap={look?.roughnessMap ?? null}
      roughness={look?.roughness ?? rough ?? 0.8}
      metalness={metal}
      emissive={highlight ? '#3d7bff' : '#000000'}
      emissiveIntensity={highlight ? 0.22 : 0}
      side={side}
      wireframe={wireframe}
    />
  );
};

/** A room's light map has no depth, so a floor seen at a low angle mirrors a wall that is not there. */
const FLOOR_SHEEN = 0.3;

export type SlotFinishes = Partial<Record<SceneObjectSlot, Finish | null>>;

const Part: React.FC<{
  part: ReturnType<typeof objectParts>[number]; finish: Finish | null | undefined; kind: string; wireframe: boolean; common: Common;
}> = ({ part, finish, kind, wireframe, common }) => {
  const [x, y, z] = part.size;
  const geometry = useMemo(() => partGeometry([x, y, z], part.round), [x, y, z, part.round]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const role = part.metal ? null : part.slot === 'fabric' ? `kind:${kind}` : part.slot ? `slot:${part.slot}` : null;
  return (
    <mesh {...common} geometry={geometry} position={part.pos}>
      <FinishMaterial finish={finish ?? null} fallback={part.color} w={1} h={1} wireframe={wireframe} role={role} rough={part.rough ?? 0.7} metal={part.metal} />
    </mesh>
  );
};

const BOARD_DEFAULT: Record<BoardSlot, { colour: string; rough: number }> = {
  carcass: { colour: '#ece9e3', rough: 0.55 },
  back: { colour: '#e2ddd3', rough: 0.8 },
  plinth: { colour: DARK, rough: 0.8 },
  fronts: { colour: WHITE, rough: 0.35 },
};

const FITTING_LOOK: Record<FittingGroup, { colour: string; rough: number; metal: number }> = {
  metal: { colour: STEEL, rough: 0.25, metal: 0.85 },
  hardware: { colour: '#c4c8cd', rough: 0.3, metal: 0.9 },
  gola: { colour: '#8d9096', rough: 0.35, metal: 0.7 },
  appliance: { colour: '#1d1f22', rough: 0.15, metal: 0.4 },
};

const Boards: React.FC<{ meshes: BoardMeshes; colour: string; finishes: SlotFinishes; wireframe: boolean; common: Common; hot: boolean }> = ({ meshes, colour, finishes, wireframe, common, hot }) => (
  <>
    {meshes.slots.map(({ slot, geometry }) => {
      const finish = slot === 'back' ? null : finishes[slot];
      const fallback = slot === 'fronts' ? colour : BOARD_DEFAULT[slot].colour;
      return (
        <mesh key={slot} {...common} geometry={geometry}>
          <FinishMaterial finish={finish ?? null} fallback={fallback} w={1} h={1} wireframe={wireframe} highlight={hot && slot === 'fronts'} role={finish ? `slot:${slot}` : null} rough={BOARD_DEFAULT[slot].rough} />
        </mesh>
      );
    })}
    {meshes.fittings.map(({ group, geometry }) => (
      <mesh key={group} {...common} geometry={geometry}>
        <meshStandardMaterial
          color={group === 'metal' ? finishes.handles?.hex ?? FITTING_LOOK.metal.colour : FITTING_LOOK[group].colour}
          roughness={FITTING_LOOK[group].rough}
          metalness={FITTING_LOOK[group].metal}
          wireframe={wireframe}
        />
      </mesh>
    ))}
  </>
);

/** A kitchen object drawn as the boards its cabinets are cut from; every front opens on its own. The worktop and sink still come from objectParts. */
const KitchenRun: React.FC<{
  kind: string; w: number; d: number; h: number; colour: string; wireframe: boolean; common: Common; finishes: SlotFinishes; layout?: KitchenLayout | null;
}> = ({ kind, w, d, h, colour, wireframe, common, finishes, layout }) => {
  const { open, hardware, construction } = useContext(CabinetViewContext);
  const geo = useMemo(() => buildKitchenGeometry(kind, w, d, h, { hardware, construction }, layout), [kind, w, d, h, hardware, construction, layout]);
  useEffect(() => () => geo?.dispose(), [geo]);
  const toggles = useFrontToggles(open);
  const seating = (layout?.seating_mm ?? 0) / 1000;
  const top = useMemo(() => {
    const slab = objectParts(kind, w, d, h, colour).find((q) => q.slot === 'worktop');
    if (!slab) return null;
    const spot = geo?.spots.find((q) => q.type === 'sink_base') ?? (kind === 'sink' ? { x: 0, w } : null);
    const bowl = spot ? { x: spot.x, z: 0.03, ...bowlFor(spot.w, d) } : null;
    const pieces = slabAround([slab.pos[0], slab.pos[1], slab.pos[2] - seating / 2], [slab.size[0], slab.size[1], slab.size[2] + seating], bowl);
    return { bowl, color: slab.color, rough: slab.rough ?? 0.3, pieces, geometry: worktopGeometry(pieces) };
  }, [kind, w, d, h, colour, seating, geo]);
  useEffect(() => () => top?.geometry.forEach((g) => g.dispose()), [top]);
  const plates = useMemo(() => trimGeometries(worktopPlates(kind, w * 1000, d * 1000, h * 1000, layout)), [kind, w, d, h, layout]);
  useEffect(() => () => plates.forEach((x) => x.geometry.dispose()), [plates]);
  const spotsOf = (type: string, on: boolean) => (on && !wireframe ? geo?.spots.filter((q) => q.type === type) ?? [] : []);
  return (
    <group>
      {geo && <Boards meshes={geo} colour={colour} finishes={finishes} wireframe={wireframe} common={common} hot={false} />}
      {geo?.fronts.map((f, i) => (
        <MovingFront key={i} move={f.move} target={toggles.target(i)} onToggle={() => toggles.toggle(i)} disabled={wireframe}>
          {(hot) => <Boards meshes={f} colour={colour} finishes={finishes} wireframe={wireframe} common={common} hot={hot} />}
        </MovingFront>
      ))}
      {top?.pieces.map((q, i) => (
        <mesh key={`t${i}`} {...common} geometry={top.geometry[i]} position={q.pos}>
          <FinishMaterial finish={finishes.worktop ?? null} fallback={top.color} w={1} h={1} wireframe={wireframe} role="slot:worktop" rough={top.rough} />
        </mesh>
      ))}
      {!wireframe && plates.map((x) => (
        <mesh key={x.finish} {...common} geometry={x.geometry}><meshStandardMaterial {...TRIM_LOOK[x.finish]} /></mesh>
      ))}
      {!wireframe && top?.bowl && <SinkBowl x={top.bowl.x} z={top.bowl.z} top={h} w={top.bowl.w} d={top.bowl.d} common={common} />}
      {!wireframe && geo?.openings.filter((q) => q.type.startsWith('oven')).map((q, i) => <OvenFace key={`o${i}`} pos={q.pos} size={q.size} common={common} />)}
      {spotsOf('oven_base', kind !== 'kitchen_wall').map((q, i) => <Hob key={`h${i}`} x={q.x} z={0.01} top={h} w={Math.min(0.58, q.w - 0.02)} d={Math.min(0.5, d - 0.1)} common={common} />)}
      {spotsOf('extractor', kind === 'kitchen_wall').map((q, i) => <HoodVisor key={`v${i}`} x={q.x} w={q.w} d={d - 0.02} common={common} />)}
    </group>
  );
};

/** The detailed body of one object; every part carries the object's id so picking and the ID pass still work. */
export const ObjectShape: React.FC<{
  kind: string; w: number; d: number; h: number; colour: string; wireframe: boolean; common: Common; finishes?: SlotFinishes; layout?: KitchenLayout | null; elevated?: boolean;
}> = ({ kind, w, d, h, colour, wireframe, common, finishes = {}, layout, elevated = false }) => {
  const list = useMemo(() => objectParts(kind, w, d, h, colour), [kind, w, d, h, colour]);
  if (KITCHEN_KINDS.has(kind)) return <KitchenRun kind={kind} w={w} d={d} h={h} colour={colour} wireframe={wireframe} common={common} finishes={finishes} layout={layout} />;
  if (kind === 'plant') {
    return (
      <group>
        <mesh {...common} position={[0, h * 0.12, 0]}><cylinderGeometry args={[w * 0.28, w * 0.22, h * 0.24, 20]} /><meshStandardMaterial color={finishes.body?.hex ?? '#d9d3c9'} roughness={0.8} wireframe={wireframe} /></mesh>
        {[[0, 0.55, 0, 0.32], [0.12, 0.7, 0.05, 0.26], [-0.1, 0.78, -0.04, 0.24], [0.02, 0.9, 0.02, 0.2]].map(([x, y, z, r], i) => (
          <mesh key={i} {...common} position={[x * w, y * h, z * w]}><icosahedronGeometry args={[r * Math.max(w, d), 1]} /><meshStandardMaterial color={i % 2 ? '#4f7d3a' : '#3f6b30'} roughness={0.9} flatShading wireframe={wireframe} /></mesh>
        ))}
      </group>
    );
  }
  if (kind === 'tree' || kind === 'shrub' || kind === 'planter') return <PlantStandIn kind={kind} w={Math.max(w, d)} h={h} wireframe={wireframe} common={common} />;
  if (kind === 'garden_light') return <GardenLight w={Math.max(0.08, Math.min(w, d))} h={h} wall={elevated} wireframe={wireframe} common={common} />;
  if (kind === 'pergola') return <Pergola w={w} d={d} h={h} colour={finishes.frame?.hex ?? colour} common={common} />;
  if (kind === 'parasol') return <Parasol w={Math.max(w, d)} h={h} colour={finishes.fabric?.hex ?? colour} common={common} />;
  if (kind === 'sun_lounger') return <SunLounger w={w} d={d} h={h} colour={finishes.upholstery?.hex ?? colour} common={common} />;
  if (kind === 'pendant') return <Pendant w={w} h={h} hex={finishes.shade?.hex ?? colour} wireframe={wireframe} common={common} />;
  if (kind === 'lamp') return <Lamp w={w} h={h} baseHex={finishes.base?.hex} shadeHex={finishes.shade?.hex} wireframe={wireframe} common={common} />;
  if (kind === 'curtain') {
    const fabric = <FinishMaterial finish={finishes.fabric ?? null} fallback={colour} w={1} h={1} wireframe={wireframe} role="kind:curtain" rough={0.95} side={DoubleSide} />;
    return <Curtain w={w} d={d} h={h} wireframe={wireframe} common={common} fabric={fabric} />;
  }
  if (kind === 'artwork' || kind === 'mirror') return <Picture w={w} h={h} colour={colour} mirror={kind === 'mirror'} wireframe={wireframe} common={common} />;
  return (
    <group>
      {list.map((q, i) => <Part key={i} part={q} finish={q.slot ? finishes[q.slot] : null} kind={kind} wireframe={wireframe} common={common} />)}
    </group>
  );
};

const DOOR_LEAF_SWING = 1.45;
/** A door opens, away from the person, once they are this many metres in front of or behind it at standing height; it re-swings when they cross it, so its leaf is never in their way. */
const DOOR_REACH = 2.2;

/** A window frame sits this share of the wall's thickness toward the outside, leaving the deeper reveal inside. */
const WINDOW_SET_BACK = 0.2;

export const DoorOrWindow: React.FC<{ kind: 'door' | 'window'; width: number; height: number; depth: number; wireframe: boolean; outside?: 1 | -1 | 0 }> = ({ kind, width, height, depth, wireframe, outside = 0 }) => {
  const frame = 0.06;
  const [hand, setHand] = useState<boolean | null>(null);
  const [near, setNear] = useState<{ open: boolean; away: 1 | -1 }>({ open: false, away: 1 });
  const at = useRef<Group>(null);
  const local = useMemo(() => new Vector3(), []);
  useFrame(({ camera, scene }) => {
    if (kind !== 'door' || !at.current) return;
    at.current.worldToLocal(local.copy(camera.position));
    const shut = doorsShut(scene);
    if (shut && hand !== null) setHand(null);
    const reach = !shut && Math.abs(local.x) < width / 2 + 1.2 && Math.abs(local.z) < DOOR_REACH && local.y > -height / 2 && local.y < height / 2 + 0.6;
    const away = local.z > 0 ? 1 : -1;
    if (reach !== near.open || (reach && away !== near.away)) setNear({ open: reach, away: reach ? away : near.away });
    if (!reach && hand !== null && (Math.abs(local.x) > 4 || Math.abs(local.z) > 4)) setHand(null);
  });
  const m = (color: string, rough = 0.5, metal = 0, extra: Record<string, unknown> = {}) => (
    <meshStandardMaterial color={color} roughness={rough} metalness={metal} wireframe={wireframe} {...extra} />
  );
  if (kind === 'door') {
    const leafOpen = hand ?? near.open;
    return (
      <group ref={at}>
        {[-1, 1].map((sx) => (
          <EasedBox key={sx} castShadow size={[frame, height + frame, depth + 0.03]} round={0.004} position={[sx * (width / 2 + frame / 2 - 0.01), 0, 0]}>{m(WHITE, 0.4)}</EasedBox>
        ))}
        <EasedBox castShadow size={[width + frame * 2, frame, depth + 0.03]} round={0.004} position={[0, height / 2 + frame / 2 - 0.01, 0]}>{m(WHITE, 0.4)}</EasedBox>
        <MovingFront move={{ kind: 'swing', pivot: [-width / 2 + 0.005, 0, 0], axis: 'y', angle: near.away * DOOR_LEAF_SWING, travel: 0, pin: [0, -0.05, 0.06], noun: 'Door' }} target={leafOpen ? 1 : 0} onToggle={() => setHand(!leafOpen)} disabled={wireframe}>
          {(hot) => {
            const leaf = m(hot ? '#f4efe6' : '#ece6dc', 0.45, 0, { emissive: hot ? '#3d7bff' : '#000000', emissiveIntensity: hot ? 0.18 : 0 });
            return (
              <>
                <EasedBox castShadow receiveShadow size={[width - 0.01, height - 0.01, 0.04]} round={0.003} position={[0, -0.005, 0]}>{leaf}</EasedBox>
                {[-1, 1].flatMap((sz) => [[0.24, 0.62], [-0.27, 0.36]].flatMap(([cy, k]) => {
                  const pw = width - 0.28; const ph = (height - 0.2) * k - 0.12;
                  const at = cy * (height - 0.1);
                  return [[0, ph / 2, pw, 0.016], [0, -ph / 2, pw, 0.016], [-pw / 2, 0, 0.016, ph], [pw / 2, 0, 0.016, ph]].map(([dx, dy, bw, bh], i) => (
                    <mesh key={`p${sz}${cy}${i}`} receiveShadow position={[dx, at + dy - 0.005, sz * 0.022]}><boxGeometry args={[bw, bh, 0.008]} />{leaf}</mesh>
                  ));
                }))}
                {[-1, 1].map((sz) => (
                  <mesh key={`h${sz}`} position={[width / 2 - 0.08, -0.05, sz * 0.035]}><boxGeometry args={[0.12, 0.018, 0.018]} />{m(STEEL, 0.25, 0.9)}</mesh>
                ))}
              </>
            );
          }}
        </MovingFront>
      </group>
    );
  }
  const zc = outside * depth * WINDOW_SET_BACK;
  const sillDepth = outside ? depth * (0.5 - WINDOW_SET_BACK) + 0.04 : depth + 0.08;
  const sillZ = outside ? zc + outside * sillDepth / 2 : 0.03;
  return (
    <group>
      <group position={[0, 0, zc]}>
        {[-1, 1].map((sx) => (
          <EasedBox key={sx} castShadow size={[frame, height, depth * 0.5]} round={0.003} position={[sx * (width / 2 - frame / 2), 0, 0]}>{m(WHITE, 0.35)}</EasedBox>
        ))}
        {[-1, 1].map((sy) => (
          <EasedBox key={`r${sy}`} castShadow size={[width, frame, depth * 0.5]} round={0.003} position={[0, sy * (height / 2 - frame / 2), 0]}>{m(WHITE, 0.35)}</EasedBox>
        ))}
        <EasedBox castShadow size={[0.04, height - frame, depth * 0.45]} round={0.003}>{m(WHITE, 0.35)}</EasedBox>
        <mesh><boxGeometry args={[width - frame, height - frame, 0.008]} />{m('#f4f8fa', 0.02, 0, { transparent: true, opacity: 0.1, depthWrite: false, envMapIntensity: 2.5 })}</mesh>
      </group>
      <EasedBox receiveShadow size={[width + 0.08, 0.03, sillDepth]} round={0.004} position={[0, -height / 2 - 0.015, sillZ]}>{m(STONE, 0.35)}</EasedBox>
    </group>
  );
};
