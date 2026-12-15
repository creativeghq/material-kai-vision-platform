import { describe, expect, it } from 'vitest';

import { applyLut, matchColours } from '@/lib/scene/colourMatch';
import { partColours, type Finish } from '@/lib/scene/sceneSurfaces';
import { deltaE } from '@/lib/surfaceRenderer/fidelity';

type Rgb = [number, number, number];
const fill = (...runs: Array<[Rgb, number]>) => new Uint8ClampedArray(runs.flatMap(([c, n]) => Array.from({ length: n }, () => [...c, 255]).flat()));
const at = (px: Uint8ClampedArray, i: number): Rgb => [px[i * 4], px[i * 4 + 1], px[i * 4 + 2]];

const SAGE: Rgb = [140, 138, 126]; const DARK: Rgb = [43, 43, 43];

describe('a generated model carries the colours chosen for it', () => {
  it('brings a sofa that came back brown to its sage, and leaves its dark legs dark', () => {
    const px = fill([[112, 100, 84], 900], [[46, 46, 46], 100]);
    const lut = matchColours(px, [{ from: '#8c8a7e', to: '#8c8a7e' }, { from: '#2b2b2b', to: '#2b2b2b' }])!;
    applyLut(px, lut);
    expect(deltaE(at(px, 0), SAGE)).toBeLessThan(4);
    expect(deltaE(at(px, 950), DARK)).toBeLessThan(5);
  });

  it('keeps the shading: a darker fold stays darker', () => {
    const px = fill([[112, 100, 84], 700], [[80, 71, 60], 300]);
    applyLut(px, matchColours(px, [{ from: '#8c8a7e', to: '#8c8a7e' }])!);
    expect(at(px, 800)[0]).toBeLessThan(at(px, 0)[0] - 15);
  });

  it('follows a new choice from the colour the model was made in', () => {
    const px = fill([SAGE, 1000]);
    applyLut(px, matchColours(px, [{ from: '#8c8a7e', to: '#1f3a5f' }])!);
    expect(deltaE(at(px, 0), [31, 58, 95])).toBeLessThan(5);
  });

  it('does nothing when the colour already holds, and never paints a part that is another colour', () => {
    expect(matchColours(fill([SAGE, 1000]), [{ from: '#8c8a7e', to: '#8c8a7e' }])).toBeNull();
    expect(matchColours(fill([[250, 250, 250], 1000]), [{ from: '#a37059', to: '#a37059' }])).toBeNull();
  });

  it('reads what each part was made in from the finish the model was made with', () => {
    const f = (hex: string) => ({ hex }) as Finish;
    expect(partColours({ kind: 'sofa', model_finish: 'upholstery in colour #8c8a7e, legs in colour #2b2b2b' }, { upholstery: f('#1f3a5f') }))
      .toEqual([{ from: '#8c8a7e', to: '#1f3a5f' }]);
    expect(partColours({ kind: 'pendant', colour_hex: '#2e2c29' }, {})).toEqual([{ from: '#2e2c29', to: '#2e2c29' }]);
    expect(partColours({ kind: 'sofa', model_finish: null }, { upholstery: f('#1f3a5f') })).toEqual([{ from: '#1f3a5f', to: '#1f3a5f' }]);
  });
});
