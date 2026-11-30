import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { useToast } from '@/hooks/use-toast';

export interface ColumnPreference { hidden: string[]; shown: string[] }

interface WorkspaceState { ready: boolean; scopes: Record<string, ColumnPreference> }

const cache = new Map<string, WorkspaceState>();
const inflight = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();
const notify = () => { for (const l of listeners) l(); };
const EMPTY: ColumnPreference = { hidden: [], shown: [] };

async function load(workspaceId: string): Promise<void> {
  if (cache.get(workspaceId)?.ready) return;
  const running = inflight.get(workspaceId);
  if (running) return running;
  const p = (async () => {
    try {
      const { data, error } = await supabase.from('user_column_preferences')
        .select('scope_key, hidden, shown').eq('workspace_id', workspaceId);
      if (error) throw error;
      const scopes: Record<string, ColumnPreference> = {};
      for (const r of data ?? []) scopes[r.scope_key] = { hidden: r.hidden ?? [], shown: r.shown ?? [] };
      cache.set(workspaceId, { ready: true, scopes });
    } catch (err) {
      console.error('[useColumnPreferences] load failed:', err);
      cache.set(workspaceId, { ready: true, scopes: cache.get(workspaceId)?.scopes ?? {} });
    } finally {
      inflight.delete(workspaceId);
      notify();
    }
  })();
  inflight.set(workspaceId, p);
  return p;
}

export function isColumnVisible(pref: ColumnPreference, id: string, defaultVisible: boolean): boolean {
  return pref.shown.includes(id) || (!pref.hidden.includes(id) && defaultVisible);
}

export function useColumnPreferences(scopeKey: string) {
  const { activeWorkspaceId } = useWorkspace();
  const { toast } = useToast();
  const [, setTick] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const before = useRef<ColumnPreference | null>(null);

  useEffect(() => {
    const l = () => setTick((t) => t + 1);
    listeners.add(l);
    return () => { listeners.delete(l); if (timer.current) clearTimeout(timer.current); };
  }, []);
  useEffect(() => { if (activeWorkspaceId) void load(activeWorkspaceId); }, [activeWorkspaceId]);

  const state = activeWorkspaceId ? cache.get(activeWorkspaceId) : undefined;
  const pref = state?.scopes[scopeKey] ?? EMPTY;

  const write = useCallback((next: ColumnPreference) => {
    const ws = activeWorkspaceId;
    if (!ws) return;
    const cur = cache.get(ws) ?? { ready: true, scopes: {} };
    if (!before.current) before.current = cur.scopes[scopeKey] ?? EMPTY;
    cache.set(ws, { ...cur, scopes: { ...cur.scopes, [scopeKey]: next } });
    notify();
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      const prev = before.current ?? EMPTY;
      before.current = null;
      const { error } = await supabase.from('user_column_preferences').upsert(
        { workspace_id: ws, scope_key: scopeKey, hidden: next.hidden, shown: next.shown, updated_at: new Date().toISOString() },
        { onConflict: 'user_id,workspace_id,scope_key' },
      );
      if (error) {
        const c = cache.get(ws);
        if (c) { cache.set(ws, { ...c, scopes: { ...c.scopes, [scopeKey]: prev } }); notify(); }
        toast({ title: 'Could not save your columns', description: error.message, variant: 'destructive' });
      }
    }, 400);
  }, [activeWorkspaceId, scopeKey, toast]);

  const toggle = useCallback((id: string, defaultVisible: boolean) => {
    const visible = isColumnVisible(pref, id, defaultVisible);
    const hidden = pref.hidden.filter((h) => h !== id);
    const shown = pref.shown.filter((s) => s !== id);
    write(visible ? { hidden: [...hidden, id], shown } : { hidden, shown: [...shown, id] });
  }, [pref, write]);

  const reset = useCallback(() => write({ hidden: [], shown: [] }), [write]);

  return { ready: !!state?.ready, pref, toggle, reset };
}
