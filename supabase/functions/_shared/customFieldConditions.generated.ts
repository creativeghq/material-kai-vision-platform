// GENERATED MIRROR of src/config/customFieldConditions.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.

// #290: the ONE condition evaluator (form, preflight, stage gates). Import-free: vocab:mirror copies it to Deno.

export interface CustomFieldCondition {
  /** `cf:<field_key>` or `builtin:<column>` */
  source: string;
  op: 'equals' | 'not_equals' | 'in' | 'is_set' | 'is_empty';
  value?: unknown;
}

export interface CustomFieldConditions {
  all?: CustomFieldCondition[];
}

const isEmptyValue = (v: unknown): boolean =>
  v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);

const asComparable = (v: unknown): string => (v === null || v === undefined ? '' : String(v));

export function readConditionSource(
  source: string,
  record: Record<string, unknown> | null | undefined,
  customValues: Record<string, unknown> | null | undefined,
): unknown {
  if (source.startsWith('cf:')) return customValues?.[source.slice(3)];
  if (source.startsWith('builtin:')) return record?.[source.slice(8)];
  return undefined;
}

function matches(actual: unknown, c: CustomFieldCondition): boolean {
  const values = Array.isArray(actual) ? actual.map(asComparable) : [asComparable(actual)];
  switch (c.op) {
    case 'is_set':
      return !isEmptyValue(actual);
    case 'is_empty':
      return isEmptyValue(actual);
    case 'equals':
      return values.includes(asComparable(c.value));
    case 'not_equals':
      return !values.includes(asComparable(c.value));
    case 'in': {
      const wanted = Array.isArray(c.value) ? c.value.map(asComparable) : [asComparable(c.value)];
      return values.some((v) => wanted.includes(v));
    }
    default:
      return true;
  }
}

/** True when every condition holds. No conditions = always visible. A hidden field keeps its value. */
export function evaluateCustomFieldConditions(
  conditions: CustomFieldConditions | null | undefined,
  record: Record<string, unknown> | null | undefined,
  customValues: Record<string, unknown> | null | undefined,
): boolean {
  const all = conditions?.all;
  if (!Array.isArray(all) || all.length === 0) return true;
  return all.every((c) => matches(readConditionSource(c.source, record, customValues), c));
}
