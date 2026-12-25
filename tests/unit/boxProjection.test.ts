import { describe, expect, it } from 'vitest';

import { patchBoxProjection } from '@/components/features/scenestudio/boxProjection';

describe('a polished surface', () => {
  it('reflects the room box-projected from its own probe', () => {
    const shader = {
      uniforms: {}, vertexShader: '#include <common>\n#include <worldpos_vertex>',
      fragmentShader: '#include <common>\n#include <envmap_physical_pars_fragment>',
    } as unknown as Parameters<typeof patchBoxProjection>[0];
    patchBoxProjection(shader);
    expect(shader.vertexShader).toContain('vBoxWorld = ');
    expect(shader.fragmentShader).toContain('reflectVec = normalize( vBoxWorld + reflectVec * reach - probeAt );');
    expect(Object.keys(shader.uniforms)).toEqual(['boxMin', 'boxMax', 'probeAt', 'boxOn']);
  });
});
