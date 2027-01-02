import { useCallback, useEffect, useState } from 'react';

import { supabase } from '@/integrations/supabase/client';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import type { ProjectStatus } from '@/modules/projects/services/projectsService';
import { todayLocalISO } from '@/utils/datetime';

/** What `get_agent_cockpit` returns. An absent section is one this role may not see. */
export interface CockpitData {
  needs_you: number;
  activity_days: number;
  agents_waiting: {
    count: number;
    items: Array<{ conversation_id: string; agent_id: string; conversation: string | null; asked_at: string; kind: 'approval' | 'question'; title: string | null }>;
  };
  conversations: Array<{ id: string; title: string; agent_id: string; last_message_at: string }>;
  activity: Array<{ agent_id: string; turns: number; failed: number; tool_calls: number; last_at: string }>;
  background: Array<{ id: string; name: string; last_run_status: string | null; last_run_at: string | null }>;
  tasks: {
    open: number; overdue: number; due_today: number;
    items: Array<{ id: string; project_id: string; project_name: string; title: string; status: string; due_on: string | null }>;
  };
  approvals: {
    count: number;
    items: Array<{ id: string; subject: string; amount: number | null; request_reason: string | null; requested_at: string }>;
  };
  appointments_today: Array<{ id: string; client_name: string | null; service_name: string | null; appointment_time: string | null }>;
  projects?: {
    open: number;
    items: Array<{ id: string; name: string; status: ProjectStatus; deadline: string | null; tasks_total: number; tasks_done: number; tasks_overdue: number }>;
  };
  inbox?: {
    waiting: number; window_days: number; drafts_ready: number;
    items: Array<{ id: string; subject: string | null; preview: string | null; draft_ready: boolean; waiting_since: string | null }>;
  };
  orders?: {
    count: number;
    items: Array<{ order_id: string; order_number: string | null; customer_name: string | null; age_days: number; next_action: string; detail: string | null; severity: string }>;
  };
  quotes?: {
    drafts: number; awaiting: number;
    items: Array<{ id: string; label: string | null; status: string; expires_at: string | null; updated_at: string }>;
  };
  leads?: {
    open: number; new: number; follow_ups_due: number;
    items: Array<{ id: string; name: string | null; title: string | null; status: string; follow_up_on: string | null; follow_up_note: string | null; created_at: string; due: boolean }>;
  };
  invoices?: { overdue: number };
}

export function useCockpit() {
  const { activeWorkspaceId, loading: resolving } = useWorkspace();
  const [data, setData] = useState<CockpitData | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);

  useEffect(() => { setData(null); }, [activeWorkspaceId]);
  useEffect(() => {
    if (!activeWorkspaceId) {
      if (!resolving) { setLoading(false); setFailed(true); }
      return;
    }
    let alive = true;
    setLoading(true);
    void supabase.rpc('get_agent_cockpit', { p_workspace_id: activeWorkspaceId, p_today: todayLocalISO() })
      .then(({ data: got, error }) => {
        if (!alive) return;
        if (error || !got) console.error('[cockpit] read failed:', error?.message);
        setFailed(!!error || !got);
        setData(error ? null : (got as unknown as CockpitData));
        setLoading(false);
      });
    return () => { alive = false; };
  }, [activeWorkspaceId, resolving, round]);

  const refresh = useCallback(() => setRound((n) => n + 1), []);
  return { data, loading, failed, refresh };
}
