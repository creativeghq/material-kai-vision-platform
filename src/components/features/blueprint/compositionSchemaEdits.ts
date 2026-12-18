import { transliterateGreek } from '@/services/crm/greekTransliteration';
import { foldForSearch } from '@/components/core/filters/types';
import type {
  ApplianceTypeDef, AppliancePlacementDef, ModuleOptionDef, ModuleTypeDef, ZoneDef, ZoneGlobalDef,
} from '@/utils/blueprintComposition';

const latin = (v: string) => (/[\u0370-\u03ff\u1f00-\u1fff]/.test(v) ? transliterateGreek(foldForSearch(v)) : v);

export const keyifyValue = (v: string) => latin(v).replace(/[^a-zA-Z0-9_]/g, '_');

/** A formula cannot read a name that starts with a digit. */
export const keyify = (v: string) => keyifyValue(v).replace(/^(?=\d)/, '_');

export const uniqueKey = (prefix: string, taken: readonly string[]): string => {
  let n = taken.length + 1;
  while (taken.includes(`${prefix}${n}`)) n++;
  return `${prefix}${n}`;
};

const at = <T,>(list: T[] | undefined, idx: number, patch: Partial<T>): T[] =>
  (list ?? []).map((x, i) => (i === idx ? { ...x, ...patch } : x));
const without = <T,>(list: T[] | undefined, idx: number): T[] => (list ?? []).filter((_, i) => i !== idx);

const mapHousing = (schema: ZoneDef[], fn: (h: NonNullable<AppliancePlacementDef['housing']>) => AppliancePlacementDef['housing']): ZoneDef[] =>
  schema.map((z) => (z.appliances ? {
    ...z,
    appliances: z.appliances.map((a) => (a.placements
      ? { ...a, placements: a.placements.map((p) => (p.housing ? { ...p, housing: fn(p.housing) } : p)) }
      : a)),
  } : z));

export function renameZone(schema: ZoneDef[], zi: number, key: string): ZoneDef[] {
  const old = schema[zi].key;
  const next = schema.map((z, i) => ({
    ...z,
    ...(i === zi ? { key } : {}),
    ...(z.length_from === old ? { length_from: key } : {}),
  }));
  return mapHousing(next, (h) => (h.zone === old ? { ...h, zone: key } : h));
}

export function removeZone(schema: ZoneDef[], zi: number): ZoneDef[] {
  const old = schema[zi].key;
  const next = without(schema, zi).map((z) => (z.length_from === old ? { ...z, length_from: undefined } : z));
  return mapHousing(next, (h) => (h.zone === old ? undefined : h));
}

const GLOBAL_REFS = [['energy_global', 'energy'], ['door_height_global', 'height']] as const;

export function renameGlobal(zone: ZoneDef, gi: number, key: string): ZoneDef {
  const old = zone.globals[gi].key;
  const next: ZoneDef = { ...zone, globals: at(zone.globals, gi, { key }) };
  if (zone.seats?.global === old) next.seats = { ...zone.seats, global: key };
  for (const [ref, implied] of GLOBAL_REFS) if ((zone[ref] || implied) === old) next[ref] = key;
  return next;
}

export function removeGlobal(zone: ZoneDef, gi: number): ZoneDef {
  const old = zone.globals[gi].key;
  const next: ZoneDef = { ...zone, globals: without(zone.globals, gi) };
  if (zone.seats?.global === old) next.seats = undefined;
  for (const [ref] of GLOBAL_REFS) if (zone[ref] === old) next[ref] = undefined;
  return next;
}

/** A setting keeps only what its new type reads. */
export function changeGlobalType(zone: ZoneDef, gi: number, type: ZoneGlobalDef['type']): ZoneDef {
  const { key, label } = zone.globals[gi];
  const fresh: ZoneGlobalDef = { key, label, type, ...(type === 'number' ? { default: 0 } : {}) };
  return { ...zone, globals: zone.globals.map((g, i) => (i === gi ? fresh : g)), ...(zone.seats?.global === key && type !== 'number' ? { seats: undefined } : {}) };
}

/** One price list sets the €/m of a zone. */
export const setRateSource = (zone: ZoneDef, gi: number, on: boolean): ZoneDef => ({
  ...zone,
  globals: zone.globals.map((g, i) => (i === gi ? { ...g, is_rate_source: on } : on && g.is_rate_source ? { ...g, is_rate_source: false } : g)),
});

const swapDefault = (current: ZoneGlobalDef['default'], old: string, next: string | null): ZoneGlobalDef['default'] =>
  Array.isArray(current)
    ? current.flatMap((v) => (v === old ? (next === null ? [] : [next]) : [v]))
    : current === old ? next ?? undefined : current;

