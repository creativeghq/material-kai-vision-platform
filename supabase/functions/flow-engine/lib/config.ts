import type { Fields } from './types.ts';

const SCHEDULING_KEYS = new Set(['cron', 'timezone']);

/** `trigger_config` narrows a flow to some of its events: "only when the deal reaches Estimate". A blank setting narrows nothing. */
export function matchesConfig(config: Fields | null | undefined, data: Fields): boolean {
  return Object.entries(config ?? {}).every(([key, want]) => {
    if (SCHEDULING_KEYS.has(key) || want === null || want === undefined || want === '') return true;
    if (Array.isArray(want)) return want.length === 0 || want.map(String).includes(String(data?.[key]));
    return String(data?.[key] ?? '') === String(want);
  });
}
