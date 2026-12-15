import { describe, expect, it } from 'vitest';
import { choiceGroups, pickedChoices, priceOf, withChoices, type SceneChoice } from '../../src/lib/scene/clientChoices';
import type { SceneObjectFinish, SceneSurface } from '../../src/services/sceneStudioService';
import { blankedSource } from '../helpers/sourceIndex';

const choice = (c: Partial<SceneChoice>): SceneChoice => ({
  id: 'x', object_id: null, slot: null, room_id: null, surface: null, label: 'x', product_id: null, colour_hex: null, price_delta: null, currency: 'EUR', ...c,
});
const sofa = { object_id: 'sofa', slot: 'upholstery' as const };
const sage = choice({ ...sofa, id: 'sage', colour_hex: '#8c8a7e', price_delta: 0 });
const navy = choice({ ...sofa, id: 'navy', colour_hex: '#24324a', price_delta: 120 });
const olive = choice({ id: 'olive', room_id: 'living', surface: 'walls', colour_hex: '#7d8468', price_delta: -45 });
const surface = (s: Partial<SceneSurface>) => ({ id: 's', room_id: 'living', wall_id: null, product_id: null, colour_hex: '#ffffff', ...s }) as SceneSurface;
const design = {
  finishes: [{ id: 'f', object_id: 'sofa', slot: 'upholstery', product_id: null, colour_hex: '#8c8a7e' }] as SceneObjectFinish[],
  surfaces: [surface({ surface: 'walls' }), surface({ id: 'feature', surface: 'wall', wall_id: 'w1', colour_hex: '#a49084' })],
};
const rooms = [{ id: 'living', name: 'Living Room' }];
const objects = [{ id: 'sofa', label: 'Sofa', room_id: 'living' }];
const groups = choiceGroups([sage, navy, olive], design, rooms, objects);

describe('client choices', () => {
  it('groups options by part, without the one the design already has', () => {
    expect(groups.map((g) => [g.title, g.roomId, g.options.map((o) => o.id)])).toEqual([
      ['Sofa · Upholstery', 'living', ['navy']], ['Living Room · Walls', 'living', ['olive']],
    ]);
  });
  it('drops a choice whose object was removed', () => {
    expect(choiceGroups([navy], design, rooms, [{ ...objects[0], removed_at: '2026-01-01' }])).toEqual([]);
  });
  it('shows picks without touching the design, and leaves a feature wall alone', () => {
    const before = JSON.stringify(design);
    const shown = withChoices(design, pickedChoices(groups, { 'sofa:upholstery': 'navy', 'living:walls': 'olive' }));
    expect(shown.finishes.map((f) => f.colour_hex)).toEqual(['#24324a']);
    expect(shown.surfaces.map((s) => [s.surface, s.colour_hex])).toEqual([['wall', '#a49084'], ['walls', '#7d8468']]);
    expect(JSON.stringify(design)).toBe(before);
    expect(withChoices(design, [])).toBe(design);
  });
  it('adds price differences, and says nothing when none is priced', () => {
    expect(priceOf([navy, olive])).toEqual({ amount: 75, currency: 'EUR' });
    expect(priceOf([choice({})])).toBeNull();
    expect(priceOf([navy, { ...olive, currency: 'USD' }])).toBeNull();
  });
  it('are served only where the visitor can answer, and only their ids come back', () => {
    const share = blankedSource('supabase/functions/moodboard-sheet-share/index.ts');
    expect(share).toMatch(/buildSceneWalkthrough\([^)]*view\.feedback_enabled\)/);
    expect(share).toContain('p_choice_ids: choiceIds');
    expect(blankedSource('supabase/functions/real-estate-public/index.ts')).not.toMatch(/buildSceneWalkthrough\([^)]*true\)/);
  });
});
