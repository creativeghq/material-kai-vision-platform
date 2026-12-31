import { useLayoutEffect, useState } from 'react';
import { ContactShadows } from '@react-three/drei/legacy';
import { useThree } from '@react-three/fiber/legacy';

import { shadowsOnChange } from '@/components/features/scenestudio/shadowsOnChange';

/** The soft shadow under furniture, redrawn when something changed. drei counts `frames` from every render, so one frame per render is one redraw per change. */
export const FloorShadows: React.FC<{ size: number }> = ({ size }) => {
  const gl = useThree((s) => s.gl);
  const [, redraw] = useState(0);
  useLayoutEffect(() => shadowsOnChange(gl, () => redraw((n) => n + 1)), [gl]);
  return (
    <group userData={{ contactShadow: true }}>
      <ContactShadows position={[0, 0.004, 0]} scale={size} far={1.6} blur={1.6} opacity={0.45} resolution={1024} frames={1} />
    </group>
  );
};
