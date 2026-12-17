import { createClient } from '@supabase/supabase-js';
import { corsHeaders } from '../../_shared/cors.ts';
import { authenticate, isCronAuthorized, userHasWorkspaceCapability } from '../../_shared/auth.ts';
import { assertEntitled, isWorkspaceEntitled } from '../../_shared/entitlement.ts';
import { callDataForSEO } from '../../_shared/tools/dataforseo-dispatch.ts';
import { SEO_MODULE } from './entitlement.ts';
import { mergeMarketQuestions, ourSources } from './market-questions.ts';
import { collectUsRewrites } from './market-question-rewrites.ts';

const supabaseUrl = () => Deno.env.get('SUPABASE_URL') || '';
const supabaseServiceKey = () => Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

const host = (url: string): string => {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; }
};

type Status = 'ok' | 'no_data' | 'collector_failed' | 'not_collected';
// deno-lint-ignore no-explicit-any
type Loose = any;

interface Site { id: string; workspace_id: string; user_id: string | null; url: string | null; display_name: string | null }
interface Market { country_code: string | null; language_code: string | null; source: string | null; note: string | null }
interface Coverage { platform: string; label: string; covered: boolean; note: string | null }
interface Leader { label: string; mentions: number | null; ai_search_volume: number | null }
interface CallOut { ok: boolean; error?: string; items: Loose[]; raw: Loose; cost: number | null }

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function mentionsOf(x: Loose): number | null {
  return num(x?.mentions) ?? num(x?.total?.mentions) ?? num(x?.aggregated_metrics?.total?.mentions)
    ?? num(x?.metrics?.mentions);
}

function volumeOf(x: Loose): number | null {
  return num(x?.ai_search_volume) ?? num(x?.total?.ai_search_volume)
    ?? num(x?.aggregated_metrics?.total?.ai_search_volume);
}

function firstResult(raw: Loose): Loose {
  return raw?.tasks?.[0]?.result?.[0] ?? null;
}

function groups(list: Loose): Leader[] {
  return (Array.isArray(list) ? list : []).map((g: Loose) => ({
    label: String(g?.key ?? g?.domain ?? g?.title ?? '—'),
    mentions: num(g?.mentions),
    ai_search_volume: num(g?.ai_search_volume),
  }));
}

/** Target Metrics answers in `result[0].aggregated_metrics` with `items: []`, not in items. */
export function parseTargetMetrics(r: CallOut): Record<string, unknown> | null {
  const res = firstResult(r.raw);
  const agg = res?.aggregated_metrics ?? res?.total ?? r.items?.[0]?.aggregated_metrics ?? null;
  if (!agg || typeof agg !== 'object') return null;
  const byPlatform = groups(agg.platform);
  const total = agg.total ?? {};
  const mentions = num(total.mentions) ?? (byPlatform.length && byPlatform.every((p) => p.mentions != null)
    ? byPlatform.reduce((s, p) => s + (p.mentions ?? 0), 0) : null);
  return {
    mentions,
    ai_search_volume: num(total.ai_search_volume),
    by_platform: byPlatform,
    sources_domain: groups(agg.sources_domain).slice(0, 10),
    search_results_domain: groups(agg.search_results_domain).slice(0, 10),
    brand_entities: groups(agg.brand_entities_title).slice(0, 10),
    brand_categories: groups(agg.brand_entities_category).slice(0, 10),
  };
}

export function parseSeries(items: Loose[]): { date: string; value: number | null; ai_search_volume: number | null }[] {
  return items.map((it: Loose) => {
    const y = it?.year; const m = it?.month;
    const date = typeof it?.date === 'string' ? it.date
      : (y && m ? `${y}-${String(m).padStart(2, '0')}` : '');
    return { date, value: mentionsOf(it), ai_search_volume: volumeOf(it) };
  }).filter((p) => p.date).sort((a, b) => a.date.localeCompare(b.date));
}

