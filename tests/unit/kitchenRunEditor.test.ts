// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { KitchenRunEditor } from '@/components/features/scenestudio/KitchenRunEditor';
import type { SceneObject } from '@/services/sceneStudioService';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement;
afterEach(() => { act(() => root?.unmount()); root = null; });

const run = (extra: Partial<SceneObject> = {}) => ({
  id: 'r', kind: 'kitchen_base', label: 'Run', x_mm: 600, y_mm: 300, rotation_deg: 0, width_mm: 1200, depth_mm: 600, height_mm: 900, elevation_mm: 0, level_index: 0,
  kitchen_layout: { modules: [{ type: 'door1', width_mm: 565 }, { type: 'drawers', width_mm: 600 }] }, ...extra,
}) as SceneObject;

const show = (obj: SceneObject) => {
  const onChange = vi.fn();
  host = document.createElement('div');
  document.body.replaceChildren(host);
  root = createRoot(host);
  act(() => root!.render(createElement(KitchenRunEditor, { obj, walls: [], openings: [], onChange })));
  return onChange;
};
const leave = (input: HTMLInputElement, value = input.value) => act(() => {
  input.value = value;
  input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
});
const firstWidth = () => host.querySelector<HTMLInputElement>('[aria-label="Width in cm"]')!;

describe('KitchenRunEditor', () => {
  it('leaving a width untouched changes nothing', () => {
    const onChange = show(run());
    expect(firstWidth().value).toBe('56.5');
    leave(firstWidth());
    expect(onChange).not.toHaveBeenCalled();
  });

  it('a width that does not fit is refused and the other units stay', () => {
    const onChange = show(run());
    leave(firstWidth(), '90');
    expect(onChange).not.toHaveBeenCalled();
    expect(host.textContent).toMatch(/Not built: .*does not fit/);
  });

  it('an island seating overhang can be cleared', () => {
    const onChange = show(run({ kind: 'island', width_mm: 1236, kitchen_layout: { modules: [{ type: 'door2', width_mm: 600 }], seating_mm: 300 } }));
    leave(host.querySelector<HTMLInputElement>('[id$="seating-overhang-cm-optional"]')!, '');
    expect(onChange).toHaveBeenCalledWith({ modules: [{ type: 'door2', width_mm: 600 }] });
  });
});
