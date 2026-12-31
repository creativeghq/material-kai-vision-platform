// GENERATED MIRROR of src/lib/labs/labModels.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.

/** Import-free: `vocab:mirror` copies it to the edge. A value a product does not state is an example, never the product's. */
type Source = 'manufacturer' | 'model_estimate' | 'typical' | 'not_stated';
export interface LabChoice { key: string; label: string; default: string; options: Array<{ value: string; label: string }> }
export interface LabOutcome {
  label: string;
  value: string;
  text: string;
  readouts: Array<{ label: string; value: string; source: Source }>;
  figure: Record<string, number | string>;
  hide?: string[];
  next?: { lab: 'heat_pump'; label: string; query: Record<string, string> };
}
interface Context {
  n: Record<string, number>;
  c: Record<string, string>;
  product: boolean;
  num: (input: string, min: number, max: number) => number | null;
  text: (input: string) => string;
  source: (key: string) => Source;
}
interface LabModel {
  choices: LabChoice[];
  binds: Record<string, { input: string; min: number; max: number; factor?: number }>;
  needs: string[];
  compute: (x: Context) => LabOutcome;
}

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const fix = (n: number, dp = 0) => n.toFixed(dp);
const choice = (key: string, label: string, def: string, options: Array<[string, string]>): LabChoice =>
  ({ key, label, default: def, options: options.map(([value, text]) => ({ value, label: text })) });

export function plainNumber(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  const m = typeof raw === 'string' ? raw.trim().match(/^[<≤≥>~]?\s*(-?\d+(?:[.,]\d+)?)\s*[^\d]*$/) : null;
  return m ? Number(m[1].replace(',', '.')) : null;
}

const vapour = (t: number) => 6.112 * Math.exp((17.62 * t) / (243.12 + t));
export function dewPoint(tempC: number, humidityPct: number): number {
  const g = Math.log(humidityPct / 100) + (17.62 * tempC) / (243.12 + tempC);
  return (243.12 * g) / (17.62 - g);
}
const RSI = 0.13;
const RSE = 0.04;
function damp(surfaceC: number, roomC: number, humidityPct: number): { state: 'wet' | 'damp' | 'dry'; dew: number } {
  const dew = dewPoint(roomC, humidityPct);
  return { dew, state: surfaceC <= dew ? 'wet' : vapour(dew) / vapour(surfaceC) >= 0.8 ? 'damp' : 'dry' };
}

const emitterFor = (flowC: number) => (flowC <= 40 ? 'underfloor' : flowC <= 47 ? 'fan_coil' : flowC <= 55 ? 'low_temp_radiator' : 'high_temp_radiator');
const heatPumpNext = (flowC: number) => ({ lab: 'heat_pump' as const, label: 'See What This Water Temperature Does to a Heat Pump', query: { emitter: emitterFor(flowC) } });

const WALLS: Record<string, number> = { brick: 0.45, concrete: 0.12, hollow: 0.55, stone: 0.25 };
const LAMBDAS: Record<string, number> = { eps: 0.036, graphite: 0.031, stone_wool: 0.036, xps: 0.034, pir: 0.023, wood_fibre: 0.04 };
const GLASS: Record<string, { ug: number; uw: number; g: number; panes: number }> = {
  single: { ug: 5.7, uw: 5, g: 0.85, panes: 1 }, double: { ug: 2.8, uw: 2.9, g: 0.76, panes: 2 },
  low_e: { ug: 1.1, uw: 1.4, g: 0.6, panes: 2 }, triple: { ug: 0.6, uw: 0.9, g: 0.5, panes: 3 },
};
const COVERS: Record<string, number> = { tile: 0.01, vinyl: 0.025, laminate: 0.06, wood: 0.1, carpet: 0.15 };

/** EN 1264-2, pipes in 45 mm of screed: watts per m² for each degree between water and room. */
export function floorFactor(spacingM: number, coverR: number): number {
  const spacing: Array<[number, number]> = [[0, 1.23], [0.05, 1.188], [0.1, 1.156], [0.15, 1.134]];
  const i = Math.min(2, spacing.findIndex(([r], k) => k === 2 || coverR <= spacing[k + 1][0]));
  const [[r0, a0], [r1, a1]] = [spacing[i], spacing[i + 1]];
  const aT = a0 + ((a1 - a0) * (Math.min(coverR, 0.15) - r0)) / (r1 - r0);
  const aB = (1 / 10.8 + 0.045) / (1 / 10.8 + 0.045 / 1.2 + coverR);
  return 6.7 * aB * aT ** (1 - spacingM / 0.075);
}
const waterOverRoom = (flowC: number, roomC: number) => (flowC - roomC <= 5.01 ? 0 : 5 / Math.log((flowC - roomC) / (flowC - 5 - roomC)));

