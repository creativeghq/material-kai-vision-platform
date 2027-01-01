import { supabase } from '@/integrations/supabase/client';
import { edgeError } from '@/utils/edgeError';
import type { PickUse } from '@/lib/scene/agentPicks';

export const LIBRARY_PROPS = { plant: 'Plant', vase: 'Vase', books: 'Books', cushion: 'Cushions', fruit_bowl: 'Fruit Bowl', kettle: 'Kettle', toaster: 'Toaster', coffee_machine: 'Coffee Machine' } as const;
export type LibraryProp = keyof typeof LIBRARY_PROPS;

export type LibraryTarget =
  | { kind: 'surface'; room_id: string; surface: 'floor' | 'walls' | 'ceiling' }
  | { kind: 'finish'; object_id: string; slot: string }
  | { kind: 'object'; object_id: string }
  | { kind: 'prop'; room_id: string; prop: LibraryProp; on_object_id?: string | null };

export interface LibraryCandidate {
  key: string; source: 'polyhaven' | 'ambientcg' | 'abo' | 'aether' | 'objaverse' | 'imagineio' | 'simready' | 'hssd' | 'robocasa' | 'ikea' | 'artvip' | 'futuremodels' | 'grscenes' | 'coohom' | 'generated' | 'catalogue'; source_id: string; label: string; thumbnail_url: string | null; source_url: string;
  license: string; authors: string[]; fits: boolean; stored: boolean;
}

/** The workspace's own products of the kind searched for; `make_next` have a photo and a size but no 3D model yet. */
export interface OwnStock { kind: string; products: number; ready: number; fits: boolean; retired: boolean; can_make: number; make_next: string[] }
export interface LibrarySearch { candidates: LibraryCandidate[]; auto_pick: string | null; credit: string[]; unreachable: string[]; own?: OwnStock | null }
export interface LibraryUse { success: boolean; status?: 'no_match' | 'library_unreachable'; error?: string; target_id?: string; asset?: { label: string; source: string; reused: boolean } }

async function call<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('scene-library', { body });
  if (error) throw await edgeError(error, 'The library could not be reached');
  return data as T;
}

export const sceneLibraryService = {
  /** Kinds of piece this workspace sells with a 3D model and a real size, and how many of each. */
  async ownKinds(workspaceId: string): Promise<Record<string, number>> {
    const { data, error } = await supabase.rpc('scene_own_kinds' as never, { p_workspace_id: workspaceId } as never);
    if (error) throw new Error(error.message);
    return Object.fromEntries(((data ?? []) as Array<{ kind: string; ready: number }>).map((r) => [r.kind, Number(r.ready)]));
  },
  /** What the agent picked in this room and nobody has looked at yet, newest first. */
  async agentPicks(floorPlanId: string): Promise<PickUse[]> {
    const { data, error } = await supabase.from('scene_library_uses' as never)
      .select('id, asset_id, product_id, target_kind, target_id, others, asset:scene_library_assets(label)')
      .eq('floor_plan_id', floorPlanId).eq('picked', 'agent').is('reviewed_at', null).order('created_at', { ascending: false }).limit(200);
    if (error) throw new Error(error.message);
    return (data ?? []) as unknown as PickUse[];
  },
  async keepPicks(ids: string[]): Promise<void> {
    const { data, error } = await supabase.from('scene_library_uses' as never).update({ reviewed_at: new Date().toISOString() } as never).in('id', ids).select('id');
    if (error) throw new Error(error.message);
    if (!data?.length) throw new Error('You cannot change this room.');
  },
  /** Draws a material from words, checks it, keeps it for this workspace and lays it. Charged once; the same words are free after that. */
  make: (floorPlanId: string, target: LibraryTarget, description: string) =>
    call<LibraryUse & { charged: boolean; credits_used: number }>({ action: 'make', floor_plan_id: floorPlanId, target, query: description, picked: 'user' }),
  search: (floorPlanId: string, target: LibraryTarget, query?: string) =>
    call<LibrarySearch>({ action: 'search', floor_plan_id: floorPlanId, target, query: query || undefined }),
  use: (floorPlanId: string, target: LibraryTarget, pick: { source: string; source_id: string } | null, query?: string) =>
    call<LibraryUse>({ action: 'use', floor_plan_id: floorPlanId, target, query: query || undefined, picked: pick ? 'user' : 'auto', pick: pick ? { source: pick.source, source_id: pick.source_id } : undefined }),
};
