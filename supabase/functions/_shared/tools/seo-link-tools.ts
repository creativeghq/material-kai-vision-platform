import { moduleGate } from './module-gate.ts';
import { ownWebsite } from './seo-own-site-tools.ts';
import { fail, type OnChunk, progress, type SeoWebsiteCtx, tool, z } from './seo-tool-kit.ts';
import { callSEOFunction } from './seo-tools.ts';

async function entitledWebsite(ctx: SeoWebsiteCtx | undefined, id?: string) {
  const denied = await moduleGate(ctx?.workspaceId ?? null, 'seo-toolkit');
  if (denied) return { denied } as const;
  const own = await ownWebsite(ctx, id);
  return own.site ? { site: own.site, supabase: own.supabase } as const : { denied: fail(own.error) } as const;
}

const reasonOf = (error: unknown, fallback: string): string => {
  const s = String(error ?? '');
  try {
    const j = JSON.parse(s.slice(s.indexOf('{')));
    if (typeof j?.error === 'string') return j.error;
  } catch { /* plain text */ }
  return s || fallback;
};

export const createSEOLinkProspectsTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => tool(
  async ({ action, website_id, domain }) => {
    const own = await entitledWebsite(ctx, website_id);
    if ('denied' in own) return own.denied;
    const { site, supabase } = own;
    if (action === 'find') {
      progress(onChunk, `Looking for sites that could link to ${site.domain}…`);
      const r = await callSEOFunction('seo-link-prospects', { website_id: site.id, user_id: userId }, 145_000);
      if (!r?.success) return fail(reasonOf(r?.error, 'The prospects could not be found.'));
    }
    const { data, error } = await supabase.rpc('get_link_prospects', { p_website_id: site.id });
    if (error) return fail(error.message);
    const all = (data ?? []) as any[];
    if (action === 'draft') {
      const wanted = String(domain ?? '').toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');
      const p = all.find((x) => x.domain === wanted);
      if (!p) return fail(wanted ? `${wanted} is not among the saved prospects. Use action "list" to see them.` : 'Say which site to write to (domain).');
      const r = await callSEOFunction('seo-link-prospect-draft', { website_id: site.id, prospect_id: p.id, user_id: userId }, 120_000);
      if (!r?.success) return fail(reasonOf(r?.error, 'The message could not be written.'));
      return JSON.stringify({
        success: true, domain: p.domain, subject: r.data.draft_subject, message: r.data.draft_body, email: r.data.contact_email, address_found_on: r.data.contact_found_at,
        note: 'A draft saved under Website → Authority → Link Prospects. Nothing was sent: show it to the user, who sends it. With no email, say that none is printed on the site; never guess one.',
      });
    }
    const open = all.filter((p) => !p.linked && p.status === 'new');
    const items = open.slice(0, 15).map((p) => ({ domain: p.domain, kind: p.kind, reason: p.reason, ask: p.ask, competitors: p.competitors, ai_answers: p.ai_answers }));
    onChunk?.({ type: 'seo_link_prospects_card', website: site.domain, website_id: site.id, total: open.length, items, timestamp: Date.now() });
    return JSON.stringify({
      success: true, website: site.domain, to_contact: open.length, contacted: all.filter((p) => p.status === 'contacted' && !p.linked).length, linked: all.filter((p) => p.linked).length, items,
      note: open.length ? 'Saved under Website → Authority → Link Prospects.' : 'No prospects are waiting. Action "find" looks for them; it costs credits.',
    });
  },
  {
    name: 'seo_link_prospects',
    description: 'Sites that could link to the workspace website and do not yet: who links to its tracked competitors, who AI answers cite, and who lists such businesses, each with the reason and what to ask. action "list" reads the saved ones (free), "find" looks for new ones (paid), "draft" writes the message to one domain and finds an address printed on its site (paid). Nothing is ever sent.',
    schema: z.object({
      action: z.enum(['list', 'find', 'draft']).describe('list = read the saved prospects; find = look for new ones; draft = write the message for one domain.'),
      domain: z.string().optional().describe('Only for draft: the prospect\'s domain.'),
      website_id: z.string().optional().describe('Website id; defaults to the workspace default website.'),
    }),
  },
);