export const LOSS_PER_M2: Record<string, number> = { none: 4.1, medium: 3.2, modern: 2.3, passive: 1.1 };
const SUN: Record<string, number> = { shade: 15, some: 40, full: 75 };
export const estimateEer = (outdoorC: number, roomC: number) => (0.45 * (roomC - 15 + 273.15)) / (outdoorC + 12 - (roomC - 15));

const ROUGHNESS_MM: Record<string, number> = { plastic: 0.007, copper: 0.0015, steel: 0.15 };
export function pipeLoss(litresPerMin: number, boreMm: number, lengthM: number, roughnessMm: number): { velocity: number; bar: number } {
  const d = boreMm / 1000;
  const velocity = litresPerMin / 60000 / ((Math.PI * d * d) / 4);
  const re = (velocity * d) / 1.004e-6;
  const f = re < 2300 ? 64 / re : 0.25 / Math.log10(roughnessMm / 1000 / (3.7 * d) + 5.74 / re ** 0.9) ** 2;
  return { velocity, bar: (f * (lengthM / d) * 998 * velocity ** 2) / 2 / 1e5 };
}

export function luxBelow(lumens: number, beamDeg: number, distanceM: number): number {
  const m = Math.log(0.5) / Math.log(Math.cos((beamDeg * Math.PI) / 360));
  return (lumens * (m + 1)) / (2 * Math.PI) / distanceM ** 2;
}

export interface AdhesiveClass { grade: 1 | 2; open: boolean; slip: boolean; fast: boolean; flex: 0 | 1 | 2 }
export function readAdhesive(text: string): AdhesiveClass | null {
  const m = text.toUpperCase().match(/C\s?([12])\s*([TEF\s]*)(?:S\s?([12]))?/);
  if (!m) return null;
  return { grade: Number(m[1]) as 1 | 2, slip: m[2].includes('T'), open: m[2].includes('E'), fast: m[2].includes('F'), flex: Number(m[3] ?? 0) as 0 | 1 | 2 };
}
const PLACES: Record<string, { warmUpK: number; label: string }> = {
  wall: { warmUpK: 10, label: 'an indoor wall' }, floor: { warmUpK: 10, label: 'an indoor floor' },
  heated: { warmUpK: 20, label: 'a heated floor' }, outdoor: { warmUpK: 45, label: 'an outdoor floor' },
};
function adhesiveNeeded(place: string, sizeCm: number): string {
  if (place === 'outdoor' || place === 'heated') return sizeCm > (place === 'outdoor' ? 90 : 120) ? 'C2TE S2' : 'C2TE S1';
  return sizeCm > 60 ? 'C2TE S1' : sizeCm > 30 ? 'C2TE' : 'C1';
}

const VINYL_NEEDS = [
  { mm: 0.2, use: 'a bedroom' }, { mm: 0.3, use: 'the rooms of a home' }, { mm: 0.4, use: 'a small office' },
  { mm: 0.55, use: 'a shop' }, { mm: 0.7, use: 'a busy store or a school' },
];
const FLUSHES: Record<string, [number, number]> = { '9': [9, 9], '6': [6, 6], '6_3': [6, 3], '4.5_3': [4.5, 3] };

