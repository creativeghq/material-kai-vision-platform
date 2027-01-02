/** Who could link to this website and why: found, judged and saved. A person writes to them; nothing is sent from here. */

import { callClaudeMessages } from '../../_shared/ai-client.ts';
import { jsonResponse } from '../../_shared/http.ts';
import { getToolPrompt } from '../../_shared/prompt-utils.ts';
import { resolveSeoMarket } from '../../_shared/seo-market.ts';
import { domainFromUrl } from '../../_shared/seo-website.ts';
import type { DbClient } from '../../_shared/supabase-client.ts';
import { callDataForSEO } from '../../_shared/tools/dataforseo-dispatch.ts';
import { ceilingCreditsFor } from '../../_shared/tools/dataforseo-spend-gate.ts';
import { wrapUntrusted } from '../../_shared/untrusted.ts';
import { readPage } from './citability.ts';
import { type Candidate, contactPages, emailsOn, hostOf, mergeCandidates, type Sighting } from './link-prospect-rules.ts';
import { type HostEvidence, labelHosts, labelHostsCeiling } from './sources.ts';
import { refundStage, reserveStage, settleStage, type StageWallet, tokenCeiling, tokenCredits } from './stage-billing.ts';
import { websiteCaller } from './website-caller.ts';

const JUDGE_MODEL = 'claude-haiku-5-5';
const WRITER_MODEL = 'claude-sonnet-5-5';
const MAX_COMPETITORS = 10;
const LINKS_PER_COMPETITOR = 100;
const SEARCHES = 4;
const SEARCH_DEPTH = 10;
const AI_CITED = 40;
const MAX_CANDIDATES = 60;
const JUDGE_BATCH = 30;
const JUDGE_TOKENS = { input: 12_000, output: 4_000 };
const QUERY_TOKENS = { input: 2_000, output: 500 };
const DRAFT_TOKENS = { input: 9_000, output: 1_500 };

