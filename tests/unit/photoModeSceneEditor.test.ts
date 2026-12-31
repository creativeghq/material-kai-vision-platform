import { describe, expect, it, vi } from 'vitest';

import { walkPlanOf } from '@/components/features/scenestudio/ScrollWalkthrough';
import { boundaryAlong } from '@/lib/scene/envelope';
import { cameraInRoom, walkableRooms } from '@/lib/scene/cameraRoom';
import { changesOf, modelStalled, readStalled, restoreObjects } from '@/lib/scene/sceneUndo';
import { planBounds, planFrame, type PlanRoom } from '@/lib/scene/sceneGeometry';
import { needsRender } from '@/modules/showroom-scenes/services/showroomScenesService';
import { blankedSource } from '../helpers/sourceIndex';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

const part = (name: string) => blankedSource(`src/components/features/scenestudio/editor/${name}`);
const EDITOR = blankedSource('src/components/features/scenestudio/SceneEditor.tsx');
const DOCUMENT = part('useSceneDocument.ts');
const ADDING = part('useSceneAdding.ts');
const LIGHT = part('useLightAndPhotos.ts');
const RENDERS = part('useRenders.ts');
const REGION = blankedSource('src/components/features/ai/RegionEditCanvas.tsx');
const OBJECT_3D = blankedSource('supabase/functions/object-3d/index.ts');
const READ = blankedSource('supabase/functions/scene-studio-read/index.ts');
const between = (src: string, from: string, to: string) => {
  const at = src.indexOf(from);
  expect(at, from).toBeGreaterThan(-1);
  const end = src.indexOf(to, at);
  expect(end, to).toBeGreaterThan(at);
  return src.slice(at, end);
};

const square: PlanRoom['outline'] = [[0, 0], [4000, 0], [4000, 4000], [0, 4000]];
const room = (id: string, extra: Partial<PlanRoom> = {}): PlanRoom => ({ id, name: id, outline: square, height_mm: null, ...extra });
const levels = [
  { level_index: 0, name: 'Ground', elevation_mm: 0, height_mm: 2700 },
  { level_index: 1, name: 'First', elevation_mm: 3000, height_mm: 2700 },
];

describe('undo and Reset Layout', () => {
  const at = '2026-12-18T10:00:00Z';
  const piece = (id: string, extra = {}) => ({ id, x_mm: 0, removed_at: null as string | null, ...extra });

  it('takes a piece added since out of the room instead of only off the screen', () => {
    expect(restoreObjects([piece('a', { x_mm: 9 }), piece('b')], [piece('a')], at)).toEqual([
      expect.objectContaining({ id: 'a', x_mm: 0 }), expect.objectContaining({ id: 'b', removed_at: at }),
    ]);
  });

  it('keeps a 3D model made since and never brings back a deleted piece', () => {
    const made = piece('a', { model_status: 'ready' as const, model_storage_path: 'm.glb' });
    const back = restoreObjects([made], [piece('a', { model_status: null }), piece('gone')], at);
    expect(back).toHaveLength(1);
    expect(back[0]).toMatchObject({ model_status: 'ready', model_storage_path: 'm.glb' });
  });

  it('both go through it', () => {
    expect(between(DOCUMENT, 'const resetLayout', 'const undo')).toContain('restoreObjects(');
    expect(between(DOCUMENT, 'const undo', 'const setSlot')).toContain('restoreObjects(');
  });
});

describe('a picture belongs to the room and storey it was taken in', () => {
  const frame = planFrame(planBounds([room('down')], []));

  it('tells two storeys apart', () => {
    const up = room('up', { level_index: 1 });
    expect(cameraInRoom([0, 4.5, 0], up, levels, frame)).toBe(true);
    expect(cameraInRoom([0, 4.5, 0], room('down'), levels, frame)).toBe(false);
    expect(cameraInRoom([0, 1.5, 0], up, levels, frame)).toBe(false);
    expect(cameraInRoom([0, 1.5, 0], room('down'), levels, frame)).toBe(true);
    expect(cameraInRoom([9, 1.5, 0], room('down'), levels, frame)).toBe(false);
  });

  it('walks the same rooms it photographs when there is a garden', () => {
    const rooms = [room('garden', { outdoor_kind: 'lawn' }), room('down'), room('void', { floor_void: true })];
    expect(walkableRooms(rooms).map((r) => r.id)).toEqual(['down']);
    expect(walkPlanOf(rooms, [], [], [], levels).walk).toHaveLength(1);
    const loop = LIGHT.slice(LIGHT.indexOf('const photographRooms'));
    expect(loop).toContain('walkableRooms(data.rooms)');
    expect(loop).toContain('walkPlanOf(data.rooms,');
  });

  it('pictures, light and camera moves leave the 2D plan first, which has no 3D canvas', () => {
    const stage = part('useStage.ts');
    expect(between(stage, 'const openCanvas', 'const in3d')).toContain('setPlanView(false)');
    for (const src of [LIGHT, RENDERS]) expect(src).toContain('await in3d()');
    expect(RENDERS).not.toContain('canvasRef');
    expect(EDITOR).not.toContain('canvasRef.current');
    expect(between(LIGHT, 'const photographRooms', 'return {')).toContain('clearStage()');
  });

  it('stops photographing and baking when the editor closes', () => {
    expect(LIGHT).toMatch(/useEffect\(\(\) => \(\) => \{ photoStop\.current = true; bakeStop\.current = true; \}, \[\]\)/);
  });
});

