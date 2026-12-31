/** Actions that call out: a web address, a paid lookup, or one of our own functions. */
import { callClaudeMessages } from '../../_shared/ai-client.ts';
import { normaliseCompanyTypes, normaliseKeywords, renderCompanySearch } from '../../_shared/b2b-company-query.ts';
import { FLOW_RUNNABLE_EDGE_FUNCTION_NAMES } from '../../_shared/flowEdgeFunctions.generated.ts';
import { resolveSecret } from '../../_shared/secrets.ts';
import { assertSafeUrl } from '../../_shared/ssrf-guard.ts';
import type { DbClient } from '../../_shared/supabase-client.ts';
import { loadVocabulary } from '../../_shared/vocabularies.ts';
import { debitCredits, metered, resolveFlowDebit } from '../lib/billing.ts';
import { invokeFunction, providerJson, withRetry, withTimeout } from '../lib/net.ts';
import { given, isPlainObject, type Fields, type FlowAction } from '../lib/types.ts';

async function providerKey(supabase: DbClient, name: string): Promise<string> {
  const { value } = await resolveSecret(supabase, name);
  if (!value) throw new Error(`${name} not configured`);
  return value;
}

export const httpRequest: FlowAction = async ({ resolved }) => {
  const method = String(resolved.method || 'POST').toUpperCase();
  let safeUrl: string;
  try {
    safeUrl = await assertSafeUrl(String(resolved.url ?? ''), { allowSchemes: ['https:'] });
  } catch (e) {
    throw new Error(`http_request: refused ${String(resolved.url ?? '')}: ${e instanceof Error ? e.message : 'unsafe URL'}`);
  }
  const reading = method === 'GET' || method === 'HEAD';
  const payload = typeof resolved.body === 'string' ? resolved.body || '{}' : JSON.stringify(resolved.body ?? {});

  const doRequest = () => withTimeout(Number(resolved.timeout_ms) || 30000, async (signal) => {
    const response = await fetch(safeUrl, {
      method,
      headers: { 'Content-Type': 'application/json', ...(isPlainObject(resolved.headers) ? resolved.headers as Record<string, string> : {}) },
      body: reading ? undefined : payload,
      signal,
      redirect: 'error', // a followed redirect is a second request the guard never saw
    });
    const text = await response.text();
    let body: unknown = text;
    try { body = JSON.parse(text); } catch { /* not JSON: keep the text */ }
    return { status: response.status, ok: response.ok, body };
  });
  // Only a read is repeated: a POST that timed out may have been received.
  return reading ? await withRetry(doRequest) : await doRequest();
};

/** Charged up front on a tenant flow and refunded when the search fails: about $0.08 of model and search cost. */
const FLOW_WEB_SEARCH_COST = 8;

export const webSearch: FlowAction = async ({ supabase, resolved, userId, scope }) => {
  const category = given(resolved.category);
  if (!category) throw new Error('Category is required');
  const asked = {
    category,
    country: given(resolved.country),
    region: given(resolved.region),
    limit: Number(resolved.limit) || 30,
    company_types: normaliseCompanyTypes(resolved.company_types),
    keywords: normaliseKeywords(resolved.keywords),
  };
  const payer = resolveFlowDebit(userId, scope);
  if (payer) {
    const refusal = await debitCredits(supabase, payer, FLOW_WEB_SEARCH_COST, 'flow_web_search', `Flow web search (${category})`, asked);
    if (refusal) throw new Error(refusal);
  }
  try {
    const { query, systemPrompt } = await renderCompanySearch(supabase, await loadVocabulary(supabase, 'sourcing_markets'), asked);
    const answer = await withRetry(() => callClaudeMessages({
      model: 'claude-haiku-5-5',
      max_tokens: 4096,
      system: systemPrompt,
      // The basic variant on purpose: web_search_20260209 is refused on Haiku.
      tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 5 }],
      messages: [{ role: 'user', content: query }],
    }, {
      task: 'flow_web_search',
      userId: payer?.userId,
      workspaceId: payer?.workspaceId ?? null,
      headers: { 'anthropic-beta': 'web-search-2025-03-05' },
    }));
    const text = ((answer.content ?? []) as Array<{ type: string; text?: string }>)
      .filter((b) => b.type === 'text').map((b) => b.text).join('\n');
    return { success: !!text, search_results: text || 'No results found.', query: asked, source: 'claude_web_search' };
  } catch (err) {
    if (payer) {
      const { error } = await supabase.rpc('refund_credits', {
        p_user_id: payer.userId,
        p_amount: FLOW_WEB_SEARCH_COST,
        p_operation_type: 'flow_web_search_refund',
        p_description: 'Refund: flow web search failed',
        p_metadata: { category, error: String(err) },
        p_workspace_id: payer.workspaceId,
      });
      if (error) console.error('[flow-engine] web search refund failed', payer.userId, error.message);
    }
    throw err;
  }
};

