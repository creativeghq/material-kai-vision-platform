import type { TileLayout } from './tileQuantity';

export type TileLayoutChoice = TileLayout | 'other';

export const TILE_LAYOUT_ICON_PATHS: Record<TileLayoutChoice, string> = {
  none: 'M3 3h18v18H3zM8 12h8',
  straight: 'M3 3h18v18H3zM9 3v18M15 3v18M3 9h18M3 15h18',
  offset: 'M3 3h18v18H3zM3 9h18M3 15h18M12 3v6M7 9v6M17 9v6M12 15v6',
  diagonal: 'M3 3h18v18H3zM12 3l9 9-9 9-9-9z',
  herringbone: 'M3 3h18v18H3zM3 13l4.5-4.5L12 13l4.5-4.5L21 13M3 18l4.5-4.5L12 18l4.5-4.5L21 18M7.5 3.5v5M16.5 3.5v5M12 13v5',
  other: 'M6 18L18 6M8 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM16 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
};