export function parseLeaders(items: Loose[], kind: 'domain' | 'brand' | 'page'): Leader[] {
  return items.map((it: Loose) => ({
    label: String(
      kind === 'domain' ? (it?.domain ?? it?.key ?? it?.target ?? '—')
        : kind === 'brand' ? (it?.brand ?? it?.title ?? it?.name ?? it?.key ?? '—')
          : (it?.url ?? it?.page ?? it?.key ?? '—'),
    ),
    mentions: mentionsOf(it),
    ai_search_volume: volumeOf(it),
  }));
}

export interface CitedQuestion {
  platform: string; model_name: string | null; question: string; answer: string | null;
  our_sources: { url: string; title: string | null; position: number | null }[];
  source_count: number; ai_search_volume: number | null; monthly_searches: unknown[];
  first_response_at: string | null; last_response_at: string | null;
}

export function parseCitedQuestions(items: Loose[], domain: string, platform: string): CitedQuestion[] {
  const out: CitedQuestion[] = [];
  for (const it of items) {
    const question = typeof it?.question === 'string' ? it.question.trim() : '';
    if (!question) continue;
    const sources: Loose[] = Array.isArray(it?.sources) ? it.sources : [];
    out.push({
      platform: String(it?.platform ?? platform),
      model_name: typeof it?.model_name === 'string' ? it.model_name : null,
      question,
      answer: typeof it?.answer === 'string' ? it.answer.slice(0, 4000) : null,
      our_sources: ourSources(sources, domain),
      source_count: sources.length,
      ai_search_volume: num(it?.ai_search_volume),
      monthly_searches: Array.isArray(it?.monthly_searches) ? it.monthly_searches : [],
      first_response_at: typeof it?.first_response_at === 'string' ? it.first_response_at : null,
      last_response_at: typeof it?.last_response_at === 'string' ? it.last_response_at : null,
    });
  }
  return out;
}

function unparsed(r: CallOut): boolean {
  return r.ok && r.items.length > 0;
}

interface Snapshot { status: Status; note: string | null; metrics: Record<string, unknown>; top_domains: Leader[]; top_brands: Leader[]; top_pages: Leader[]; series: unknown[] }

const blank = (): Snapshot => ({ status: 'ok', note: null, metrics: {}, top_domains: [], top_brands: [], top_pages: [], series: [] });

function failures(calls: CallOut[], names: string[], snap: Snapshot): boolean {
  const failed = calls.map((c, i) => ({ c, n: names[i] })).filter((x) => !x.c.ok);
  if (failed.length === calls.length) {
    snap.status = 'collector_failed';
    snap.note = `Every corpus call failed, so nothing here is measured. ${failed[0].c.error ?? ''}`.trim().slice(0, 500);
    return true;
  }
  if (failed.length > 0) {
    snap.note = `${failed.map((f) => f.n).join(', ')} failed: ${failed.map((f) => f.c.error).filter(Boolean).join('; ')}`.slice(0, 500);
  }
  return false;
}

/** Answers that NAME the brand. The default scope matches the words anywhere in an answer, so a two-word
 *  name collected a Bugatti review's sources as "your market". */
const BRAND_SCOPE = ['brand_entities'];

