// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const db = vi.hoisted(() => ({
  steps: [] as { id: string; name: string; description: string | null; is_active: boolean; display_order: number }[],
  operator: true,
  calls: [] as unknown[][],
}));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
vi.mock('@/contexts/WorkspaceContext', () => ({ useWorkspace: () => ({ isPlatformOperator: db.operator }) }));
vi.mock('@/components/Admin/GlobalAdminHeader', () => ({ GlobalAdminHeader: () => null }));
vi.mock('@/modules/quotes/services/QuotesService', () => ({
  quotesService: {
    getTimelineSteps: async (activeOnly = true) => db.steps.filter((s) => !activeOnly || s.is_active),
    updateTimelineStepDefinition: async (...a: unknown[]) => { db.calls.push(['update', ...a]); },
    reorderTimelineSteps: async (...a: unknown[]) => { db.calls.push(['reorder', ...a]); },
  },
}));

import { TimelineStepsManagement } from '@/modules/quotes/pages/TimelineStepsManagementPage';

let root: Root | null = null;
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const button = (label: string, nth = 0) =>
  [...document.querySelectorAll('button')].filter((b) => b.getAttribute('aria-label') === label || b.textContent === label)[nth];
const click = async (el: Element) => { act(() => { (el as HTMLElement).click(); }); await flush(); };

async function mount() {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  act(() => root!.render(createElement(TimelineStepsManagement, { embedded: true })));
  await flush();
}

afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
  db.calls = [];
  db.operator = true;
});

const STEPS = [
  { id: 'a', name: 'Survey', description: 'Visit', is_active: true, display_order: 0 },
  { id: 'b', name: 'Fitting', description: null, is_active: false, display_order: 1 },
];

describe('the timeline steps list', () => {
  it('keeps a switched-off step on the screen that can switch it on again', async () => {
    db.steps = STEPS;
    await mount();
    expect(document.body.textContent).toContain('Fitting');
    expect(document.body.textContent).toContain('Inactive');
  });

  it('saves an emptied description as empty', async () => {
    db.steps = STEPS;
    await mount();
    await click(button('Edit'));
    const box = document.querySelector('textarea')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, '');
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(button('Save'));
    expect(db.calls).toEqual([['update', 'a', { name: 'Survey', description: null, is_active: true, display_order: 0 }]]);
  });

  it('writes only the rows whose place changed', async () => {
    db.steps = STEPS;
    await mount();
    await click(button('Move down'));
    expect(db.calls).toEqual([['reorder', [{ id: 'b', display_order: 0 }, { id: 'a', display_order: 1 }]]]);
  });

  it('offers no change to someone the database would refuse', async () => {
    db.steps = STEPS;
    db.operator = false;
    await mount();
    expect(document.body.textContent).toContain('Set by the platform');
    expect(button('Edit')).toBeUndefined();
    expect(button('Add timeline step')).toBeUndefined();
  });
});
