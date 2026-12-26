import type { SceneObject } from '@/services/sceneStudioService';

type Undoable = Pick<SceneObject, 'id' | 'removed_at' | 'model_status' | 'model_storage_path' | 'model_error' | 'model_finish' | 'model_updated_at' | 'library_asset_id' | 'library_model' | 'callout' | 'callout_note'>;

export function restoreObjects<T extends Undoable>(current: T[], earlier: T[], now: string): T[] {
  const was = new Map(earlier.map((o) => [o.id, o]));
  return current.map((o) => {
    const old = was.get(o.id);
    if (!old) return o.removed_at ? o : { ...o, removed_at: now };
    const { model_status, model_storage_path, model_error, model_finish, model_updated_at, library_asset_id, library_model, callout, callout_note } = o;
    return { ...old, model_status, model_storage_path, model_error, model_finish, model_updated_at, library_asset_id, library_model, callout, callout_note };
  });
}

export function changesOf<T extends { id: string }>(rowOf: (o: T) => Record<string, unknown>, next: T[], prev: T[]) {
  const before = new Map(prev.map((o) => [o.id, o]));
  return next.flatMap((o) => {
    const old = before.get(o.id);
    if (!old || old === o) return [];
    const was = rowOf(old);
    const now = rowOf(o);
    const keys = Object.keys(now).filter((k) => JSON.stringify(now[k]) !== JSON.stringify(was[k]));
    return keys.length ? [{ id: o.id, was: Object.fromEntries(keys.map((k) => [k, was[k] ?? null])), now: Object.fromEntries(keys.map((k) => [k, now[k]])) }] : [];
  });
}

export const MODEL_STALL_MS = 16 * 60 * 1000;
export const READ_STALL_MS = 11 * 60 * 1000;

const olderThan = (iso: string | null | undefined, ms: number, now: number) => !!iso && now - Date.parse(iso) > ms;

export const modelStalled = (o: Pick<Undoable, 'model_status' | 'model_updated_at'>, now = Date.now()) =>
  o.model_status === 'processing' && olderThan(o.model_updated_at, MODEL_STALL_MS, now);

export const readStalled = (s: { extract_status: string; updated_at: string }, now = Date.now()) =>
  s.extract_status === 'extracting' && olderThan(s.updated_at, READ_STALL_MS, now);
