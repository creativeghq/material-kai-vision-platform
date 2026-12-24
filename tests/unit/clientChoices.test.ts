import { sceneQuoteNote } from '@/lib/scene/sceneQuoteResult';
import { describe, expect, it } from 'vitest';
import { choiceGroups, pickedChoices, priceOf, withChoices, type SceneChoice } from '../../src/lib/scene/clientChoices';
import { FIXED_KINDS, furnitureLayout, sameLayout } from '../../src/lib/scene/roomLayout';
import { KITCHEN_KINDS } from '../../src/lib/scene/kitchenComposition';
import type { SceneObject, SceneObjectFinish, SceneSurface } from '../../src/services/sceneStudioService';
import { blankedSource } from '../helpers/sourceIndex';

const choice = (c: Partial<SceneChoice>): SceneChoice => ({
  id: 'x', object_id: null, slot: null, room_id: null, surface: null, label: 'x', product_id: null, colour_hex: null, price_delta: null, currency: 'EUR', ...c,
});
const sofa = { object_id: 'sofa', slot: 'upholstery' as const };
const sage = choice({ ...sofa, id: 'sage', colour_hex: '#8c8a7e', price_delta: 0 });
const navy = choice({ ...sofa, id: 'navy', colour_hex: '#24324a', price_delta: 120 });
const olive = choice({ id: 'olive', room_id: 'living', surface: 'walls', colour_hex: '#7d8468', price_delta: -45 });
const surface = (s: Partial<SceneSurface>) => ({ id: 's', room_id: 'living', wall_id: null, product_id: null, colour_hex: '#ffffff', ...s }) as SceneSurface;
const piece = (o: Partial<SceneObject>) => ({ kind: 'sofa', label: 'Sofa', room_id: 'living', x_mm: 1000, y_mm: 1000, rotation_deg: 0, elevation_mm: 0, removed_at: null, ...o }) as SceneObject;
const objects = [piece({ id: 'sofa' }), piece({ id: 'table', kind: 'coffee_table', label: 'Table', x_mm: 2000 }), piece({ id: 'sink', kind: 'sink', label: 'Sink' })];
const place = (object_id: string, x_mm: number) => ({ object_id, x_mm, y_mm: 1000, rotation_deg: 0, elevation_mm: 0 });
const layout = (id: string, items: ReturnType<typeof place>[]) => choice({ id, room_id: 'living', label: id, layout: items });
const design = {
  objects,
  finishes: [{ id: 'f', object_id: 'sofa', slot: 'upholstery', product_id: null, colour_hex: '#8c8a7e' }] as SceneObjectFinish[],
  surfaces: [surface({ surface: 'walls' }), surface({ id: 'feature', surface: 'wall', wall_id: 'w1', colour_hex: '#a49084' })],
};
const rooms = [{ id: 'living', name: 'Living Room' }];
const groups = choiceGroups([sage, navy, olive], design, rooms);

describe('client choices', () => {
  it('groups options by part, without the one the design already has', () => {
    expect(groups.map((g) => [g.title, g.roomId, g.options.map((o) => o.id)])).toEqual([
      ['Sofa · Upholstery', 'living', ['navy']], ['Living Room · Walls', 'living', ['olive']],
    ]);
  });
  it('drops a choice whose object was removed', () => {
    expect(choiceGroups([navy], { ...design, objects: [{ ...objects[0], removed_at: '2026-01-01' }] }, rooms)).toEqual([]);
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
  it('lays a room out another way, leaving fixed units and the design alone', () => {
    const byWindow = layout('window', [place('sofa', 3000), place('table', 2000)]);
    const [group] = choiceGroups([byWindow], design, rooms);
    expect([group.title, group.key]).toEqual(['Living Room · Furniture Layout', 'living:layout']);
    const shown = withChoices(design, [byWindow]);
    expect(shown.objects.map((o) => o.x_mm)).toEqual([3000, 2000, 1000]);
    expect(design.objects[0].x_mm).toBe(1000);
  });
  it('hides a layout the room already has, and one saved before its furniture changed', () => {
    expect(choiceGroups([layout('now', [place('sofa', 1000), place('table', 2000)])], design, rooms)).toEqual([]);
    expect(choiceGroups([layout('old', [place('sofa', 3000)])], design, rooms)).toEqual([]);
    expect(choiceGroups([layout('gone', [place('sofa', 3000), place('lamp', 1)])], design, rooms)).toEqual([]);
  });
  it('never moves kitchen units, and reads a full turn as no turn', () => {
    for (const kind of KITCHEN_KINDS) expect(FIXED_KINDS.has(kind)).toBe(true);
    const now = furnitureLayout(objects, 'living');
    expect(now.map((p) => p.object_id)).toEqual(['sofa', 'table']);
    expect(sameLayout(now, now.map((p) => ({ ...p, rotation_deg: 360 })))).toBe(true);
  });
  it('can be offered, read, withdrawn and accepted from the agent, accepting only after approval', () => {
    const tool = blankedSource('supabase/functions/_shared/tools/scene-studio-tools.ts');
    const accept = tool.slice(tool.indexOf("action === 'accept_choices'"));
    expect(accept.indexOf('confirm !== true')).toBeGreaterThan(0);
    expect(accept.indexOf('confirm !== true')).toBeLessThan(accept.indexOf("rpc('apply_client_choices'"));
    expect(tool).toMatch(/action: z\.enum\(\[[^\]]*'choices', 'offer_choice', 'offer_layout', 'withdraw_choice', 'accept_choices'/);
  });
  it('go on the quote in SQL, from the requests, the room and the agent, with or without a quote named', () => {
    const tool = blankedSource('supabase/functions/_shared/tools/scene-studio-tools.ts');
    expect(tool).toContain("rpc('add_scene_to_quote', { p_quote_id: quoteId, p_floor_plan_id: scene_id })");
    expect(blankedSource('src/modules/projects/components/tabs/RequestsTab.tsx')).toContain('sceneStudioService.addToQuote(sceneId, null)');
    expect(blankedSource('src/components/features/scenestudio/SceneQuote.tsx')).toContain('quoteId === PROJECT ? null : quoteId');
    expect(tool + blankedSource('src/services/sceneStudioService.ts')).not.toMatch(/'draft', 'pending', 'sent'/);
  });
  it('tell the designer what did not reach the quote', () => {
    const base = { quote_id: 'q', quote_name: 'Q', quote_created: false, lines_added: 2, lines_without_price: 0, reduction: 0, reduction_left: 0, currency: 'EUR', choices_changed: null, already_sent_on: null };
    expect(sceneQuoteNote(base)).toBe('Every line is priced.');
    const note = sceneQuoteNote({ ...base, lines_without_price: 1, reduction: 45, reduction_left: 10, choices_changed: 'Sofa · Upholstery: Navy', already_sent_on: 'Q-12' });
    for (const part of ['1 without a price', '45', '10', 'Sofa · Upholstery: Navy', 'Q-12']) expect(note).toContain(part);
  });
  it('are served only where the visitor can answer, and only their ids come back', () => {
    const share = blankedSource('supabase/functions/moodboard-sheet-share/index.ts');
    expect(share).toMatch(/buildSceneWalkthrough\([^)]*view\.feedback_enabled(, true)?\)/);
    expect(share).toContain('p_choice_ids: choiceIds');
    expect(blankedSource('supabase/functions/real-estate-public/index.ts')).not.toMatch(/buildSceneWalkthrough\([^)]*true\)/);
  });
});