export const createSEOInternalLinksTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => tool(
  async ({ website_id }) => {
    const own = await entitledWebsite(ctx, website_id);
    if ('denied' in own) return own.denied;
    progress(onChunk, `Counting the links between the pages of ${own.site.domain}…`);
    const r = await callSEOFunction('seo-internal-links', { website_id: own.site.id, user_id: userId }, 120_000);
    if (!r?.success) return fail(reasonOf(r?.error, 'The links could not be checked.'));
    const d = r.data;
    if (d.needs_read) {
      return fail(`The links of ${d.pages_total - d.pages_read} of ${d.pages_total} pages have not been read, so which pages lack a link is unknown, not zero. The user presses Check Links under Website → Site Health → Internal Links, which reads them for free and takes a few minutes on a large site.`);
    }
    const pages = (d.pages as { issue: string }[]).slice(0, 20);
    onChunk?.({ type: 'seo_internal_links_card', website: own.site.domain, website_id: own.site.id, ...d, pages, timestamp: Date.now() });
    return JSON.stringify({
      success: true, website: own.site.domain, pages_total: d.pages_total, pages_read: d.pages_read, no_link_found: d.no_link, more_than_three_clicks_away: d.deep, cut_off_from_homepage: d.unreached, pages,
      note: 'Saved under Website → Site Health → Internal Links. Nearly every page was read before judging. Most seen in Google first.',
    });
  },
  {
    name: 'seo_internal_links',
    description: 'Check the links between the pages of the workspace website: pages no other page links to (orphan pages), pages more than three clicks from the homepage, and pages cut off from it, the ones most seen in Google first. Free.',
    schema: z.object({ website_id: z.string().optional().describe('Website id; defaults to the workspace default website.') }),
  },
);

export const createSEOMapGridTool = (userId: string, onChunk?: OnChunk, ctx?: SeoWebsiteCtx) => tool(
  async ({ keyword, business, size, spacing_m, website_id }) => {
    const own = await entitledWebsite(ctx, website_id);
    if ('denied' in own) return own.denied;
    const { site, supabase } = own;
    const { data, error } = await supabase.from('seo_map_places').select('id, title').eq('website_id', site.id).order('created_at');
    if (error) return fail(error.message);
    const places = (data ?? []) as { id: string; title: string }[];
    const place = business ? places.find((p) => p.title.toLowerCase().includes(business.toLowerCase())) : places[0];
    if (!place) {
      return fail(places.length
        ? `No saved business matches "${business}". Saved: ${places.map((p) => p.title).join(', ')}.`
        : 'No business is saved for this website yet. The user picks it once under Website → Keywords → Google Maps.');
    }
    progress(onChunk, `Checking Google Maps around ${place.title}…`);
    const r = await callSEOFunction('seo-map-grid', { website_id: site.id, place_id: place.id, keyword, size: Number(size ?? 5), spacing_m: spacing_m ?? 1000, user_id: userId }, 145_000);
    if (!r?.success) return fail(reasonOf(r?.error, 'The map could not be checked.'));
    const d = r.data;
    onChunk?.({ type: 'seo_map_grid_card', website: site.domain, website_id: site.id, business: d.business, keyword: d.keyword, size: d.size, spacing_m: d.spacing_m, points: d.points, answered: d.answered, found: d.found, top3: d.top3, timestamp: Date.now() });
    return JSON.stringify({
      success: true, business: d.business, keyword: d.keyword, points: d.points.length, answered: d.answered, in_first_three: d.top3, in_first_20: d.found,
      positions_north_to_south: Array.from({ length: d.size }, (_, row) => d.points.filter((p: any) => p.row === row).map((p: any) => (p.status === 'ok' ? p.rank : 'unknown'))),
      note: 'Saved under Website → Keywords → Google Maps. null = not in the first 20 there; "unknown" = Google did not answer, never "not found".',
    });
  },
  {
    name: 'seo_map_grid',
    description: 'Position of the workspace\'s own business on Google Maps for one search phrase, asked from a grid of points around it, since the position depends on where the person stands. Paid: one lookup per point. For one search of a whole country use seo_google_maps.',
    schema: z.object({
      keyword: z.string().describe('What people search for, for example "bathroom showroom".'),
      business: z.string().optional().describe('Part of the saved business name, when the website has several shops.'),
      size: z.enum(['3', '5', '7']).optional().describe('Points per side: 3 = 9 lookups, 5 = 25, 7 = 49. Default 5.'),
      spacing_m: z.number().optional().describe('Metres between points, 200 to 10000. Default 1000.'),
      website_id: z.string().optional().describe('Website id; defaults to the workspace default website.'),
    }),
  },
);