export function renameAnswer(zone: ZoneDef, gi: number, ci: number, value: string): ZoneDef {
  const g = zone.globals[gi];
  const old = (g.choices ?? [])[ci].value;
  return {
    ...zone,
    globals: at(zone.globals, gi, { choices: at(g.choices, ci, { value }), default: swapDefault(g.default, old, value) }),
    ...(zone.appliances && g.key === (zone.energy_global || 'energy')
      ? { appliances: zone.appliances.map((a) => (a.energy === old ? { ...a, energy: value } : a)) }
      : {}),
  };
}

export function removeAnswer(zone: ZoneDef, gi: number, ci: number): ZoneDef {
  const g = zone.globals[gi];
  return { ...zone, globals: at(zone.globals, gi, { choices: without(g.choices, ci), default: swapDefault(g.default, (g.choices ?? [])[ci].value, null) }) };
}

const mapSeeds = (zone: ZoneDef, type: string, fn: (s: NonNullable<ZoneDef['default_modules']>[number]) => NonNullable<ZoneDef['default_modules']>[number]) =>
  (zone.default_modules ? { default_modules: zone.default_modules.map((s) => (s.type === type ? fn(s) : s)) } : {});

export function renameModule(schema: ZoneDef[], zi: number, mi: number, key: string): ZoneDef[] {
  const zone = schema[zi];
  const old = zone.modules[mi].key;
  const next = at(schema, zi, { modules: at(zone.modules, mi, { key }), ...mapSeeds(zone, old, (s) => ({ ...s, type: key })) });
  return mapHousing(next, (h) => (h.zone === zone.key && h.module === old ? { ...h, module: key } : h));
}

export function removeModule(schema: ZoneDef[], zi: number, mi: number): ZoneDef[] {
  const zone = schema[zi];
  const old = zone.modules[mi].key;
  const next = at(schema, zi, {
    modules: without(zone.modules, mi),
    ...(zone.default_modules ? { default_modules: zone.default_modules.filter((s) => s.type !== old) } : {}),
  });
  return mapHousing(next, (h) => (h.zone === zone.key && h.module === old ? { ...h, module: '' } : h));
}

const patchOptions = (zone: ZoneDef, mi: number, options: ModuleOptionDef[]): ZoneDef => ({ ...zone, modules: at<ModuleTypeDef>(zone.modules, mi, { options }) });

/** `key` null removes the choice. */
export function renameOption(zone: ZoneDef, mi: number, oi: number, key: string | null): ZoneDef {
  const mod = zone.modules[mi];
  const old = (mod.options ?? [])[oi].key;
  const next = patchOptions(zone, mi, key === null ? without(mod.options, oi) : at(mod.options, oi, { key }));
  return { ...next, ...mapSeeds(zone, mod.key, (s) => {
    if (!s.options || !(old in s.options)) return s;
    const { [old]: held, ...rest } = s.options;
    return { ...s, options: key === null ? rest : { ...rest, [key]: held } };
  }) };
}

/** `value` null removes the answer. */
export function renameOptionValue(zone: ZoneDef, mi: number, oi: number, ci: number, value: string | null): ZoneDef {
  const mod = zone.modules[mi];
  const opt = (mod.options ?? [])[oi];
  const old = opt.choices[ci].value;
  const next = patchOptions(zone, mi, at(mod.options, oi, {
    choices: value === null ? without(opt.choices, ci) : at(opt.choices, ci, { value }),
    ...(opt.default === old ? { default: value ?? undefined } : {}),
  }));
  return { ...next, ...mapSeeds(zone, mod.key, (s) => {
    if (s.options?.[opt.key] !== old) return s;
    const { [opt.key]: _gone, ...rest } = s.options;
    return { ...s, options: value === null ? rest : { ...rest, [opt.key]: value } };
  }) };
}

/** `key` null removes the appliance. */
export function renameAppliance(zone: ZoneDef, ai: number, key: string | null): ZoneDef {
  const old = (zone.appliances ?? [])[ai].key;
  return {
    ...zone,
    appliances: key === null ? without(zone.appliances, ai) : at<ApplianceTypeDef>(zone.appliances, ai, { key }),
    ...(zone.default_appliances ? {
      default_appliances: key === null
        ? zone.default_appliances.filter((s) => s.type !== old)
        : zone.default_appliances.map((s) => (s.type === old ? { ...s, type: key } : s)),
    } : {}),
  };
}

/** `value` null removes the position. */
export function renamePlacement(zone: ZoneDef, ai: number, pi: number, value: string | null): ZoneDef {
  const app = (zone.appliances ?? [])[ai];
  const old = (app.placements ?? [])[pi].value;
  return {
    ...zone,
    appliances: at<ApplianceTypeDef>(zone.appliances, ai, { placements: value === null ? without(app.placements, pi) : at(app.placements, pi, { value }) }),
    ...(zone.default_appliances ? {
      default_appliances: zone.default_appliances.map((s) => (s.type === app.key && s.placement === old ? { ...s, placement: value ?? undefined } : s)),
    } : {}),
  };
}