export const LAB_MODELS = {
  radiator: {
    choices: [], binds: {}, needs: ['w75', 'w70', 'w55'],
    compute: ({ n, num, product }) => {
      const points = ([[50, num('w75', 50, 9000)], [42.5, num('w70', 50, 9000)], [30, num('w55', 30, 9000)]] as const)
        .filter((p): p is readonly [50 | 42.5 | 30, number] => p[1] !== null);
      const [a, b] = [points[0], points[points.length - 1]];
      const fitted = points.length > 1 ? Math.log(a[1] / b[1]) / Math.log(a[0] / b[0]) : Number.NaN;
      const exponent = num('exponent', 1.05, 1.7) ?? (fitted > 1.05 && fitted < 1.7 ? fitted : 1.3);
      const over = Math.max(0, n.flow - 5 - n.room);
      const base = points.length > 0 ? points.reduce((x, y) => (Math.abs(y[0] - over) < Math.abs(x[0] - over) ? y : x)) : ([50, n.size] as const);
      const at = (k: number) => base[1] * (k / base[0]) ** exponent;
      const share = at(over) / at(50);
      const printed = points.length > 0 && Math.abs(base[0] - over) < 0.01;
      return {
        label: `Heat It Gives With ${fix(n.flow)} °C Water`, value: `${fix(at(over))} W`,
        text: `That is ${fix(share * 100)}% of what it gives with 75 °C water.`,
        readouts: [
          { label: 'Output at 75/65/20 °C', value: `${fix(at(50))} W`, source: points.some((p) => p[0] === 50) ? 'manufacturer' : points.length > 0 ? 'model_estimate' : product ? 'not_stated' : 'typical' },
          { label: `Output at ${fix(n.flow)}/${fix(n.flow - 10)}/${fix(n.room)} °C`, value: `${fix(at(over))} W`, source: printed ? 'manufacturer' : 'model_estimate' },
          { label: 'Radiator Size Needed for the Same Heat', value: share > 0.02 ? `${fix(1 / share, 1)} times` : '—', source: 'model_estimate' },
        ],
        figure: { share: clamp(share, 0, 1), flow: n.flow }, hide: points.length > 0 ? ['size'] : [], next: heatPumpNext(n.flow),
      };
    },
  },
  wall_insulation: {
    choices: [
      choice('wall', 'Wall', 'brick', [['brick', 'Solid Brick, 25 cm'], ['hollow', 'Hollow Brick, 20 cm'], ['concrete', 'Concrete, 25 cm'], ['stone', 'Stone, 50 cm']]),
      choice('material', 'Insulation', 'eps', [['eps', 'White EPS'], ['graphite', 'Graphite EPS'], ['stone_wool', 'Stone Wool'], ['xps', 'XPS'], ['pir', 'PIR'], ['wood_fibre', 'Wood Fibre']]),
    ],
    binds: { thickness: { input: 'thickness', min: 5, max: 400, factor: 0.1 } }, needs: ['lambda', 'r'],
    compute: ({ n, c, num, source, product }) => {
      const lambda = num('lambda', 0.005, 0.3);
      const statedR = num('r', 0.05, 20);
      const r = statedR ?? n.thickness / 100 / (lambda ?? LAMBDAS[c.material]);
      const bare = RSI + WALLS[c.wall] + RSE;
      const u = 1 / (bare + r);
      const warm = n.room - n.outdoor;
      const surface = n.room - u * warm * RSI;
      const { dew, state } = damp(surface, n.room, n.humidity);
      const own = lambda !== null || statedR !== null;
      return {
        label: 'Heat the Wall Lets Through (U-Value)', value: `${fix(u, 2)} W/m²K`,
        text: state === 'wet' ? `The inside of the wall is at ${fix(surface, 1)} °C, below the dew point. Water settles on it and mould follows.`
          : state === 'damp' ? `The inside of the wall is at ${fix(surface, 1)} °C. The air beside it is humid enough for mould.`
            : `The inside of the wall stays at ${fix(surface, 1)} °C, warm enough to stay dry.`,
        readouts: [
          { label: 'Heat Lost per m² Now', value: `${fix(u * warm)} W`, source: 'model_estimate' },
          { label: 'The Same Wall Without Insulation', value: `${fix(warm / bare)} W`, source: 'model_estimate' },
          { label: 'Dew Point of the Room Air', value: `${fix(dew, 1)} °C`, source: 'model_estimate' },
          statedR !== null ? { label: 'Thermal Resistance R', value: `${fix(statedR, 2)} m²K/W`, source: 'manufacturer' }
            : { label: 'Conductivity λ', value: lambda === null && product ? '—' : `${fix(lambda ?? LAMBDAS[c.material], 3)} W/mK`, source: lambda !== null ? 'manufacturer' : product ? 'not_stated' : 'typical' },
          ...(source('thickness') === 'manufacturer' ? [{ label: 'Insulation Thickness', value: `${fix(n.thickness, 1)} cm`, source: 'manufacturer' as const }] : []),
        ],
        figure: {
          outdoor: n.outdoor, room: n.room, thickness: n.thickness, state, loss: clamp((u * warm) / 60, 0, 1),
          t1: (u * RSE), t2: (u * (RSE + r)), t3: (1 - u * RSI),
        },
        hide: own ? ['material'] : [],
      };
    },
  },
  window: {
    choices: [choice('glass', 'Glazing', 'low_e', [['single', 'Single'], ['double', 'Double, Old'], ['low_e', 'Double, Low-E With Argon'], ['triple', 'Triple']])],
    binds: {}, needs: ['uw', 'ug'],
    compute: ({ n, c, num, text, product }) => {
      const uw = num('uw', 0.3, 7);
      const ug = num('ug', 0.2, 6);
      const g = num('g', 0.05, 1);
      const printed = text('glazing').toLowerCase();
      const known = printed.includes('triple') ? 'triple' : printed.includes('single') ? 'single' : printed.includes('double') ? 'low_e' : null;
      const t = GLASS[known ?? c.glass];
      const warm = n.room - n.outdoor;
      const inner = n.room - (ug ?? t.ug) * warm * RSI;
      const { dew, state } = damp(inner, n.room, n.humidity);
      const from = (v: number | null): Source => (v !== null ? 'manufacturer' : product ? 'not_stated' : 'typical');
      const show = (v: number | null, typical: number) => (v === null && product ? '—' : `${fix(v ?? typical, 1)} W/m²K`);
      return {
        label: 'Inside of the Glass', value: `${fix(inner, 1)} °C`,
        text: state === 'wet' ? `Room air at ${fix(n.humidity)}% humidity drops its water below ${fix(dew, 1)} °C, so this glass mists over.`
          : `Water would settle on the glass only below ${fix(dew, 1)} °C, so it stays clear.`,
        readouts: [
          { label: `Heat Lost Through ${fix(n.area, 1)} m²`, value: `${fix((uw ?? t.uw) * warm * n.area)} W`, source: 'model_estimate' },
          { label: 'Whole Window Uw', value: show(uw, t.uw), source: from(uw) },
          { label: 'Glass Only Ug', value: show(ug, t.ug), source: from(ug) },
          { label: 'Sun Heat Let In (g)', value: g === null && product ? '—' : `${fix((g ?? t.g) * 100)}%`, source: from(g) },
        ],
        figure: { panes: t.panes, state, loss: clamp((uw ?? t.uw) / 5, 0, 1), sun: g ?? t.g }, hide: known !== null || (uw !== null && ug !== null) ? ['glass'] : [],
      };
    },
  },
  underfloor: {
    choices: [choice('cover', 'Floor Covering', 'tile', [['tile', 'Ceramic Tile'], ['vinyl', 'Vinyl'], ['laminate', 'Laminate'], ['wood', 'Wood, 14 mm'], ['carpet', 'Carpet']])],
    binds: {}, needs: [],
    compute: ({ n, c }) => {
      const k = floorFactor(n.spacing / 100, COVERS[c.cover]);
      const watts = k * waterOverRoom(n.flow, n.room);
      const surface = n.room + (watts / 8.92) ** (1 / 1.1);
      let needed = n.room + 5.1;
      while (k * waterOverRoom(needed, n.room) < 50 && needed < 80) needed += 0.5;
      return {
        label: 'Heat From Each m² of Floor', value: `${fix(watts)} W`,
        text: surface > 29 ? `The floor is at ${fix(surface, 1)} °C. EN 1264 allows 29 °C where people stay, so lower the water temperature.`
          : `The floor is at ${fix(surface, 1)} °C, below the 29 °C limit for rooms where people stay.`,
        readouts: [
          { label: 'Floor Surface', value: `${fix(surface, 1)} °C`, source: 'model_estimate' },
          { label: 'Water Needed for 50 W/m²', value: needed < 80 ? `${fix(needed)} °C` : '—', source: 'model_estimate' },
          { label: 'Resistance of the Covering', value: `${fix(COVERS[c.cover], 3)} m²K/W`, source: 'typical' },
        ],
        figure: { spacing: n.spacing, cover: c.cover, heat: clamp(watts / 100, 0, 1), hot: surface > 29 ? 1 : 0 }, next: heatPumpNext(n.flow),
      };
    },
  },
  air_conditioner: {
    choices: [
      choice('sun', 'Sun on the Windows', 'some', [['shade', 'In Shade'], ['some', 'Some Sun'], ['full', 'Full Afternoon Sun']]),
      choice('insulation', 'Insulation', 'medium', [['none', 'None / Pre-1980'], ['medium', 'Partial / Post-1980'], ['modern', 'Well Insulated'], ['passive', 'Passive House / nZEB']]),
    ],
    binds: {}, needs: ['capacity'],
    compute: ({ n, c, num, product }) => {
      const loadAt = (room: number) => Math.max(0, n.area * (LOSS_PER_M2[c.insulation] * (n.outdoor - room) + SUN[c.sun] + 10));
      const powerAt = (room: number) => loadAt(room) / estimateEer(n.outdoor, room);
      const load = loadAt(n.room) / 1000;
      const eer = estimateEer(n.outdoor, n.room);
      const capacity = num('capacity', 0.5, 60);
      const seer = num('seer', 2, 14);
      return {
        label: 'Cooling the Room Needs', value: `${fix(load, 1)} kW`,
        text: capacity !== null ? (capacity >= load ? `Its rated ${fix(capacity, 1)} kW covers this room.` : `Its rated ${fix(capacity, 1)} kW is too little for this room on such a day.`)
          : `The unit moves this heat outdoors with about ${fix(load / eer, 1)} kW of electricity.`,
        readouts: [
          { label: 'In BTU per Hour', value: fix((load * 3412) / 100) + '00', source: 'model_estimate' },
          { label: 'Electricity It Uses', value: `${fix(load / eer, 1)} kW`, source: 'model_estimate' },
          { label: 'Heat Moved per kWh of Electricity', value: `${fix(eer, 1)} kWh`, source: 'model_estimate' },
          { label: 'Setting It 1 °C Cooler', value: load > 0 ? `+${fix((powerAt(n.room - 1) / powerAt(n.room) - 1) * 100)}% electricity` : '—', source: 'model_estimate' },
          ...(product ? [
            { label: 'Rated Cooling', value: capacity === null ? '—' : `${fix(capacity, 1)} kW`, source: (capacity === null ? 'not_stated' : 'manufacturer') as Source },
            { label: 'Seasonal Efficiency (SEER)', value: seer === null ? '—' : fix(seer, 1), source: (seer === null ? 'not_stated' : 'manufacturer') as Source },
          ] : []),
        ],
        figure: { load: clamp(load / 5, 0, 1), sun: c.sun, outdoor: n.outdoor },
      };
    },
  },
  heat_recovery: {
    choices: [], binds: { efficiency: { input: 'efficiency', min: 20, max: 99 } }, needs: ['efficiency'],
    compute: ({ n, source }) => {
      const warm = n.room - n.outdoor;
      const supply = n.outdoor + (n.efficiency / 100) * warm;
      const all = 0.34 * n.airflow * warm;
      return {
        label: 'Fresh Air Comes In At', value: `${fix(supply, 1)} °C`,
        text: `It is ${fix(n.outdoor)} °C outside. The old air leaving the house warms the new air, and the two never mix.`,
        readouts: [
          { label: 'Heat Kept in the House', value: `${fix(all * (n.efficiency / 100))} W`, source: 'model_estimate' },
          { label: 'Heat Still Lost', value: `${fix(all * (1 - n.efficiency / 100))} W`, source: 'model_estimate' },
          { label: 'The Same Air Through an Open Window', value: `${fix(all)} W lost`, source: 'model_estimate' },
          { label: 'Heat Recovery', value: source('efficiency') === 'not_stated' ? '—' : `${fix(n.efficiency)}%`, source: source('efficiency') },
        ],
        figure: { warmth: clamp(n.efficiency / 100, 0, 1), airflow: n.airflow },
      };
    },
  },
  room_light: {
    choices: [choice('tone', 'Light Colour', '3000', [['2700', '2700 K, Warm'], ['3000', '3000 K, Warm White'], ['4000', '4000 K, Neutral'], ['6500', '6500 K, Daylight']])],
    binds: { lumens: { input: 'lumens', min: 10, max: 50000 }, beam: { input: 'beam', min: 5, max: 160 } }, needs: ['lumens'],
    compute: ({ n, c, num, source, product }) => {
      const lux = luxBelow(n.lumens, n.beam, n.distance);
      const half = (n.beam * Math.PI) / 360;
      const kelvin = num('kelvin', 1800, 10000);
      const cri = num('cri', 20, 100);
      return {
        label: 'Light on the Surface Below', value: `${fix(lux)} lux`,
        text: lux >= 500 ? 'Enough for a desk, a worktop or reading. Offices are lit to 500 lux.'
          : lux >= 200 ? 'Comfortable for a living room. For a desk or a worktop, aim for 500 lux.'
            : lux >= 50 ? 'Soft background light. Add another lamp where you read or cook.' : 'Only enough to find your way.',
        readouts: [
          { label: 'Width of the Lit Circle', value: `${fix(2 * n.distance * Math.tan(half), 1)} m`, source: 'model_estimate' },
          { label: 'At the Edge of the Circle', value: `${fix((lux / 2) * Math.cos(half) ** 3)} lux`, source: 'model_estimate' },
          { label: 'From Twice the Distance', value: `${fix(lux / 4)} lux`, source: 'model_estimate' },
          ...(['lumens', 'beam'] as const).filter((k) => product && source(k)).map((k) => ({ label: k === 'lumens' ? 'Light Output' : 'Beam Angle', value: source(k) === 'not_stated' ? '—' : k === 'lumens' ? `${fix(n.lumens)} lm` : `${fix(n.beam)}°`, source: source(k) })),
          ...(product ? [{ label: 'Colour Rendering (Ra)', value: cri === null ? '—' : fix(cri), source: (cri === null ? 'not_stated' : 'manufacturer') as Source }] : []),
        ],
        figure: { beam: n.beam, distance: n.distance, lux: clamp(lux / 700, 0.08, 1), kelvin: kelvin ?? Number(c.tone) }, hide: kelvin !== null ? ['tone'] : [],
      };
    },
  },
  water_use: {
    choices: [choice('flush', 'Toilet Flush', '6_3', [['9', '9 L'], ['6', '6 L'], ['6_3', '6 / 3 L'], ['4.5_3', '4.5 / 3 L']])],
    binds: { flow: { input: 'flow', min: 1, max: 60 } }, needs: ['flow', 'full'],
    compute: ({ n, c, num, product, source }) => {
      const full = num('full', 1, 15);
      const reduced = num('reduced', 1, 12);
      const [big, small] = full !== null ? [full, reduced ?? full] : FLUSHES[c.flush];
      const shower = n.flow * n.minutes;
      const toilet = n.people * (big + 4 * small);
      const day = n.people * shower + toilet;
      const energy = (litres: number) => (litres * n.people * 365 * 23 * 1.163) / 1000;
      return {
        label: 'Showers and Toilet, Every Day', value: `${fix(day)} L`,
        text: `One shower takes ${fix(shower)} litres, and heating the household's shower water takes about ${fix(energy(shower))} kWh a year.`,
        readouts: [
          { label: 'In a Year', value: `${fix((day * 365) / 1000)} m³`, source: 'model_estimate' },
          { label: 'Toilet, Every Day', value: `${fix(toilet)} L`, source: 'model_estimate' },
          { label: 'Hot Water Saved With an 8 L/min Shower', value: n.flow > 8 ? `${fix(energy(shower) - energy(8 * n.minutes))} kWh a year` : 'None, it already uses less', source: 'model_estimate' },
          ...(source('flow') === 'manufacturer' ? [{ label: 'Shower Flow', value: `${fix(n.flow, 1)} L/min`, source: 'manufacturer' as const }] : []),
          ...(full !== null ? [{ label: 'Flush', value: reduced !== null ? `${full} / ${reduced} L` : `${full} L`, source: 'manufacturer' as const }] : []),
          ...(product && full === null && source('flow') !== 'manufacturer' ? [{ label: 'Flow or Flush Volume', value: '—', source: 'not_stated' as const }] : []),
        ],
        figure: { shower, flow: n.flow, big, small }, hide: full !== null ? ['flush'] : [],
      };
    },
  },
  pipe_flow: {
    choices: [choice('material', 'Pipe Material', 'plastic', [['plastic', 'Plastic or Multilayer'], ['copper', 'Copper'], ['steel', 'Galvanised Steel']])],
    binds: {}, needs: ['outside'],
    compute: ({ n, c, num, product }) => {
      const outside = num('outside', 6, 400);
      const wall = num('wall', 0.3, 40);
      const own = outside !== null && wall !== null && outside > 2 * wall ? outside - 2 * wall : null;
      const bore = own ?? n.bore;
      const { velocity, bar } = pipeLoss(n.flow, bore, n.length, ROUGHNESS_MM[c.material]);
      const wider = pipeLoss(n.flow, bore * 1.25, n.length, ROUGHNESS_MM[c.material]);
      return {
        label: `Pressure Lost in ${fix(n.length)} m`, value: `${fix(bar, 2)} bar`,
        text: velocity > 2 ? `The water runs at ${fix(velocity, 1)} m/s. Above 2 m/s a pipe is noisy and wears faster. Choose a wider one.`
          : bar > 0.5 ? `The water is quiet at ${fix(velocity, 1)} m/s, but the shower at the end feels the lost pressure.`
            : `The water runs at ${fix(velocity, 1)} m/s: quiet, with little pressure lost.`,
        readouts: [
          { label: 'Speed of the Water', value: `${fix(velocity, 1)} m/s`, source: 'model_estimate' },
          { label: 'With a Bore 25% Wider', value: `${fix(wider.bar, 2)} bar`, source: 'model_estimate' },
          { label: 'Inside Diameter', value: own === null && product ? '—' : `${fix(bore, 1)} mm`, source: own !== null ? 'manufacturer' : product ? 'not_stated' : 'typical' },
        ],
        figure: { bore, bar, velocity }, hide: own !== null ? ['bore'] : [],
      };
    },
  },
  tile_adhesive: {
    choices: [
      choice('place', 'Where It Goes', 'floor', [['wall', 'Indoor Wall'], ['floor', 'Indoor Floor'], ['heated', 'Heated Floor'], ['outdoor', 'Outdoor Floor']]),
      choice('class', 'Adhesive Class', 'C2TE', [['C1', 'C1'], ['C2TE', 'C2TE'], ['C2TE S1', 'C2TE S1'], ['C2TE S2', 'C2TE S2']]),
    ],
    binds: {}, needs: ['class'],
    compute: ({ n, c, text, product }) => {
      const own = readAdhesive(text('class'));
      const has = own ?? readAdhesive(c.class)!;
      const needed = adhesiveNeeded(c.place, n.size);
      const need = readAdhesive(needed)!;
      const enough = has.grade >= need.grade && has.flex >= need.flex && (has.open || !need.open);
      const moves = n.size * 10 * PLACES[c.place].warmUpK * 5e-6;
      const from: Source = own ? 'manufacturer' : product ? 'not_stated' : 'typical';
      return {
        label: `Adhesive for a ${n.size} cm Tile`, value: enough ? 'Suits the Job' : 'Too Weak',
        text: `The usual choice for ${PLACES[c.place].label} is ${needed}. The floor and the tile grow by different amounts as they warm, and the adhesive takes up the difference.`,
        readouts: [
          { label: 'Class', value: own ? text('class') : product ? '—' : c.class, source: from },
          { label: 'Bond Strength', value: has.grade === 2 ? 'At least 1.0 N/mm²' : 'At least 0.5 N/mm²', source: 'typical' },
          { label: 'How Far It Bends', value: has.flex === 2 ? '5 mm or more' : has.flex === 1 ? '2.5 to 5 mm' : 'Not rated', source: 'typical' },
          { label: 'Time to Place the Tile', value: has.open ? 'At least 30 min' : has.fast ? 'At least 10 min' : 'At least 20 min', source: 'typical' },
          { label: 'Difference in Growth Across One Tile', value: `${fix(moves, 2)} mm`, source: 'model_estimate' },
        ],
        figure: { size: n.size, moves, flex: has.flex, enough: enough ? 1 : 0 }, hide: own ? ['class'] : [],
      };
    },
  },
  vinyl_layers: {
    choices: [], binds: { wear: { input: 'wear', min: 0.05, max: 2 }, thickness: { input: 'thickness', min: 1, max: 15 } }, needs: ['wear'],
    compute: ({ n, num, source, product }) => {
      const need = VINYL_NEEDS[clamp(Math.round(n.traffic), 1, 5) - 1];
      const quiet = num('sound', 1, 40);
      const enough = n.wear >= need.mm - 1e-6;
      return {
        label: 'Wear Layer for This Traffic', value: enough ? 'Thick Enough' : 'Too Thin',
        text: `Makers usually offer ${need.mm} mm or more for ${need.use}. Only the clear top layer wears. Once it is gone, the printed picture under it goes too.`,
        readouts: [
          { label: 'Wear Layer', value: source('wear') === 'not_stated' ? '—' : `${fix(n.wear, 2)} mm`, source: source('wear') },
          { label: 'Total Thickness', value: source('thickness') === 'not_stated' ? '—' : `${fix(n.thickness, 1)} mm`, source: source('thickness') },
          { label: 'Resistance to Underfloor Heat', value: `${fix(n.thickness / 200, 3)} m²K/W, limit 0.15`, source: 'model_estimate' },
          ...(product ? [{ label: 'Impact Sound Reduction', value: quiet === null ? '—' : `${fix(quiet)} dB`, source: (quiet === null ? 'not_stated' : 'manufacturer') as Source }] : []),
        ],
        figure: { wear: n.wear, thickness: n.thickness, enough: enough ? 1 : 0, traffic: n.traffic },
      };
    },
  },
  sauna: {
    choices: [choice('walls', 'Walls', 'panel', [['panel', 'Insulated, Wood Panels'], ['log', 'Bare Logs, No Insulation']])],
    binds: { volume: { input: 'volume', min: 1, max: 60 } }, needs: ['kw', 'volume'],
    compute: ({ n, c, num, source, product }) => {
      const counted = (n.volume + 1.2 * n.glass) * (c.walls === 'log' ? 1.5 : 1);
      const kw = num('kw', 1, 60);
      return {
        label: 'Heater the Cabin Needs', value: `${fix(counted, 1)} kW`,
        text: kw !== null ? (kw >= counted * 0.95 ? `This ${fix(kw, 1)} kW heater is strong enough.` : `This ${fix(kw, 1)} kW heater is too small for the cabin.`)
          : `Allow 1 kW for each m³. Every m² of glass or stone counts as 1.2 m³ more, because it takes in heat.`,
        readouts: [
          { label: 'Volume to Heat, Glass Included', value: `${fix(counted, 1)} m³`, source: 'model_estimate' },
          { label: 'Current on Three Phases', value: `${fix((counted * 1000) / (Math.sqrt(3) * 400))} A`, source: 'model_estimate' },
          ...(source('volume') === 'manufacturer' ? [{ label: 'Cabin Volume', value: `${fix(n.volume, 1)} m³`, source: 'manufacturer' as const }] : []),
          ...(product ? [{ label: 'Heater Power', value: kw === null ? '—' : `${fix(kw, 1)} kW`, source: (kw === null ? 'not_stated' : 'manufacturer') as Source }] : []),
        ],
        figure: { volume: n.volume, glass: n.glass, power: clamp(counted / 15, 0.15, 1) },
      };
    },
  },
} satisfies Record<string, LabModel>;
export type ModelLabKey = keyof typeof LAB_MODELS;

