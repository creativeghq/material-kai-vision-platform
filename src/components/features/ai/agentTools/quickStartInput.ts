import type { ToolkitQuickStartRun } from './types';

/**
 * Build a structured tool-input object from collected form values + a `run`
 * descriptor. Empty/whitespace fields are dropped so the tool's own defaults
 * apply. Coercions are keyed by the RESOLVED tool-arg name (post-argMap).
 */
export function buildToolInput(
  run: ToolkitQuickStartRun,
  values: Record<string, string>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...(run.fixedArgs ?? {}) };
  for (const [fieldKey, raw] of Object.entries(values)) {
    const argName = run.argMap?.[fieldKey] ?? fieldKey;
    const v = (raw ?? '').trim();
    if (v === '') continue; // let the tool default apply
    const coercion = run.coerce?.[argName];
    if (coercion === 'number') {
      const n = Number(v);
      if (!Number.isNaN(n)) out[argName] = n;
    } else if (coercion === 'boolean') {
      out[argName] = v === 'true';
    } else if (coercion === 'csv') {
      out[argName] = v.split(',').map((s) => s.trim()).filter(Boolean);
    } else if (coercion === 'lines') {
      out[argName] = v.split(/[\n,]/).map((s) => s.trim()).filter(Boolean);
    } else {
      out[argName] = v;
    }
  }
  return out;
}

/**
 * Render a quick-start `promptTemplate` by substituting `{{key}}` placeholders
 * with collected form values. Unfilled optional placeholders collapse to empty,
 * then doubled spaces / orphaned punctuation left behind are tidied so the final
 * message reads naturally.
 */
export function renderPromptTemplate(
  template: string,
  values: Record<string, string>,
): string {
  let out = template.replace(
    /\{\{\s*([\w.]+)\s*\}\}/g,
    (_m, key: string) => (values[key] ?? '').trim(),
  );
  out = out
    .replace(/\(\s*[\w ]+:\s*\)/g, '')
    .replace(/[ \t]{2,}/g, ' ')      // collapse doubled spaces
    .replace(/\s+([.,;])/g, '$1')    // drop space before punctuation
    .replace(/\(\s*\)/g, '')         // drop empty parens left by optional fields
    .replace(/[ \t]+\n/g, '\n')      // trailing spaces per line
    .trim();
  return out;
}