/** Real questions in the market's corpus that contain a topic term, whoever the answer cites. */
async function collectTopicQuestions(
  db: Loose, site: Site, market: Market, cov: Coverage, domain: string, topics: string[], now: string,
  call: (kind: string, params: Record<string, unknown>) => Promise<CallOut>,
): Promise<{ status: Status; note: string | null; metrics: Record<string, unknown> }> {
  if (topics.length === 0) {
    return {
      status: 'not_collected',
      note: 'No topic is set and no short tracked keyword exists to derive one, so the market was not searched.',
      metrics: { topics: [], found: 0, stored: 0, per_topic: [] },
    };
  }
  const perTopic: Record<string, unknown>[] = [];
  const answered: { topic: string; items: Loose[] }[] = [];
  const errors: string[] = [];
  let cost = 0;
  const results: { topic: string; r: CallOut }[] = [];
  for (let i = 0; i < topics.length; i += 4) {
    results.push(...await Promise.all(topics.slice(i, i + 4).map(async (topic) => ({
      topic,
      r: await call('ai_llm_mentions_search', {
        keyword: topic, keyword_scope: ['question'], language_code: market.language_code,
        country_code: market.country_code, platform: cov.platform, limit: 100, order_by: ['ai_search_volume,desc'],
      }),
    }))));
  }
  for (const { topic, r } of results) {
    cost += r.cost ?? 0;
    const total = num(firstResult(r.raw)?.total_count);
    if (!r.ok) {
      errors.push(`${topic}: ${r.error ?? 'failed'}`);
      perTopic.push({ topic, status: 'collector_failed', total_count: null, error: (r.error ?? '').slice(0, 200) });
      continue;
    }
    answered.push({ topic, items: r.items });
    perTopic.push({ topic, status: r.items.length > 0 ? 'ok' : 'no_data', total_count: total ?? r.items.length });
  }
  const metrics: Record<string, unknown> = { topics, found: 0, stored: 0, per_topic: perTopic, cost_usd: Math.round(cost * 1000) / 1000 };
  if (answered.length === 0) {
    return { status: 'collector_failed', note: `Every topic search failed, so the market's questions are unknown. ${errors[0] ?? ''}`.trim().slice(0, 500), metrics };
  }
  const merged = mergeMarketQuestions(answered, domain, cov.platform);
  metrics.found = merged.length;
  const partial = errors.length > 0 ? `${errors.length} of ${topics.length} topic searches failed: ${errors.join('; ')}`.slice(0, 500) : null;
  if (merged.length === 0) {
    const shape = answered.some((a) => a.items.length > 0);
    return {
      status: shape ? 'collector_failed' : 'no_data',
      note: shape
        ? 'The corpus answered in a shape this build does not read, so the questions are unknown.'
        : partial ?? `No ${cov.label} answer in the ${market.country_code} / ${market.language_code} corpus has a question containing these topics.`,
      metrics,
    };
  }
  const { error } = await db.from('website_ai_market_questions').upsert(
    merged.map((q) => ({
      ...q, website_id: site.id, workspace_id: site.workspace_id,
      country_code: market.country_code, language_code: market.language_code, captured_at: now,
    })),
    { onConflict: 'website_id,platform,country_code,language_code,question' },
  );
  if (error) {
    return { status: 'collector_failed', note: `The questions were fetched but could not be stored: ${error.message}`.slice(0, 500), metrics };
  }
  metrics.stored = merged.length;
  return { status: 'ok', note: partial, metrics };
}

async function topicsFor(db: Loose, siteId: string): Promise<string[]> {
  const { data, error } = await db.rpc('website_ai_question_topics', { p_website_id: siteId });
  if (error) throw new Error(`Could not read the site's question topics: ${error.message}`);
  return Array.isArray(data?.topics) ? data.topics.filter((t: unknown): t is string => typeof t === 'string') : [];
}

