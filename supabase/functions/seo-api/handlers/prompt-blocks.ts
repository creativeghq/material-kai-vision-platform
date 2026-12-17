/** A prompt section from the `prompts` table, filled in: `{{name}}` is a value, `{{name|text}}` falls back to `text` when the value is empty. */

import type { DbClient } from '../../_shared/supabase-client.ts';
import { loadPrompt } from '../../_shared/prompt-utils.ts';

export type BlockVars = Record<string, string | number | null | undefined>;

export function fillBlock(template: string, vars: BlockVars): string {
  return template.replace(/\{\{(\w+)(?:\|([^}]*))?\}\}/g, (_m, key: string, fallback: string | undefined) => {
    const v = vars[key];
    const s = v === undefined || v === null ? '' : String(v);
    return s === '' && fallback !== undefined ? fallback : s;
  });
}

export async function promptBlock(supabase: DbClient, category: string, vars: BlockVars = {}): Promise<string> {
  return fillBlock(await loadPrompt(supabase, 'tool', category), vars);
}