export const isModelLab = (key: string): key is ModelLabKey => Object.prototype.hasOwnProperty.call(LAB_MODELS, key);
export const labChoices = (key: ModelLabKey): LabChoice[] => LAB_MODELS[key].choices;

export function runLabModel(key: ModelLabKey, sliders: Record<string, number>, picked: Record<string, string>, stated: Record<string, unknown> | null): LabOutcome {
  const model: LabModel = LAB_MODELS[key];
  const num = (input: string, min: number, max: number) => {
    const v = stated ? plainNumber(stated[input]) : null;
    return v !== null && v >= min && v <= max ? v : null;
  };
  const n = { ...sliders };
  const bound: string[] = [];
  for (const [slider, b] of Object.entries(model.binds)) {
    const v = num(b.input, b.min, b.max);
    if (v === null) continue;
    n[slider] = v * (b.factor ?? 1);
    bound.push(slider);
  }
  const c = Object.fromEntries(model.choices.map((ch) => [ch.key, ch.options.some((o) => o.value === picked[ch.key]) ? picked[ch.key] : ch.default]));
  const text = (input: string) => (typeof stated?.[input] === 'string' ? (stated[input] as string).trim() : '');
  const source = (slider: string): Source => (bound.includes(slider) ? 'manufacturer' : stated ? 'not_stated' : 'typical');
  const out = model.compute({ n, c, product: stated !== null, num, text, source });
  const example = stated !== null && model.needs.length > 0 && !model.needs.some((k) => plainNumber(stated[k]) !== null || text(k) !== '');
  return { ...out, label: example ? `Example: ${out.label}` : out.label, hide: [...bound, ...(out.hide ?? [])] };
}
