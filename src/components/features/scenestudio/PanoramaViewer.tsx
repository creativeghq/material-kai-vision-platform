/** A 360° panorama of a saved view: drag (or turn the phone) to look round, a ring on the floor walks to the next one. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Compass, Loader2, X } from 'lucide-react';
import {
  DoubleSide, Euler, LinearFilter, Mesh, MeshBasicMaterial, NoColorSpace, PerspectiveCamera, Quaternion, RingGeometry, Scene, ShaderMaterial,
  SphereGeometry, Texture, TextureLoader, Vector3, WebGLRenderer,
} from 'three';

import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { PANORAMA_WIDTH, lookOf, panoramaHotspots, type Hotspot, type PanoramaStop, type SightPlan } from '@/lib/scene/panorama';

const PANEL = 'pointer-events-auto rounded-md border border-hairline bg-card/95 shadow-overlay backdrop-blur-sm';
const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const ICON = cn('inline-flex h-10 w-10 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground [&_svg]:h-[18px] [&_svg]:w-[18px]', FOCUS);

const FOV = { min: 35, max: 100, start: 75 };
const RING_AT = 4;

/** Samples the equirect by direction with the same formula the stitcher wrote it with, so nothing depends on a sphere's UV layout. */
const panoramaMaterial = (map: Texture) => new ShaderMaterial({
  uniforms: { map: { value: map } },
  side: DoubleSide,
  depthWrite: false,
  vertexShader: 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform sampler2D map; varying vec3 vDir;
    void main() {
      vec3 d = normalize(vDir);
      vec2 uv = vec2(atan(d.z, d.x) / 6.28318530718 + 0.5, 1.0 - acos(clamp(d.y, -1.0, 1.0)) / 3.14159265359);
      gl_FragColor = vec4(texture2D(map, uv).rgb, 1.0);
    }`,
});

function loadPanorama(url: string, maxSide: number): Promise<Texture> {
  return new Promise((resolve, reject) => {
    new TextureLoader().setCrossOrigin('anonymous').load(url, (t) => {
      const img = t.image as HTMLImageElement;
      if (img.width > maxSide) {
        const c = document.createElement('canvas');
        c.width = maxSide; c.height = maxSide / 2;
        c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
        (t as Texture<unknown>).image = c;
      }
      t.colorSpace = NoColorSpace;
      t.generateMipmaps = false;
      t.minFilter = LinearFilter;
      t.magFilter = LinearFilter;
      t.needsUpdate = true;
      resolve(t);
    }, undefined, () => reject(new Error('The panorama could not be loaded.')));
  });
}

const zee = new Vector3(0, 0, 1);
const tilt = new Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5));
function deviceQuaternion(e: DeviceOrientationEvent, out: Quaternion): Quaternion {
  const rad = Math.PI / 180;
  const turn = ((window.screen as Screen & { orientation?: { angle: number } }).orientation?.angle ?? 0) * rad;
  out.setFromEuler(new Euler((e.beta ?? 0) * rad, (e.alpha ?? 0) * rad, -(e.gamma ?? 0) * rad, 'YXZ'));
  return out.multiply(tilt).multiply(new Quaternion().setFromAxisAngle(zee, -turn));
}

export interface PanoramaViewerProps {
  stops: PanoramaStop[];
  startId: string;
  sight?: SightPlan | null;
  title?: string;
  onClose(): void;
  className?: string;
  /** The live view's field of view, so arriving from it does not jump. */
  startFov?: number;
  /** False shows the picture alone: the tour around it keeps its own controls. */
  chrome?: boolean;
  onLoaded?(): void;
}

export const PanoramaViewer: React.FC<PanoramaViewerProps> = ({ stops, startId, sight, title, onClose, className, startFov, chrome = true, onLoaded }) => {
  const host = useRef<HTMLDivElement>(null);
  const labels = useRef<HTMLDivElement>(null);
  const [id, setId] = useState(startId);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [gyro, setGyro] = useState(false);
  const here = stops.find((s) => s.id === id) ?? stops[0];
  const spots = useMemo<Hotspot[]>(() => (here ? panoramaHotspots(here, stops, sight) : []), [here, stops, sight]);
  const look = useRef({ yaw: 0, pitch: 0, fov: Math.min(FOV.max, Math.max(FOV.min, startFov ?? FOV.start)), offset: null as number | null, device: null as Quaternion | null });
  const loaded = useRef(onLoaded);
  loaded.current = onLoaded;
  const canGyro = typeof window !== 'undefined' && 'DeviceOrientationEvent' in window && !!window.matchMedia?.('(pointer: coarse)').matches;

  const state = useRef<{ renderer: WebGLRenderer; scene: Scene; camera: PerspectiveCamera; sphere: Mesh; rings: Mesh[]; frame: number } | null>(null);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const renderer = new WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.domElement.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;cursor:grab';
    el.prepend(renderer.domElement);
    const scene = new Scene();
    const camera = new PerspectiveCamera(FOV.start, 1, 0.1, 100);
    const sphere = new Mesh(new SphereGeometry(50, 64, 32), new MeshBasicMaterial({ color: '#111111', side: DoubleSide }));
    scene.add(sphere);
    const s = { renderer, scene, camera, sphere, rings: [] as Mesh[], frame: 0 };
    state.current = s;
    const dir = new Vector3(); const p = new Vector3();
    const tick = () => {
      s.frame = requestAnimationFrame(tick);
      const w = el.clientWidth; const h = el.clientHeight;
      if (renderer.domElement.width !== Math.round(w * renderer.getPixelRatio()) || renderer.domElement.height !== Math.round(h * renderer.getPixelRatio())) {
        renderer.setSize(w, h, false);
        camera.aspect = w / Math.max(1, h);
      }
      const l = look.current;
      camera.fov = l.fov;
      camera.updateProjectionMatrix();
      if (l.device) {
        camera.quaternion.copy(l.device);
        if (l.offset !== null) camera.quaternion.premultiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), l.offset));
      } else {
        dir.set(Math.cos(l.pitch) * Math.cos(l.yaw), Math.sin(l.pitch), Math.cos(l.pitch) * Math.sin(l.yaw));
        camera.up.set(0, 1, 0);
        camera.lookAt(dir);
      }
      camera.updateMatrixWorld();
      renderer.render(scene, camera);
      const nodes = labels.current?.children;
      if (!nodes) return;
      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i] as HTMLElement;
        const ring = s.rings[i];
        if (!ring) continue;
        p.copy(ring.position).project(camera);
        const visible = p.z < 1 && Math.abs(p.x) < 1.1 && Math.abs(p.y) < 1.1;
        node.style.opacity = visible ? '1' : '0';
        node.style.pointerEvents = visible ? 'auto' : 'none';
        node.style.transform = `translate(${((p.x + 1) / 2) * w}px, ${((1 - p.y) / 2) * h}px) translate(-50%, 8px)`;
      }
    };
    tick();
    return () => {
      cancelAnimationFrame(s.frame);
      for (const r of s.rings) { r.geometry.dispose(); (r.material as MeshBasicMaterial).dispose(); }
      sphere.geometry.dispose();
      const m = sphere.material as unknown as { uniforms?: { map?: { value: Texture } }; dispose(): void };
      m.uniforms?.map?.value.dispose();
      m.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      state.current = null;
    };
  }, []);

  useEffect(() => {
    const s = state.current;
    const url = here?.panorama?.url;
    if (!s || !url || !here) return;
    let live = true;
    setLoading(true);
    setError(null);
    const max = Math.min(PANORAMA_WIDTH, s.renderer.capabilities.maxTextureSize);
    loadPanorama(url, max).then((tex) => {
      if (!live) { tex.dispose(); return; }
      const old = s.sphere.material as unknown as { uniforms?: { map?: { value: Texture } }; dispose(): void };
      old.uniforms?.map?.value.dispose();
      old.dispose();
      s.sphere.material = panoramaMaterial(tex);
      const start = lookOf(here.camera);
      look.current = { ...look.current, yaw: start.yaw, pitch: Math.max(-0.6, Math.min(0.6, start.pitch)), offset: look.current.device ? null : look.current.offset };
      setLoading(false);
      loaded.current?.();
    }, (e: Error) => { if (live) { setError(e.message); setLoading(false); } });
    return () => { live = false; };
  }, [here]);

  useEffect(() => {
    const s = state.current;
    if (!s) return;
    for (const r of s.rings) { s.scene.remove(r); r.geometry.dispose(); (r.material as MeshBasicMaterial).dispose(); }
    s.rings = spots.map((h) => {
      const ring = new Mesh(new RingGeometry(0.22, 0.3, 48), new MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.85, side: DoubleSide, depthTest: false }));
      const reach = Math.min(RING_AT, h.distance);
      ring.position.set(h.direction[0] * reach, h.direction[1] * reach, h.direction[2] * reach);
      if (h.direction[1] < -0.05) ring.rotation.x = -Math.PI / 2;
      else ring.lookAt(0, 0, 0);
      ring.renderOrder = 1;
      s.scene.add(ring);
      return ring;
    });
  }, [spots]);

  useEffect(() => {
    if (!gyro) { look.current.device = null; return; }
    const q = new Quaternion();
    const on = (e: DeviceOrientationEvent) => {
      if (e.alpha === null) return;
      const l = look.current;
      l.device = deviceQuaternion(e, q).clone();
      if (l.offset === null) {
        const f = new Vector3(0, 0, -1).applyQuaternion(l.device);
        l.offset = Math.atan2(f.z, f.x) - l.yaw;
      }
    };
    window.addEventListener('deviceorientation', on);
    return () => { window.removeEventListener('deviceorientation', on); look.current.device = null; look.current.offset = null; };
  }, [gyro]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const l = look.current;
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft') l.yaw -= 0.15;
      else if (e.key === 'ArrowRight') l.yaw += 0.15;
      else if (e.key === 'ArrowUp') l.pitch = Math.min(1.4, l.pitch + 0.1);
      else if (e.key === 'ArrowDown') l.pitch = Math.max(-1.4, l.pitch - 0.1);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const drag = useRef<{ x: number; y: number; id: number; pinch?: number } | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const onDown = (e: React.PointerEvent) => {
    if (e.target !== state.current?.renderer.domElement) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    (e.target as Element).setPointerCapture?.(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
  };
  const onMove = (e: React.PointerEvent) => {
    const at = pointers.current.get(e.pointerId);
    if (!at) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const l = look.current;
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      const span = Math.hypot(a.x - b.x, a.y - b.y);
      if (drag.current?.pinch) l.fov = Math.min(FOV.max, Math.max(FOV.min, l.fov * (drag.current.pinch / span)));
      drag.current = { ...(drag.current ?? { x: 0, y: 0, id: e.pointerId }), pinch: span };
      return;
    }
    if (l.device) return;
    const h = host.current?.clientHeight ?? 600;
    const k = ((l.fov * Math.PI) / 180) / h;
    l.yaw -= (e.clientX - at.x) * k;
    l.pitch = Math.max(-1.4, Math.min(1.4, l.pitch + (e.clientY - at.y) * k));
  };
  const onUp = (e: React.PointerEvent) => { pointers.current.delete(e.pointerId); if (pointers.current.size < 2 && drag.current) drag.current.pinch = undefined; };
  const onWheel = (e: React.WheelEvent) => { const l = look.current; l.fov = Math.min(FOV.max, Math.max(FOV.min, l.fov + e.deltaY * 0.04)); };

  const toggleGyro = async () => {
    if (gyro) { setGyro(false); return; }
    const ask = (DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> }).requestPermission;
    if (ask && (await ask().catch(() => 'denied')) !== 'granted') {
      toast.error('Your phone refused motion access', { description: 'Allow motion for this site in the browser settings, or drag to look around.' });
      return;
    }
    look.current.offset = null;
    setGyro(true);
  };

  if (!here) return null;
  return (
    <div ref={host} className={cn('absolute inset-0 z-20 select-none bg-neutral-950', className)} data-testid="panorama-viewer"
      onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onWheel={onWheel}>
      <div ref={labels} className="pointer-events-none absolute inset-0">
        {spots.map((h) => (
          <button key={h.id} type="button" onPointerDown={(e) => e.stopPropagation()} onClick={() => setId(h.id)}
            className={cn('absolute left-0 top-0 whitespace-nowrap rounded-sm bg-card/90 px-2.5 py-1 text-xs font-medium text-foreground shadow-overlay transition-opacity', FOCUS)}>
            {h.name}
          </button>
        ))}
      </div>
      {chrome && (loading || error) && (
        <div role="status" className="absolute inset-0 flex items-center justify-center gap-2 text-sm text-neutral-300">
          {loading ? <><Loader2 className="h-5 w-5 animate-spin motion-reduce:animate-none" />Loading 360° View</> : error}
        </div>
      )}
      {chrome && <div className="pointer-events-none absolute inset-0 flex flex-col justify-between p-3 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <div className={cn(PANEL, 'min-w-0 px-4 py-2.5')} aria-live="polite">
            {title && <p className="truncate text-xs text-muted-foreground">{title}</p>}
            <h2 className="truncate font-sans text-lg font-semibold leading-tight">{here.name} · 360°</h2>
          </div>
          <div className={cn(PANEL, 'flex p-1')}>
            {canGyro && (
              <button type="button" aria-pressed={gyro} aria-label="Look Around by Turning the Phone" className={cn(ICON, gyro && 'bg-primary/15 text-primary')} onClick={() => void toggleGyro()}>
                <Compass />
              </button>
            )}
            <button type="button" className={ICON} aria-label="Close 360° View" onClick={onClose}><X /></button>
          </div>
        </div>
        <div className="flex flex-col items-center gap-2">
          <p className="rounded-sm bg-card/90 px-3 py-1.5 text-center text-xs text-muted-foreground">
            {gyro ? 'Turn the phone to look around. Tap a name to go there.' : 'Drag to look around. Tap a name on the floor to go there.'}
          </p>
          {stops.length > 1 && (
            <nav aria-label="360° Views" className={cn(PANEL, 'flex max-w-full gap-0.5 overflow-x-auto p-1 [scrollbar-width:none]')}>
              {stops.map((s) => (
                <button key={s.id} type="button" aria-pressed={s.id === here.id} onClick={() => setId(s.id)}
                  className={cn('h-10 shrink-0 whitespace-nowrap rounded-sm px-3.5 text-sm transition-colors', FOCUS, s.id === here.id ? 'bg-primary font-semibold text-primary-foreground' : 'text-foreground hover:bg-surface-hover')}>
                  {s.name}
                </button>
              ))}
            </nav>
          )}
        </div>
      </div>}
    </div>
  );
};

export default PanoramaViewer;
