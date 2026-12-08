import { describe, it, expect, vi } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

import { runLane } from '@/components/Admin/BackgroundAgents/AgentRunBoard';
import type { AgentRun } from '@/services/backgroundAgents';

const run = (status: AgentRun['status'], heartbeatAgoMs = 0): AgentRun =>
  ({ id: status, agent_id: 'a', status, last_heartbeat: new Date(Date.now() - heartbeatAgoMs).toISOString() } as AgentRun);

describe('background agents board lanes', () => {
  it('puts what needs a person in Needs You: a failure, and a run whose heartbeat stopped', () => {
    expect(runLane(run('failed'))).toBe('needs_you');
    expect(runLane(run('processing', 24 * 60 * 60 * 1000))).toBe('needs_you');
  });

  it('keeps a live run in Working and a finished or cancelled one in Done', () => {
    expect(runLane(run('processing'))).toBe('working');
    expect(runLane(run('pending'))).toBe('working');
    expect(runLane(run('completed'))).toBe('done');
    expect(runLane(run('cancelled'))).toBe('done');
  });
});
