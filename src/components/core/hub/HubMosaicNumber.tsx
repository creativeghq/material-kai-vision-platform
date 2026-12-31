import React from 'react';

import { cn } from '@/lib/utils';

/** 5x7 dot glyphs, row by row. Narrow marks are placed by hand below. */
const GLYPHS: Record<string, string> = {
  '0': '01110100011000110001100011000101110',
  '1': '00100011000010000100001000010001110',
  '2': '01110100010000100110010001000011111',
  '3': '11110000010000101110000010000111110',
  '4': '00010001100101010010111110001000010',
  '5': '11111100001111000001000011000101110',
  '6': '01110100001000011110100011000101110',
  '7': '11111000010001000100010000100001000',
  '8': '01110100011000101110100011000101110',
  '9': '01110100011000101111000010000101110',
  '€': '00111010001111001000111100100000111',
  '$': '00100011111010001110001011111000100',
  '-': '00000000000000001110000000000000000',
  '−': '00000000000000001110000000000000000',
};

/** Whether every character can be drawn; otherwise the figure is printed as text. */
const drawable = (s: string) => [...s].every((c) => c in GLYPHS || c === ',' || c === '.' || /\s/.test(c));

function tiles(text: string): { paths: [string, string, string]; width: number } {
  const paths: [string, string, string] = ['', '', ''];
  let x = 0;
  let seed = 5;
  const put = (cx: number, cy: number, i: number) => {
    seed = (seed * 7 + i * 3 + cx + 11) % 31;
    const shade = seed % 9 === 0 ? 2 : seed % 3 === 0 ? 1 : 0;
    paths[shade] += `M${((x + cx) * 10).toFixed(1)} ${(cy * 10).toFixed(1)}h8.7v8.7h-8.7z`;
  };
  for (const c of text) {
    if (/\s/.test(c)) { x += 2; continue; }
    if (c === ',' || c === '.') {
      put(0, 6, 0);
      if (c === ',') put(0, 6.9, 1);
      x += 2;
      continue;
    }
    [...GLYPHS[c]].forEach((on, i) => { if (on === '1') put(i % 5, Math.floor(i / 5), i); });
    x += 6;
  }
  return { paths, width: Math.max(x * 10 - 10, 10) };
}

/** MOSAIC NUMBER: the one figure a page is about, laid in tiles. One per page. */
export const HubMosaicNumber: React.FC<{ value: string; className?: string }> = ({ value, className }) => {
  if (!drawable(value)) {
    return <p className={cn('text-4xl font-medium tabular-nums tracking-tight sm:text-5xl', className)}>{value}</p>;
  }
  const { paths, width } = tiles(value);
  return (
    <svg
      role="img"
      aria-label={value}
      viewBox={`0 0 ${width} 78`}
      className={cn('block h-auto w-full max-sm:max-h-11 max-sm:w-auto', className)}
      style={{ maxWidth: Math.round(width * 1.12) }}
    >
      <path d={paths[0]} fill="hsl(var(--mosaic-1))" />
      <path d={paths[1]} fill="hsl(var(--mosaic-2))" />
      <path d={paths[2]} fill="hsl(var(--mosaic-3))" />
    </svg>
  );
};
