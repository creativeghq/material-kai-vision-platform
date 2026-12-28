/** The streets around one postal address, from OpenStreetMap, as the small drawing a "Find Us" video shows. */

import { cleanVideoMap, type VideoMap } from './videoScene.generated.ts';

const HEADERS = { 'User-Agent': 'creative-studio-street-map/1.0', Accept: 'application/json' };
const METRES = 900;
const ROADS: Record<string, 1 | 2 | 3> = {
  motorway: 1, trunk: 1, primary: 1, motorway_link: 1, trunk_link: 1, primary_link: 1,
  secondary: 2, tertiary: 2, secondary_link: 2, tertiary_link: 2, residential: 3, unclassified: 3, living_street: 3, pedestrian: 3, service: 3,
};
const SERVERS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];

interface Way { type: string; tags?: Record<string, string>; geometry?: Array<{ lat: number; lon: number } | null> }

export function drawStreets(address: string, at: { lat: number; lon: number }, ways: Way[]): VideoMap | null {
  const metre = 111_320;
  const place = (p: { lat: number; lon: number }): [number, number] => [
    Math.round(500 + ((p.lon - at.lon) * metre * Math.cos((at.lat * Math.PI) / 180) * 1000) / METRES),
    Math.round(500 - ((p.lat - at.lat) * metre * 1000) / METRES),
  ];
  const near = ([x, y]: [number, number]) => x > -120 && x < 1120 && y > -120 && y < 1120;
  const runs = (w: Way, closed: boolean): number[][] => {
    const out: number[][] = [];
    let run: number[] = [];
    const cut = () => { if (run.length >= 4) out.push(run); run = []; };
    const spots = (w.geometry ?? []).filter((p): p is { lat: number; lon: number } => Boolean(p)).map(place);
    if (closed) return spots.some(near) ? [spots.flat().map((n) => Math.max(-900, Math.min(1900, n)))] : [];
    spots.forEach((s, i) => {
      if (!near(s)) { cut(); return; }
      const last = run.slice(-2);
      if (!last.length || i === spots.length - 1 || Math.hypot(last[0] - s[0], last[1] - s[1]) > 7) run.push(...s);
    });
    cut();
    return out;
  };
  const roads = ways.filter((w) => ROADS[w.tags?.highway ?? '']).flatMap((w) => runs(w, false).map((p): [1 | 2 | 3, number[]] => [ROADS[w.tags!.highway], p]));
  const shapes = (test: (t: Record<string, string>) => boolean) => ways.filter((w) => w.tags && !w.tags.highway && test(w.tags)).flatMap((w) => runs(w, true)).slice(0, 60);
  return cleanVideoMap({
    address, roads: roads.sort((a, b) => a[0] - b[0]).slice(0, 700),
    green: shapes((t) => t.leisure === 'park' || t.leisure === 'garden' || t.landuse === 'forest' || t.landuse === 'grass' || t.natural === 'wood'),
    water: shapes((t) => t.natural === 'water'),
  });
}

/** A sentence says why there is no map; the caller shows it before anything is charged. */
export async function readStreetMap(address: string): Promise<VideoMap | string> {
  const find = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(address)}`, { headers: HEADERS, signal: AbortSignal.timeout(15_000) }).catch(() => null);
  if (!find?.ok) { await find?.body?.cancel(); return 'The map service did not answer. Try again in a minute.'; }
  const [hit] = await find.json() as Array<{ lat: string; lon: string }>;
  if (!hit) return `The address "${address}" was not found on the map. Write street, number, city and country.`;
  const at = { lat: Number(hit.lat), lon: Number(hit.lon) };
  const [dy, dx] = [600 / 111_320, 600 / (111_320 * Math.cos((at.lat * Math.PI) / 180))];
  const box = [at.lat - dy, at.lon - dx, at.lat + dy, at.lon + dx].map((n) => n.toFixed(5)).join(',');
  const query = `[out:json][timeout:20][bbox:${box}];(way[highway~"^(${Object.keys(ROADS).join('|')})$"];way[leisure~"^(park|garden)$"];way[landuse~"^(grass|forest)$"];way[natural~"^(water|wood)$"];);out geom(${box});`;
  for (const server of SERVERS) {
    const res = await fetch(server, { method: 'POST', headers: { ...HEADERS, 'Content-Type': 'application/x-www-form-urlencoded' }, body: `data=${encodeURIComponent(query)}`, signal: AbortSignal.timeout(25_000) }).catch(() => null);
    if (!res?.ok) { await res?.body?.cancel(); continue; }
    const data = await res.json().catch(() => null) as { elements?: Way[] } | null;
    return drawStreets(address, at, data?.elements ?? []) ?? `There are no streets on the map around "${address}".`;
  }
  return 'The map service did not answer. Try again in a minute.';
}
