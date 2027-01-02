import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';

const state = vi.hoisted(() => ({ value: { data: null as unknown, loading: false, failed: false, refresh: () => {} } }));
vi.mock('@/components/features/ai/cockpit/useCockpit', () => ({ useCockpit: () => state.value }));
vi.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ can: () => false }) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

import { Cockpit } from '@/components/features/ai/cockpit/Cockpit';

const BASE = {
  needs_you: 0, activity_days: 7, agents_waiting: { count: 0, items: [] }, conversations: [], activity: [], background: [],
  tasks: { open: 0, overdue: 0, due_today: 0, items: [] }, approvals: { count: 0, items: [] }, appointments_today: [],
};
const html = () => renderToStaticMarkup(
  React.createElement(MemoryRouter, null, React.createElement(Cockpit, { onAsk: () => {}, onOpenConversation: () => {}, onClose: () => {} })),
);

describe('Cockpit', () => {
  beforeEach(() => { state.value = { data: BASE, loading: false, failed: false, refresh: () => {} }; });

  it('leaves out a section the role may not see, and never shows it as zero', () => {
    const out = html();
    expect(out).toContain('Tasks Due');
    for (const label of ['Replies Owed', 'Orders to Act On', 'Open Projects', 'Quotes Out', 'Follow-Ups Due']) expect(out).not.toContain(label);
  });

  it('says a failed read failed, never that nothing is waiting', () => {
    state.value = { data: null, loading: false, failed: true, refresh: () => {} };
    const out = html();
    expect(out).toContain('could not be loaded');
    expect(out).not.toContain('Nothing is waiting');
  });

  it('offers a way to act on each row', () => {
    state.value.data = {
      ...BASE, needs_you: 2,
      agents_waiting: { count: 1, items: [{ conversation_id: 'c1', agent_id: 'erp', conversation: null, asked_at: new Date().toISOString(), kind: 'approval', title: 'Send the quote?' }] },
      tasks: { open: 1, overdue: 1, due_today: 0, items: [{ id: 't1', project_id: 'p1', project_name: 'House', title: 'Call the plumber', status: 'todo', due_on: '2026-01-01' }] },
      projects: { open: 1, items: [{ id: 'p1', name: 'House', status: 'in_progress', deadline: null, tasks_total: 1, tasks_done: 0, tasks_overdue: 1 }] },
    };
    const out = html();
    expect(out).toContain('2 things are waiting for you');
    expect(out).toContain('Answer');
    expect(out).toContain('Mark Call the plumber as done');
    expect(out).toContain('href="/projects/p1"');
    expect(out).toContain('Ask JARVIS about House');
  });
});
