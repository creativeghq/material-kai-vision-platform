import { useEffect, useMemo } from 'react';
import { Color, PlaneGeometry } from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';

const PIXELS_PER_M = 900;
const MAX_SIDE = 1536;
/** Reflector overlays this colour; half in linear light is the one that changes nothing. */
const UNTINTED = new Color(0.5, 0.5, 0.5);

/** A true reflection over a mirror's glass, drawn only while the mirror is in view. `helper` keeps it out of the path tracers, light probes and captures: they read the metal behind it. */
export const LiveMirror: React.FC<{ w: number; h: number; z: number }> = ({ w, h, z }) => {
  const mirror = useMemo(() => {
    const k = Math.min(PIXELS_PER_M, MAX_SIDE / Math.max(w, h));
    const r = new Reflector(new PlaneGeometry(w, h), { color: UNTINTED, textureWidth: Math.round(w * k), textureHeight: Math.round(h * k), multisample: 4 });
    r.raycast = () => undefined;
    return r;
  }, [w, h]);
  useEffect(() => () => { mirror.geometry.dispose(); mirror.dispose(); }, [mirror]);
  return <primitive object={mirror} position={[0, 0, z]} userData={{ helper: true }} />;
};
