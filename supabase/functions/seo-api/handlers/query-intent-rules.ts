/** Pure rules for the buyer sort. Import-free of Deno so the unit tests load it directly. */

import { QUERY_INTENTS, type QueryIntent } from '../../_shared/seo/queryIntent.generated.ts';

export interface JudgedQuery { norm: string; intent: QueryIntent; confidence: number }

export function inBatches<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Only a line the model was given, with a known verdict, counts; a query it skipped stays unsorted. */
export function readVerdicts(raw: unknown, batch: { norm: string }[]): JudgedQuery[] {
  const out = new Map<string, JudgedQuery>();
  for (const r of Array.isArray(raw) ? raw : []) {
    const q = Number.isInteger(r?.n) ? batch[r.n - 1] : undefined;
    if (!q || out.has(q.norm) || !(QUERY_INTENTS as readonly string[]).includes(r.intent)) continue;
    const c = Number(r.confidence);
    out.set(q.norm, { norm: q.norm, intent: r.intent, confidence: Number.isFinite(c) ? Math.min(100, Math.max(0, Math.round(c))) : 0 });
  }
  return [...out.values()];
}