describe('a paid job that did not finish', () => {
  const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();

  it('stops looking like one that is running', () => {
    expect(modelStalled({ model_status: 'processing', model_updated_at: ago(5) })).toBe(false);
    expect(modelStalled({ model_status: 'processing', model_updated_at: ago(20) })).toBe(true);
    expect(readStalled({ extract_status: 'extracting', updated_at: ago(5) })).toBe(false);
    expect(readStalled({ extract_status: 'extracting', updated_at: ago(15) })).toBe(true);
    expect(needsRender({ cache_status: 'claimed', claimed_at: ago(2) })).toBe(false);
    expect(needsRender({ cache_status: 'claimed', claimed_at: ago(12) })).toBe(true);
    expect(needsRender({ cache_status: 'ok', claimed_at: ago(12) })).toBe(false);
  });

  it('is refunded before the next charge', () => {
    const stale = OBJECT_3D.indexOf('await refundLost(admin, target, claimedAt)');
    expect(stale).toBeGreaterThan(OBJECT_3D.indexOf('if (stale) {'));
    expect(stale).toBeLessThan(OBJECT_3D.indexOf('const debit = await debitExternalServiceCredits('));
    const lost = READ.indexOf("admin.rpc('refund_lost_job'");
    expect(lost).toBeGreaterThan(-1);
    expect(lost).toBeLessThan(READ.indexOf('const debit = await debitExternalServiceCredits('));
  });

  it('a picture that was made is handed over even when saving it here fails', () => {
    expect(between(RENDERS, 'const makePicture', 'const show = ')).toMatch(/generate\([\s\S]*catch \(e\) \{\s*keepPaid\(result,/);
    expect(RENDERS.match(/sceneStudioService\.generate\(/g)).toHaveLength(1);
    expect(RENDERS.match(/sceneStudioService\.saveRender\(/g)).toHaveLength(1);
  });

  it('reading the image again asks first', () => {
    expect(EDITOR).toContain('onReadAgain={() => setRereadOpen(true)}');
    expect(part('RoomPanel.tsx')).toContain('onClick={onReadAgain}');
  });
});

describe('the image-edit gate', () => {
  it('checks the stored photo itself, before the debit', () => {
    const gate = OBJECT_3D.indexOf('target.source.path ? publicUrl(admin, target.source.path) : target.source.url');
    expect(gate).toBeGreaterThan(-1);
    expect(gate).toBeLessThan(OBJECT_3D.indexOf('const debit = await debitExternalServiceCredits('));
  });
});

describe('the painted area', () => {
  it('survives a resize, and an empty or second Apply is never sent', () => {
    expect(between(REGION, 'const sizeCanvas', 'const onResize')).toContain('drawImage(painted');
    const apply = between(REGION, 'const handleApply', 'const canApply');
    expect(apply.indexOf('busy.current')).toBeLessThan(apply.indexOf('await onApply('));
    expect(apply.indexOf('if (!maskDataUrl)')).toBeLessThan(apply.indexOf('await onApply('));
  });
});

describe('a sample on a quote', () => {
  it('waits for the furniture cut-out', () => {
    const src = blankedSource('src/components/features/visualizer/SurfaceVisualizer.tsx');
    expect(src).toMatch(/if \(!attachToQuoteItemId \|\| !rendered \|\| rendering \|\| maskPending \|\| maskFailed/);
  });
});

describe('two tabs on one room', () => {
  const SERVICE = blankedSource('src/services/sceneStudioService.ts');
  const row = (o: { id: string; x: number; label: string }) => ({ x_mm: o.x, label: o.label });

  it('sends only what this tab changed, with the value it was changed from', () => {
    const prev = [{ id: 'a', x: 1, label: 'Sofa' }, { id: 'b', x: 2, label: 'Lamp' }];
    expect(changesOf(row, [{ ...prev[0], x: 5 }, { ...prev[1] }, { id: 'new', x: 0, label: 'Rug' }], prev))
      .toEqual([{ id: 'a', was: { x_mm: 1 }, now: { x_mm: 5 } }]);
  });

  it('saves through the RPC that refuses a stale change and never inserts', () => {
    const save = between(SERVICE, 'async saveObjects(', 'async addObject(');
    expect(save).toContain("'save_scene_objects'");
    expect(save).not.toMatch(/upsert|\.insert\(/);
  });

  it('reads the room again only after the saves under way', () => {
    const load = between(DOCUMENT, 'const load = useCallback', 'useEffect(() => { void load()');
    expect(load.indexOf('await saving.current.tail')).toBeGreaterThan(-1);
    expect(load.indexOf('await saving.current.tail')).toBeLessThan(load.indexOf('sceneStudioService.load(id)'));
    expect(load.indexOf('openScene.current !== id')).toBeLessThan(load.indexOf('apply(d)'));
  });
});

describe('a showroom render charged and never attached', () => {
  const EDIT = blankedSource('supabase/functions/generate-region-edit/index.ts');

  it('is handed back, or refunded, before anything is charged again', () => {
    const own = EDIT.indexOf(".from('showroom_scene_variants')");
    const kept = EDIT.indexOf('if (kept?.length)');
    const refund = EDIT.indexOf("rpc('refund_lost_job'");
    const debit = EDIT.indexOf("rpc('debit_credits'");
    expect(own).toBeGreaterThan(-1);
    expect(kept).toBeGreaterThan(own);
    expect(refund).toBeGreaterThan(kept);
    expect(debit).toBeGreaterThan(refund);
  });

  it('the client names the variant', () => {
    expect(blankedSource('src/modules/showroom-scenes/services/showroomScenesService.ts')).toContain('variant_id: variant.id');
  });
});

describe('the house tools', () => {
  const TOOL = blankedSource('supabase/functions/_shared/tools/scene-studio-tools.ts');

  it('a storey and its stairs never count the garden', () => {
    expect(between(TOOL, 'async function houseOf', 'const extOf')).toContain(".is('outdoor_kind', null)");
    expect(between(ADDING, 'const addStorey', 'const storeyChange')).toContain('!r.outdoor_kind');
    expect(between(ADDING, 'const addStairs', 'const addStorey')).toContain('!r.outdoor_kind');
  });

  it('a window on another storey never blocks a cabinet', () => {
    expect(between(TOOL, "if (action === 'layout')", "if (CHOICE_ACTIONS.has(action))")).toContain('n(w.level_index) === n(found.level_index)');
    expect(blankedSource('src/components/features/scenestudio/KitchenRunEditor.tsx')).toContain('(w.level_index ?? 0) === (obj.level_index ?? 0)');
    expect(READ).toContain('read.walls[i].level === o.level');
  });

  it('approving a card accepts the answer it showed', () => {
    const accept = between(TOOL, "if (action === 'accept_choices')", "rpc('apply_client_choices'");
    expect(accept).toContain('answer_id: answer.id, confirm: true');
    expect(accept).toContain('sent.find((f) => f.id === answer_id)');
  });

  it('one fence runs along a plot', () => {
    const plot: Array<[number, number]> = [[0, 0], [9000, 0], [9000, 9000], [0, 9000]];
    const run = (wall_kind: 'fence' | 'wall') => [{ id: 'w', x1_mm: 9000, y1_mm: 0, x2_mm: 0, y2_mm: 0, thickness_mm: 60, height_mm: 1500, wall_kind }];
    expect(boundaryAlong(plot, run('fence'))).toBe('fence');
    expect(boundaryAlong(plot, run('wall'))).toBeNull();
    expect(boundaryAlong(plot.map(([x, y]) => [x + 500, y]), run('fence'))).toBeNull();
    const add = between(TOOL, "if (action === 'add_fence')", "if (action === 'add_plant')");
    expect(add.indexOf('boundaryAlong(')).toBeLessThan(add.indexOf('.insert(rows)'));
  });
});

describe('what a visitor sees', () => {
  const VIS = blankedSource('src/embed/materialkai-visualizer.ts');
  const VIEW = blankedSource('src/pages/PublicClientViewPage.tsx');

  it('another room brings its own surfaces, and a failed photo does not hide the next room', () => {
    expect(between(VIS, "this.field('Room'", "this.field('Product'")).toContain('this.drawSurfacePicker();');
    expect(between(VIS, 'private async loadScene', 'private async loadMask')).toContain("this.canvas.style.display = ''");
    expect(between(VIS, 'private clearCanvas', 'private get scene')).toContain('this.coverage = null');
  });

  it('a retry gets a fresh challenge', () => {
    expect(between(VIS, 'private async submitQuote', 'customElements.get(').match(/this\.resetChallenge\(\)/g)).toHaveLength(2);
  });

  it('feedback that failed is not shown as sent, and an outage is not a dead link', () => {
    const submit = between(VIEW, 'const submitFeedback', 'if (loading)');
    expect(submit.slice(submit.indexOf('catch'))).not.toContain('setSubmitted(');
    expect(VIEW).toContain('setFailed(true)');
  });
});
