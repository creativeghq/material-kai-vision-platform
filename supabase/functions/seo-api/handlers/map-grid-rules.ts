export const GRID_SIZES = [3, 5, 7] as const;
export const MIN_SPACING_M = 200;
export const MAX_SPACING_M = 10_000;
export const MAP_DEPTH = 20;

export interface GridPlace { title: string; cid: string; place_id: string | null }
export interface GridPoint {
  row: number; col: number; lat: number; lng: number;
  /** ok = Google answered; failed = unknown, never "not found". */
  status: 'ok' | 'failed';
  rank: number | null;
  first: string | null;
}

export function gridPoints(lat: number, lng: number, size: number, spacingM: number): Pick<GridPoint, 'row' | 'col' | 'lat' | 'lng'>[] {
  const mid = (size - 1) / 2;
  const dLat = spacingM / 111_320;
  const dLng = spacingM / (111_320 * Math.cos((lat * Math.PI) / 180));
  const round = (n: number) => Math.round(n * 1e6) / 1e6;
  return Array.from({ length: size * size }, (_, i) => {
    const row = Math.floor(i / size);
    const col = i % size;
    return { row, col, lat: round(lat + (mid - row) * dLat), lng: round(lng + (col - mid) * dLng) };
  });
}

export function zoomFor(spacingM: number): number {
  return spacingM <= 500 ? 15 : spacingM <= 1500 ? 14 : spacingM <= 4000 ? 13 : 12;
}

const isPlace = (it: any) => it && (it.type == null || it.type === 'maps_search') && (it.cid || it.place_id);

/** Ads share the list with places; only places hold a position. */
export function readPoint(items: any[], us: Pick<GridPlace, 'cid' | 'place_id'>): Pick<GridPoint, 'rank' | 'first'> {
  const places = items.filter(isPlace);
  const at = places.findIndex((it) => String(it.cid ?? '') === us.cid || (!!us.place_id && it.place_id === us.place_id));
  return { rank: at < 0 ? null : at + 1, first: places[0]?.title ? String(places[0].title).slice(0, 120) : null };
}

export function placeOptions(items: any[]) {
  return items.filter((it) => isPlace(it) && it.cid && Number.isFinite(it.latitude) && Number.isFinite(it.longitude)).slice(0, 10).map((it) => ({
    title: String(it.title ?? '').slice(0, 200), cid: String(it.cid), place_id: it.place_id ? String(it.place_id) : null,
    address: it.address ? String(it.address).slice(0, 300) : null, latitude: Number(it.latitude), longitude: Number(it.longitude),
  }));
}
