// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

const KEY = `vbr_${'a'.repeat(48)}`;
const db = vi.hoisted(() => ({ devices: [] as Array<Record<string, unknown>> }));

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
vi.mock('@/hooks/use-toast', () => { const toast = vi.fn(); return { useToast: () => ({ toast }) }; });
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));
vi.mock('@/services/viberApi', async (original) => ({
  ...(await original<object>()),
  viberApi: {
    devices: async () => [...db.devices],
    chats: async () => [],
    connect: async () => {
      db.devices = [{ id: 'd1', name: 'Android phone', created_at: new Date().toISOString(), last_seen_at: null, last_message_at: null }];
      return { device_id: 'd1', key: KEY };
    },
  },
}));

import { ViberInbox } from '@/pages/Inbox/viber/ViberInbox';

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const button = (text: string, within: ParentNode = document) =>
  [...within.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)!;
const click = async (el: HTMLElement) => { await act(async () => { el.click(); }); await flush(); };

let root: Root | null = null;
afterEach(async () => { await act(async () => { root?.unmount(); }); root = null; });

describe('connecting a Viber phone', () => {
  it('the copied guide carries the exact body and the key only once there is one', async () => {
    const { guideAsText, VIBER_BODY_TEMPLATE, KEY_PLACEHOLDER } = await import('@/pages/Inbox/viber/viberSetupGuide');
    expect(guideAsText(null)).toContain(`\n${VIBER_BODY_TEMPLATE}\n`);
    expect(guideAsText(null)).toContain(KEY_PLACEHOLDER);
    expect(guideAsText(KEY)).toContain(`Header Value: ${KEY}`);
  });


  it('keeps the key on screen after the first phone is created, and after closing and reopening', async () => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
    await act(async () => { root!.render(createElement(MemoryRouter, null, createElement(ViberInbox, { mode: 'viber', setMode: () => undefined }))); });
    await flush();

    await click(button('Connect a Phone'));
    const dialog = () => document.querySelector('[role="dialog"]')!;
    expect(dialog().textContent).toContain('Notification Received');
    expect(dialog().textContent).toContain('x-viber-key');
    expect(dialog().textContent).not.toContain(KEY);
    await click(button('Connect a Phone', dialog()));
    expect(dialog().textContent).toContain(KEY);
    expect(button('Copy Guide', dialog())).toBeTruthy();

    await click(button('Close', dialog()));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await click(button('Phone'));
    expect(dialog().textContent).toContain(KEY);
  });
});