const object = (properties: Record<string, unknown>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const QUERY_SCHEMA = object({ queries: { type: 'array', items: { type: 'string' } } });
const JUDGE_SCHEMA = object({
  sites: { type: 'array', items: object({ domain: { type: 'string' }, worth_asking: { type: 'boolean' }, reason: { type: 'string' }, ask: { type: 'string' } }) },
});
const DRAFT_SCHEMA = object({ subject: { type: 'string' }, body: { type: 'string' }, our_url: { type: 'string' } });

interface SourceRun { status: 'ok' | 'failed' | 'skipped'; found: number; note: string | null }

async function askClaude<T>(
  db: DbClient, wallet: StageWallet, call: { model: string; prompt: string; content: string; schema: unknown; maxTokens: number },
): Promise<{ out: T; credits: number | null }> {
  const res = await callClaudeMessages({
    model: call.model, max_tokens: call.maxTokens, system: await getToolPrompt(db, call.prompt),
    messages: [{ role: 'user', content: call.content }],
    output_config: { effort: 'low', format: { type: 'json_schema', schema: call.schema } },
  }, { task: call.prompt, userId: wallet.userId, workspaceId: wallet.workspaceId, timeoutMs: 60_000 });
  if (res.stop_reason === 'refusal' || res.stop_reason === 'max_tokens') throw new Error(`the model stopped early (${res.stop_reason})`);
  const text = res.content?.find((b) => b.type === 'text')?.text ?? '';
  return { out: JSON.parse(text) as T, credits: await tokenCredits(db, call.model, res.usage ?? {}) };
}

export async function aiCitedEvidence(db: DbClient, websiteId: string, limit: number): Promise<(HostEvidence & { answers: number })[]> {
  const { data, error } = await db.rpc('get_ai_cited_hosts', { p_website_id: websiteId, p_limit: limit });
  if (error) throw new Error(`Could not read the AI citations: ${error.message}`);
  return ((data ?? []) as { host: string; url: string; question: string; answers: number }[])
    .map((r) => ({ host: r.host, url: r.url, title: r.url, snippet: `Cited when asked: ${r.question}`, answers: r.answers }));
}

async function siteFacts(db: DbClient, website: { id: string; url: string; display_name: string | null; workspace_id: string }) {
  const domain = domainFromUrl(website.url);
  const name = website.display_name?.trim() || domain;
  const [home, keywords, pages] = await Promise.all([
    db.from('user_website_pages').select('title, description').eq('website_id', website.id).in('url', [website.url, `${website.url.replace(/\/+$/, '')}/`]).limit(1).maybeSingle(),
    db.rpc('presence_plan_keywords', { p_website_id: website.id, p_brand_terms: [domain, name], p_limit: 10 }),
    db.rpc('get_linkable_pages', { p_website_id: website.id, p_limit: 25 }),
  ]);
  for (const r of [home, keywords, pages]) if (r.error) throw new Error(`Could not read the website's own facts: ${r.error.message}`);
  return {
    domain, name,
    about: [home.data?.title, home.data?.description].filter(Boolean).join('. '),
    keywords: ((keywords.data ?? []) as { keyword: string }[]).map((k) => k.keyword),
    pages: (pages.data ?? []) as { url: string; title: string | null }[],
  };
}

const usLine = (s: Awaited<ReturnType<typeof siteFacts>>) =>
  `Our website: ${s.name} (${s.domain}).\nWhat it is:\n${wrapUntrusted('our homepage', s.about || 'not read yet', 600)}\nWhat people find it for:\n${wrapUntrusted('search queries', s.keywords.join('\n') || 'unknown', 1200)}`;

export async function handleLinkProspects(req: Request, body: any): Promise<Response> {
  const caller = await websiteCaller(req, body);
  if (caller instanceof Response) return caller;
  const { db, userId, website } = caller;
  const wallet: StageWallet = { userId, workspaceId: website.workspace_id, opType: 'seo_link_prospects' };
  const attribution = { user_id: userId, workspace_id: website.workspace_id };

  const { data: rivals, error: rivalErr } = await db.from('seo_competitors').select('competitor_domain')
    .eq('website_id', website.id).eq('is_active', true).order('created_at').limit(MAX_COMPETITORS);
  if (rivalErr) throw new Error(`Could not read the competitors: ${rivalErr.message}`);
  const competitors = ((rivals ?? []) as { competitor_domain: string }[]).map((r) => r.competitor_domain.toLowerCase().replace(/^www\./, ''));

  const judgeCeiling = await tokenCeiling(db, JUDGE_MODEL, JUDGE_TOKENS.input, JUDGE_TOKENS.output, 3) * Math.ceil(MAX_CANDIDATES / JUDGE_BATCH)
    + await tokenCeiling(db, JUDGE_MODEL, QUERY_TOKENS.input, QUERY_TOKENS.output, 1);
  if (body.estimate === true) {
    const data = await ceilingCreditsFor(db, [
      ...competitors.map(() => ({ kind: 'backlinks_backlinks' })),
      ...Array.from({ length: SEARCHES }, () => ({ kind: 'serp_google_organic', params: { depth: SEARCH_DEPTH } })),
    ]);
    return jsonResponse({
      success: true,
      data: { competitors, max_credits: data === null ? null : Math.ceil(data + judgeCeiling + await labelHostsCeiling(db, MAX_CANDIDATES)) },
    });
  }

  const market = await resolveSeoMarket(db, { websiteId: website.id, workspaceId: website.workspace_id });
  if (!market.ok) return jsonResponse({ success: false, status: 'no_market', error: market.reason }, 409);
  const us = await siteFacts(db, website);
  const hold = await reserveStage(db, wallet, judgeCeiling, `Link prospects: ${us.domain}`, { website_id: website.id });
  if (!hold.ok) return jsonResponse({ success: false, error: hold.error }, 402);

  const sightings: Sighting[] = [];
  const runs: Record<'competitor_links' | 'search' | 'ai_cited', SourceRun> = {
    competitor_links: { status: 'skipped', found: 0, note: competitors.length ? null : 'No competitors are tracked for this website.' },
    search: { status: 'skipped', found: 0, note: null },
    ai_cited: { status: 'skipped', found: 0, note: null },
  };
  let credits: number | null = 0;
  const spend = (c: number | null) => { credits = credits === null || c === null ? null : credits + c; };
  const record = (source: keyof typeof runs, calls: number, rows: Sighting[], errors: string[]) => {
    sightings.push(...rows);
    runs[source] = {
      status: errors.length === calls ? 'failed' : 'ok', found: rows.length,
      note: errors.length ? `${errors.length} of ${calls} lookups failed: ${errors[0].slice(0, 200)}` : null,
    };
  };

  const fromCompetitors = async () => {
    if (!competitors.length) return;
    const errors: string[] = [];
    const rows = (await Promise.all(competitors.map(async (competitor): Promise<Sighting[]> => {
      const r = await callDataForSEO('backlinks_backlinks', { target: competitor, mode: 'one_per_domain', limit: LINKS_PER_COMPETITOR }, attribution);
      if (!r.ok) { errors.push(`${competitor}: ${r.error}`); return []; }
      return (r.data?.items ?? []).filter((i) => i?.url_from && i.is_lost !== true).map((i) => ({
        source: 'competitor_links', competitor, page_url: String(i.url_from), page_title: i.page_from_title ?? null,
        domain_rank: i.domain_from_rank ?? null, spam_score: i.backlink_spam_score ?? null,
      }));
    }))).flat();
    record('competitor_links', competitors.length, rows, errors);
  };

  const fromSearch = async () => {
    try {
      const { out, credits: c } = await askClaude<{ queries: string[] }>(db, wallet, {
        model: JUDGE_MODEL, prompt: 'seo_link_search_queries', schema: QUERY_SCHEMA, maxTokens: QUERY_TOKENS.output,
        content: `${usLine(us)}\n\nCountry: ${market.market.country_code}. Language: ${market.market.language_code}. Write ${SEARCHES} queries.`,
      });
      spend(c);
      const queries = [...new Set(out.queries.map((q) => q.trim().slice(0, 120)).filter(Boolean))].slice(0, SEARCHES);
      const errors: string[] = [];
      const rows = (await Promise.all(queries.map(async (keyword): Promise<Sighting[]> => {
        const r = await callDataForSEO('serp_google_organic', {
          keyword, country_code: market.market.country_code, language_code: market.market.language_code, depth: SEARCH_DEPTH,
        }, attribution);
        if (!r.ok) { errors.push(`${keyword}: ${r.error}`); return []; }
        // Google hides many result addresses behind its own redirect; then only the domain is known.
        return (r.data?.items ?? []).filter((i) => i?.type === 'organic' && (i.url || i.domain)).map((i) => ({
          source: 'search', page_url: String(i.url || `https://${i.domain}/`), page_title: i.title ?? null,
        }));
      }))).flat();
      record('search', queries.length, rows, errors);
      if (queries.length && !rows.length && !errors.length) runs.search.note = `Google showed no usable result for: ${queries.join(' · ')}`;
      if (!queries.length) runs.search = { status: 'failed', found: 0, note: 'No search query was written.' };
    } catch (e) {
      spend(null);
      runs.search = { status: 'failed', found: 0, note: String((e as Error)?.message ?? e).slice(0, 200) };
    }
  };

  const fromAi = async () => {
    try {
      const cited = await aiCitedEvidence(db, website.id, AI_CITED);
      record('ai_cited', 1, cited.map((c) => ({ source: 'ai_cited', page_url: c.url, ai_answers: c.answers })), []);
      if (!cited.length) runs.ai_cited.note = 'No assistant has cited a source for this website yet.';
    } catch (e) {
      record('ai_cited', 1, [], [String((e as Error)?.message ?? e)]);
    }
  };

  const saveRun = async (extra: { considered: number; kept: number; error?: string }) => {
    const { error } = await db.from('seo_link_prospect_runs').insert({
      website_id: website.id, workspace_id: website.workspace_id, created_by: userId, sources: runs,
      considered: extra.considered, kept: extra.kept, error: extra.error ?? null,
    });
    if (error) throw new Error(`Could not record the run: ${error.message}`);
  };

  try {
    await Promise.all([fromCompetitors(), fromSearch(), fromAi()]);
    const { data: linked, error: linkedErr } = await db.from('seo_domain_backlinks').select('domain_from').eq('website_id', website.id).limit(1000);
    if (linkedErr) throw new Error(`Could not read who links to the site already: ${linkedErr.message}`);
    const ours = ((linked ?? []) as { domain_from: string | null }[]).map((r) => r.domain_from?.toLowerCase().replace(/^www\./, '')).filter((d): d is string => !!d);
    const candidates = mergeCandidates(sightings, [us.domain, ...competitors, ...ours], MAX_CANDIDATES);
    if (!candidates.length) {
      await settleStage(db, wallet, judgeCeiling, credits);
      const failed = Object.values(runs).every((r) => r.status !== 'ok');
      await saveRun({ considered: 0, kept: 0, error: failed ? 'Every source failed.' : undefined });
      return jsonResponse({ success: !failed, error: failed ? 'Every source failed, so who could link to you is unknown.' : undefined, data: { kept: 0, considered: 0, sources: runs } }, failed ? 502 : 200);
    }

    const labels = await labelHosts(db, candidates.map((c) => ({
      host: c.domain, url: c.page_url, title: c.page_title ?? c.page_url, snippet: c.competitors.length ? `Links to ${c.competitors.join(', ')}` : '',
    })), { ...wallet, opType: 'seo_source_labels' });

    const batches = Array.from({ length: Math.ceil(candidates.length / JUDGE_BATCH) }, (_, i) => candidates.slice(i * JUDGE_BATCH, (i + 1) * JUDGE_BATCH));
    const line = (c: Candidate) => JSON.stringify({
      domain: c.domain, kind: labels.kinds.get(c.domain) ?? 'unknown', page: c.page_url.slice(0, 200), title: c.page_title?.slice(0, 160) ?? null,
      links_to_competitors: c.competitors, cited_by_ai_answers: c.ai_answers, found_in_search: c.sources.includes('search'),
    });
    const verdicts = new Map<string, { reason: string; ask: string }>();
    for (const r of await Promise.all(batches.map((b) => askClaude<{ sites: { domain: string; worth_asking: boolean; reason: string; ask: string }[] }>(db, wallet, {
      model: JUDGE_MODEL, prompt: 'seo_link_prospect_judge', schema: JUDGE_SCHEMA, maxTokens: JUDGE_TOKENS.output,
      content: `${usLine(us)}\n\nThe sites to judge, one JSON object per line:\n${wrapUntrusted('candidate sites', b.map(line).join('\n'))}`,
    })))) {
      spend(r.credits);
      for (const s of r.out.sites) if (s.worth_asking) verdicts.set(s.domain.toLowerCase(), { reason: s.reason.slice(0, 400), ask: s.ask.slice(0, 400) });
    }
    const kept = candidates.filter((c) => verdicts.has(c.domain));
    if (kept.length) {
      // Status and the drafted message are left out, so a second run never reopens or rewrites what a person did.
      const { error } = await db.from('seo_link_prospects').upsert(kept.map((c) => ({
        website_id: website.id, workspace_id: website.workspace_id, domain: c.domain, page_url: c.page_url, page_title: c.page_title,
        sources: c.sources, competitors: c.competitors, ai_answers: c.ai_answers, domain_rank: c.domain_rank, spam_score: c.spam_score,
        reason: verdicts.get(c.domain)!.reason, ask: verdicts.get(c.domain)!.ask, found_at: new Date().toISOString(),
      })), { onConflict: 'website_id,domain' });
      if (error) throw new Error(`Could not save the prospects: ${error.message}`);
    }
    await settleStage(db, wallet, judgeCeiling, credits, { considered: candidates.length, kept: kept.length });
    await saveRun({ considered: candidates.length, kept: kept.length });
    return jsonResponse({
      success: true,
      data: {
        website_id: website.id, considered: candidates.length, kept: kept.length, sources: runs,
        prospects: kept.slice(0, 15).map((c) => ({ domain: c.domain, kind: labels.kinds.get(c.domain) ?? null, competitors: c.competitors, ai_answers: c.ai_answers, ...verdicts.get(c.domain)! })),
      },
    });
  } catch (e) {
    const error = String((e as Error)?.message ?? e).slice(0, 300);
    await refundStage(db, wallet, judgeCeiling, error);
    await saveRun({ considered: 0, kept: 0, error }).catch((err) => console.error('[link-prospects]', err.message));
    return jsonResponse({ success: false, error: `The prospects could not be judged: ${error}` }, 502);
  }
}

export async function handleLinkProspectDraft(req: Request, body: any): Promise<Response> {
  const caller = await websiteCaller(req, body);
  if (caller instanceof Response) return caller;
  const { db, userId, website } = caller;
  const { data: p } = typeof body.prospect_id === 'string'
    ? await db.from('seo_link_prospects').select('id, domain, page_url, page_title, reason, ask, competitors').eq('id', body.prospect_id).eq('website_id', website.id).maybeSingle()
    : { data: null };
  if (!p) return jsonResponse({ success: false, error: 'Prospect not found' }, 404);
  const market = await resolveSeoMarket(db, { websiteId: website.id, workspaceId: website.workspace_id });

  const wallet: StageWallet = { userId, workspaceId: website.workspace_id, opType: 'seo_link_outreach' };
  const ceiling = await tokenCeiling(db, WRITER_MODEL, DRAFT_TOKENS.input, DRAFT_TOKENS.output, 5);
  const hold = await reserveStage(db, wallet, ceiling, `Link request: ${p.domain}`, { prospect_id: p.id });
  if (!hold.ok) return jsonResponse({ success: false, error: hold.error }, 402);
  try {
    const home = `https://${p.domain}/`;
    const [page, front] = await Promise.all([readPage(p.page_url), readPage(home)]);
    const seen: { url: string; html: string }[] = [
      ...(front.html ? [{ url: home, html: front.html }] : []), ...(page.html ? [{ url: p.page_url, html: page.html }] : []),
    ];
    const contacts = [...new Set(seen.flatMap((s) => contactPages(s.html, s.url)))].filter((u) => hostOf(u) === p.domain).slice(0, 2);
    const read = await Promise.all(contacts.map(async (url) => ({ url, html: (await readPage(url)).html })));
    const places = [...read.filter((r): r is { url: string; html: string } => !!r.html), ...seen];
    const hit = places.map((s) => ({ url: s.url, emails: emailsOn(s.html, p.domain, !contacts.includes(s.url)) })).find((s) => s.emails.length);

    const us = await siteFacts(db, website);
    const text = (page.html ?? '').replace(/<(script|style|nav|footer)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const { out, credits } = await askClaude<{ subject: string; body: string; our_url: string }>(db, wallet, {
      model: WRITER_MODEL, prompt: 'seo_link_outreach_draft', schema: DRAFT_SCHEMA, maxTokens: DRAFT_TOKENS.output,
      content: [
        usLine(us),
        `Our pages they could link to:\n${wrapUntrusted('our pages', [website.url, ...us.pages.map((x) => `${x.url} | ${x.title ?? ''}`)].join('\n'), 5000)}`,
        `The site we write to: ${p.domain}. Why they might link: ${p.reason} What to ask: ${p.ask}`,
        `Their page:\n${wrapUntrusted('their page', text ? `${p.page_title ?? ''}\n${text}` : 'It could not be read.', 5000)}`,
        `If their page does not show its language, write in: ${market.ok ? market.market.language_code : 'en'}.`,
      ].join('\n\n'),
    });
    const known = [website.url, ...us.pages.map((x) => x.url)];
    const row = {
      contact_email: hit?.emails[0] ?? null, contact_found_at: hit?.url ?? contacts[0] ?? null,
      our_url: known.includes(out.our_url) ? out.our_url : website.url,
      draft_subject: out.subject.slice(0, 200), draft_body: out.body.slice(0, 4000), drafted_at: new Date().toISOString(),
    };
    const { error } = await db.from('seo_link_prospects').update(row).eq('id', p.id);
    if (error) throw new Error(`Could not save the draft: ${error.message}`);
    await settleStage(db, wallet, ceiling, credits, { prospect_id: p.id });
    return jsonResponse({ success: true, data: { ...row, site_read: seen.length > 0 } });
  } catch (e) {
    const error = String((e as Error)?.message ?? e).slice(0, 300);
    await refundStage(db, wallet, ceiling, error);
    return jsonResponse({ success: false, error: `The message could not be written: ${error}` }, 502);
  }
}
