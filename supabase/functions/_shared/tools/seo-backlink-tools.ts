/** Who links to a domain: totals, anchor texts, linking domains, history and link rivals. */

import { callDataForSEO } from './dataforseo-dispatch.ts';
import { wrapUntrusted } from '../untrusted.ts';
import { monthOf } from './seo-readings.ts';
import { type OnChunk, seoLookup, type SeoWebsiteCtx, tool, z } from './seo-tool-kit.ts';

const NOT_INDEXED = 'The backlink index has no record of this domain — usual for a site with few or no inbound links. Say that, rather than reporting zero backlinks.';

export const createSEOBacklinksSummaryTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    ({ target }) => seoLookup({ userId, onChunk, ctx }, {
      status: `Loading backlinks summary for ${target}...`,
      call: async (by) => {
        const r = await callDataForSEO('backlinks_summary', { target }, by);
        // An unknown domain can answer with a row that carries no figures.
        if (r.ok && r.data) r.data.items = (r.data.items ?? []).filter((i) => i?.backlinks != null);
        return r;
      },
      subject: { target },
      none: { what: 'backlink summary', hint: NOT_INDEXED },
      card: ([row]) => ({
        type: 'seo_backlinks_summary_card', target,
        summary: row ? { ...row, spam_score: row.backlinks_spam_score ?? null } : {},
      }),
      answer: ([row]) => ({
        data_status: 'ok',
        backlinks: row.backlinks, referring_domains: row.referring_domains ?? null,
        rank: row.rank ?? null, spam_score: row.backlinks_spam_score ?? null,
      }),
    }),
    {
      name: 'seo_backlinks_summary',
      description: 'Backlinks overview: total backlinks, referring domains, referring TLDs, anchors, spam score, trust flow. Run before deep backlinks queries.',
      schema: z.object({
        target: z.string().min(3).describe('Domain or URL.'),
      }),
    },
  );
};

export const createSEOBacklinksAnchorsTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    ({ target, limit }) => seoLookup({ userId, onChunk, ctx }, {
      status: `Loading top anchor texts for ${target}...`,
      call: (by) => callDataForSEO('backlinks_anchors', { target, limit: limit ?? 30 }, by),
      subject: { target },
      none: { what: 'anchor texts', hint: NOT_INDEXED },
      card: (items) => ({ type: 'seo_backlinks_anchors_card', target, items }),
      answer: (items) => ({
        count: items.length,
        top10: wrapUntrusted('backlink anchor texts', JSON.stringify(items.slice(0, 10).map((a) => ({ anchor: a.anchor, count: a.backlinks })))),
      }),
    }),
    {
      name: 'seo_backlinks_anchors',
      description: 'Top anchor texts pointing to a domain. Reveals brand-mention vs over-optimised anchor patterns.',
      schema: z.object({
        target: z.string().min(3),
        limit: z.number().int().min(5).max(1000).optional(),
      }),
    },
  );
};

export const createSEOReferringDomainsTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    ({ target, limit }) => seoLookup({ userId, onChunk, ctx }, {
      status: `Listing referring domains for ${target}...`,
      call: (by) => callDataForSEO('backlinks_referring_domains', { target, limit: limit ?? 50 }, by),
      subject: { target },
      none: { what: 'linking domains', hint: NOT_INDEXED },
      card: (items) => ({ type: 'seo_referring_domains_card', target, items }),
      answer: (items) => ({
        count: items.length,
        top10: items.slice(0, 10).map((d) => ({ domain: d.domain, rank: d.rank, backlinks: d.backlinks })),
      }),
    }),
    {
      name: 'seo_referring_domains',
      description: 'List domains linking to a target. Use for backlink profile analysis or competitor link-building research.',
      schema: z.object({
        target: z.string().min(3),
        limit: z.number().int().min(10).max(1000).optional(),
      }),
    },
  );
};

export const createSEOBacklinksTimeseriesTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  const point = (i: any) => ({
    date: monthOf(i), referring_domains: i.referring_domains ?? null, backlinks: i.backlinks ?? null, rank: i.rank ?? null,
  });
  return tool(
    ({ target }) => seoLookup({ userId, onChunk, ctx }, {
      status: `Loading backlink history for ${target}...`,
      call: (by) => callDataForSEO('backlinks_timeseries_summary', { target }, by),
      subject: { target },
      none: { what: 'backlink history', hint: NOT_INDEXED },
      card: (items) => ({ type: 'seo_backlinks_timeseries_card', target, items }),
      answer: (items) => ({
        points: items.length,
        first: point(items[0]), last: point(items[items.length - 1]),
        recent: items.slice(-12).map(point),
      }),
    }),
    {
      name: 'seo_backlinks_timeseries',
      description: 'Backlink profile OVER TIME — monthly referring domains, backlinks, and rank trend. Reveals link growth/decay velocity (GSC barely reports links).',
      schema: z.object({ target: z.string().min(3).describe('Domain or URL.') }),
    },
  );
};

export const createSEOBacklinksCompetitorsTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => {
  return tool(
    ({ target, limit }) => seoLookup({ userId, onChunk, ctx }, {
      status: `Finding backlink competitors for ${target}...`,
      call: (by) => callDataForSEO('backlinks_competitors', { target, limit: limit ?? 20 }, by),
      subject: { target },
      none: { what: 'link competitors', hint: NOT_INDEXED },
      card: (items) => ({ type: 'seo_backlinks_competitors_card', target, items }),
      answer: (items) => ({
        count: items.length,
        top: items.slice(0, 10).map((i) => ({ domain: i.target ?? null, shared_domains: i.intersections ?? null, rank: i.rank ?? null })),
      }),
    }),
    {
      name: 'seo_backlinks_competitors',
      description: 'Domains that share the most referring domains with the target — your real link-building competitors + intersection counts.',
      schema: z.object({ target: z.string().min(3), limit: z.number().int().min(5).max(100).optional() }),
    },
  );
};
