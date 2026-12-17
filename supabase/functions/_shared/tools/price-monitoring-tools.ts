/** Price Monitoring Tools — agent-chat surface for competitive price tracking. */

// `tool` is typed non-generically ON PURPOSE. Inferring it pulls @langchain/core's generic
// graph into every module that defines a tool, and that instantiation — not file size — is what
// makes agent-chat exceed 12 GB and drop out of the edge typecheck gate entirely (inbox-api is a
// comparable 2.8k lines and checks fine). Erasing it here costs the `tool()` config shape, which
// `npm run tools:manifest` + tests/unit/toolkitCoverage.test.ts already enforce from the AST, and
// buys a compiler over the tool bodies, which nothing had before.
const { tool } = await import('npm:@langchain/core@1.2.9/tools') as {
  tool: <S extends { _output: unknown }>(
    fn: (input: S['_output']) => unknown,
    cfg: { name: string; description: string; schema: S; [k: string]: unknown },
  // Return stays `any`: consumers pass these to bindTools()/registerTools(), and narrowing it
  // to `unknown` would break them. The INPUT is what we want typed, and S gives us that.
  ) => any;
};
const { z } = await import('npm:zod@3.25.76');
const { createClient } = await import('npm:@supabase/supabase-js@2');

const MIVAA_GATEWAY_URL = Deno.env.get('MIVAA_GATEWAY_URL') || 'https://v1api.materialshub.gr';

const MODULE_SLUG = 'price-monitoring';

// ───────────────────────────────────────────────────────────────────────────
// Helpers (same shape as mention-tools.ts)
// ───────────────────────────────────────────────────────────────────────────

import { serviceClient as svcClient } from '../supabase-client.ts';
import { mivaaAuthHeaders, type MivaaActor } from '../mivaa-caller.ts';
import { moduleGate } from './module-gate.ts';
import { describeUpstreamError } from '../tool-result-shape.ts';
import { wrapUntrusted } from '../untrusted.ts';

async function getProductRow(productId: string, workspaceId: string | null | undefined) {
  if (!workspaceId) return null;
  const sb = svcClient();
  const { data } = await sb
    .from('products')
    .select('id, name')
    .eq('id', productId)
    .eq('workspace_id', workspaceId)
    .maybeSingle();
  return data;
}

async function callMivaa(
  path: string,
  init: RequestInit & { jwt?: string; actor?: MivaaActor } = {},
): Promise<{ ok: boolean; status: number; data?: any; error?: string }> {
  const headers = new Headers(init.headers);
  headers.set('Content-Type', 'application/json');
  for (const [k, v] of Object.entries(mivaaAuthHeaders(init.jwt, init.actor))) headers.set(k, v);
  try {
    const resp = await fetch(`${MIVAA_GATEWAY_URL}${path}`, { ...init, headers });
    const text = await resp.text();
    let parsed: any = null;
    try { parsed = JSON.parse(text); } catch { parsed = text; }
    return { ok: resp.ok, status: resp.status, data: parsed, error: resp.ok ? undefined : describeUpstreamError(resp.status, parsed) };
  } catch (e) {
    return { ok: false, status: 0, error: e instanceof Error ? e.message : 'network error' };
  }
}

// ───────────────────────────────────────────────────────────────────────────
// 1) track_product_prices
// ───────────────────────────────────────────────────────────────────────────

