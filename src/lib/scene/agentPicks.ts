import type { SceneObject, SceneObjectFinish, SceneSurface } from '@/services/sceneStudioService';
import type { LibraryTarget } from '@/services/sceneLibraryService';

export interface PickOther { key: string; source: string; source_id: string; label: string; thumbnail_url: string | null; fits: boolean }
export interface PickUse {
  id: string; asset_id: string | null; product_id: string | null; target_kind: string; target_id: string; others: PickOther[];
  asset: { label: string } | null;
}
export interface OpenPick {
  key: string; what: string; name: string; own: boolean; useIds: string[]; targets: LibraryTarget[]; objectId: string | null; others: PickOther[];
}

type Obj = Pick<SceneObject, 'id' | 'label' | 'kind' | 'product_id' | 'removed_at' | 'library_asset_id'>;

export function openPicks(
  uses: PickUse[], room: { objects: Obj[]; finishes: SceneObjectFinish[]; surfaces: SceneSurface[] }, partLabel: (slot: string) => string,
): OpenPick[] {
  const seen = new Set<string>();
  const out = new Map<string, OpenPick>();
  for (const u of uses) {
    const at = `${u.target_kind}:${u.target_id}`;
    if (seen.has(at)) continue;
    seen.add(at);
    if (!u.others.length) continue;
    const still = (r: { library_asset_id?: string | null; product_id: string | null }) => (u.product_id ? r.product_id === u.product_id : !r.product_id && r.library_asset_id === u.asset_id);
    let found: { what: string; target: LibraryTarget; name: string; objectId: string | null } | null = null;
    if (u.target_kind === 'object') {
      const o = room.objects.find((x) => x.id === u.target_id && !x.removed_at);
      if (o && still(o)) found = { what: o.kind.replace(/_/g, ' '), target: { kind: 'object', object_id: o.id }, name: u.asset?.label ?? o.label, objectId: o.id };
    } else if (u.target_kind === 'finish') {
      const f = room.finishes.find((x) => x.id === u.target_id);
      const o = f && still(f) ? room.objects.find((x) => x.id === f.object_id && !x.removed_at) : null;
      if (f && o) found = { what: `${o.label}, ${partLabel(f.slot).toLowerCase()}`, target: { kind: 'finish', object_id: o.id, slot: f.slot }, name: u.asset?.label ?? '', objectId: o.id };
    } else if (u.target_kind === 'surface') {
      const s = room.surfaces.find((x) => x.id === u.target_id);
      if (s && still(s) && (s.surface === 'floor' || s.surface === 'walls' || s.surface === 'ceiling')) {
        found = { what: s.surface, target: { kind: 'surface', room_id: s.room_id, surface: s.surface }, name: u.asset?.label ?? '', objectId: null };
      }
    }
    if (!found) continue;
    const key = `${u.product_id ?? u.asset_id}|${found.what}`;
    const group = out.get(key);
    if (group) { group.useIds.push(u.id); group.targets.push(found.target); }
    else out.set(key, { key, what: found.what, name: found.name, own: !!u.product_id, useIds: [u.id], targets: [found.target], objectId: found.objectId, others: u.others });
  }
  return [...out.values()];
}
