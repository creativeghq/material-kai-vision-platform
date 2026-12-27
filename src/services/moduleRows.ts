import { supabase } from '@/integrations/supabase/client';

const STALE_MS = 60_000;
let cached: { rows: unknown[]; at: number } | null = null;
let inflight: Promise<unknown[]> | null = null;

/** Every `modules` row, read once a minute for the nav, the gates and the launcher alike. */
export function readModuleRows<T>(force = false): Promise<T[]> {
  if (!force && cached && Date.now() - cached.at < STALE_MS) return Promise.resolve(cached.rows as T[]);
  if (!force && inflight) return inflight as Promise<T[]>;
  const read: Promise<unknown[]> = (async () => {
    const { data, error } = await supabase.from('modules').select('*');
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as unknown[];
    if (inflight === read) cached = { rows, at: Date.now() };
    return rows;
  })().finally(() => { if (inflight === read) inflight = null; });
  inflight = read;
  return read as Promise<T[]>;
}
