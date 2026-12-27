// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Link } from 'react-router-dom';
import { AlarmClock } from 'lucide-react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { HubQueueButton } from '@/components/core/hub/HubQueueButton';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const dialog = () => document.querySelector('[role="dialog"]');

const mount = (props: { count: number | null; defaultOpen?: boolean }) => act(async () => {
  root.render(React.createElement(MemoryRouter, null,
    React.createElement(HubQueueButton, {
      icon: AlarmClock, title: 'Needs Action', label: 'Needs action', ...props,
      children: React.createElement(Link, { to: '/?record=1' }, 'A waiting row'),
    })));
});

beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

describe('HubQueueButton', () => {
  it('shows the count and keeps the rows out of the page until pressed', async () => {
    await mount({ count: 5 });
    expect(host.textContent).toBe('Needs action(5)');
    expect(dialog()).toBeNull();
    await act(async () => host.querySelector('button')!.click());
    expect(dialog()?.textContent).toContain('A waiting row');
  });

  it('says unknown, never 0, when the queue could not be read', async () => {
    await mount({ count: null });
    expect(host.textContent).toBe('Needs action(unknown)');
  });

  it('opens on arrival for a link that points inside, and closes when a row is followed', async () => {
    await mount({ count: 1, defaultOpen: true });
    expect(dialog()).not.toBeNull();
    await act(async () => dialog()!.querySelector('a')!.click());
    expect(dialog()).toBeNull();
  });
});
