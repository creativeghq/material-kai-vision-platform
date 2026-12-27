// GENERATED MIRROR of src/config/roomStyles.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.

export const ROOM_STYLES = ['modern', 'scandinavian', 'mid_century', 'industrial', 'rustic', 'classic', 'boho', 'glam'] as const;
export type RoomStyle = typeof ROOM_STYLES[number];

export const ROOM_STYLE_LABELS: Record<RoomStyle, string> = {
  modern: 'Modern', scandinavian: 'Scandinavian', mid_century: 'Mid-Century', industrial: 'Industrial',
  rustic: 'Rustic', classic: 'Classic', boho: 'Boho', glam: 'Glam',
};

export const isRoomStyle = (v: unknown): v is RoomStyle => (ROOM_STYLES as readonly string[]).includes(v as string);
