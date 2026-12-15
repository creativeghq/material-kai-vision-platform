import type { SceneObject, SceneObjectFinish, SceneSurface } from '@/services/sceneStudioService';
import { layoutFits, furnitureLayout, placeLayout, sameLayout, type PlacedItem } from '@/lib/scene/roomLayout';
import { SCENE_SLOT_FOLLOWS, SCENE_SLOT_LABELS, type SceneObjectSlot } from '@/lib/scene/sceneReadSchema';

export type ChoiceSurface = 'floor' | 'walls' | 'ceiling';

export interface SceneChoice {
  id: string;
  object_id: string | null;
  slot: SceneObjectSlot | null;
  room_id: string | null;
  surface: ChoiceSurface | null;
  layout?: PlacedItem[] | null;
  label: string;
  product_id: string | null;
  colour_hex: string | null;
  decor_brand?: string | null;
  decor_code?: string | null;
  decor_name?: string | null;
  decor_sheet_mm?: number[] | null;
  price_delta: number | null;
  currency: string;
}

export interface ChoiceGroup { key: string; title: string; roomId: string | null; options: SceneChoice[] }

export type Picked = Record<string, string>;

export const SURFACE_LABELS: Record<ChoiceSurface, string> = { floor: 'Floor', walls: 'Walls', ceiling: 'Ceiling' };

export const choiceKey = (c: Pick<SceneChoice, 'object_id' | 'slot' | 'room_id' | 'surface'>): string =>
  `${c.object_id ?? c.room_id}:${c.slot ?? c.surface ?? 'layout'}`;

export interface Design<O extends SceneObject = SceneObject> { finishes: SceneObjectFinish[]; surfaces: SceneSurface[]; objects: O[] }
type Look = { product_id: string | null; colour_hex: string | null; decor_code?: string | null };
type Offer = Pick<SceneChoice, 'product_id' | 'colour_hex' | 'decor_code' | 'layout'>;

export const sameLook = (a: Look, b: Look | null): boolean =>
  !!b && a.product_id === b.product_id && a.colour_hex === b.colour_hex && (a.decor_code ?? null) === (b.decor_code ?? null);

export const sameOffer = (a: Offer, b: Offer): boolean =>
  (a.layout && b.layout ? sameLayout(a.layout, b.layout) : !a.layout && !b.layout && sameLook(a, b));

export function designedLook({ object_id, slot, room_id, surface }: SceneChoice, design: Design): Look | null {
  if (!slot) return design.surfaces.find((s) => s.room_id === room_id && s.surface === surface) ?? null;
  const own = (k: SceneObjectSlot) => design.finishes.find((f) => f.object_id === object_id && f.slot === k);
  const follows = SCENE_SLOT_FOLLOWS[slot];
  return own(slot) ?? (follows ? own(follows) : undefined) ?? null;
}

export function choiceGroups(
  choices: SceneChoice[],
  design: Design,
  rooms: Array<{ id: string; name: string }>,
): ChoiceGroup[] {
  const groups = new Map<string, ChoiceGroup>();
  for (const c of choices) {
    if (c.layout) {
      const now = furnitureLayout(design.objects, c.room_id ?? '');
      if (!layoutFits(c.layout, now) || sameLayout(c.layout, now)) continue;
    } else if (sameLook(c, designedLook(c, design))) continue;
    const key = choiceKey(c);
    const known = groups.get(key);
    if (known) { known.options.push(c); continue; }
    const obj = c.object_id ? design.objects.find((o) => o.id === c.object_id && !o.removed_at) : undefined;
    const room = c.room_id ? rooms.find((r) => r.id === c.room_id) : undefined;
    if (obj && c.slot) groups.set(key, { key, title: `${obj.label} · ${SCENE_SLOT_LABELS[c.slot]}`, roomId: obj.room_id ?? null, options: [c] });
    else if (room) groups.set(key, { key, title: `${room.name} · ${c.surface ? SURFACE_LABELS[c.surface] : 'Furniture Layout'}`, roomId: room.id, options: [c] });
  }
  return [...groups.values()];
}

export const pickedChoices = (groups: ChoiceGroup[], picked: Picked): SceneChoice[] =>
  groups.flatMap((g) => g.options.filter((o) => o.id === picked[g.key]));

export function priceOf(list: SceneChoice[]): { amount: number; currency: string } | null {
  const priced = list.filter((c) => c.price_delta != null);
  if (!priced.length || priced.some((c) => c.currency !== priced[0].currency)) return null;
  return { amount: priced.reduce((s, c) => s + Number(c.price_delta), 0), currency: priced[0].currency };
}

export function withChoices<O extends SceneObject>(design: Design<O>, list: SceneChoice[]): Design<O> {
  if (!list.length) return design;
  let { finishes, surfaces, objects } = design;
  for (const c of list) {
    const look = { product_id: c.product_id, colour_hex: c.colour_hex };
    if (c.object_id && c.slot) {
      finishes = [...finishes.filter((f) => !(f.object_id === c.object_id && f.slot === c.slot)), {
        id: c.id, object_id: c.object_id, slot: c.slot, ...look,
        decor_brand: c.decor_brand, decor_code: c.decor_code, decor_name: c.decor_name, decor_sheet_mm: c.decor_sheet_mm,
      }];
    } else if (c.room_id && c.layout) {
      objects = placeLayout(objects, c.layout, c.room_id);
    } else if (c.room_id && c.surface) {
      surfaces = [...surfaces.filter((s) => !(s.room_id === c.room_id && s.surface === c.surface)), { id: c.id, room_id: c.room_id, surface: c.surface, wall_id: null, band_from_mm: null, band_to_mm: null, zone_key: null, ...look }];
    }
  }
  return { finishes, surfaces, objects };
}