export const firecrawlScrape: FlowAction = async (run) => {
  const url = given(run.resolved.url);
  if (!url) throw new Error('URL is required');
  const key = await providerKey(run.supabase, 'FIRECRAWL_API_KEY');
  const { data } = await metered(run, 'firecrawl-scrape', 'flow_firecrawl_scrape', { url }, () =>
    providerJson('Firecrawl', 'https://api.firecrawl.dev/v2/scrape', 30000, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, formats: ['markdown'], onlyMainContent: true }),
    }));
  return {
    success: true,
    url,
    content: (data?.markdown || '').slice(0, 10000),
    title: data?.metadata?.title || '',
    description: data?.metadata?.description || '',
  };
};

export const apolloEnrich: FlowAction = async (run) => {
  const companyName = given(run.resolved.company_name);
  if (!companyName) throw new Error('Company name is required');
  const country = given(run.resolved.country);
  const domain = given(run.resolved.domain);
  const key = await providerKey(run.supabase, 'APOLLO_API_KEY');
  const answer = await metered(run, 'apollo-enrich', 'flow_apollo_enrich', { company_name: companyName }, () =>
    providerJson('Apollo', 'https://api.apollo.io/api/v1/mixed_companies/search', 20000, {
      method: 'POST',
      headers: { 'X-Api-Key': key, 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' },
      body: JSON.stringify({
        q_organization_name: companyName,
        page: 1,
        per_page: 5,
        ...(country ? { organization_locations: [country] } : {}),
        ...(domain ? { organization_domains: [domain] } : {}),
      }),
    }));
  const org = answer.organizations?.[0] || answer.accounts?.[0];
  if (!org) return { success: true, found: false, company_name: companyName };
  return {
    success: true,
    found: true,
    company: {
      name: org.name,
      domain: org.primary_domain || org.website_url,
      industry: org.industry,
      employee_count: org.estimated_num_employees,
      founded_year: org.founded_year,
      linkedin_url: org.linkedin_url,
      headquarters: { city: org.city, state: org.state, country: org.country },
      phone: org.phone,
      keywords: org.keywords || [],
      annual_revenue: org.annual_revenue_printed,
    },
  };
};

export const hunterFindContacts: FlowAction = async (run) => {
  const domain = given(run.resolved.domain);
  const company = given(run.resolved.company_name);
  const firstName = given(run.resolved.first_name);
  const lastName = given(run.resolved.last_name);
  if (!domain && !company) throw new Error('Domain or company name is required');
  const params = new URLSearchParams({ api_key: await providerKey(run.supabase, 'HUNTER_API_KEY') });
  if (domain) params.set('domain', domain);
  else params.set('company', company);

  if (firstName || lastName) {
    if (firstName) params.set('first_name', firstName);
    if (lastName) params.set('last_name', lastName);
    const { data } = await metered(
      run, 'hunter-email-finder', 'flow_hunter_find_contacts', { domain, person: `${firstName} ${lastName}`.trim() },
      () => providerJson('Hunter', `https://api.hunter.io/v2/email-finder?${params}`, 20000),
    );
    return { success: true, mode: 'person', email: data?.email || null, score: data?.score || 0, position: data?.position || '' };
  }

  params.set('limit', '10');
  const { data } = await metered(run, 'hunter-domain-search', 'flow_hunter_find_contacts', { domain: domain || company }, () =>
    providerJson('Hunter', `https://api.hunter.io/v2/domain-search?${params}`, 20000));
  const contacts = ((data?.emails ?? []) as Fields[]).map((e) => ({
    name: `${e.first_name || ''} ${e.last_name || ''}`.trim(),
    email: e.value,
    position: e.position,
    department: e.department,
    confidence: e.confidence,
  }));
  const roles = given(run.resolved.roles).split(',').map((r) => r.trim().toLowerCase()).filter(Boolean);
  if (roles.length) {
    const rank = (position: unknown) => {
      const at = roles.findIndex((r) => String(position ?? '').toLowerCase().includes(r));
      return at < 0 ? roles.length : at;
    };
    contacts.sort((a, b) => rank(a.position) - rank(b.position));
  }
  return {
    success: true, mode: 'domain', organization: data?.organization || '', pattern: data?.pattern || '', contacts, total: contacts.length,
  };
};

export const zerobounceValidate: FlowAction = async (run) => {
  const email = given(run.resolved.email);
  if (!email) throw new Error('Email is required');
  const params = new URLSearchParams({ api_key: await providerKey(run.supabase, 'ZEROBOUNCE_API_KEY'), email });
  const zb = await metered(run, 'zerobounce-validate', 'flow_zerobounce_validate', { email }, () =>
    providerJson('ZeroBounce', `https://api.zerobounce.net/v2/validate?${params}`, 10000));
  const yes = (v: unknown) => v === true || v === 'true';
  return {
    success: true,
    email,
    status: zb.status || 'unknown',
    sub_status: zb.sub_status || '',
    valid: zb.status === 'valid',
    free_email: yes(zb.free_email),
    mx_found: yes(zb.mx_found),
    firstname: zb.firstname || '',
    lastname: zb.lastname || '',
  };
};

function jsonSetting(action: string, name: string, raw: unknown): Fields {
  if (isPlainObject(raw)) return raw;
  if (typeof raw !== 'string' || !raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error(`${action}: ${name} is not valid JSON`);
  }
}

/** Both actions below use the service role, so what they may reach is listed in code, never chosen in a flow. */
export const runEdgeFunction: FlowAction = async ({ supabase, resolved }) => {
  const fnName = given(resolved.function_name);
  if (!fnName) throw new Error('run_edge_function requires function_name');
  const payload = jsonSetting('run_edge_function', 'payload', resolved.payload);
  if (!FLOW_RUNNABLE_EDGE_FUNCTION_NAMES.has(fnName)) {
    throw new Error(`run_edge_function: "${fnName}" is not allowlisted (src/config/flowEdgeFunctions.ts).`);
  }
  const { data, failure } = await invokeFunction(supabase, fnName, payload);
  if (failure) throw new Error(`run_edge_function(${fnName}) failed: ${failure}`);
  return { invoked: true, function_name: fnName, result: data };
};

/** Empty: no flow uses `log_event`. Add a table here, with review, when one needs it (#357 AE-2). */
const LOG_EVENT_ALLOWED_TABLES = new Set<string>([]);

export const logEvent: FlowAction = async ({ supabase, resolved }) => {
  const table = given(resolved.table);
  if (!table) throw new Error('log_event requires a table name');
  const row = jsonSetting('log_event', 'row', resolved.row);
  if (!LOG_EVENT_ALLOWED_TABLES.has(table)) {
    throw new Error(`log_event: "${table}" is not an allowlisted target (LOG_EVENT_ALLOWED_TABLES in flow-engine).`);
  }
  const { error } = await supabase.from(table).insert(row);
  if (error) throw new Error(`log_event insert failed: ${error.message}`);
  return { logged: true, table };
};
