// @vitest-environment jsdom
import { act, createElement, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const make = vi.hoisted(() => vi.fn(async () => ({ success: true, charged: true, credits_used: 6, asset: { label: 'Green stone' } })));
vi.mock('@/services/sceneLibraryService', () => ({ sceneLibraryService: { make }, LIBRARY_PROPS: {} }));
vi.mock('@/services/sceneStudioService', () => ({ sceneStudioService: {} }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));

import { MakeWithAi } from '@/components/features/scenestudio/MakeWithAi';

const floor = { label: 'Floor · Bedroom', target: { kind: 'surface' as const, room_id: 'r1', surface: 'floor' as const } };
const rooms = [{ id: 'r1', name: 'Bedroom' }];
let host: HTMLDivElement;
let root: Root;
const show = (p: Omit<ComponentProps<typeof MakeWithAi>, 'floorPlanId' | 'credits'>) =>
  act(async () => root.render(createElement(MakeWithAi, { floorPlanId: 'f', credits: { described: 10, texture: 6 }, ...p })));
const button = (name: string) => [...host.querySelectorAll('button')].find((b) => b.textContent === name) as HTMLButtonElement;
const press = (name: string) => act(async () => button(name).click());
const words = () => host.querySelector('textarea') as HTMLTextAreaElement;
const type = (value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(words(), value);
  words().dispatchEvent(new Event('input', { bubbles: true }));
});

describe('Make with AI', () => {
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
  });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); make.mockClear(); vi.unstubAllGlobals(); });

  it('says what is missing, then an example makes a piece at its size in the chosen room', async () => {
    const onMake = vi.fn(async () => true);
    await show({ add: { rooms, roomId: 'r1', onMake }, surfaces: [floor], onApplied: vi.fn() });
    expect(button('Make This Piece (10 credits)').disabled).toBe(true);
    expect(host.textContent).toContain('First describe it, or press an example.');
    await type('A tall radiator');
    expect(host.textContent).toContain('Fill in the width, depth and height');
    await press('Radiator');
    await press('Make This Piece (10 credits)');
    expect(onMake).toHaveBeenCalledWith(expect.objectContaining({ kind: 'radiator', roomId: 'r1', width_mm: 600, depth_mm: 110, height_mm: 1800 }));
  });

  it('a material is made for the surface that was chosen, at its own price', async () => {
    const onApplied = vi.fn();
    await show({ add: { rooms, roomId: null, onMake: vi.fn() }, surfaces: [floor], onApplied });
    await press('A Material');
    await press('Green Stone');
    await press('Make This Material (6 credits)');
    expect(make).toHaveBeenCalledWith('f', floor.target, 'Dark green stone with thin white veins');
    expect(onApplied).toHaveBeenCalled();
  });

  it('a selected piece keeps the words it was made from', async () => {
    await show({ piece: { label: 'Planter', described: 'Grey planter', made: true, width_mm: 400, depth_mm: 400, height_mm: 500, onMake: vi.fn() }, surfaces: [], onApplied: vi.fn() });
    expect(words().value).toBe('Grey planter');
    expect(button('Make It Again (10 credits)').disabled).toBe(false);
  });
});
