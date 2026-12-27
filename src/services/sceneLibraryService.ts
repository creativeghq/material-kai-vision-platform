import { supabase } from '@/integrations/supabase/client';
import { edgeError } from '@/utils/edgeError';

export const LIBRARY_PROPS = { plant: 'Plant', vase: 'Vase', books: 'Books', cushion: 'Cushions', fruit_bowl: 'Fruit Bowl', kettle: 'Kettle', toaster: 'Toaster', coffee_machine: 'Coffee Machine' } as const;
export type LibraryProp = keyof typeof LIBRARY_PROPS;

export type LibraryTarget =
  | { kind: 'surface'; room_id: string; surface: 'floor' | 'walls' | 'ceiling' }
  | { kind: 'finish'; object_id: string; slot: string }
  | { kind: 'object'; object_id: string }
  | { kind: 'prop'; room_id: string; prop: LibraryProp; on_object_id?: string | null };

export interface LibraryCandidate {
  key: string; source: 'polyhaven' | 'ambientcg' | 'abo' | 'aether' | 'objaverse' | 'imagineio' | 'simready' | 'hssd' | 'robocasa' | 'ikea' | 'artvip' | 'futuremodels' | 'grscenes' | 'coohom'; source_id: string; label: string; thumbnail_url: string | null; source_url: string;
  license: string; authors: string[]; fits: boolean; stored: boolean;
}

export interface LibrarySearch { candidates: LibraryCandidate[]; auto_pick: string | null; credit: string[]; unreachable: string[] }
export interface LibraryUse { success: boolean; status?: 'no_match' | 'library_unreachable'; error?: string; target_id?: string; asset?: { label: string; source: string; reused: boolean } }

async function call<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('scene-library', { body });
  if (error) throw await edgeError(error, 'The library could not be reached');
  return data as T;
}

export const sceneLibraryService = {
  search: (floorPlanId: string, target: LibraryTarget, query?: string) =>
    call<LibrarySearch>({ action: 'search', floor_plan_id: floorPlanId, target, query: query || undefined }),
  use: (floorPlanId: string, target: LibraryTarget, pick: LibraryCandidate | null, query?: string) =>
    call<LibraryUse>({ action: 'use', floor_plan_id: floorPlanId, target, query: query || undefined, picked: pick ? 'user' : 'auto', pick: pick ? { source: pick.source, source_id: pick.source_id } : undefined }),
};
