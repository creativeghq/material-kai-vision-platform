import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber/legacy';
import { Matrix4 } from 'three';

/** Longer than the last timed light probe, so the light has settled before drawing stops. */
const REST_AFTER_MS = 10000;
/** Changing the loop mode itself draws a frame or two; those are not a change to the room. */
const SETTLE_MS = 400;

/** The orbit's damping creeps for half a minute after a drag; below this nobody can see it. */
const moved = (a: Matrix4, b: Matrix4) => a.elements.some((v, i) => Math.abs(v - b.elements[i]) > 1e-4);

/** Stops drawing once nothing has moved, loaded or changed; input, a React commit or any `invalidate()` starts it again. */
export const RestWhenStill: React.FC<{ busy: boolean }> = ({ busy }) => {
  const gl = useThree((s) => s.gl);
  const get = useThree((s) => s.get);
  const last = useRef(0);
  const restedAt = useRef(0);
  const seen = useRef(new Matrix4());

  const wake = () => {
    last.current = performance.now();
    if (get().frameloop !== 'always') { get().setFrameloop('always'); get().invalidate(); }
  };

  // No dependencies on purpose: every render of the room is a change worth drawing.
  useEffect(wake);

  useEffect(() => {
    const el = gl.domElement.parentElement ?? gl.domElement;
    const on: Array<[EventTarget, string]> = [[el, 'pointermove'], [el, 'wheel'], [window, 'pointerdown'], [window, 'keydown'], [window, 'resize']];
    for (const [t, name] of on) t.addEventListener(name, wake, { passive: true });
    return () => { for (const [t, name] of on) t.removeEventListener(name, wake); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `wake` reads refs and the store only
  }, [gl]);

  useFrame(({ camera, frameloop }) => {
    const now = performance.now();
    const stirred = frameloop !== 'always' && now - restedAt.current > SETTLE_MS;
    if (busy || stirred || moved(seen.current, camera.matrixWorld)) {
      seen.current.copy(camera.matrixWorld);
      wake();
    } else if (frameloop === 'always' && now - last.current > REST_AFTER_MS) { restedAt.current = now; get().setFrameloop('demand'); }
  });
  return null;
};
