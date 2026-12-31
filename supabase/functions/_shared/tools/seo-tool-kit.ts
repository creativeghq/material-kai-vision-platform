/** What the SEO tools share: the builders, one paid lookup, and the row shapers. */

import type { ResolvedWebsite } from '../seo-website.ts';
import type { DataForSeoAttribution, DataForSeoCall } from './dataforseo-dispatch.ts';

// `tool` is typed non-generically ON PURPOSE. Inferring it pulls @langchain/core's generic graph
// into every module that defines a tool, and that instantiation is what drops agent-chat out of
// the edge typecheck gate. `npm run tools:manifest` checks the config shape from the AST instead.
export const { tool } = await import('npm:@langchain/core@1.2.9/tools') as {
  tool: <S extends { _output: unknown }>(
    fn: (input: S['_output']) => unknown,
    cfg: { name: string; description: string; schema: S; [k: string]: unknown },
  ) => any;
};
export const { z } = await import('npm:zod@3.25.76');

export type OnChunk = ((chunk: any) => void) | undefined;

/** The connected website a tool defaults to. `defaultWebsite` is resolved once per turn by agent-chat. */
export interface SeoWebsiteCtx {
  supabase?: any;
  workspaceId?: string | null;
  defaultWebsite?: ResolvedWebsite | null;
}

export interface SeoSession { userId: string; onChunk: OnChunk; ctx: SeoWebsiteCtx | undefined }

export const MODEL_ROWS = 15;

export const fail = (error: string) => JSON.stringify({ success: false, error });

export const progress = (onChunk: OnChunk, status: string) =>
  onChunk?.({ type: 'tool_progress', status, timestamp: Date.now() });

/** The market a lookup runs in. The provider reads an unset country as the US, so say so. */
export const marketOf = (country?: string) => (country || 'US').toUpperCase();
export const languageOf = (language?: string) => (language || 'en').toLowerCase();

/** Say "the index has no record of this" in words the model cannot round to zero. */
function emptyResult(subject: Record<string, unknown>, what: string, hint?: string): string {
  return JSON.stringify({
    success: true,
    ...subject,
    data_status: 'no_data',
    answer: `The provider returned no ${what} for this target. That means it is not in the index — NOT that the value is zero. Do not report it as 0.`,
    ...(hint ? { hint } : {}),
  });
}

export interface SeoLookup {
  status: string;
  call: (attribution: DataForSeoAttribution) => Promise<DataForSeoCall>;
  /** What was asked about; repeated in the answer. */
  subject: Record<string, unknown>;
  /** What an empty reply is missing. Leave out where an empty list is a real finding. */
  none?: { what: string; hint?: string };
  card: (items: any[], data: NonNullable<DataForSeoCall['data']>) => Record<string, unknown>;
  answer: (items: any[], data: NonNullable<DataForSeoCall['data']>) => Record<string, unknown>;
}

/** One paid lookup: progress, call, card for the person, short answer for the model. */
export async function seoLookup({ userId, onChunk, ctx }: SeoSession, lookup: SeoLookup): Promise<string> {
  progress(onChunk, lookup.status);
  const r = await lookup.call({ user_id: userId, workspace_id: ctx?.workspaceId ?? undefined });
  if (!r.ok) return fail(r.error ?? 'the SEO source did not answer');
  const data = r.data ?? {};
  const items = data.items ?? [];
  onChunk?.({ ...lookup.card(items, data), timestamp: Date.now() });
  if (items.length === 0 && lookup.none) return emptyResult(lookup.subject, lookup.none.what, lookup.none.hint);
  return JSON.stringify({ success: true, ...lookup.subject, ...lookup.answer(items, data) });
}

/** Label a third-party traffic figure, and point at the real one when the domain is our own. */
export function estimateSource(domain: string, ctx?: SeoWebsiteCtx) {
  const bare = (d: string) => d.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');
  const own = !!ctx?.defaultWebsite && bare(ctx.defaultWebsite.domain) === bare(domain);
  return {
    source: 'outside estimate, not measured traffic',
    ...(own ? { own_site: 'This is the workspace\'s own site. Its real visits, clicks and pages come from business_performance or seo_site_report; use those and do not present these as its traffic.' } : {}),
  };
}
