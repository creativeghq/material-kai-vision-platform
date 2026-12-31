// @vitest-environment jsdom
import { act, createElement, forwardRef, useImperativeHandle } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { canvas, service, toasts } = vi.hoisted(() => {
  const now = '2026-01-01T00:00:00Z';
  const room = (id: string, level_index: number) => ({ id, name: `Room ${id}`, outline: [[0, 0], [4000, 0], [4000, 3000], [0, 3000]], height_mm: null, level_index });
  const chair = {
    id: 'chair', floor_plan_id: 's1', room_id: 'a', kind: 'armchair', label: 'Armchair', product_id: null, x_mm: 1000, y_mm: 1000, rotation_deg: 0, width_mm: 800, depth_mm: 800,
    height_mm: 800, elevation_mm: 0, size_source: 'manual', colour_hex: null, source: 'detected', removed_at: null, level_index: 0,
  };
  const pose = { position: [0, 1.5, 0], target: [1, 1.5, 0], fov: 60 };
  const data = {
    scene: {
      id: 's1', workspace_id: 'w1', project_id: null, project_plan_id: null, name: 'Home', default_wall_height_mm: 2600, source_kind: 'blank', source_storage_path: null,
      extract_status: 'ready', extract_error: null, extract_notes: null, view_camera: null, cabinet_hardware: null, client_look: 'latest', room_style: null, site_outline: null, created_at: now, updated_at: now,
    },
    rooms: [room('a', 0), room('b', 1)], walls: [], openings: [], surfaces: [], finishes: [], objects: [chair], products: {}, renders: [],
    views: [{ id: 'v1', floor_plan_id: 's1', name: 'Entrance', caption: null, sort_order: 10, camera: pose }],
    levels: [{ level_index: 0, name: 'Ground', elevation_mm: 0, height_mm: 2600 }, { level_index: 1, name: 'First', elevation_mm: 2900, height_mm: 2600 }], roofs: [], facades: [], choices: [],
  };
  const service: Record<string, ReturnType<typeof vi.fn>> = {
    load: vi.fn(async () => structuredClone(data)), slotCategories: vi.fn(async () => ({ surface: [] })), make3dCredits: vi.fn(async () => ({ standard: 5, premium: 9, texture: 2 })),
    twinKeys: vi.fn(async () => ({})), latestLightmap: vi.fn(async () => null), uploadCapture: vi.fn(async (_s: unknown, _b: unknown, tag: string) => `path/${tag}`),
    generate: vi.fn(async () => ({ image_url: 'https://x/render.jpg', credits_used: 4 })), saveObjects: vi.fn(async () => undefined), updateView: vi.fn(async () => undefined),
    saveRender: vi.fn(async (row: object) => ({ id: 'r1', created_at: now, fidelity: null, ...row })),
  };
  const blob = new Blob(['x']);
  const canvas = {
    capture: vi.fn(async () => ({ colour: blob, idPass: blob, idMap: {}, camera: pose, width: 1, height: 1 })), focusRoom: vi.fn(), flyTo: vi.fn(), resetView: vi.fn(), topView: vi.fn(), setPose: vi.fn(), pose: () => pose,
  };
  return { canvas, service, toasts: vi.fn() };
});

vi.mock('@/services/sceneStudioService', () => ({
  publicUrl: (p: string) => `https://x/${p}`,
  sceneStudioService: new Proxy(service, { get: (t, k: string) => t[k] ?? (async () => []) }),
}));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
vi.mock('@/services/sceneMaterialsService', () => ({ sceneModels: async () => [] }));
vi.mock('@/services/vocabularies', () => ({ loadVocabulary: async () => [{ value: 'japandi', label: 'Japandi', metadata: { brief: 'calm wood and stone', palette: [] } }] }));
vi.mock('@/services/sceneLibraryService', () => ({ sceneLibraryService: new Proxy({}, { get: () => async () => ({}) }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: toasts }) }));
vi.mock('@/components/features/scenestudio/SceneCanvas', () => ({
  SceneCanvas: forwardRef((_p: object, ref) => { useImperativeHandle(ref, () => canvas); return createElement('div', { 'data-testid': 'canvas' }); }),
}));
vi.mock('@/components/features/scenestudio/PlanView2D', () => ({ default: () => createElement('div', { 'data-testid': 'plan' }) }));
const none = vi.hoisted(() => () => null);
vi.mock('@/components/features/scenestudio/AgentPicks', () => ({ AgentPicks: none }));
vi.mock('@/components/features/scenestudio/SceneQuote', () => ({ SceneQuote: none }));
vi.mock('@/components/features/scenestudio/KitchenPrice', () => ({ KitchenPrice: none }));
vi.mock('@/components/features/scenestudio/ReadyMadeLinePrice', () => ({ ReadyMadeLinePrice: none }));
vi.mock('@/components/features/scenestudio/KitchenDrawingsDialog', () => ({ KitchenDrawingsDialog: none }));
vi.mock('@/components/features/scenestudio/SceneOutside', () => ({ OutsideDialog: none, OutsideStrip: none }));

