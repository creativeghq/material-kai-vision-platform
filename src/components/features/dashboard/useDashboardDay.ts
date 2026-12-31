import { useEffect, useState } from 'react';

import { supabase } from '@/integrations/supabase/client';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { useAuth } from '@/contexts/AuthContext';
import { loadAgingLedger, summarizeAging, type AgingLedger, type AgingSummary } from '@/modules/finance/services/agingLedger';
import { financeService } from '@/modules/finance/services/financeService';
import { localISODateOffset, todayLocalISO } from '@/utils/datetime';

/* Everything the dashboard shows about today. A failed read is null, never an empty list or a 0. */

/** One row of `get_order_board`. SQL derives the stage and the totals. */
export interface OrderBoardRow {
  order_id: string;
  order_number: string | null;
  party_name: string | null;
  what: string | null;
  currency: string | null;
  total: number | null;
  outstanding: number | null;
  payment_status: string | null;
  stage: number;
  next_on: string | null;
  image_url: string | null;
  open_count: number;
  open_total: number;
  mixed_currency: boolean;
}

/** One row of `get_order_worklist`: the state, the action and the severity come from SQL. */
export interface OrderDecision {
  order_id: string;
  order_number: string | null;
  customer_name: string | null;
  total: number | null;
  currency: string | null;
  age_days: number;
  next_action: string | null;
  detail: string | null;
  severity: string;
}

export interface DayEntry {
  id: string;
  /** Local calendar day, YYYY-MM-DD. */
  day: string;
  kind: 'meeting' | 'in' | 'out' | 'delivery';
  text: string;
  to: string;
}

export interface MoneyPosition {
  ar: AgingSummary | null;
  ap: AgingSummary | null;
  /** The purchase-order part failed, so what we owe under-reports and is shown as unknown. */
  apIncomplete: boolean;
  /** Largest currency across active accounts. Null when the read failed, `accounts` 0 when none exist. */
  bank: { amount: number; currency: string; accounts: number; mixed: boolean } | null;
}

/** Runs `load` once the workspace is known; `loading` stays true until then. */
function useWorkspaceLoad<T>(load: (workspaceId: string, userId: string | null) => Promise<T | null>, enabled = true) {
  const { activeWorkspaceId, loading: resolving } = useWorkspace();
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const [state, setState] = useState<{ data: T | null; loading: boolean }>({ data: null, loading: true });
  useEffect(() => {
    if (!activeWorkspaceId || !enabled) {
      if (!resolving) setState({ data: null, loading: false });
      return;
    }
    let alive = true;
    setState((s) => ({ ...s, loading: true }));
    load(activeWorkspaceId, userId)
      .catch((err) => { console.error('[dashboard] read failed:', err); return null; })
      .then((data) => { if (alive) setState({ data, loading: false }); });
    return () => { alive = false; };
    // `load` is a module-level function at every call site.
  }, [activeWorkspaceId, resolving, userId, load, enabled]);
  return state;
}

async function loadBoard(workspaceId: string): Promise<OrderBoardRow[]> {
  const { data, error } = await (supabase as any).rpc('get_order_board', { p_workspace_id: workspaceId, p_limit: 6 });
  if (error) throw error;
  return (data ?? []) as OrderBoardRow[];
}
export const useOrderBoard = (enabled: boolean) => useWorkspaceLoad(loadBoard, enabled);

async function loadDecisions(workspaceId: string): Promise<OrderDecision[]> {
  const { data, error } = await supabase.rpc('get_order_worklist', { p_workspace_id: workspaceId, p_limit: 20 });
  if (error) throw error;
  return ((data ?? []) as OrderDecision[]).filter((r) => r.next_action && r.severity !== 'none');
}
export const useOrderDecisions = (enabled: boolean) => useWorkspaceLoad(loadDecisions, enabled);

async function loadMoneyAndWeek(workspaceId: string, userId: string | null, withMoney: boolean): Promise<{ money: MoneyPosition; ledger: AgingLedger | null; meetings: DayEntry[] | null }> {
  const from = todayLocalISO();
  const [ledger, balances, meetings] = await Promise.all([
    !withMoney ? null : loadAgingLedger(workspaceId).catch((err) => { console.error('[dashboard] aging ledger failed:', err); return null; }),
    !withMoney ? null : financeService.getBankAccountBalances(workspaceId).catch((err) => { console.error('[dashboard] balances failed:', err); return null; }),
    userId
      ? supabase
        .from('appointments')
        .select('id, client_name, service_name, appointment_date, appointment_time, status')
        .eq('professional_user_id', userId)
        .gte('appointment_date', from)
        .lte('appointment_date', localISODateOffset(6))
        .neq('status', 'cancelled')
        .order('appointment_time', { ascending: true })
        .limit(20)
      : Promise.resolve({ data: [], error: null }),
  ]);

  const byCurrency = new Map<string, number>();
  for (const b of balances ?? []) byCurrency.set(b.currency, (byCurrency.get(b.currency) ?? 0) + Number(b.current_balance || 0));
  const largest = [...byCurrency.entries()].sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))[0];

  return {
    ledger,
    money: {
      ar: ledger ? summarizeAging(ledger.ar) : null,
      ap: ledger ? summarizeAging(ledger.ap) : null,
      apIncomplete: ledger?.overlayFailed ?? true,
      bank: balances
        ? { amount: largest?.[1] ?? 0, currency: largest?.[0] ?? 'EUR', accounts: balances.length, mixed: byCurrency.size > 1 }
        : null,
    },
    meetings: meetings.error
      ? null
      : ((meetings.data ?? []) as Array<{ id: string; client_name: string | null; service_name: string | null; appointment_date: string; appointment_time: string | null }>).map((m) => ({
        id: `meeting-${m.id}`,
        day: m.appointment_date,
        kind: 'meeting' as const,
        text: [m.client_name || m.service_name || 'Appointment', m.appointment_time?.slice(0, 5)].filter(Boolean).join(', '),
        to: '/profile?tab=schedule&section=appointments',
      })),
  };
}
const loadWeekOnly = (workspaceId: string, userId: string | null) => loadMoneyAndWeek(workspaceId, userId, false);
const loadWithMoney = (workspaceId: string, userId: string | null) => loadMoneyAndWeek(workspaceId, userId, true);
export const useMoneyAndWeek = (withMoney: boolean) => useWorkspaceLoad(withMoney ? loadWithMoney : loadWeekOnly);