async function collect(
  db: Loose, site: Site, market: Market, coverage: Coverage[], keyword: string, topics: string[], payer: string | null,
): Promise<{ rows: Record<string, unknown>[]; summary: Record<string, unknown>[] }> {
  const domain = host(site.url ?? '');
  const now = new Date().toISOString();
  const attribution = { user_id: payer ?? undefined, workspace_id: site.workspace_id };
  const base = { language_code: market.language_code, country_code: market.country_code };
  const shared = {
    website_id: site.id, workspace_id: site.workspace_id,
    language_code: market.language_code, country_code: market.country_code,
    market_source: market.source, location_code: null, captured_at: now,
  };
  const rows: Record<string, unknown>[] = [];
  const summary: Record<string, unknown>[] = [];

  const call = async (kind: string, params: Record<string, unknown>): Promise<CallOut> => {
    const r = await callDataForSEO(kind, params, attribution);
    return { ok: r.ok, error: r.error, items: r.data?.items ?? [], raw: r.data?.raw ?? null, cost: num(r.data?.cost_usd) };
  };

  for (const cov of coverage) {
    if (!cov.covered) {
      for (const kind of ['domain', 'keyword', 'topic_questions'] as const) {
        rows.push({
          ...shared, platform: cov.platform, target_kind: kind, target: kind === 'keyword' ? keyword : domain,
          status: 'not_collected', note: cov.note, metrics: {}, top_domains: [], top_pages: [], top_brands: [], series: [],
        });
      }
      summary.push({ platform: cov.platform, status: 'not_collected', note: cov.note });
      continue;
    }
    const p = { ...base, platform: cov.platform };
    const [metrics, series, domains, brands, pages] = await Promise.all([
      call('ai_llm_mentions_aggregated_metrics', { domain, ...p }),
      call('ai_llm_mentions_historical', { domain, ...p }),
      call('ai_llm_mentions_top_domains', { keyword, keyword_scope: BRAND_SCOPE, ...p, limit: 20 }),
      call('ai_llm_mentions_top_brands', { keyword, keyword_scope: BRAND_SCOPE, ...p, limit: 20 }),
      call('ai_llm_mentions_top_pages', { keyword, keyword_scope: BRAND_SCOPE, ...p, limit: 20 }),
    ]);

    const ours = blank();
    if (!failures([metrics, series], ['target metrics', 'history'], ours)) {
      const m = metrics.ok ? parseTargetMetrics(metrics) : null;
      ours.metrics = m ?? {};
      ours.series = series.ok ? parseSeries(series.items) : [];
      if (metrics.ok && !m) {
        ours.status = 'collector_failed';
        ours.note = 'The corpus answered, but in a shape this build does not read, so the figure is unknown.';
      } else if (series.ok && ours.series.length === 0 && unparsed(series)) {
        ours.note = [ours.note, 'History came back in a shape this build does not read.'].filter(Boolean).join(' ');
      }
      if (ours.status === 'ok' && m?.mentions === 0 && ours.series.length === 0) {
        ours.status = 'no_data';
        ours.note = ours.note ?? `The ${cov.label} corpus for ${market.country_code} / ${market.language_code} holds no answer mentioning ${domain}.`;
      }
    }
    rows.push({
      ...shared, platform: cov.platform, target_kind: 'domain', target: domain,
      status: ours.status, note: ours.note, metrics: ours.metrics,
      top_domains: [], top_pages: [], top_brands: [], series: ours.series,
    });

    const mk = blank();
    if (!failures([domains, brands, pages], ['top domains', 'top brands', 'top pages'], mk)) {
      mk.top_domains = domains.ok ? parseLeaders(domains.items, 'domain') : [];
      mk.top_brands = brands.ok ? parseLeaders(brands.items, 'brand') : [];
      mk.top_pages = pages.ok ? parseLeaders(pages.items, 'page') : [];
      if (mk.top_domains.length + mk.top_brands.length + mk.top_pages.length === 0) {
        mk.status = 'no_data';
        mk.note = mk.note ?? `The ${cov.label} corpus for ${market.country_code} / ${market.language_code} holds no answer naming "${keyword}" as a brand.`;
      }
    }
    rows.push({
      ...shared, platform: cov.platform, target_kind: 'keyword', target: keyword,
      status: mk.status, note: mk.note, metrics: {},
      top_domains: mk.top_domains, top_pages: mk.top_pages, top_brands: mk.top_brands, series: [],
    });

    const qs = await call('ai_llm_mentions_search', {
      domain, ...p, limit: 200, order_by: ['ai_search_volume,desc'],
    });
    const qSnap = blank();
    let cited: CitedQuestion[] = [];
    const totalCount = num(firstResult(qs.raw)?.total_count);
    if (!qs.ok) {
      qSnap.status = 'collector_failed';
      qSnap.note = `The question search failed, so which questions cite you is unknown. ${qs.error ?? ''}`.trim().slice(0, 500);
    } else {
      cited = parseCitedQuestions(qs.items, domain, cov.platform);
      if (cited.length === 0 && qs.items.length > 0) {
        qSnap.status = 'collector_failed';
        qSnap.note = 'The corpus answered in a shape this build does not read, so the questions are unknown.';
      } else if (cited.length === 0) {
        qSnap.status = 'no_data';
        qSnap.note = `No ${cov.label} answer in the ${market.country_code} / ${market.language_code} corpus cites ${domain} yet.`;
      }
    }
    if (cited.length > 0) {
      const { error: qErr } = await db.from('website_ai_cited_questions').upsert(
        cited.map((c) => ({
          ...c, website_id: site.id, workspace_id: site.workspace_id,
          country_code: market.country_code, language_code: market.language_code, captured_at: now,
        })),
        { onConflict: 'website_id,platform,country_code,language_code,question' },
      );
      if (qErr) {
        qSnap.status = 'collector_failed';
        qSnap.note = `The questions were fetched but could not be stored: ${qErr.message}`.slice(0, 500);
      }
    }
    rows.push({
      ...shared, platform: cov.platform, target_kind: 'questions', target: domain,
      status: qSnap.status, note: qSnap.note,
      metrics: { total_count: totalCount, stored: qSnap.status === 'ok' ? cited.length : 0 },
      top_domains: [], top_pages: [], top_brands: [], series: [],
    });

    const tq = await collectTopicQuestions(db, site, market, cov, domain, topics, now, call);
    rows.push({
      ...shared, platform: cov.platform, target_kind: 'topic_questions', target: domain,
      status: tq.status, note: tq.note, metrics: tq.metrics,
      top_domains: [], top_pages: [], top_brands: [], series: [],
    });

    summary.push({
      platform: cov.platform, our_status: ours.status, market_status: mk.status,
      questions_status: qSnap.status, cited_questions: cited.length,
      topic_questions_status: tq.status, topic_questions: tq.metrics.stored,
      note: ours.note ?? mk.note ?? qSnap.note,
    });
  }

  const rw = await collectUsRewrites(db, site, market, topics, payer, now, call);
  rows.push({
    ...shared, platform: 'chat_gpt_us_rewrite', target_kind: 'topic_questions', target: domain,
    status: rw.status, note: rw.note, metrics: rw.metrics,
    top_domains: [], top_pages: [], top_brands: [], series: [],
  });
  summary.push({ platform: 'chat_gpt_us_rewrite', topic_questions_status: rw.status, topic_questions: rw.metrics.stored, note: rw.note });

  const { error } = await db.from('website_llm_mentions').insert(rows.filter((r) => !!r.target));
  if (error) throw new Error(error.message);
  return { rows, summary };
}