export const createTrackProductPricesTool = (
  userId: string,
  workspaceId: string,
  jwt: string | undefined,
  onChunk?: (chunk: any) => void,
) => {
  return tool(
    async ({ product_id, action, confirm }) => {
      const denied = await moduleGate(workspaceId, MODULE_SLUG);
      if (denied) return denied;
      const product = await getProductRow(product_id, workspaceId);
      if (!product) return JSON.stringify({ success: false, error: `product ${product_id} not found` });

      if (action === 'stop' && confirm !== true) {
        onChunk?.({
          type: 'action_confirmation',
          tool: 'track_product_prices',
          input: { product_id, action },
          title: 'Stop price monitoring?',
          summary: `Stop tracking competitor prices for "${product.name}". No further refreshes run and the retailer list stops updating.`,
          danger: false,
          toolkit_id: 'price-monitoring',
          timestamp: Date.now(),
        });
        return JSON.stringify({ success: true, awaiting_confirmation: true, message: 'Awaiting the user\'s approval. Do not retry.' });
      }

      onChunk?.({ type: 'tool_progress', status: `${action} price monitoring for "${product.name}"...`, timestamp: Date.now() });

      if (action === 'stop') {
        const r = await callMivaa(`/api/v1/price-monitoring/products/${product_id}/track`, { method: 'DELETE', jwt, actor: { userId, workspaceId } });
        return JSON.stringify({ success: r.ok, ...(r.ok ? r.data : { error: r.error || `backend ${r.status}` }) });
      }

      // start — get-or-create the internal tracked_query + run the first discovery refresh
      const r = await callMivaa(
        `/api/v1/price-monitoring/products/${product_id}/track`,
        { method: 'POST', body: JSON.stringify({}), jwt, actor: { userId, workspaceId } },
      );
      if (!r.ok) return JSON.stringify({ success: false, error: r.error || `backend ${r.status}` });

      onChunk?.({
        type: 'price_tracking_started',
        product_id,
        product_name: product.name,
        tracked: r.data?.data ?? r.data,
        timestamp: Date.now(),
      });
      return JSON.stringify({ success: true, data: wrapUntrusted('price monitoring results', JSON.stringify(r.data?.data ?? r.data ?? null)) });
    },
    {
      name: 'track_product_prices',
      description: 'Start or stop competitor price monitoring on a catalog product. Starting also runs the first discovery refresh (Perplexity + DataForSEO + Firecrawl verification) and costs 5 credits; stopping is free and asks the user first.',
      schema: z.object({
        product_id: z.string().describe('Product UUID to track.'),
        action: z.enum(['start', 'stop']).default('start'),
        confirm: z.boolean().optional().describe('Set only by the user\'s Approve on the confirmation card.'),
      }),
    },
  );
};

// ───────────────────────────────────────────────────────────────────────────
// 2) get_price_summary
// ───────────────────────────────────────────────────────────────────────────

export const createGetPriceSummaryTool = (
  userId: string,
  // Added for the module gate (#395): this tool read a monitored product's price history with no
  // idea which workspace was asking, so it could not check entitlement even in principle.
  workspaceId: string | null,
  jwt: string | undefined,
  onChunk?: (chunk: any) => void,
) => {
  return tool(
    async ({ product_id, include_sources = true }) => {
      const denied = await moduleGate(workspaceId, MODULE_SLUG);
      if (denied) return denied;
      if (!(await getProductRow(product_id, workspaceId))) {
        return JSON.stringify({ success: false, error: `product ${product_id} not found` });
      }
      onChunk?.({ type: 'tool_progress', status: 'Loading price summary...', timestamp: Date.now() });

      const summaryRes = await callMivaa(`/api/v1/price-monitoring/products/${product_id}`, { method: 'GET', jwt, actor: { userId, workspaceId } });
      if (!summaryRes.ok) return JSON.stringify({ success: false, error: summaryRes.error || `backend ${summaryRes.status}` });
      const summary = summaryRes.data?.data ?? summaryRes.data;
      if (!summary) return JSON.stringify({ success: true, data: null, message: 'product not enrolled in price monitoring' });

      let sources: any[] = [];
      if (include_sources) {
        const srcRes = await callMivaa(`/api/v1/price-monitoring/products/${product_id}/sources`, { method: 'GET', jwt, actor: { userId, workspaceId } });
        if (srcRes.ok) sources = srcRes.data?.data?.results ?? srcRes.data?.results ?? [];
      }

      onChunk?.({
        type: 'price_summary',
        product_id,
        summary,
        sources,
        timestamp: Date.now(),
      });
      return JSON.stringify({
        success: true,
        summary: wrapUntrusted('competitor price summary', JSON.stringify(summary)),
        retailer_count: sources.length,
        retailers: wrapUntrusted('retailer listings', JSON.stringify(sources.slice(0, 10))),
      });
    },
    {
      name: 'get_price_summary',
      description: 'Fetch the current competitor-price summary for a product: cheapest verified price, currency, availability, and the discovered retailer list. 0 credits.',
      schema: z.object({
        product_id: z.string(),
        include_sources: z.boolean().default(true).describe('Include the discovered retailer rows (adds one backend read).'),
      }),
    },
  );
};
