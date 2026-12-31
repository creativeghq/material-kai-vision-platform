import type { ChoiceTarget } from '@/components/features/scenestudio/ClientChoices';
import type { RoomContents } from '@/components/features/scenestudio/editor/sceneWords';
import { SURFACE_LABELS } from '@/lib/scene/clientChoices';
import { furnitureLayout } from '@/lib/scene/roomLayout';
import { SCENE_SLOT_LABELS, madeColour, slotsForKind } from '@/lib/scene/sceneReadSchema';
import { resolveFinish } from '@/lib/scene/sceneSurfaces';
import type { SceneData, SceneObject } from '@/services/sceneStudioService';

export const objectTargets = (o: SceneObject, { finishes, products }: RoomContents, hasModel: boolean): ChoiceTarget[] => slotsForKind(o.kind).flatMap((slot) => {
  const row = finishes.find((f) => f.object_id === o.id && f.slot === slot);
  const look = row && resolveFinish(row, row.product_id ? products[row.product_id] : undefined);
  if (!row || !look) return [];
  return [{
    name: SCENE_SLOT_LABELS[slot], finishLabel: look.label ?? look.hex ?? '',
    draft: { object_id: o.id, slot, room_id: null, surface: null, product_id: row.product_id, colour_hex: row.colour_hex, decor_brand: row.decor_brand, decor_code: row.decor_code, decor_name: row.decor_name, decor_sheet_mm: row.decor_sheet_mm },
    ...(hasModel && (!look.hex || !madeColour(o, slot)) ? { blocked: 'This 3D model was not made in a plain colour, so it cannot show the client another one.' } : {}),
  }];
});
export const surfaceTargets = (data: SceneData, { surfaces, products }: RoomContents): ChoiceTarget[] => surfaces.flatMap((s) => {
  const room = data.rooms.find((r) => r.id === s.room_id);
  const look = resolveFinish(s, s.product_id ? products[s.product_id] : undefined);
  if (!room || !look || (s.surface !== 'floor' && s.surface !== 'walls' && s.surface !== 'ceiling')) return [];
  return [{
    name: `${room.name} · ${SURFACE_LABELS[s.surface]}`, finishLabel: look.label ?? look.hex ?? '',
    draft: { object_id: null, slot: null, room_id: s.room_id, surface: s.surface, product_id: s.product_id, colour_hex: s.colour_hex },
  }];
});

export const layoutTargets = (data: SceneData, { objects }: RoomContents, focusRoomId: string | null): ChoiceTarget[] => data.rooms.flatMap((room) => {
  const saved = data.choices.filter((c) => c.layout && c.room_id === room.id).length;
  const layout = furnitureLayout(objects, room.id);
  if (!layout.length || (room.id !== focusRoomId && !saved)) return [];
  return [{
    name: `${room.name} · Furniture Layout`, finishLabel: `Layout ${saved + 1}`,
    draft: { object_id: null, slot: null, room_id: room.id, surface: null, layout, product_id: null, colour_hex: null },
  }];
});