async function resolveMarket(db: Loose, siteId: string, body: Loose): Promise<Market> {
  const cc = typeof body?.country_code === 'string' ? body.country_code.trim().toUpperCase() : '';
  const lc = typeof body?.language_code === 'string' ? body.language_code.trim().toLowerCase() : '';
  if (/^[A-Z]{2}$/.test(cc) && /^[a-z]{2}$/.test(lc)) {
    return { country_code: cc, language_code: lc, source: 'request', note: 'Chosen for this read.' };
  }
  const { data, error } = await db.rpc('website_ai_market', { p_website_id: siteId });
  if (error) throw new Error(`Could not resolve the site's market: ${error.message}`);
  return data as Market;
}

async function coverageFor(db: Loose, market: Market): Promise<Coverage[]> {
  const { data, error } = await db.rpc('llm_mentions_platform_coverage', {
    p_country: market.country_code, p_language: market.language_code,
  });
  if (error) throw new Error(`Could not read corpus coverage: ${error.message}`);
  return (data ?? []) as Coverage[];
}

async function runFor(db: Loose, site: Site, body: Loose, payer: string | null) {
  const market = await resolveMarket(db, site.id, body);
  const domain = host(site.url ?? '');
  const keyword: string = (body?.keyword || site.display_name || domain.split('.')[0] || '').trim();
  const coverage = await coverageFor(db, market);
  const topics = await topicsFor(db, site.id);
  const { summary } = await collect(db, site, market, coverage, keyword, topics, payer);
  return { domain, keyword, market, topics, platforms: summary };
}

