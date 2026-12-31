import type { Fields } from './types.ts';

export function getNestedValue(obj: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>(
    (current, key) => (current && typeof current === 'object' && key in current ? (current as Fields)[key] : undefined),
    obj,
  );
}

/** An unknown path stays visible, so an action can refuse it; an empty value fills in as nothing. */
export function resolveTemplate(template: string, context: unknown): string {
  return template.replace(/\{\{([^}]+)\}\}/g, (match, path: string) => {
    const value = getNestedValue(context, path.trim());
    if (value === undefined) return match;
    if (value === null) return '';
    return typeof value === 'object' ? JSON.stringify(value) : String(value);
  });
}

function resolveValue(value: unknown, context: unknown): unknown {
  if (typeof value === 'string') return resolveTemplate(value, context);
  if (Array.isArray(value)) return value.map((item) => resolveValue(item, context));
  if (typeof value === 'object' && value !== null) return resolveAllTemplates(value as Fields, context);
  return value;
}

export function resolveAllTemplates(config: Fields, context: unknown): Fields {
  return Object.fromEntries(Object.entries(config ?? {}).map(([key, value]) => [key, resolveValue(value, context)]));
}
