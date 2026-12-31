/** A door, drawer or lift-up front a person can open: hover shows a pin, the pin (or a double-click) opens it. Shared by Scene Studio and the assembly guides. */
import { useContext, useEffect, useRef, useState } from 'react';
import { Html } from '@/components/features/scenestudio/SceneHtml';
import { useFrame, type ThreeEvent } from '@react-three/fiber/legacy';
import type { Group } from 'three';
import { FrontPressContext } from '@/components/features/scenestudio/frontPress';

export interface FrontMove {
  kind: 'swing' | 'lift' | 'slide';
  /** Metres, in the parent's space. */
  pivot: [number, number, number];
  axis: 'x' | 'y';
  /** Radians when fully open. */
  angle: number;
  /** Metres along +z when fully open. */
  travel: number;
  /** Where the pin sits on the closed front, metres. */
  pin: [number, number, number];
  noun: string;
}

export const nounOfFront = (role: string): string => (role === 'drawer_front' ? 'Drawer' : role === 'lift_door' ? 'Flap' : 'Door');

/** Per-front open targets that follow `all` until a person opens or closes one front by hand. */
export function useFrontToggles(all: number): { target(i: number): number; toggle(i: number): void } {
  const [own, setOwn] = useState<Record<number, number>>({});
  useEffect(() => setOwn({}), [all]);
  return {
    target: (i) => own[i] ?? all,
    toggle: (i) => setOwn((o) => ({ ...o, [i]: (o[i] ?? all) > 0.5 ? 0 : 1 })),
  };
}

const PIN_LINGER_MS = 700;

/** The label on a front that opens or closes it. */
export const FrontPin: React.FC<{ open: boolean; noun: string; onToggle(): void; onPointerEnter?(): void; onPointerLeave?(): void }> = ({ open, noun, onToggle, onPointerEnter, onPointerLeave }) => (
  <button
    type="button"
    onPointerEnter={onPointerEnter}
    onPointerLeave={onPointerLeave}
    onClick={(e) => { e.stopPropagation(); onToggle(); }}
    className="flex items-center gap-1.5 whitespace-nowrap rounded-sm border border-hairline bg-card px-2 py-1 text-[11px] font-semibold text-foreground shadow-overlay"
  >
    <span className="h-1.5 w-1.5 rounded-full bg-[hsl(var(--accent-text))]" />
    {open ? `Close ${noun}` : `Open ${noun}`}
  </button>
);

export const MovingFront: React.FC<{
  move: FrontMove; target: number; onToggle(): void; disabled?: boolean;
  children: (hot: boolean) => React.ReactNode;
}> = ({ move, target, onToggle, disabled = false, children }) => {
  const press = useContext(FrontPressContext);
  const turn = useRef<Group>(null);
  const now = useRef(target);
  const [hot, setHot] = useState(false);
  const [pin, setPin] = useState(false);
  const linger = useRef<number | null>(null);
  const keep = () => { if (linger.current) window.clearTimeout(linger.current); linger.current = null; };
  const leave = () => { keep(); linger.current = window.setTimeout(() => setPin(false), PIN_LINGER_MS); };
  useEffect(() => () => { keep(); document.body.style.cursor = ''; }, []);

  useFrame((_, dt) => {
    const g = turn.current;
    if (!g) return;
    now.current += (target - now.current) * (1 - Math.exp(-dt * 7));
    if (Math.abs(target - now.current) < 1e-4) now.current = target;
    if (move.kind === 'slide') g.position.z = move.travel * now.current;
    else if (move.axis === 'y') g.rotation.y = move.angle * now.current;
    else g.rotation.x = move.angle * now.current;
  });

  const over = (e: ThreeEvent<PointerEvent>) => {
    if (disabled) return;
    e.stopPropagation();
    keep();
    setHot(true);
    setPin(true);
    document.body.style.cursor = 'pointer';
  };
  const out = () => { setHot(false); document.body.style.cursor = ''; leave(); };
  const act = (e: ThreeEvent<MouseEvent>) => { e.stopPropagation(); onToggle(); };
  const open = target > 0.5;
  const [px, py, pz] = move.pivot;
  return (
    <group position={move.pivot}>
      <group ref={turn}>
        <group
          position={[-px, -py, -pz]}
          onPointerOver={over}
          onPointerOut={out}
          onDoubleClick={disabled ? undefined : act}
          onClick={!disabled && press === 'click' ? act : undefined}
        >
          {children(hot && !disabled)}
          {pin && !disabled && (
            <Html position={move.pin} center zIndexRange={[40, 0]}>
              <FrontPin open={open} noun={move.noun} onToggle={onToggle} onPointerEnter={keep} onPointerLeave={leave} />
            </Html>
          )}
        </group>
      </group>
    </group>
  );
};
