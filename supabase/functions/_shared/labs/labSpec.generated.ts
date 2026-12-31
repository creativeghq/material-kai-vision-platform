// GENERATED MIRROR of src/lib/labs/labSpec.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.

/** What a lab article (`kb_docs.metadata.lab`) may hold, read defensively: it is stored, hand-edited json. */
export const LAB_DOC_KIND = 'product_lab';
export const LAB_KEYS = [
  'heat_pump', 'tile', 'radiator', 'wall_insulation', 'window', 'underfloor', 'air_conditioner', 'heat_recovery',
  'room_light', 'water_use', 'pipe_flow', 'tile_adhesive', 'vinyl_layers', 'sauna',
] as const;
export type LabKey = (typeof LAB_KEYS)[number];

export interface LabControl { label: string; unit: string; min: number; max: number; step: number; default: number }
export interface LabStage { key: string; title: string; text: string }

export interface LabSpec {
  key: LabKey;
  controls: Record<string, LabControl>;
  stages: LabStage[];
  /** Registry field names per input, best first. */
  fieldMap: Record<string, string[]>;
  /** Product types the lab is true for. Empty means every product it is linked to. */
  productTypes: string[];
  modelNotes: string[];
}

/** Where a figure came from. Anything unrecognised is `unknown`, never shown as a fact. */
export const LAB_SOURCES = {
  manufacturer: 'Manufacturer',
  model_estimate: 'Estimate',
  typical: 'Typical',
  not_stated: 'Not stated',
} as const;
export type LabSource = keyof typeof LAB_SOURCES;
export const labSourceLabel = (source: string): string =>
  Object.prototype.hasOwnProperty.call(LAB_SOURCES, source) ? LAB_SOURCES[source as LabSource] : 'Unknown';

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string' && s.trim() !== '') : []);

function control(v: unknown): LabControl | null {
  if (!isObject(v) || typeof v.label !== 'string') return null;
  const n = [v.min, v.max, v.step, v.default];
  if (!n.every((x) => typeof x === 'number' && Number.isFinite(x))) return null;
  const [min, max, step, def] = n as number[];
  if (!(min < max) || !(step > 0) || def < min || def > max) return null;
  return { label: v.label, unit: typeof v.unit === 'string' ? v.unit : '', min, max, step, default: def };
}

export const isLabDoc = (metadata: unknown): boolean => isObject(metadata) && metadata.doc_kind === LAB_DOC_KIND;

export function parseLabSpec(metadata: unknown): LabSpec | null {
  if (!isLabDoc(metadata)) return null;
  const lab = (metadata as Json).lab;
  if (!isObject(lab) || !LAB_KEYS.includes(lab.key as LabKey) || !isObject(lab.controls)) return null;
  const controls: Record<string, LabControl> = {};
  for (const [key, raw] of Object.entries(lab.controls)) {
    const c = control(raw);
    if (!c) return null;
    controls[key] = c;
  }
  const stages = (Array.isArray(lab.stages) ? lab.stages : []).filter(
    (s): s is LabStage => isObject(s) && typeof s.key === 'string' && typeof s.title === 'string' && typeof s.text === 'string',
  );
  const fieldMap: Record<string, string[]> = {};
  if (isObject(lab.field_map)) for (const [k, v] of Object.entries(lab.field_map)) fieldMap[k] = strings(v);
  return { key: lab.key as LabKey, controls, stages, fieldMap, productTypes: strings(lab.product_types), modelNotes: strings(lab.model_notes) };
}

const plain = (s: string) => s.toLowerCase().replace(/[_-]+/g, ' ');

/** `product_type` is free text in the catalogue, so a declared type matches inside it. No type, no lab. */
export const labFitsProduct = (spec: LabSpec, productType: unknown): boolean =>
  spec.productTypes.length === 0
  || (typeof productType === 'string' && spec.productTypes.some((t) => plain(productType).includes(plain(t))));

export function statedValue(spec: LabSpec, input: string, fields: Json): unknown {
  for (const name of spec.fieldMap[input] ?? []) {
    const raw = fields[name];
    if (raw !== null && raw !== undefined && raw !== '' && !(Array.isArray(raw) && raw.length === 0)) return raw;
  }
  return null;
}

export function statedNumber(spec: LabSpec, input: string, fields: Json): number | null {
  for (const name of spec.fieldMap[input] ?? []) {
    const raw = fields[name];
    if (raw === null || raw === undefined || raw === '') continue;
    const n = Number(raw);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

export function labInputsFrom(spec: LabSpec, params: URLSearchParams): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [key, c] of Object.entries(spec.controls)) {
    const raw = params.get(key);
    const n = raw === null || raw.trim() === '' ? Number.NaN : Number(raw);
    out[key] = Number.isFinite(n) ? Math.min(c.max, Math.max(c.min, n)) : c.default;
  }
  return out;
}