import SceneEditor from '@/components/features/scenestudio/SceneEditor';
import type { SceneEditorProps } from '@/components/features/scenestudio/SceneEditor';
import { TooltipProvider } from '@/components/core/ui/tooltip';

let root: Root;
let host: HTMLElement;
const mount = (props: Partial<SceneEditorProps>) => root.render(createElement(TooltipProvider, null, createElement(SceneEditor, { sceneId: 's1', ...props })));
const settle = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const open = async (props: Partial<SceneEditorProps> = {}) => {
  await act(async () => { mount(props); });
  for (let i = 0; i < 200 && !host.querySelector('[data-testid=canvas]'); i++) { await vi.dynamicImportSettled(); await settle(10); }
  expect(host.querySelector('[data-testid=canvas]')).toBeTruthy();
};
const button = (label: string) => {
  const b = [...host.querySelectorAll('button')].find((x) => x.textContent?.trim() === label || x.getAttribute('aria-label') === label);
  if (!b) throw new Error(`no button "${label}"`);
  return b;
};
const press = (label: string) => act(async () => { button(label).click(); });
const plan2d = async () => {
  await press('2D Plan');
  for (let i = 0; i < 200 && !host.querySelector('[data-testid=plan]'); i++) { await vi.dynamicImportSettled(); await settle(10); }
  expect(host.querySelector('[data-testid=canvas]')).toBeNull();
};

beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  HTMLCanvasElement.prototype.getContext = (() => ({})) as never;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'requestAnimationFrame', 'performance'] });
  vi.clearAllMocks();
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); });

describe('the 3D room editor', () => {
  it('goes to a saved view and a room from the 2D plan, which has no canvas of its own', async () => {
    await open();
    await plan2d();
    await press('Entrance');
    await settle(500);
    expect(canvas.flyTo).toHaveBeenCalledTimes(1);
    await plan2d();
    await act(async () => { [...host.querySelectorAll('button')].find((b) => b.textContent?.startsWith('Room a'))!.click(); });
    await settle(500);
    expect(canvas.focusRoom).toHaveBeenCalledWith('a', false);
  }, 30_000);

  it('renders what the conversation asked for from the 2D plan, in the named style, and pays once', async () => {
    const onRendered = vi.fn();
    await open({ onRendered });
    await plan2d();
    await act(async () => { mount({ onRendered, intent: { mode: 'render', object_id: null, style: 'japandi', nonce: Date.now() } }); });
    for (let i = 0; i < 80 && !onRendered.mock.calls.length; i++) await settle(100);
    expect(canvas.capture).toHaveBeenCalledTimes(1);
    expect(service.generate).toHaveBeenCalledTimes(1);
    expect(service.generate.mock.calls[0][0]).toMatchObject({ mode: 'scene-render', style: 'Japandi — calm wood and stone', workspace_id: 'w1' });
    expect(onRendered).toHaveBeenCalledWith(expect.objectContaining({ label: 'Japandi', credits_used: 4, kind: 'full' }));
  }, 30_000);

  it('hands over a paid picture that could not be saved', async () => {
    const onRendered = vi.fn();
    service.saveRender.mockRejectedValueOnce(new Error('no room'));
    await open({ onRendered });
    await press('Render');
    await settle(1000);
    expect(onRendered).toHaveBeenCalledWith(expect.objectContaining({ image_url: 'https://x/render.jpg', credits_used: 4 }));
    expect(toasts).toHaveBeenCalledWith(expect.objectContaining({ title: 'Made, but not saved to this room' }));
  }, 30_000);

  it('takes everything out and Undo brings it back', async () => {
    await open();
    await press('Empty the Room');
    expect(host.textContent).toContain('Removed · click to put back');
    await press('Undo');
    await settle(100);
    expect(host.textContent).not.toContain('Removed · click to put back');
    expect(service.saveObjects).toHaveBeenCalledTimes(2);
  }, 30_000);
});
