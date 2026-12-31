import { useEffect, useState } from 'react';
import { readModuleRows } from '@/services/moduleRows';
import type { ModuleRow } from './ModuleDefinition';
import { syncSubscribersToEnabledSet } from './subscribers';
import { getErrorMessage } from '@/utils/errorText';

interface RegistryState {
  rows: ModuleRow[];
  isLoading: boolean;
  fetchedAt: number;
  failed: boolean;
}

const STALE_MS = 60_000;

let cache: RegistryState = { rows: [], isLoading: true, fetchedAt: 0, failed: false };
let inflight: Promise<ModuleRow[] | null> | null = null;
const listeners = new Set<(state: RegistryState) => void>();

function notify() {
  for (const listener of listeners) listener(cache);
}

/** Null when the list could not be read, which is not the same as every module being off. */
async function fetchRows(force: boolean): Promise<ModuleRow[] | null> {
  try {
    return await readModuleRows<ModuleRow>(force);
  } catch (err) {
    const message = getErrorMessage(err);
    console.error('[useEnabledModules] fetch threw:', message);
    return null;
  }
}

async function loadIfStale(force = false): Promise<void> {
  const age = Date.now() - cache.fetchedAt;
  if (!force && age < STALE_MS && cache.fetchedAt > 0) return;
  if (inflight && !force) {
    await inflight;
    return;
  }
  inflight = fetchRows(force);
  try {
    const rows = await inflight;
    cache = rows
      ? { rows, isLoading: false, fetchedAt: Date.now(), failed: false }
      : { ...cache, isLoading: false, fetchedAt: 0, failed: cache.rows.length === 0 };
  } catch (err) {
    // fetchRows is designed not to throw, but defense-in-depth —
    // never leave the cache stuck at isLoading=true.
    console.error('[useEnabledModules] loader threw:', err);
    cache = { ...cache, isLoading: false, fetchedAt: 0, failed: cache.rows.length === 0 };
  } finally {
    inflight = null;
    notify();
    // Reconcile bus subscribers with the new enabled set. Fire-and-forget;
    // logging any failure but not blocking the loader's resolve.
    const enabledSlugs = new Set<string>(cache.rows.filter((m) => m.enabled).map((m) => m.slug));
    void syncSubscribersToEnabledSet(enabledSlugs).catch((err) =>
      console.error('[useEnabledModules] subscriber sync failed:', err),
    );
  }
}

function subscribe(listener: (state: RegistryState) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function useModuleRegistry(): RegistryState {
  const [state, setState] = useState<RegistryState>(cache);

  useEffect(() => {
    const unsubscribe = subscribe(setState);
    void loadIfStale();
    return unsubscribe;
  }, []);

  return state;
}

export function useEnabledModules(): {
  enabledSlugs: Set<string>;
  isLoading: boolean;
  rows: ModuleRow[];
} {
  const { rows, isLoading } = useModuleRegistry();
  const enabledSlugs = new Set<string>(rows.filter((m) => m.enabled).map((m) => m.slug));
  return { enabledSlugs, isLoading, rows };
}

export function useModule(slug: string): {
  enabled: boolean;
  row: ModuleRow | undefined;
  isLoading: boolean;
  failed: boolean;
} {
  const { rows, isLoading, failed } = useModuleRegistry();
  const row = rows.find((m) => m.slug === slug);
  return { enabled: row?.enabled ?? false, row, isLoading, failed };
}

/**
 * Force a refetch of the module registry. Call this from admin UI after
 * flipping a toggle so the change is reflected immediately without waiting
 * for the staleness window.
 */
export async function refreshModuleRegistry(): Promise<void> {
  await loadIfStale(true);
}