export async function handleLlmMentions(req: Request, body: Loose): Promise<Response> {
  if (body?.source === 'cron') return handleLlmMentionsCron(req);

  const auth = await authenticate(req, { requireUser: true });
  if (!auth.success || !auth.userId) return json({ success: false, error: 'Unauthorized' }, 401);

  const websiteId: string | undefined = body?.website_id;
  if (!websiteId) return json({ success: false, error: 'website_id is required' }, 400);

  const db = createClient(supabaseUrl(), supabaseServiceKey());
  const { data: site } = await db
    .from('user_websites')
    .select('id, workspace_id, user_id, url, display_name')
    .eq('id', websiteId)
    .maybeSingle();
  if (!site || !(await userHasWorkspaceCapability(db, auth.userId, site.workspace_id, 'marketing.seo'))) {
    return json({ success: false, error: 'Not found' }, 404);
  }
  const ent = await assertEntitled(db, site.workspace_id, SEO_MODULE);
  if (!ent.ok) return ent.response;

  try {
    const out = await runFor(db, site as Site, body, auth.userId);
    return json({ success: true, ...out });
  } catch (e) {
    return json({ success: false, error: e instanceof Error ? e.message : 'failed' }, 500);
  }
}

/** The DataForSEO calls one run makes for a site, so a schedule can be priced before it is switched on. */
export async function aiVisibilityRunCalls(db: Loose, siteId: string): Promise<{ kind: string }[]> {
  const market = await resolveMarket(db, siteId, {});
  const covered = (await coverageFor(db, market)).filter((c) => c.covered).length;
  const topics = (await topicsFor(db, siteId)).length;
  const perPlatform = ['ai_llm_mentions_aggregated_metrics', 'ai_llm_mentions_historical', 'ai_llm_mentions_top_domains',
    'ai_llm_mentions_top_brands', 'ai_llm_mentions_top_pages', 'ai_llm_mentions_search'];
  // The US rewrite lane: up to three English terms per topic (first eight topics), non-English markets only.
  const rewrite = market.language_code && market.language_code !== 'en' ? Math.min(topics, 8) * 3 : 0;
  return [
    ...Array.from({ length: covered }, () => [...perPlatform, ...Array(topics).fill('ai_llm_mentions_search')]).flat(),
    ...Array(rewrite).fill('ai_llm_mentions_search'),
  ].map((kind) => ({ kind }));
}

/** Only sites whose owner scheduled AI visibility, billed to whoever switched the schedule on. */
async function handleLlmMentionsCron(req: Request): Promise<Response> {
  if (!isCronAuthorized(req)) return json({ success: false, error: 'Unauthorized' }, 401);
  const db = createClient(supabaseUrl(), supabaseServiceKey());
  const { data: due, error } = await db.rpc('website_collectors_due', { p_collector: 'ai_visibility', p_limit: 50 });
  if (error) return json({ success: false, error: error.message }, 500);

  const results: Record<string, unknown>[] = [];
  for (const d of (due ?? []) as { website_id: string; payer_user_id: string | null }[]) {
    const { data: site } = await db.from('user_websites')
      .select('id, workspace_id, user_id, url, display_name').eq('id', d.website_id).maybeSingle();
    if (!site) continue;
    if (!(await isWorkspaceEntitled(db, site.workspace_id, SEO_MODULE))) {
      results.push({ website_id: site.id, skipped: 'not_entitled' });
      continue;
    }
    try {
      const out = await runFor(db, site as Site, {}, d.payer_user_id);
      const { error: markErr } = await db.rpc('mark_collector_run', { p_website_id: site.id, p_collector: 'ai_visibility' });
      if (markErr) console.error('[llm-mentions] could not record the run:', markErr.message);
      results.push({ website_id: site.id, market: out.market, platforms: out.platforms });
    } catch (e) {
      results.push({ website_id: site.id, error: e instanceof Error ? e.message : 'failed' });
    }
  }
  const failed = results.filter((r) => r.error).length;
  return json({ success: failed === 0, sites: results.length, failed, results });
}
