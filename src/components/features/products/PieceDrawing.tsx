import type { ReactNode } from 'react';

export type PieceKind = 'skirting' | 'step' | 'round' | 'l' | 'grille' | 'mosaic' | 'hexagon' | 'herringbone' | 'basket' | 'strips';

// The first five are copied from the website's TileOptions.tsx: keep the two alike.
const DRAWING: Record<PieceKind, ReactNode> = {
  skirting: <path d="M4 25 44 17v8L4 33zM4 25l2-2 40-8-2 2M46 15v8l-2 2" />,
  step: <path d="M4 20 22 10l22 13-18 10zM4 20v5l22 13v-5M26 38l18-10v-5" />,
  round: <path d="M4 18h34a5 5 0 0 1 0 10H4zM4 18l8-6h26l5 7.500" />,
  l: <path d="M4 17 22 8l22 11-18 9zM4 17v3l22 11v-3M26 31v7l3-1.500v-7M29 29.500 44 22v-3" />,
  grille: <path d="M4 14h40v20H4zM8 19h9M20 19h9M32 19h8M13 24h9M26 24h9M8 29h9M20 29h9M32 29h8" />,
  mosaic: <path d="M8 8h32v32H8zM16 8v32M24 8v32M32 8v32M8 16h32M8 24h32M8 32h32" />,
  hexagon: <path d="M16 8l7 4v8l-7 4-7-4v-8zM30 8l7 4v8l-7 4-7-4v-8zM23 20l7 4v8l-7 4-7-4v-8zM37 20l7 4v8l-7 4-7-4v-8z" />,
  herringbone: <path d="M8 14l6-6 12 12-6 6zM26 20l12-12 6 6-12 12zM8 28l6-6 12 12-6 6zM26 34l12-12 6 6-12 12z" />,
  basket: <path d="M8 8h32v32H8zM24 8v32M8 24h32M16 8v16M24 16h16M8 32h16M32 24v16" />,
  strips: <path d="M8 8h32v32H8zM8 16h32M8 24h32M8 32h32M24 8v8M16 16v8M32 16v8M24 24v8M16 32v8M32 32v8" />,
};

const KINDS: Array<[RegExp, PieceKind]> = [
  [/hexagon/i, 'hexagon'],
  [/herringbone/i, 'herringbone'],
  [/basket/i, 'basket'],
  [/mosaic.*3x15/i, 'strips'],
  [/mosaic/i, 'mosaic'],
  [/skirting/i, 'skirting'],
  [/grille|grid/i, 'grille'],
  [/\bl[- ]?(shape|profile|piece|step|element)/i, 'l'],
  [/step|stair|tread|riser/i, 'step'],
  [/round|bullnose|edge/i, 'round'],
];

export const pieceKind = (name: string): PieceKind | null => KINDS.find(([re]) => re.test(name))?.[1] ?? null;

export function PieceDrawing({ name, className }: { name: string; className?: string }) {
  const kind = pieceKind(name);
  if (!kind) return null;
  return (
    <svg
      viewBox="0 0 48 48"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden="true"
      className={className}
    >
      {DRAWING[kind]}
    </svg>
  );
}
