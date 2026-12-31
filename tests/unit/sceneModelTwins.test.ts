import { describe, expect, it } from 'vitest';

import { blankedSource } from '../helpers/sourceIndex';

const EDGE = blankedSource('supabase/functions/object-3d/index.ts');
const EDITOR = blankedSource('src/components/features/scenestudio/editor/useObjectModels.ts');

describe('matching pieces share one 3D model', () => {
  it('a twin that already has a model in the same finish is reused before anything is charged', () => {
    expect(EDGE).toMatch(/rpc\('scene_object_twins'/);
    expect(EDGE.indexOf('await readyTwin(')).toBeGreaterThan(0);
    expect(EDGE.indexOf('await readyTwin(')).toBeLessThan(EDGE.indexOf('debitExternalServiceCredits('));
  });

  it('making all furniture 3D pays once per set of twins, and the rest share it', () => {
    expect(EDITOR).toMatch(/const batchCost = credits3d\.standard == null \? null : batchPaid\.length/);
    expect(EDITOR).toMatch(/const list = \[\.\.\.batchPaid\]/);
    expect(EDITOR).toMatch(/shareModelWithTwins\(/);
  });

  it('twins are decided once, in SQL, never by a second list in the client', () => {
    expect(blankedSource('src/services/sceneStudioService.ts')).toMatch(/rpc\('scene_object_twin_keys'/);
  });
});
