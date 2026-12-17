/**
 * B2B Tools: validateEmailWithZeroBounce, createB2BCompanySearchTool (+ its createB2BManufacturerSearchTool
 * alias), createCompanyWebsiteScrapeTool, createCompanyEnrichmentTool,
 * createContactDiscoveryTool, createEmailValidateTool, createSaveToCRMTool
 */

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
const { ChatAnthropic } = await import('npm:@langchain/anthropic@1.5.6');
const { createClient } = await import('npm:@supabase/supabase-js@2');
const { createWorkflowEmitter, STEPS } = await import('./_workflow-chunks.ts');
const { researchWithQwen } = await import('../ai-client.ts');
const { compareResearchRuns } = await import('../research-validation.ts');
const { resolveSecret } = await import('../secrets.ts');
type CompanyRecord = import('../research-validation.ts').CompanyRecord;

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

type B2BChunkSink = ((chunk: any) => void) | undefined;

import { debitExternalServiceCredits, debitOrRefuse, preflightOrRefuse, debitOrRefuseTracked, recordExternalServiceOutcome } from '../credit-utils.ts';
import { describeAnthropicFailure } from './anthropic-failure.ts';

/** Transient upstream, not a bad request: wait and retry rather than change anything. */
const retryableStatus = (status: number) => status === 429 || status === 529 || status >= 500;
import { reserveCredits, refundCredits, settleCredits } from '../credit-reserve.ts';
import { resolveTokenPrice, tokenCostParts } from '../ai-logger.ts';
import { getToolPrompt } from '../prompt-utils.ts';
import { describeGroups, groupKeys, loadVocabulary, resolveMarket, termsInGroup, type VocabularyTerm } from '../vocabularies.ts';
import {
  B2B_COMPANY_TYPE_PARTY_ROLE, B2B_COMPANY_TYPES, B2B_RECORDED_COMPANY_TYPES, type B2BCompanyType,
} from '../b2bCompanyTypes.generated.ts';
import {
  classifyCompanyRows, companyTypesLabel, normaliseCompanyTypes, normaliseKeywords, renderCompanySearch, searchCountryCode,
} from '../b2b-company-query.ts';
import { verifyEvidenceQuotes } from '../b2b-quote-check.ts';
import { fetchPageText } from '../b2b-page-fetch.ts';
import { ACTIVITY_REGISTRIES, currentVersion, MAX_ACTIVITY_PAGE_SIZE, mapRegisterRows, parseActivityCode } from '../registry-activity.ts';
import { escapeLike, foldForSearch } from '../searchFold.ts';
import { domainFromUrl } from '../seo-website.ts';
import { transliterateToLatin } from '../transliterate.ts';
import { extractContactDetails } from '../contact-extract.ts';
import { FACILITY_SECTORS, lookupDomainAge, searchIndustrialFacilities, type FacilitySector } from '../eea-facilities.ts';
// One wording for every untrusted block (security invariant 9).
import { wrapUntrusted, UNTRUSTED_FIELDS_NOTE } from '../untrusted.ts';
import { langchainToolChoice, shapeClaudeRequest, toolInstruction } from '../claude-models.ts';

/**
 * Entry affordability gate for a paid B2B tool: reserve the tool's expected cost
 * (blocks a 0/under-credit caller BEFORE any upstream spend), then release it —
 * the tool's own per-unit debitExternalServiceCredits calls charge the actual cost.
 * Returns a user-facing message to return straight from the tool when blocked, else null.
 */
async function b2bAffordabilityGate(userId: string, ceiling: number, opType: string): Promise<string | null> {
  const gate = await reserveCredits(supabase, userId, undefined, ceiling, opType);
  if (!gate.ok) return gate.message;
  await refundCredits(supabase, userId, undefined, ceiling, opType);
  return null;
}

async function chargeFirst(
  userId: string,
  service: string,
  op: string,
  units: number,
  meta: Record<string, unknown>,
): Promise<{ refusal: string | null; refund: (n?: number) => Promise<void> }> {
  const r = await debitExternalServiceCredits(supabase, userId, service, op, units, meta);
  if (!r.success) {
    return {
      refusal: JSON.stringify({ success: false, error: r.error ?? 'Insufficient credits', credits_required: r.credits_debited, service }),
      refund: async () => {},
    };
  }
  const perUnit = units > 0 ? r.credits_debited / units : 0;
  return {
    refusal: null,
    refund: (n = units) => refundCredits(supabase, userId, undefined, perUnit * Math.min(n, units), op, { service, ...meta }),
  };
}

// B2B RESEARCH TOOLS FOR INSIGHTS AGENT
// These tools enable company discovery, verification, and CRM integration

/**
 * ZeroBounce Email Validation Helper
 * Validates a single email address and returns detailed status
 */
export async function validateEmailWithZeroBounce(
  email: string,
  onProgress?: (status: string) => void
): Promise<{
  validated: boolean;
  status?: string;
  sub_status?: string;
  free_email?: boolean;
  mx_found?: string;
  firstname?: string;
  lastname?: string;
  domain?: string;
  error?: string;
}> {
  const ZEROBOUNCE_API_KEY = Deno.env.get('ZEROBOUNCE_API_KEY');
  if (!ZEROBOUNCE_API_KEY) {
    return { validated: false, error: 'ZEROBOUNCE_API_KEY not configured' };
  }

  try {
    onProgress?.(`Validating ${email}...`);

    const validateUrl = new URL('https://api.zerobounce.net/v2/validate');
    validateUrl.searchParams.set('api_key', ZEROBOUNCE_API_KEY);
    validateUrl.searchParams.set('email', email);

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000);

    const response = await fetch(validateUrl.toString(), {
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    if (!response.ok) {
      return { validated: false, error: `ZeroBounce API error: ${response.status}` };
    }

    const data = await response.json();
    return {
      validated: true,
      status: data.status,
      sub_status: data.sub_status,
      free_email: data.free_email,
      mx_found: data.mx_found,
      firstname: data.firstname,
      lastname: data.lastname,
      domain: data.domain,
    };
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      return { validated: false, error: 'ZeroBounce validation timeout' };
    }
    return { validated: false, error: error instanceof Error ? error.message : 'Validation failed' };
  }
}

/** Opus 5 at effort:low, measured against Sonnet 5 on the identical 6-company Polish sweep. */
const SEARCH_MODEL = 'claude-opus-5-5';
/** The model the website-analysis pass runs on. Named so the price lookup and the usage row
 *  cannot name two different models, which is exactly what they did. */
const ANALYSIS_MODEL = 'claude-opus-5-5';

/** Apollo circuit breaker. */
let apolloUnavailableUntil = 0;
const APOLLO_BREAKER_MS = 120_000;
const apolloIsKnownDown = () => Date.now() < apolloUnavailableUntil;
const APOLLO_DOWN_PAYLOAD = JSON.stringify({
  success: false,
  enrichment_unavailable: true,
  retryable: false,
  error: 'Apollo enrichment is unavailable (checked moments ago in this conversation). Do NOT call '
    + 'it again this turn. Enrichment is optional — continue with the search and website-scrape data '
    + 'you already have, save to CRM if that is what was asked (save_to_crm needs only a company '
    + 'name), and note in one line that enrichment was skipped.',
});

/** POST to Anthropic, retrying the TRANSIENT failures — inside a DEADLINE. */
async function postAnthropicWithRetry(init: RequestInit, budgetMs = 85_000): Promise<Response> {
  const BACKOFF_MS = [2000, 6000];
  const startedAt = Date.now();
  let res!: Response;
  for (let attempt = 0; attempt <= BACKOFF_MS.length; attempt++) {
    res = await fetch('https://api.anthropic.com/v1/messages', init);
    if (res.ok) return res;
    const transient = res.status === 429 || res.status === 529 || res.status >= 500;
    if (!transient || attempt === BACKOFF_MS.length) return res;
    // Only retry if the backoff AND another attempt of the length we just spent could finish
    // inside the budget. A retry that is certain to be killed helps nobody and costs full price.
    const spent = Date.now() - startedAt;
    const perAttempt = spent / (attempt + 1);
    if (spent + BACKOFF_MS[attempt] + perAttempt > budgetMs) {
      console.warn(`[b2b_company_search] Anthropic ${res.status} — no time left to retry (${spent}ms spent)`);
      return res;
    }
    // Drain the body so the connection is released before we sleep on it.
    await res.text().catch(() => undefined);
    console.warn(`[b2b_company_search] Anthropic ${res.status} — retrying in ${BACKOFF_MS[attempt]}ms`);
    await new Promise((r) => setTimeout(r, BACKOFF_MS[attempt]));
  }
  return res;
}

/**
 * Structured output. The search returns ROWS, not prose.
 *
 * `strict: true` + a closed schema means the fields exist or are explicitly null; there is no
 * salvage parser between the model and a CRM write (security invariant 9). Every field is
 * `required` with a nullable type rather than optional, because "the model omitted it" and "the
 * model checked and there is none" are different facts and only the second one is safe to store.
 */
const RECORD_COMPANIES_TOOL = {
  name: 'record_companies',
  description: 'Record every company found, as structured rows. Use null for anything you could not verify — never guess a website, email, city or quote.',
  input_schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      companies: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            company_name: { type: 'string' },
            website: { type: ['string', 'null'] },
            domain: { type: ['string', 'null'], description: 'Bare domain, e.g. "meblewojcik.pl"' },
            city: { type: ['string', 'null'] },
            country: { type: 'string' },
            products: { type: 'array', items: { type: 'string' } },
            company_type: {
              type: 'string',
              enum: [...B2B_RECORDED_COMPANY_TYPES],
              description: 'The requested type this company matched on its CORE business, or "other" when it is something else.',
            },
            type_evidence: {
              type: ['string', 'null'],
              description: 'A short verbatim quote from the company\'s OWN website proving that core business. Null when you found none — never a paraphrase, never a directory or marketplace page.',
            },
            type_evidence_url: { type: ['string', 'null'], description: 'The page on its own site the quote comes from.' },
            brands_carried: { type: 'array', items: { type: 'string' }, description: 'Brands it sells or stocks, as named on its site.' },
            confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
            employee_estimate: { type: ['string', 'null'] },
            contact_email: { type: ['string', 'null'], description: 'Only a PUBLISHED address found on their site. Never constructed.' },
            source_urls: { type: 'array', items: { type: 'string' } },
          },
          required: [
            'company_name', 'website', 'domain', 'city', 'country', 'products', 'company_type', 'type_evidence',
            'type_evidence_url', 'brands_carried', 'confidence', 'employee_estimate', 'contact_email', 'source_urls',
          ],
        },
      },
    },
    required: ['companies'],
  },
  strict: true,
};

/** Anthropic's web_search takes a domain list, not a pattern; past a few hundred the request is the bottleneck. */
const MAX_BLOCKED_DOMAINS = 200;

/** Domains this workspace already holds, so a sweep spends its searches on companies it does not know. */
async function knownCompanyDomains(workspaceId: string | null): Promise<{ domains: Set<string>; error: string | null }> {
  if (!workspaceId) return { domains: new Set(), error: null };
  const { data, error } = await supabase
    .from('crm_companies')
    .select('website')
    .eq('workspace_id', workspaceId)
    .not('website', 'is', null)
    .order('updated_at', { ascending: false })
    .limit(2000);
  if (error) return { domains: new Set(), error: error.message };
  return { domains: new Set((data ?? []).map((r: any) => domainFromUrl(r.website)).filter(Boolean)), error: null };
}

type CompanyRow = Record<string, any>;

interface CompanySearchArgs {
  country?: string;
  region?: string;
  category: string;
  limit?: number;
  company_types?: string[];
  keywords?: string[];
  exclude_domains?: string[];
  _workflow_run_id?: string;
}

interface CompanySearchContext {
  markets: VocabularyTerm[];
  userId: string;
  workspaceId: string | null;
  onProgress?: (status: string) => void;
  onChunk?: B2BChunkSink;
  /** The name billed and logged — the alias keeps its own so spend history stays continuous. */
  operation: string;
}

/** One search, shared by `b2b_company_search` and its `b2b_manufacturer_search` alias. Never throws. */
async function runCompanySearch(ctx: CompanySearchContext, args: CompanySearchArgs): Promise<Record<string, unknown>> {
  // Measured, not guessed (#352 A14): 55 real calls averaged 75.7 credits, max 140.2. Reserved before the call, settled to the token cost after.
  const RESERVE = 150;
  const gate = await reserveCredits(supabase, ctx.userId, ctx.workspaceId ?? undefined, RESERVE, ctx.operation);
  if (!gate.ok) return { success: false, error: gate.message };
  const spent = { credits: 0 };
  try {
    return await runReservedCompanySearch(ctx, args, spent);
  } finally {
    await settleCredits(supabase, ctx.userId, ctx.workspaceId ?? undefined, RESERVE, spent.credits, ctx.operation);
  }
}

/** The model's copy of a search result: the website quotes are third-party text, fenced. */
function fenceSearchResult(out: Record<string, unknown>): Record<string, unknown> {
  const fence = (rows: unknown) => Array.isArray(rows)
    ? rows.map((r: any) => (r && typeof r.type_evidence === 'string'
      ? { ...r, type_evidence: wrapUntrusted('quote from the company website', r.type_evidence, 600) } : r))
    : rows;
  return { ...out, companies: fence(out.companies), unverified: fence(out.unverified), untrusted_note: UNTRUSTED_FIELDS_NOTE };
}

async function runReservedCompanySearch(
  ctx: CompanySearchContext, args: CompanySearchArgs, spent: { credits: number },
): Promise<Record<string, unknown>> {
  const { markets, userId, workspaceId, onProgress, onChunk, operation } = ctx;
  let { country } = args;
  const { region, category } = args;

  // CLAMP, don't just document: a measured 6-company search takes ~52s and the tool runner kills
  // at 90s, so anything past ~10 cannot return. A smaller result plus "call again" is actionable.
  const MAX_PER_CALL = 8;
  const requestedLimit = args.limit ?? 8;
  const limit = Math.min(requestedLimit, MAX_PER_CALL);
  const companyTypes = normaliseCompanyTypes(args.company_types);
  const keywords = normaliseKeywords(args.keywords);

  // ONE resolution of what the country string means, at the boundary, so every clause, card and
  // usage row names the same market. `Czechia` / `Türkiye` / `UK` are ours under another name.
  const market = resolveMarket(markets, country);
  if (market) country = market.value;
  else if (country) console.warn(`[${operation}] "${country}" is not a defined sourcing market — no local-language terms for it`);
  const queryParams = { country, region, category, limit, company_types: companyTypes, keywords };

  const runId = args._workflow_run_id || crypto.randomUUID();
  const emitter = createWorkflowEmitter({ onChunk, definition_id: 'b2b-research', run_id: runId });
  const failed = (message: string, extra: Record<string, unknown> = {}) => {
    emitter.step({ step_id: STEPS.B2B_RESEARCH[0], status: 'failed', error_message: message });
    return { success: false, error: message, ...extra };
  };

  let rendered: Awaited<ReturnType<typeof renderCompanySearch>>;
  try {
    rendered = await renderCompanySearch(
      supabase, markets, { category, country, region, limit, company_types: companyTypes, keywords }, { structured: true },
    );
  } catch (e) {
    emitter.plan({ title: `${category} companies`, subtitle: country || region || 'global', metadata: queryParams });
    return failed(e instanceof Error ? e.message : String(e));
  }
  const typesLabel = companyTypesLabel(rendered.definitions);
  const regionLabel = region ? (termsInGroup(markets, region.toLowerCase())[0]?.group_label ?? region) : '';
  const where = country ? ` in ${country}` : region ? ` in ${regionLabel}` : '';
  emitter.plan({ title: `${category} ${typesLabel}`, subtitle: country || region || 'global', metadata: queryParams });
  emitter.step({ step_id: STEPS.B2B_RESEARCH[0], status: 'running', status_line: `Searching for ${category} ${typesLabel}…`, input: queryParams });

  try {
    const anthropicKey = (await resolveSecret(supabase, 'ANTHROPIC_API_KEY')).value;
    if (!anthropicKey) return failed('ANTHROPIC_API_KEY not configured.');

    const known = await knownCompanyDomains(workspaceId);
    if (known.error) console.warn(`[${operation}] could not read CRM domains to exclude: ${known.error}`);
    const blockedDomains = [...new Set([
      ...normaliseKeywords(args.exclude_domains).map((d) => domainFromUrl(d)).filter(Boolean),
      ...known.domains,
    ])].slice(0, MAX_BLOCKED_DOMAINS);
    const countryCode = searchCountryCode(markets, country);

    const searchStartedAt = Date.now();
    // Search budget. Measured: Opus 5 at effort:low used 8 searches for 6 companies in 52s.
    const searchBudget = Math.min(20, Math.max(6, Math.ceil(limit * 1.5)));
    onProgress?.(`Searching for ${category} ${typesLabel}${where}...`);

    const postSearch = (locationCode: string | null) => postAnthropicWithRetry({
      method: 'POST',
      headers: {
        'x-api-key': anthropicKey,
        'anthropic-version': '2023-06-01',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(shapeClaudeRequest({
        model: SEARCH_MODEL,
        max_tokens: 8000,
        // effort:low is the SETTING THAT WORKS, not a cost compromise: at high effort the model
        // returned 3 records in 116s with zero domains; at low, 6 records in 52s, all with domains.
        output_config: { effort: 'low' },
        system: rendered.systemPrompt,
        tools: [
          {
            type: 'web_search_20260209',
            name: 'web_search',
            max_uses: searchBudget,
            ...(blockedDomains.length ? { blocked_domains: blockedDomains } : {}),
            ...(locationCode ? { user_location: { type: 'approximate', country: locationCode } } : {}),
          },
          RECORD_COMPANIES_TOOL,
        ],
        messages: [{ role: 'user', content: rendered.query }],
      })),
    });

    let effectiveCountryCode = countryCode;
    let response = await postSearch(countryCode);
    // The provider supports user_location for a subset of countries only (GR is refused with a 400).
    // The country is already in the query text, so the hint is optional: drop it rather than fail.
    if (!response.ok && response.status === 400 && countryCode) {
      const errText = await response.clone().text();
      if (/country code .* not supported/i.test(errText)) {
        console.warn(`[${operation}] web_search refused user_location=${countryCode}; retrying without it`);
        effectiveCountryCode = null;
        response = await postSearch(null);
      }
    }

    if (!response.ok) {
      const errText = await response.text();
      console.error(`❌ Web search API error ${response.status}: ${errText}`);
      // 429/529/5xx are TRANSIENT and were already retried; `retryable` tells the agent to try
      // again rather than reroute. A 400 is deterministic and `errText` is the only thing saying why.
      const retryable = retryableStatus(response.status);
      return failed(describeAnthropicFailure(response.status, errText, 'Web search', retryable), { retryable });
    }

    const data = await response.json();
    const blocks = (data.content ?? []) as any[];
    const textContent = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n') || '';

    // The RECORDS are the result: a prose blob lost ~75% of a real Poland sweep's domains, and a
    // CRM write at the end of a free-form parse is what security invariant 9 forbids.
    const recordBlock = blocks.find((b) => b.type === 'tool_use' && b.name === RECORD_COMPANIES_TOOL.name);
    const recorded: CompanyRow[] = Array.isArray(recordBlock?.input?.companies) ? recordBlock.input.companies : [];
    const classified = classifyCompanyRows(recorded, companyTypes, known.domains, domainFromUrl);
    // Skipped when the search already used most of the 90s tool budget: the check is a bonus, never a reason to time out.
    const quoteCheck = Date.now() - searchStartedAt < 75_000
      ? await verifyEvidenceQuotes(classified.matches, classified.unverified, { fetchPage: fetchPageText, maxRows: 8, timeoutMs: 6000 })
      : classified;
    const { matches, unverified } = quoteCheck;

    // Cost attribution: SEARCH_MODEL's rate from ai_model_pricing + the web_search fee (~$0.01/use,
    // not broken out by Anthropic, so priced at the budget we set).
    try {
      const inputTokens = data?.usage?.input_tokens ?? 0;
      const outputTokens = data?.usage?.output_tokens ?? 0;
      const searchPrice = await resolveTokenPrice(supabase, SEARCH_MODEL);
      if (!searchPrice) {
        console.warn(`[b2b] no ai_model_pricing row for ${SEARCH_MODEL} — not charging for an unpriced call`);
      } else {
        const { input: inputCost, output: outputCost } = tokenCostParts(searchPrice, inputTokens, outputTokens);
        const webSearchSurcharge = searchBudget * 0.01;
        const rawCost = inputCost + outputCost + webSearchSurcharge;
        const billedCost = rawCost * searchPrice.markup;

        // The reserve taken before the call settles to this figure in runCompanySearch.
        spent.credits = Math.round(billedCost * 100 * 100) / 100; // 1 credit = $0.01

        await supabase.from('ai_usage_logs').insert({
          user_id: userId,
          workspace_id: workspaceId,
          operation_type: operation,
          model_name: SEARCH_MODEL,
          api_provider: 'anthropic',
          input_tokens: inputTokens,
          output_tokens: outputTokens,
          input_cost_usd: inputCost,
          output_cost_usd: outputCost,
          raw_cost_usd: rawCost,
          markup_multiplier: 1.5,
          billed_cost_usd: billedCost,
          credits_debited: Math.round(billedCost * 100 * 100) / 100,
          metadata: {
            feature: 'b2b_research',
            sub_feature: 'web_search',
            ...queryParams,
            blocked_domains: blockedDomains.length,
            user_location: effectiveCountryCode,
            web_search_surcharge_usd: webSearchSurcharge,
          },
          created_at: new Date().toISOString(),
        });
      }
    } catch (logErr) {
      console.warn(`[${operation}] cost log failed:`, logErr);
    }

    const withDomain = matches.filter((m) => m.domain).length;
    onProgress?.(`Search complete — ${matches.length} matching ${typesLabel}, ${unverified.length} unverified.`);

    // The INCUMBENT half of a validation pair (#394), recorded here so validating never re-runs
    // this ~68s / ~76-credit call. The challenger completes the row against the same stored query.
    let validationId: string | null = null;
    try {
      const { data: vRow } = await supabase
        .from('research_validations')
        .insert({
          kind: 'b2b',
          workspace_id: workspaceId,
          user_id: userId,
          query: queryParams,
          incumbent_provider: 'anthropic',
          incumbent_model: SEARCH_MODEL,
          incumbent_results: recorded,
          incumbent_ms: Date.now() - searchStartedAt,
        })
        .select('id')
        .single();
      validationId = vRow?.id ?? null;
    } catch (vErr) {
      console.warn(`[${operation}] validation row insert failed:`, vErr);
    }
    emitter.step({
      step_id: STEPS.B2B_RESEARCH[0],
      status: 'done',
      status_line: matches.length || unverified.length
        ? `${matches.length} ${typesLabel} (${withDomain} with a domain), ${unverified.length} unverified`
        : 'No results found',
      output: { source: 'claude_web_search', has_results: matches.length > 0, count: matches.length, unverified: unverified.length, with_domain: withDomain },
    });

    return {
      // Success is VERIFIED RECORDS, not prose and not unproven rows.
      success: matches.length > 0,
      searched: true,
      _workflow_run_id: runId,
      title: `${category} ${typesLabel}${where}`,
      ...(requestedLimit > MAX_PER_CALL
        ? { limit_clamped: { requested: requestedLimit, used: MAX_PER_CALL,
            note: `Capped at ${MAX_PER_CALL} per call — more than that cannot finish inside the 90s tool timeout. Call again for another country/region, or dispatch a background task for a full multi-market sweep.` } }
        : {}),
      // `count` below is what shapeToolResult() counts; `companies` is what the card reads.
      companies: matches,
      unverified: unverified.slice(0, 10),
      unverified_note: unverified.length
        ? `${unverified.length} were found but are NOT matches${unverified.length > 10 ? ' (first 10 listed)' : ''}: each carries \`unverified_reason\`. Present them separately, never as results.`
        : undefined,
      count: matches.length,
      with_domain: withDomain,
      excluded_domains: blockedDomains.length,
      ...(known.error ? { crm_exclusion_unavailable: known.error } : {}),
      // Human-facing summary only. Downstream steps read `companies`.
      search_results: textContent ? textContent.slice(0, 500) : (recorded.length ? '' : 'No results found.'),
      query_params: queryParams,
      source: 'claude_web_search',
      // Hand this to `b2b_research_validate`; null means the pair could not be recorded.
      validation_id: validationId,
    };
  } catch (error) {
    console.error(`[${operation}] search error:`, error);
    return failed(error instanceof Error ? error.message : 'B2B company search failed');
  }
}

/**
 * The sourcing markets are DATA — `reference_vocabularies['sourcing_markets']`, loaded by the
 * caller and passed in (issue #370, Class A). The company TYPE is part of the request (#473).
 */
export const createB2BCompanySearchTool = (
  /** Active `sourcing_markets` terms, in sort order. Loaded by agent-chat's registerTools. */
  markets: VocabularyTerm[],
  userId: string,
  /** Attribution on the usage row; the per-call fee comes from the caller's personal balance. */
  workspaceId: string | null,
  onProgress?: (status: string) => void,
  onChunk?: B2BChunkSink,
) => {
  return tool(
    async (args: CompanySearchArgs) => {
      const out = await runCompanySearch({ markets, userId, workspaceId, onProgress, onChunk, operation: 'b2b_company_search' }, args);
      if (out.searched) {
        onChunk?.({
          type: 'b2b_company_results',
          title: out.title,
          query: out.query_params,
          companies: out.companies,
          unverified: out.unverified,
          timestamp: Date.now(),
        });
      }
      return JSON.stringify(fenceSearchResult(out));
    },
    {
      name: 'b2b_company_search',
      // The description ENUMERATES the markets: the model cannot read the vocabulary table.
      description:
        'Search the web for B2B companies of a requested TYPE that deal in a product category. Each type is '
        + 'held to a core-business test — a company qualifies only when that type is its main business, '
        + 'proven by a quote from its own website; rows without that proof come back as `unverified`. '
        + 'Pass `company_types` (several allowed) and any extra `keywords` the user gave. '
        + `The platform's defined sourcing markets are — ${describeGroups(markets)}. `
        + 'Pass `country` for one market (any country is searchable, not just those listed), `region` '
        + 'for a whole group, or OMIT BOTH to sweep every market above. Omitting both is a supported '
        + 'default: do not ask the user which countries they want before calling this. Domains already '
        + 'in this workspace\'s CRM are excluded automatically.',
      schema: z.object({
        category: z.string().describe('Product category (e.g., "ceramic tiles", "bathroom furniture", "flexible panels")'),
        company_types: z.array(z.enum(B2B_COMPANY_TYPES)).optional().describe(
          'What kind of company to find — one or more. Omit for manufacturers. An agent holds the representation of foreign brands for a territory. A stock trader deals in surplus, end-of-series, second-choice or liquidation lots.',
        ),
        keywords: z.array(z.string()).optional().describe(
          'Extra search terms from the user, e.g. "outlet", "stock lots", "container export".',
        ),
        country: z.string().optional().describe(
          'One country to search, e.g. "Poland". Any country is searchable, not only the defined markets listed in this tool\'s description. Omit to search a whole region or every market.',
        ),
        region: z.enum(groupKeys(markets) as [string, ...string[]]).optional().describe(
          'A whole market group. Ignored if `country` is provided.',
        ),
        limit: z.number().optional().default(8).describe(
          'Max companies per call, hard-capped at 8. A larger number is silently clamped, not honoured — one call researches at most 8 companies. For more, run several calls (vary country/region/category) or dispatch a background task.',
        ),
        exclude_domains: z.array(z.string()).optional().describe(
          'Domains returned by earlier searches in this conversation, so this one finds new companies.',
        ),
        _workflow_run_id: z.string().optional().describe('Workflow run_id from `[workflow:b2b-research/search:<run_id>]` prefix.'),
      }),
    }
  );
};

/** `b2b_company_search` with the type pinned to manufacturer — kept until every caller has moved (#473). */
export const createB2BManufacturerSearchTool = (
  markets: VocabularyTerm[],
  userId: string,
  workspaceId: string | null,
  onProgress?: (status: string) => void,
  onChunk?: B2BChunkSink,
) => {
  return tool(
    async (args: CompanySearchArgs) => {
      const out = await runCompanySearch(
        { markets, userId, workspaceId, onProgress, onChunk, operation: 'b2b_manufacturer_search' },
        { ...args, company_types: ['manufacturer'] },
      );
      if (out.searched) {
        onChunk?.({
          type: 'b2b_company_results',
          title: out.title,
          query: out.query_params,
          companies: out.companies,
          unverified: out.unverified,
          timestamp: Date.now(),
        });
      }
      return JSON.stringify(fenceSearchResult(out));
    },
    {
      name: 'b2b_manufacturer_search',
      description:
        'Alias of b2b_company_search with company_types pinned to ["manufacturer"]. Prefer b2b_company_search, '
        + 'which also finds distributors, importers, stock traders, retailers and contractors. '
        + `The platform's defined sourcing markets are — ${describeGroups(markets)}. `
        + 'Pass `country`, `region`, or omit both to sweep every market.',
      schema: z.object({
        country: z.string().optional().describe(
          'One country to search, e.g. "Poland". Any country is searchable, not only the defined markets listed in this tool\'s description. Omit to search a whole region or every market.',
        ),
        region: z.enum(groupKeys(markets) as [string, ...string[]]).optional().describe(
          'A whole market group. Ignored if `country` is provided.',
        ),
        category: z.string().describe('Product category (e.g., "ceramic tiles", "bathroom furniture", "flexible panels")'),
        keywords: z.array(z.string()).optional().describe('Extra search terms from the user.'),
        limit: z.number().optional().default(8).describe(
          'Max companies per call, hard-capped at 8. A larger number is silently clamped, not honoured — one call researches at most 8 companies. For more, run several calls (vary country/region/category) or dispatch a background task.',
        ),
        _workflow_run_id: z.string().optional().describe('Workflow run_id from `[workflow:b2b-research/search:<run_id>]` prefix.'),
      }),
    }
  );
};

/** The structured verdict `company_website_scrape` exists to produce. */
const COMPANY_PROFILE_TOOL = {
  name: 'record_company_profile',
  description:
    'Record the structured profile of the company whose website was supplied. Use null for '
    + 'anything the page does not state — never infer a founding year, a certification or an '
    + 'address that is not written there.',
  input_schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      company_name: { type: ['string', 'null'] },
      about: { type: ['string', 'null'], description: 'What the company does, in 1-3 sentences. History and founding year only if the page states them.' },
      products: { type: 'array', items: { type: 'string' }, description: 'Specific product lines named on the page.' },
      contact: {
        type: 'object',
        additionalProperties: false,
        properties: {
          address: { type: ['string', 'null'] },
          phone: { type: ['string', 'null'] },
          email: { type: ['string', 'null'] },
        },
        required: ['address', 'phone', 'email'],
      },
      certifications: { type: 'array', items: { type: 'string' }, description: 'ISO and quality certifications named on the page.' },
      is_manufacturer: { type: 'boolean', description: 'True only if they clearly MAKE products. A distributor, retailer or showroom is false.' },
      is_b2b: { type: 'boolean', description: 'True if they offer wholesale / trade / B2B supply.' },
      manufacturing_indicators: { type: 'array', items: { type: 'string' }, description: 'Phrases on the page that evidence manufacturing capability.' },
      confidence: { type: 'number', description: '0-1, how confident you are that this is a B2B manufacturer.' },
    },
    required: [
      'company_name', 'about', 'products', 'contact', 'certifications',
      'is_manufacturer', 'is_b2b', 'manufacturing_indicators', 'confidence',
    ],
  },
  strict: true,
};

/**
 * Fence untrusted page content (security invariant 9).
 *
 * This file's own header lists "scraped page content is fenced as DATA" among the invariants the
 * neighbouring material scraper gets right AND THIS ONE DID NOT — the page went into the prompt
 * as bare text. The tool is pointed at strangers' websites by definition, and its output reaches
 * an agent holding CRM-write tools.
 */
/*
 * Now a thin alias over the shared `wrapUntrusted` (#352 A6/A7). It was a locally-worded fence,
 * and this repo has learned what hand-rolled security helpers do when there are several: the
 * three `escapeHtml` copies drifted to three different strengths. The same was true here — this
 * path had a careful fence while the knowledge-base and tech-radar paths had none at all, and
 * nothing in the build could see the difference. One wording, one place.
 */
function fenceUntrustedPage(content: string): string {
  return wrapUntrusted('page content', content);
}

/**
 * B2B Research Tool: Company Website Scrape
 * Uses Firecrawl API to extract structured information from company websites
 */
export const createCompanyWebsiteScrapeTool = (
  userId: string,
  /** Attribution only — see createB2BManufacturerSearchTool. */
  workspaceId: string | null,
  onProgress?: (status: string) => void,
) => {
  return tool(
    async ({ url, extract, country }) => {
      const _blocked = await b2bAffordabilityGate(userId, 15, 'company_website_scrape');
      if (_blocked) return _blocked;
      try {
        const startTime = Date.now();

        // Send progress update
        onProgress?.(`Scraping website: ${url}...`);

        const FIRECRAWL_API_KEY = Deno.env.get('FIRECRAWL_API_KEY');
        if (!FIRECRAWL_API_KEY) {
          return JSON.stringify({
            success: false,
            error: 'FIRECRAWL_API_KEY not configured. Please add it to Supabase secrets.',
          });
        }

        // Charge BEFORE the paid call (invariant 10). This debit was previously below, after
        // Firecrawl had already run and been paid for; its result was discarded, so an exhausted
        // workspace scraped for free at our expense. Moving it changes nothing about WHAT is
        // billed -- this scrape is charged whether or not it returns content -- only about
        // whether we find out we cannot bill for it before or after we pay. (audit #312)
        // Tracked, so the row this debit writes can learn whether the scrape actually worked.
        const { refusal: scrapeRefusal, usageLogId: scrapeUsageLogId } =
          await debitOrRefuseTracked(supabase, userId, 'firecrawl-scrape', 'company_website_scrape', 1, { url });
        if (scrapeRefusal) return scrapeRefusal;

        // Scrape the website using Firecrawl with timeout (30 seconds)
        const TIMEOUT_MS = 30000;
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);

        let response;
        try {
          response = await fetch('https://api.firecrawl.dev/v2/scrape', {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${FIRECRAWL_API_KEY}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              url: url,
              // `links` carries the page's own `tel:` and `mailto:` hrefs — a phone number the site
              // author declared, rather than a digit run a pattern guessed at. That distinction
              // matters on this platform's targets, whose pages are full of article codes and size
              // charts that any general phone regex matches perfectly.
              formats: ['markdown', 'links'],
              // onlyMainContent is a deterministic HTML filter that removes header, nav and FOOTER —
              // and Firecrawl applies it to `links` as well as to the markdown. The footer and the
              // imprint are exactly where a company publishes its switchboard number, its contact
              // address and its VAT number, so leaving this on meant paying to fetch the page and
              // then discarding the three fields most worth having, before asking a model to find
              // contact details in text they had been stripped from.
              onlyMainContent: false,
            }),
            signal: controller.signal,
          });
          clearTimeout(timeoutId);
        } catch (fetchError) {
          clearTimeout(timeoutId);
          const why = fetchError instanceof Error ? fetchError.message : String(fetchError);
          await recordExternalServiceOutcome(supabase, scrapeUsageLogId, false, why);
          if (fetchError instanceof Error && fetchError.name === 'AbortError') {
            return JSON.stringify({
              success: false,
              error: `Website scrape timeout after ${TIMEOUT_MS / 1000} seconds. The site may be slow or blocking scrapers.`,
            });
          }
          throw fetchError;
        }

        if (!response.ok) {
          const errorText = await response.text();
          console.error(`❌ Firecrawl API error: ${response.status} - ${errorText}`);
          await recordExternalServiceOutcome(
            supabase, scrapeUsageLogId, false, `Firecrawl ${response.status}: ${errorText.slice(0, 160)}`,
          );
          return JSON.stringify({
            success: false,
            error: `Firecrawl API error: ${response.status}`,
          });
        }
        await recordExternalServiceOutcome(supabase, scrapeUsageLogId, true);

        const data = await response.json();
        const scrapeElapsed = Date.now() - startTime;

        const markdown = data.data?.markdown || '';
        const metadata = data.data?.metadata || {};

        // If no content was scraped, return early with metadata only
        if (!markdown || markdown.length < 100) {
          return JSON.stringify({
            success: true,
            url: url,
            company_data: { error: 'Could not extract meaningful content from website' },
            page_title: metadata.title ? wrapUntrusted('page title', String(metadata.title), 300) : '',
            page_description: metadata.description ? wrapUntrusted('page description', String(metadata.description), 600) : '',
            elapsed_ms: scrapeElapsed,
          });
        }

        // Use Claude to extract structured company information from the scraped content
        const extractSections = extract || ['about', 'products', 'contact', 'certifications'];

        // Send progress update for analysis phase
        onProgress?.(`Analyzing website content...`);

        let companyData;
        let analysisFailure: string | null = null;
        try {
          // The model name comes from ANALYSIS_MODEL, not a literal. This constructor carried its
          // own `'claude-opus-4-8'` string while the cost log below read ANALYSIS_MODEL — the very
          // drift the constant was introduced to stop, reintroduced one scope down.
          const analysisModel = new ChatAnthropic({
            model: ANALYSIS_MODEL,
            maxTokens: 2048,
          }).bindTools([COMPANY_PROFILE_TOOL], langchainToolChoice(ANALYSIS_MODEL, COMPANY_PROFILE_TOOL.name));

          // Load prompt from database (editable via /admin/ai-configs)
          const scraperPrompt = await getToolPrompt(supabase, 'company_website_scraper');

          const analysisPrompt = `${scraperPrompt}

Sections to extract: ${extractSections.join(', ')}

${fenceUntrustedPage(markdown.substring(0, 15000))}

${toolInstruction(COMPANY_PROFILE_TOOL.name)}`;

          const ANALYSIS_RESERVE = 15;
          const analysisGate = await reserveCredits(supabase, userId, undefined, ANALYSIS_RESERVE, 'company_website_scrape_analysis');
          if (!analysisGate.ok) throw new Error(analysisGate.message);
          let analysisCredits = 0;
          let analysisResponse: any;
          try {
            analysisResponse = await analysisModel.invoke([
              { role: 'user', content: analysisPrompt }
            ]);

          // Cost log for the website-analysis pass. The rate is NOT written here: this block
          // charged 15.00/75.00 while the row it writes says claude-opus-4-8, whose real rate is
          // 5.00/25.00 — a 3x overcharge on every scrape, from a literal whose own comment named
          // yet a third model (Opus 4.7). One derivation, from ai_model_pricing.
          try {
            const usage = (analysisResponse as any).usage_metadata
              ?? (analysisResponse as any).response_metadata?.usage
              ?? {};
            const inputTokens = usage.input_tokens ?? usage.inputTokens ?? 0;
            const outputTokens = usage.output_tokens ?? usage.outputTokens ?? 0;
            if (inputTokens > 0 || outputTokens > 0) {
              const price = await resolveTokenPrice(supabase, ANALYSIS_MODEL);
              if (!price) {
                console.warn(`[b2b] no ai_model_pricing row for ${ANALYSIS_MODEL} — not charging for an unpriced call`);
              } else {
              const { input: inputCost, output: outputCost } = tokenCostParts(price, inputTokens, outputTokens);
              const rawCost = inputCost + outputCost;
              const billedCost = rawCost * price.markup;
              const creditsToDebit = Math.round(billedCost * 100 * 100) / 100;
              analysisCredits = creditsToDebit;

              await supabase.from('ai_usage_logs').insert({
                user_id: userId,
                workspace_id: workspaceId,
                operation_type: 'company_website_scrape_analysis',
                model_name: ANALYSIS_MODEL,
                api_provider: 'anthropic',
                input_tokens: inputTokens,
                output_tokens: outputTokens,
                input_cost_usd: inputCost,
                output_cost_usd: outputCost,
                raw_cost_usd: rawCost,
                markup_multiplier: 1.5,
                billed_cost_usd: billedCost,
                credits_debited: creditsToDebit,
                metadata: { feature: 'b2b_research', sub_feature: 'website_scrape_analysis', url },
                created_at: new Date().toISOString(),
              });
              }
            }
          } catch (logErr) {
            console.warn('[company_website_scrape] cost log failed:', logErr);
          }
          } finally {
            await settleCredits(supabase, userId, undefined, ANALYSIS_RESERVE, analysisCredits, 'company_website_scrape_analysis', { url });
          }

          // The tool call IS the result — no fence-stripping, no JSON.parse, no `raw_analysis`
          // salvage bucket. A forced tool_choice means a response with no tool call is a real
          // failure (a refusal, or a truncation at maxTokens), so it is reported as one rather
          // than silently downgraded to whatever prose came back.
          const profileCall = (analysisResponse.tool_calls ?? [])
            .find((c: any) => c.name === COMPANY_PROFILE_TOOL.name);
          if (!profileCall) {
            throw new Error(
              `the model returned no ${COMPANY_PROFILE_TOOL.name} call `
              + `(stop reason: ${(analysisResponse as any).response_metadata?.stop_reason ?? 'unknown'})`,
            );
          }
          companyData = profileCall.args;
        } catch (analysisError) {
          // A FAILED ANALYSIS IS A FAILED CALL. Say so at the top level.
          analysisFailure = analysisError instanceof Error ? analysisError.message : String(analysisError);
          console.error('Claude analysis error:', analysisError);
          companyData = null;
        }

        // Deterministic contact extraction, beside the model rather than through it. A regex that
        // finds nothing is visibly empty; a model asked for a phone number returns something that
        // looks like one. The `country` hint is what unlocks a VAT written bare under a local label
        // ("P.IVA 01411010356", "ΑΦΜ: …") — without a country there is no telling a 9-digit Greek
        // ΑΦΜ from a 9-digit German USt-IdNr, so that case is skipped rather than guessed.
        const contacts = extractContactDetails(markdown, data.data?.links, country);

        const totalElapsed = Date.now() - startTime;

        // The contact extraction above is deterministic and still ran, so a failed analysis pass
        // does not make the call worthless — but it does make it UNSUCCESSFUL, and the caller has
        // to be able to tell. `success: false` plus whatever we do have, never a plausible stub.
        if (analysisFailure) {
          return JSON.stringify({
            success: false,
            url: url,
            error: `Page fetched, but the analysis pass failed: ${analysisFailure}`,
            analysis_failed: true,
            contact_details: contacts,
            page_title: metadata.title ? wrapUntrusted('page title', String(metadata.title), 300) : '',
            page_description: metadata.description ? wrapUntrusted('page description', String(metadata.description), 600) : '',
            page_chars: markdown.length,
            next_step: 'The contact details above are read straight off the page and are reliable. '
              + 'For the page TEXT itself (a sitemap, a brand index, a product list), call web_fetch '
              + 'on this URL — it returns the document rather than a profile of the company.',
            elapsed_ms: totalElapsed,
          });
        }

        return JSON.stringify({
          success: true,
          url: url,
          untrusted_note: UNTRUSTED_FIELDS_NOTE,
          company_data: companyData,
          contact_details: contacts,
          // The VAT number is the point of all this. `create_company_from_vat` already turns one
          // into an official ΑΑΔΕ / VIES record — legal name, registered address — and VIES covers
          // all 27 member states, but discovery could never reach it because a web search yields a
          // name and VIES needs a VAT. The company's own site is the link between the two.
          ...(contacts.vat_numbers.length
            ? {
              next_step: `Found VAT ${contacts.vat_numbers[0].country_code}${contacts.vat_numbers[0].vat_number}. `
                + `Call create_company_from_vat with country_code="${contacts.vat_numbers[0].country_code}" and `
                + `vat_number="${contacts.vat_numbers[0].vat_number}" to pull the OFFICIAL registered name and `
                + `address, which beats anything read off the page. Note Germany and Spain return no name.`,
            }
            : {}),
          page_title: metadata.title ? wrapUntrusted('page title', String(metadata.title), 300) : '',
          page_description: metadata.description ? wrapUntrusted('page description', String(metadata.description), 600) : '',
          elapsed_ms: totalElapsed,
        });
      } catch (error) {
        console.error('Company website scrape error:', error);
        return JSON.stringify({
          success: false,
          error: error instanceof Error ? error.message : 'Website scrape failed',
        });
      }
    },
    {
      name: 'company_website_scrape',
      description: 'Scrape a company website to extract structured information about the company, products, and verify if they are a B2B manufacturer. Also returns `contact_details` read straight off the page — phone numbers from its own tel: links, emails, and the VAT number from its footer or imprint. A VAT number here is worth more than anything else on the page: pass it to create_company_from_vat for the OFFICIAL registered name and address.',
      schema: z.object({
        url: z.string().describe('Company website URL to scrape'),
        extract: z.array(z.string()).optional().describe('Sections to extract: about, products, contact, certifications'),
        country: z.string().optional().describe(
          '2-letter ISO country code of the company. Pass it whenever you know it: it is what lets a VAT '
          + 'number written bare under a local label ("P.IVA 01411010356", "ΑΦΜ: …") be recognised, and a VAT '
          + 'number is what unlocks the official registry name via create_company_from_vat.',
        ),
      }),
    }
  );
};

/**
 * B2B Research Tool: Company Enrichment
 * Uses Apollo.io API to get structured company data from B2B databases
 */
export const createCompanyEnrichmentTool = (userId: string, onProgress?: (status: string) => void) => {
  return tool(
    async ({ company_name, domain, country }) => {
      // Measured: 6 calls, 7.5 credits every time. The gate was 5. (#352 A14)
      const _blocked = await b2bAffordabilityGate(userId, 8, 'company_enrichment');
      if (_blocked) return _blocked;
      try {
        const startTime = Date.now();

        // Send progress update
        onProgress?.(`Enriching company data for ${company_name}...`);

        // Breaker: Apollo already told us it is unusable, moments ago. Do not spend another
        // round trip finding that out again.
        if (apolloIsKnownDown()) return APOLLO_DOWN_PAYLOAD;

        const APOLLO_API_KEY = Deno.env.get('APOLLO_API_KEY');
        if (!APOLLO_API_KEY) {
          return JSON.stringify({
            success: false,
            enrichment_unavailable: true,
            retryable: false,
            error: 'Apollo enrichment is not configured (APOLLO_API_KEY is unset), and it is read from '
              + 'the environment so it cannot be added without a redeploy. Do NOT retry. Enrichment is '
              + 'optional — continue with the data you have and save to CRM if that is what was asked.',
          });
        }

        // Charged even if no results -- which is exactly why this belongs BEFORE the call rather
        // than after it. Same billing outcome, but a workspace that cannot pay no longer gets the
        // Apollo query run on our account first. (audit #312)
        {
          const refusal = await debitOrRefuse(supabase, userId, 'apollo-enrich', 'company_enrichment', 1, { company_name, domain });
          if (refusal) return refusal;
        }

        // Search for the company in Apollo.io with timeout (20 seconds)
        const TIMEOUT_MS = 20000;
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);

        let response;
        try {
          response = await fetch('https://api.apollo.io/api/v1/mixed_companies/search', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Cache-Control': 'no-cache',
              'X-Api-Key': APOLLO_API_KEY,
            },
            body: JSON.stringify({
              q_organization_name: company_name,
              organization_locations: country ? [country] : undefined,
              organization_domains: domain ? [domain] : undefined,
              page: 1,
              per_page: 5,
            }),
            signal: controller.signal,
          });
          clearTimeout(timeoutId);
        } catch (fetchError) {
          clearTimeout(timeoutId);
          if (fetchError instanceof Error && fetchError.name === 'AbortError') {
            return JSON.stringify({
              success: false,
              error: `Apollo API timeout after ${TIMEOUT_MS / 1000} seconds.`,
            });
          }
          throw fetchError;
        }

        if (!response.ok) {
          const errorText = await response.text();
          console.error(`❌ Apollo API error: ${response.status} - ${errorText}`);
          // 401/402/403 mean the Apollo account itself is unusable — wrong key, no plan, no
          // credit. Retrying cannot fix that, and a bare "Apollo API error: 403" reads to the
          // agent as a transient blip: on 2026-08-19 it retried enrichment for 190 seconds and
          // never reached the CRM save the user had actually asked for. Enrichment is a NICE-TO-
          // HAVE — save_to_crm needs a company name and nothing else — so the failure says so.
          const unavailable = response.status === 401 || response.status === 402 || response.status === 403;
          if (unavailable) apolloUnavailableUntil = Date.now() + APOLLO_BREAKER_MS;
          return JSON.stringify({
            success: false,
            enrichment_unavailable: unavailable,
            retryable: !unavailable,
            error: unavailable
              ? `Apollo enrichment is unavailable (${response.status}: key missing, unfunded or forbidden). `
                + `Do NOT retry it and do NOT call it for other companies this turn — it will fail the same way. `
                + `Enrichment is optional: continue with what you already have from the search and the website `
                + `scrape, save to CRM if that is what was asked (save_to_crm needs only a company name), and `
                + `mention in one line that employee-count/revenue enrichment was skipped because the provider `
                + `is unavailable.`
              : `Apollo API error: ${response.status}`,
          });
        }

        const data = await response.json();
        const elapsed = Date.now() - startTime;

        const companies = data.organizations || [];

        if (companies.length === 0) {
          return JSON.stringify({
            success: true,
            found: false,
            message: 'No matching company found in Apollo database',
            query: { company_name, domain, country },
          });
        }

        // Return the best match
        const company = companies[0];

        return JSON.stringify({
          success: true,
          found: true,
          company: {
            name: company.name,
            domain: company.primary_domain,
            industry: company.industry,
            employee_count: company.estimated_num_employees,
            employee_range: company.organization_estimated_num_employees,
            founded_year: company.founded_year,
            linkedin_url: company.linkedin_url,
            headquarters: {
              city: company.city,
              state: company.state,
              country: company.country,
            },
            phone: company.phone,
            technologies: company.technologies || [],
            keywords: company.keywords || [],
            annual_revenue: company.annual_revenue,
            total_funding: company.total_funding,
          },
          total_matches: companies.length,
          elapsed_ms: elapsed,
          source: 'apollo.io',
        });
      } catch (error) {
        console.error('Company enrichment error:', error);
        return JSON.stringify({
          success: false,
          error: error instanceof Error ? error.message : 'Company enrichment failed',
        });
      }
    },
    {
      name: 'company_enrichment',
      description: 'Get structured company data from B2B databases including employee count, founding year, industry, LinkedIn URL, and headquarters location.',
      schema: z.object({
        company_name: z.string().describe('Company name to search for'),
        domain: z.string().optional().describe('Company website domain (e.g., "paradyz.com")'),
        country: z.string().optional().describe('Country to filter results'),
      }),
    }
  );
};

/** B2B Research Tool: Official-registry lookup — FREE, and deliberately so. */
const REGISTRY_TIMEOUT_MS = 12000;

type RegistrySource = { status: 'hit' | 'miss' | 'unavailable'; error?: string; [k: string]: unknown };

/** Fetch with a hard deadline. Never throws — an unreachable registry is a reported state, not a crash. */
async function registryFetch(
  url: string,
  init: RequestInit & { timeoutMs?: number } = {},
): Promise<{ ok: boolean; status: number; body: any; error?: string }> {
  const { timeoutMs = REGISTRY_TIMEOUT_MS, ...rest } = init;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const r = await fetch(url, { ...rest, signal: controller.signal });
    const text = await r.text();
    let body: any = null;
    try { body = JSON.parse(text); } catch { body = text; }
    return { ok: r.ok, status: r.status, body };
  } catch (e) {
    const aborted = e instanceof Error && e.name === 'AbortError';
    return {
      ok: false,
      status: 0,
      body: null,
      error: aborted ? `timed out after ${timeoutMs}ms` : (e instanceof Error ? e.message : 'fetch failed'),
    };
  } finally {
    clearTimeout(timer);
  }
}

/** Does the searched-for name actually appear in this company's legal name? */
function nameMatchesQuery(query: string, legalName: unknown): boolean {
  const fold = (v: unknown) => foldForSearch(transliterateToLatin(String(v ?? '')) ?? String(v ?? ''))
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  const haystack = fold(legalName);
  if (!haystack) return false;
  // Tokens under 3 chars are legal-form noise ("sa", "srl", "ag") and match everything.
  const tokens = fold(query).split(' ').filter((t) => t.length >= 3);
  if (!tokens.length) return false;
  return tokens.every((t) => haystack.includes(t));
}

/**
 * GLEIF fulltext search.
 *
 * `filter[entity.legalName]` is an exact-ish match and misses real companies — "KARELIA" returns
 * nothing through it and 15 records through fulltext. Use fulltext, then re-rank by whether the
 * name actually matches, because fulltext's own ranking does not (see `nameMatchesQuery`).
 */
async function lookupGleif(name: string, country?: string): Promise<RegistrySource> {
  const params = new URLSearchParams({ 'filter[fulltext]': name, 'page[size]': '5' });
  if (country) params.set('filter[entity.legalAddress.country]', country);
  const r = await registryFetch(`https://api.gleif.org/api/v1/lei-records?${params}`, {
    headers: { Accept: 'application/vnd.api+json' },
  });
  if (!r.ok) return { status: 'unavailable', error: r.error || `GLEIF HTTP ${r.status}` };
  const records = Array.isArray(r.body?.data) ? r.body.data : [];
  if (!records.length) return { status: 'miss' };
  const mapped = records.map((rec: any) => {
      const e = rec?.attributes?.entity ?? {};
      const addr = e.legalAddress;
      return {
        lei: rec?.attributes?.lei ?? null,
        legal_name: e.legalName?.name ?? null,
        legal_form: e.legalForm?.id ?? null,
        status: e.status ?? null,
        registered_as: e.registeredAs ?? null,
        jurisdiction: e.jurisdiction ?? null,
        name_matches_query: nameMatchesQuery(name, e.legalName?.name),
        registered_address: addr
          ? {
            lines: addr.addressLines ?? [],
            city: addr.city ?? null,
            region: addr.region ?? null,
            postal_code: addr.postalCode ?? null,
            country: addr.country ?? null,
          }
          : null,
      };
  });

  // Re-ranked, never filtered. Dropping the non-matching ones would be wrong for the case this
  // platform cares most about: a name written in another script is a legitimate match that this
  // check cannot always confirm, and a silent drop there is worse than a flagged extra row.
  const byName = mapped.filter((m: any) => m.name_matches_query);
  const rest = mapped.filter((m: any) => !m.name_matches_query);

  return {
    status: 'hit',
    total: r.body?.meta?.pagination?.total ?? mapped.length,
    name_matched: byName.length,
    ...(byName.length ? {} : {
      caution: 'GLEIF matched these on some field OTHER than the legal name — a director\'s surname, '
        + 'an address, a former name. Treat them as leads, not as this company, and confirm against '
        + 'the national register before saving anything.',
    }),
    matches: [...byName, ...rest],
  };
}

/** The national-registry routing table. */
/**
 * Put the still-trading companies first, keeping the register's own order within each group.
 *
 * A national register ranks by string match, not by whether the company still exists. Searching
 * RPO for "Slovenské magnezitové závody" returns four state enterprises wound up between 1994 and
 * 1996 ABOVE the a.s. that succeeded them, and the live one is fifth. An agent reading match[0]
 * gets a factory that closed thirty years ago, and every field on it is real — which is why this
 * cannot be left to the caller to notice.
 */
function activeFirst<T extends { registration_status?: string | null }>(matches: T[]): T[] {
  const isActive = (m: T) => !String(m.registration_status ?? '').startsWith('DISSOLVED');
  return [...matches.filter(isActive), ...matches.filter((m) => !isActive(m))];
}

/** Shared by the by-name lookups of the four registers whose responses registry-activity.ts maps. */
function registerHit(cc: string, body: any): RegistrySource {
  const { total, rows } = mapRegisterRows(cc, body);
  if (!rows.length) return { status: 'miss' };
  return { status: 'hit', total: total ?? rows.length, matches: activeFirst(rows.slice(0, 5)) };
}

type RegistryLookupArgs = { name: string; registrationId?: string };
type NationalRegistry = {
  /** Human name, used in the tool description and the response. */
  register: string;
  keyedBy: 'name' | 'id';
  /** What the id IS, so the agent can tell the operator what to go and find. */
  idLabel?: string;
  timeoutMs?: number;
  lookup: (args: RegistryLookupArgs) => Promise<RegistrySource>;
};

const NATIONAL_REGISTRIES: Record<string, NationalRegistry> = {
  CZ: {
    register: 'ARES (Czech business register)',
    keyedBy: 'name',
    lookup: async ({ name }) => {
      const r = await registryFetch('https://ares.gov.cz/ekonomicke-subjekty-v-be/rest/ekonomicke-subjekty/vyhledat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ obchodniJmeno: name, pocet: 5 }),
      });
      if (!r.ok) return { status: 'unavailable', error: r.error || `ARES HTTP ${r.status}` };
      return registerHit('CZ', r.body);
    },
  },

  SK: {
    register: 'RPO (Slovak register of legal entities)',
    keyedBy: 'name',
    // ~5s measured, every time. See the note above the table.
    timeoutMs: 20000,
    lookup: async ({ name }) => {
      const r = await registryFetch(`https://api.statistics.sk/rpo/v1/search?fullName=${encodeURIComponent(name)}`, {
        headers: { Accept: 'application/json' },
        timeoutMs: 20000,
      });
      if (!r.ok) return { status: 'unavailable', error: r.error || `RPO HTTP ${r.status}` };
      const rows = Array.isArray(r.body?.results) ? r.body.results : [];
      if (!rows.length) return { status: 'miss' };
      return {
        status: 'hit',
        total: rows.length,
        matches: activeFirst(rows.slice(0, 5).map((row: any) => {
          const nm = currentVersion<any>(row.fullNames, 'validFrom', 'validTo');
          const addr = currentVersion<any>(row.addresses, 'validFrom', 'validTo');
          const ident = currentVersion<any>(row.identifiers, 'validFrom', 'validTo');
          return {
            registration_id: ident?.value ?? null,
            legal_name: nm?.value ?? null,
            address: addr ? [addr.street, addr.buildingNumber, addr.municipality?.value, addr.postalCodes?.[0]].filter(Boolean).join(' ') || null : null,
            city: addr?.municipality?.value ?? null,
            // `currentVersion` prefers an OPEN window, so a closed one coming back means the
            // company has no open version at all — it is dissolved, not merely renamed. RPO answers
            // a name search with defunct entities ranked alongside live ones ("Slovenské magnezitové
            // závody, štátny podnik" wound up in 1995 outranks the a.s. that succeeded it), and
            // without this the agent would offer an operator a factory that closed thirty years ago
            // as a sourcing candidate. Nothing about the record looks wrong; it is just over.
            registration_status: nm?.validTo ? `DISSOLVED (${nm.validTo})` : 'ACTIVE',
            country: 'SK',
          };
        })),
      };
    },
  },

  EE: {
    register: 'Äriregister (Estonian business register)',
    keyedBy: 'name',
    lookup: async ({ name }) => {
      const r = await registryFetch(`https://ariregister.rik.ee/est/api/autocomplete?q=${encodeURIComponent(name)}&results=5`, {
        headers: { Accept: 'application/json' },
      });
      if (!r.ok) return { status: 'unavailable', error: r.error || `Äriregister HTTP ${r.status}` };
      const rows = Array.isArray(r.body?.data) ? r.body.data : [];
      if (!rows.length) return { status: 'miss' };
      return {
        status: 'hit',
        total: rows.length,
        matches: rows.slice(0, 5).map((row: any) => ({
          registration_id: row.reg_code != null ? String(row.reg_code) : null,
          legal_name: row.name ?? null,
          address: row.legal_address ?? null,
          postal_code: row.zip_code ?? null,
          // 'R' is registrisse kantud — entered in the register, i.e. active.
          registration_status: row.status === 'R' ? 'ACTIVE' : (row.status ?? null),
          country: 'EE',
        })),
      };
    },
  },

  FI: {
    register: 'PRH / YTJ (Finnish Patent and Registration Office)',
    keyedBy: 'name',
    lookup: async ({ name }) => {
      const r = await registryFetch(`https://avoindata.prh.fi/opendata-ytj-api/v3/companies?name=${encodeURIComponent(name)}`, {
        headers: { Accept: 'application/json' },
      });
      if (!r.ok) return { status: 'unavailable', error: r.error || `PRH HTTP ${r.status}` };
      return registerHit('FI', r.body);
    },
  },

  FR: {
    register: 'Recherche Entreprises (INSEE / INPI, data.gouv.fr)',
    keyedBy: 'name',
    lookup: async ({ name }) => {
      const r = await registryFetch(`https://recherche-entreprises.api.gouv.fr/search?q=${encodeURIComponent(name)}&per_page=5`, {
        headers: { Accept: 'application/json' },
      });
      if (!r.ok) return { status: 'unavailable', error: r.error || `Recherche Entreprises HTTP ${r.status}` };
      return registerHit('FR', r.body);
    },
  },

  PL: {
    register: 'KRS (Polish National Court Register)',
    keyedBy: 'id',
    idLabel: 'KRS number (10 digits) — GLEIF returns it as `registered_as`',
    lookup: async ({ registrationId }) => {
      const krs = String(registrationId ?? '').replace(/\D/g, '').padStart(10, '0');
      if (krs.length !== 10) return { status: 'miss', error: 'KRS needs a 10-digit KRS number' };
      // Two registers share the numbering space: P (entrepreneurs) and S (associations). A factory
      // is in P; try it first and fall back rather than reporting a miss on the wrong register.
      for (const rejestr of ['P', 'S']) {
        const r = await registryFetch(`https://api-krs.ms.gov.pl/api/krs/OdpisAktualny/${krs}?rejestr=${rejestr}&format=json`, {
          headers: { Accept: 'application/json' },
        });
        if (!r.ok) {
          if (r.status === 404) continue;
          return { status: 'unavailable', error: r.error || `KRS HTTP ${r.status}` };
        }
        const d = r.body?.odpis?.dane;
        const head = r.body?.odpis?.naglowekA;
        if (!d) continue;
        const ident = d?.dzial1?.danePodmiotu ?? {};
        const seat = d?.dzial1?.siedzibaIAdres ?? {};
        return {
          status: 'hit',
          match: {
            registration_id: head?.numerKRS ?? krs,
            legal_name: ident?.nazwa ?? null,
            legal_form: ident?.formaPrawna ?? null,
            vat_number: ident?.identyfikatory?.nip ?? null,
            statistical_id_regon: ident?.identyfikatory?.regon ?? null,
            address: [seat?.adres?.ulica, seat?.adres?.nrDomu, seat?.adres?.kodPocztowy, seat?.adres?.miejscowosc].filter(Boolean).join(' ') || null,
            city: seat?.siedziba?.miejscowosc ?? seat?.adres?.miejscowosc ?? null,
            registered_since: head?.dataRejestracjiWKRS ?? null,
            country: 'PL',
          },
        };
      }
      return { status: 'miss' };
    },
  },

  NO: {
    register: 'Brønnøysund Register Centre (Enhetsregisteret)',
    keyedBy: 'name',
    lookup: async ({ name }) => {
      const r = await registryFetch(`https://data.brreg.no/enhetsregisteret/api/enheter?navn=${encodeURIComponent(name)}&size=5`, {
        headers: { Accept: 'application/json' },
      });
      if (!r.ok) return { status: 'unavailable', error: r.error || `Brreg HTTP ${r.status}` };
      return registerHit('NO', r.body);
    },
  },

  RO: {
    register: 'ANAF (Romanian tax authority)',
    keyedBy: 'id',
    idLabel: 'CUI / CIF (the Romanian tax id)',
    lookup: async ({ registrationId }) => {
      const cui = String(registrationId ?? '').replace(/\D/g, '');
      if (!cui) return { status: 'miss', error: 'ANAF needs a Romanian CUI' };
      // UTC today is correct HERE, and it is not the `todayLocalISO()` case (CLAUDE.md 1b). This is
      // not a date of record: it is "was this company VAT-registered as at date X" asked of a
      // Romanian government API, and the operator's local midnight has no bearing on the answer.
      const asAt = new Date().toISOString().slice(0, 10);
      const r = await registryFetch('https://webservicesp.anaf.ro/api/PlatitorTvaRest/v9/tva', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify([{ cui: Number(cui), data: asAt }]),
      });
      if (!r.ok) return { status: 'unavailable', error: r.error || `ANAF HTTP ${r.status}` };
      const found = Array.isArray(r.body?.found) ? r.body.found : [];
      if (!found.length) return { status: 'miss' };
      const g = found[0]?.date_generale ?? {};
      return {
        status: 'hit',
        match: {
          registration_id: g.cui != null ? String(g.cui) : null,
          legal_name: g.denumire ?? null,
          address: g.adresa ?? null,
          phone: g.telefon || null,
          activity_code_caen: g.cod_CAEN ?? null,
          legal_form: g.forma_juridica ?? null,
          trade_register_no: g.nrRegCom ?? null,
          registration_status: g.stare_inregistrare ?? null,
          vat_registered: found[0]?.inregistrare_scop_Tva?.scpTVA ?? null,
          country: 'RO',
        },
      };
    },
  },
};

/** Countries with a national register wired in, derived from the table so nothing can drift out of step. */
const REGISTRY_COUNTRIES = Object.keys(NATIONAL_REGISTRIES).sort();

/** One polite request (one page, capped) to a register's activity-code listing. Registry rows are leads, never verified makers. */
async function listByActivityCode(
  rawCode: string,
  cc: string | undefined,
  page: number | undefined,
  onProgress?: (status: string) => void,
): Promise<string> {
  const covered = Object.keys(ACTIVITY_REGISTRIES).sort();
  const parsed = parseActivityCode(rawCode);
  if (!parsed) return JSON.stringify({ success: false, error: 'activity_code needs a four- or five-digit NACE code such as "27.40".' });
  const registry = cc ? ACTIVITY_REGISTRIES[cc] : undefined;
  if (!cc || !registry) {
    return JSON.stringify({
      success: false,
      error: `Listing by activity code needs a country with a keyless register wired: ${covered.join(', ')}.`,
    });
  }
  const resolved = registry.resolveCode(parsed);
  if ('error' in resolved) return JSON.stringify({ success: false, error: `${registry.register}: ${resolved.error}` });
  const pageNo = Math.max(1, Math.floor(page ?? 1));
  onProgress?.(`Listing ${cc} companies registered under ${resolved.code}…`);
  const req = registry.request(resolved.code, pageNo, MAX_ACTIVITY_PAGE_SIZE);
  const r = await registryFetch(req.url, { ...req.init, headers: req.init?.headers ?? { Accept: 'application/json' } });
  if (!r.ok) {
    const detail = typeof r.body?.erreur === 'string' ? r.body.erreur.slice(0, 200) : (r.error || `HTTP ${r.status}`);
    return JSON.stringify({ success: false, retryable: r.status === 0 || r.status >= 500, error: `${registry.register} did not answer: ${detail}` });
  }
  const mapped = registry.map(r.body);
  const perPage = registry.rowsPerPage(MAX_ACTIVITY_PAGE_SIZE);
  return JSON.stringify({
    success: true,
    mode: 'activity_code',
    found: mapped.companies.length > 0,
    country: cc,
    activity_code: rawCode,
    queried_code: resolved.code,
    register: registry.register,
    page: pageNo,
    rows_per_page: perPage,
    total_registered: mapped.total,
    has_more: mapped.total != null ? (pageNo - 1) * perPage + mapped.returned < mapped.total : mapped.returned >= perPage,
    inactive_dropped: mapped.dropped_inactive,
    companies: mapped.companies,
    note: 'Registry rows are LEADS: a registration under this activity code does not prove the business makes anything. '
      + 'Confirm each one on its own website (b2b_company_search) before treating it as a manufacturer. Some are holding companies.',
    cost: { credits: 0, note: 'Official public registries — no key, no account, no charge.' },
  });
}

export const createCompanyRegistryLookupTool = (_userId: string, onProgress?: (status: string) => void) => {
  return tool(
    async ({ company_name, country, registration_id, domain, activity_code, page }) => {
      const name = String(company_name || '').trim();
      const cc = String(country || '').trim().toUpperCase().slice(0, 2) || undefined;
      if (activity_code) return await listByActivityCode(activity_code, cc, page, onProgress);
      if (!name) return JSON.stringify({ success: false, error: 'Provide a company name, or an activity_code with a country.' });

      onProgress?.(`Checking official registries for ${name}…`);
      const startTime = Date.now();

      // Concurrent, because the sources are independent and the slowest should set the wall clock
      // rather than the sum. `registryFetch` never throws, so no source can take the others down.
      const registry = cc ? NATIONAL_REGISTRIES[cc] : undefined;

      // A name-keyed register runs alongside GLEIF; an id-keyed one has to wait for it, because
      // GLEIF's `registeredAs` IS the id it needs. That chain is the whole trick: it turns a
      // company NAME into a national-register record with no VAT number and no paid provider in
      // between, which is the step discovery could not previously take at any price.
      const gleifPromise = lookupGleif(name, cc);
      const nationalPromise: Promise<RegistrySource> = !registry
        ? Promise.resolve<RegistrySource>({
          status: 'miss',
          error: cc
            ? `No free national register wired for ${cc}. Covered: ${REGISTRY_COUNTRIES.join(', ')}.`
            : 'Pass `country` to reach a national register.',
        })
        : registry.keyedBy === 'name'
          ? registry.lookup({ name })
          : gleifPromise.then((g) => {
            const fromGleif = g.status === 'hit'
              ? ((g.matches as any[])?.find((m) => m.registered_as)?.registered_as ?? null)
              : null;
            const id = registration_id ? String(registration_id) : fromGleif;
            if (!id) {
              return {
                status: 'miss',
                error: `${registry.register} answers only on its ${registry.idLabel ?? 'registration number'}, `
                  + `and neither the caller nor GLEIF supplied one.`,
              } as RegistrySource;
            }
            return registry.lookup({ name, registrationId: id });
          });

      // Domain age runs beside the registers because it answers the same question from the only
      // angle they cannot: a factory trading since 1998 has a domain registered around then, and a
      // company that is real on paper but whose website appeared last month is worth a second look.
      // Free, and it never blocks — no domain, no probe.
      const [gleif, national, domainAge] = await Promise.all([
        gleifPromise,
        nationalPromise,
        domain ? lookupDomainAge(String(domain)) : Promise.resolve(null),
      ]);

      const sources: Record<string, RegistrySource> = { gleif };
      if (registry && cc) sources[cc.toLowerCase()] = national;
      else sources.national_register = national;

      const hits = Object.entries(sources).filter(([, s]) => s.status === 'hit').map(([k]) => k);
      const down = Object.entries(sources).filter(([, s]) => s.status === 'unavailable').map(([k]) => k);

      // Absent is `null`, never an empty string. A caller testing truthiness cannot tell them
      // apart; a caller STORING the value very much can.
      const phone = national.status === 'hit' ? ((national.match as any)?.phone || null) : null;

      onProgress?.(hits.length ? `Found ${name} in: ${hits.join(', ')}` : `No registry record for ${name}`);

      return JSON.stringify({
        // Success means the LOOKUP RAN. `found` carries whether anything was there. A registry
        // that legitimately holds no record of a company is a real and useful answer, and it must
        // not read to the agent as a failed call it should retry.
        success: true,
        found: hits.length > 0,
        results: hits,
        company_name: name,
        country: cc ?? null,
        phone,
        sources,
        sources_hit: hits,
        sources_unavailable: down,
        // Stated explicitly so a miss on an uncovered country reads as "we have no register wired
        // for Bulgaria", not as "this company does not exist". Those are opposite conclusions and
        // the agent has no other way to tell them apart.
        ...(domainAge ? { domain_age: domainAge } : {}),
        coverage: {
          national_register: registry ? registry.register : null,
          countries_with_a_national_register: REGISTRY_COUNTRIES,
          note: registry
            ? null
            : 'GLEIF only for this country — it is worldwide, but registration is voluntary, so a miss '
              + 'here is not evidence the company is fake.',
        },
        cost: { credits: 0, note: 'Official public registries — no key, no account, no charge.' },
        next_step: 'A `registered_as` / `registration_id` from these sources is what `create_company_from_vat` '
          + 'needs to pull the ΑΑΔΕ / VIES record. Chain to that rather than looking the company up again.',
        elapsed_ms: Date.now() - startTime,
      });
    },
    {
      name: 'company_registry_lookup',
      description:
        'Look a company up in the OFFICIAL public registries. FREE: no credits, no API key, no '
        + 'account. GLEIF covers legal entities WORLDWIDE, and on top of it the national register '
        + 'for Czechia, Estonia, Finland, France, Norway, Poland, Romania and Slovakia. With `activity_code` it instead LISTS active companies registered under a NACE code (FR, CZ, FI, NO) as unverified leads. Returns the legal '
        + 'name, legal form, registered address, registration number, activity code and whether the '
        + 'entity is still active — the things that tell you a factory is real and actually makes '
        + 'things. ALWAYS start here before any PAID enrichment: it costs nothing, and the '
        + 'registration number it returns is what `create_company_from_vat` needs to reach ΑΑΔΕ / '
        + 'VIES. It does NOT return employee counts, revenue or technologies — use '
        + '`company_enrichment` for those, and only when they are actually needed.',
      schema: z.object({
        company_name: z.string().optional().describe('Company name as found — a legal suffix (S.A., Sp. z o.o., a.s.) helps but is not required. Omit when listing by activity_code.'),
        activity_code: z.string().optional().describe('LIST active companies registered under a NACE class instead of looking one up, e.g. "27.40". Needs country FR, CZ, FI or NO. Returns leads, 25 per page.'),
        page: z.number().optional().describe('Page of the activity_code listing, from 1.'),
        // Deliberately a plain string, not a z.enum of the covered countries: any country is worth
        // asking about because GLEIF is worldwide, and an enum would advertise that the seven with
        // a national register are the only ones this tool can answer for.
        country: z.string().optional().describe('2-letter ISO country code (PL, CZ, SK, RO, FR, FI, EE, NO have a national register wired; anywhere else still gets GLEIF). Narrows every source.'),
        registration_id: z.string().optional().describe('A known national registration number, if you have one — Polish KRS, Romanian CUI. Usually unnecessary: GLEIF supplies it.'),
        domain: z.string().optional().describe(
          'The company website domain, if you have one. Adds a free age check (domain registration date, '
          + 'falling back to the Internet Archive): a maker trading for decades has an old domain, and a '
          + 'real-on-paper company whose site appeared last month is worth a second look.',
        ),
      }),
    }
  );
};

/**
 * B2B Research Tool: industrial facilities — the only DISCOVERY source here, and free.
 *
 * The registries answer "is this company real". This answers "which factories exist", which is a
 * different and, for sourcing, more useful question — and it returns the PLANT address rather than
 * the registered office, which for most manufacturers is an accountant's in another town.
 */
export const createIndustrialFacilitySearchTool = (_userId: string, onProgress?: (status: string) => void, onChunk?: B2BChunkSink) => {
  return tool(
    async ({ sector, country, company_name, city, limit }) => {
      const cc = String(country || '').trim().toUpperCase().slice(0, 2) || undefined;
      if (!sector && !company_name && !cc) {
        return JSON.stringify({
          success: false,
          error: 'Give at least a sector, a country or a company name — an unfiltered scan of every '
            + 'industrial installation in Europe is not a useful answer.',
        });
      }

      const describes = [
        sector ? FACILITY_SECTORS[sector as FacilitySector].label : 'industrial installations',
        cc ? `in ${cc}` : null,
        city ? `near ${city}` : null,
        company_name ? `operated by "${company_name}"` : null,
      ].filter(Boolean).join(' ');
      onProgress?.(`Searching the EU industrial register: ${describes}…`);

      const r = await searchIndustrialFacilities({
        sector: sector as FacilitySector | undefined,
        country: cc,
        companyName: company_name,
        city,
        limit,
      });

      if (r.status === 'unavailable') {
        return JSON.stringify({
          success: false,
          retryable: true,
          error: `The EU industrial register did not answer (${r.error}). This is free and optional — `
            + 'say so and carry on with what you have rather than retrying in a loop.',
        });
      }

      // A `run:` quick-start calls this deterministically, with no model turn to narrate the
      // result, so the chunk IS the output — without it the user gets the cheerful `done` copy
      // over an empty screen. Registered in AGENT_RESULT_TITLES.
      if (r.status === 'hit') {
        onChunk?.({
          type: 'industrial_facilities',
          data: { query_describes: describes, facilities: r.facilities ?? [] },
          timestamp: Date.now(),
        });
      }

      return JSON.stringify({
        success: true,
        found: r.status === 'hit',
        query_describes: describes,
        facilities: r.facilities ?? [],
        count: r.facilities?.length ?? 0,
        cost: { credits: 0, note: 'EU Industrial Emissions Database — public, no key, no charge.' },
        ...(r.status === 'miss'
          ? {
            // A miss here has two very different meanings and the agent cannot tell them apart
            // without being told, so it is told.
            note: 'No installation matched. That is NOT evidence the company does not exist: reporting '
              + 'is mandatory only above capacity thresholds, so a workshop-scale maker is legitimately '
              + 'absent, and `parentCompanyName` is self-reported so a trading BRAND often differs from '
              + 'the operator name on file. Searching by sector + country is far more reliable than by name.',
          }
          : {
            note: '`parent_company` is the operator on file, which is a legal entity and may differ from '
              + 'the brand. Run it through company_registry_lookup to get the registered identity.',
          }),
      });
    },
    {
      name: 'industrial_facility_search',
      description:
        'Find real FACTORIES from the EU Industrial Emissions Database — ceramics, glass, cement, '
        + 'stone, steel, foundries, wood panels and more, across EU27 plus the UK, Switzerland, Norway '
        + 'and Iceland. FREE: no credits, no API key. Unlike a company register, this returns the PLANT '
        + '(name, operator, city, street, coordinates) rather than the registered office. It DISCOVERS '
        + 'plants from an official register rather than the web (b2b_company_search is the web route): ask for a '
        + 'sector and a country to enumerate the plants. Searching by sector + country is much more '
        + 'reliable than by company name, because the operator on file is often a legal entity rather '
        + 'than the trading brand.',
      schema: z.object({
        sector: z.enum([
          'ceramics', 'glass', 'cement_lime', 'stone_minerals', 'quarrying', 'steel',
          'metal_processing', 'foundry', 'non_ferrous', 'metal_finishing', 'wood_panels',
          'paper', 'chemicals',
        ]).optional().describe(
          'Industrial sector. ceramics = tiles, sanitaryware, bricks and refractories fired in a kiln; '
          + 'stone_minerals = mineral substances and fibres; wood_panels = chipboard, fibreboard, plywood.',
        ),
        country: z.string().optional().describe('2-letter ISO country code (PL, IT, ES, GR…).'),
        company_name: z.string().optional().describe('Operator or facility name, if you are checking a specific maker. Less reliable than sector + country.'),
        city: z.string().optional().describe('Town or city, to narrow a sector search to one industrial district.'),
        limit: z.number().optional().describe('Max facilities to return, 1-50. Default 15.'),
      }),
    }
  );
};

/**
 * B2B Research Tool: Contact Discovery
 * Uses Hunter.io Email Finder + domain search, Apollo.io fallback, and ZeroBounce validation
 */
export const createContactDiscoveryTool = (userId: string, onProgress?: (status: string) => void) => {
  return tool(
    async ({ domain, roles, first_name, last_name, full_name, company_name }) => {
      const _blocked = await b2bAffordabilityGate(userId, 6, 'contact_discovery');
      if (_blocked) return _blocked;
      try {
        const startTime = Date.now();
        const isPersonSearch = !!(first_name || last_name || full_name);

        // ── Person-specific email finding ──────────────────────────────
        if (isPersonSearch) {
          const personLabel = full_name || `${first_name || ''} ${last_name || ''}`.trim();
          onProgress?.(`Finding email for ${personLabel}...`);

          let foundEmail: string | null = null;
          let confidence = 0;
          let position = '';
          let source = '';
          let fallbackUsed = false;
          const providerErrors: string[] = [];

          // Step 1: Try Hunter.io Email Finder
          const HUNTER_API_KEY = Deno.env.get('HUNTER_API_KEY');
          if (HUNTER_API_KEY) {
            onProgress?.(`Searching Hunter.io for ${personLabel}...`);
            const finderUrl = new URL('https://api.hunter.io/v2/email-finder');
            finderUrl.searchParams.set('api_key', HUNTER_API_KEY);
            if (domain) finderUrl.searchParams.set('domain', domain);
            if (company_name && !domain) finderUrl.searchParams.set('company', company_name);
            if (first_name) finderUrl.searchParams.set('first_name', first_name);
            if (last_name) finderUrl.searchParams.set('last_name', last_name);
            if (full_name && !first_name && !last_name) finderUrl.searchParams.set('full_name', full_name);

            const hunterCharge = await chargeFirst(userId, 'hunter-email-finder', 'contact_discovery', 1, { domain, person: personLabel });
            if (hunterCharge.refusal) return hunterCharge.refusal;

            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 20000);

            try {
              const response = await fetch(finderUrl.toString(), { signal: controller.signal });
              clearTimeout(timeoutId);

              if (response.ok) {
                const data = await response.json();
                const result = data.data;
                if (result?.email) {
                  foundEmail = result.email;
                  confidence = result.score || 0;
                  position = result.position || '';
                  source = 'hunter.io';
                }
              } else {
                console.warn(`⚠️ Hunter Email Finder error: ${response.status}`);
                providerErrors.push(`Hunter answered ${response.status}`);
              }
            } catch (fetchError) {
              clearTimeout(timeoutId);
              console.warn(`⚠️ Hunter Email Finder failed:`, fetchError instanceof Error ? fetchError.message : fetchError);
              providerErrors.push(`Hunter unreachable: ${fetchError instanceof Error ? fetchError.message : String(fetchError)}`);
            }
            if (!foundEmail) await hunterCharge.refund();
          }

          // Step 2: Fallback to Apollo.io People Match if Hunter failed or low confidence
          if (!foundEmail || confidence < 50) {
            const APOLLO_API_KEY = Deno.env.get('APOLLO_API_KEY');
            // Same breaker: Hunter having missed is no reason to walk into a known-dead fallback.
            if (APOLLO_API_KEY && !apolloIsKnownDown()) {
              onProgress?.(`Trying Apollo.io for ${personLabel}...`);
              fallbackUsed = true;

              const apolloBody: Record<string, string> = {};
              if (first_name) apolloBody.first_name = first_name;
              if (last_name) apolloBody.last_name = last_name;
              if (full_name && !first_name && !last_name) apolloBody.name = full_name;
              if (domain) apolloBody.domain = domain;
              if (company_name) apolloBody.organization_name = company_name;

              const apolloCharge = await chargeFirst(userId, 'apollo-people-match', 'contact_discovery', 1, { domain, person: personLabel });
              if (apolloCharge.refusal && !foundEmail) return apolloCharge.refusal;
              let apolloFound = false;

              const controller = new AbortController();
              const timeoutId = setTimeout(() => controller.abort(), 20000);

              if (!apolloCharge.refusal) try {
                const response = await fetch('https://api.apollo.io/api/v1/people/match', {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    'X-Api-Key': APOLLO_API_KEY,
                  },
                  body: JSON.stringify(apolloBody),
                  signal: controller.signal,
                });
                clearTimeout(timeoutId);

                if (response.ok) {
                  const data = await response.json();
                  const person = data.person;
                  if (person?.email) {
                    foundEmail = person.email;
                    confidence = person.email_status === 'verified' ? 95 : 60;
                    position = person.title || position;
                    source = 'apollo.io';
                    apolloFound = true;
                  }
                } else {
                  console.warn(`⚠️ Apollo People Match error: ${response.status}`);
                  providerErrors.push(`Apollo answered ${response.status}`);
                }
              } catch (fetchError) {
                clearTimeout(timeoutId);
                console.warn(`⚠️ Apollo People Match failed:`, fetchError instanceof Error ? fetchError.message : fetchError);
                providerErrors.push(`Apollo unreachable: ${fetchError instanceof Error ? fetchError.message : String(fetchError)}`);
              }
              clearTimeout(timeoutId);
              if (!apolloFound) await apolloCharge.refund();
            }
          }

          if (!foundEmail && (providerErrors.length > 0 || (!HUNTER_API_KEY && !fallbackUsed))) {
            return JSON.stringify({
              success: false,
              found: null,
              error: providerErrors.length
                ? `Could not look up ${personLabel}: ${providerErrors.join('; ')}. This is a provider failure, not a finding that no email exists.`
                : `No email provider is available right now, so ${personLabel} was not looked up. This is not a finding that no email exists.`,
              fallback_used: fallbackUsed,
              elapsed_ms: Date.now() - startTime,
            });
          }
          if (!foundEmail) {
            const elapsed = Date.now() - startTime;
            return JSON.stringify({
              success: true,
              found: false,
              message: `No email found for ${personLabel}`,
              fallback_used: fallbackUsed,
              elapsed_ms: elapsed,
            });
          }

          // Step 3: Validate with ZeroBounce
          onProgress?.(`Validating ${foundEmail} with ZeroBounce...`);
          const zbCharge = await chargeFirst(userId, 'zerobounce-validate', 'contact_discovery', 1, { email: foundEmail });
          const validation = zbCharge.refusal
            ? { validated: false as const, error: 'Not enough credits to validate this email' }
            : await validateEmailWithZeroBounce(foundEmail, onProgress);
          if (!validation.validated) await zbCharge.refund();

          const elapsed = Date.now() - startTime;

          return JSON.stringify({
            success: true,
            found: true,
            email: foundEmail,
            first_name: first_name || full_name?.split(' ')[0] || '',
            last_name: last_name || full_name?.split(' ').slice(1).join(' ') || '',
            position,
            confidence,
            source,
            fallback_used: fallbackUsed,
            validation: validation.validated ? {
              status: validation.status,
              sub_status: validation.sub_status,
              free_email: validation.free_email,
              mx_found: validation.mx_found,
            } : { status: 'unverified', error: validation.error },
            elapsed_ms: elapsed,
          });
        }

        // ── Domain search (existing behavior, enhanced with validation) ──
        onProgress?.(`Finding contacts for ${domain}...`);

        const HUNTER_API_KEY = Deno.env.get('HUNTER_API_KEY');
        if (!HUNTER_API_KEY) {
          return JSON.stringify({
            success: false,
            error: 'HUNTER_API_KEY not configured. Please add it to Supabase secrets.',
          });
        }

        const TIMEOUT_MS = 20000;
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);

        if (!domain) {
          return JSON.stringify({
            success: false,
            error: 'A company domain is required to list contacts. Supply `domain`, or a person name to search for one instead.',
          });
        }

        const domainCharge = await chargeFirst(userId, 'hunter-domain-search', 'contact_discovery', 1, { domain });
        if (domainCharge.refusal) {
          clearTimeout(timeoutId);
          return domainCharge.refusal;
        }

        const searchUrl = new URL('https://api.hunter.io/v2/domain-search');
        searchUrl.searchParams.set('domain', domain);
        searchUrl.searchParams.set('api_key', HUNTER_API_KEY);
        searchUrl.searchParams.set('limit', '10');

        let response;
        try {
          response = await fetch(searchUrl.toString(), {
            signal: controller.signal,
          });
          clearTimeout(timeoutId);
        } catch (fetchError) {
          clearTimeout(timeoutId);
          await domainCharge.refund();
          if (fetchError instanceof Error && fetchError.name === 'AbortError') {
            return JSON.stringify({
              success: false,
              error: `Hunter API timeout after ${TIMEOUT_MS / 1000} seconds.`,
            });
          }
          throw fetchError;
        }

        if (!response.ok) {
          await domainCharge.refund();
          const errorText = await response.text();
          console.error(`❌ Hunter API error: ${response.status} - ${errorText}`);
          return JSON.stringify({
            success: false,
            error: `Hunter API error: ${response.status}`,
          });
        }

        const data = await response.json();
        const emails = data.data?.emails || [];
        const organization = data.data?.organization || '';
        const pattern = data.data?.pattern || '';

        const priorityRoles = roles || ['export', 'sales', 'director', 'manager', 'owner', 'ceo', 'founder'];

        const scoredContacts = emails.map((email: any) => {
          const position = (email.position || '').toLowerCase();
          let roleScore = 0;

          for (let i = 0; i < priorityRoles.length; i++) {
            if (position.includes(priorityRoles[i].toLowerCase())) {
              roleScore = priorityRoles.length - i;
              break;
            }
          }

          return {
            name: `${email.first_name || ''} ${email.last_name || ''}`.trim(),
            email: email.value,
            position: email.position || '',
            department: email.department || '',
            linkedin: email.linkedin || '',
            confidence: email.confidence || 0,
            email_verified: email.verification?.status === 'valid',
            role_score: roleScore,
            source: 'hunter.io',
          };
        });

        scoredContacts.sort((a: any, b: any) => {
          if (b.role_score !== a.role_score) return b.role_score - a.role_score;
          return b.confidence - a.confidence;
        });

        // Validate top 5 contacts with ZeroBounce
        const topContacts = scoredContacts.slice(0, 10);
        const MAX_VALIDATIONS = 5;
        onProgress?.(`Validating top ${Math.min(MAX_VALIDATIONS, topContacts.length)} emails with ZeroBounce...`);

        const toValidate = Math.min(MAX_VALIDATIONS, topContacts.filter((c: any) => c.email).length);
        const batchCharge = toValidate > 0
          ? await chargeFirst(userId, 'zerobounce-validate', 'contact_discovery', toValidate, { domain })
          : null;
        let validatedCount = 0;
        let billedValidations = 0;
        for (let i = 0; batchCharge && !batchCharge.refusal && i < topContacts.length && validatedCount < MAX_VALIDATIONS; i++) {
          if (topContacts[i].email) {
            const validation = await validateEmailWithZeroBounce(topContacts[i].email);
            if (validation.validated) billedValidations++;
            topContacts[i].validation = validation.validated ? {
              status: validation.status,
              sub_status: validation.sub_status,
              free_email: validation.free_email,
              mx_found: validation.mx_found,
            } : { status: 'unverified', error: validation.error };
            validatedCount++;
          }
        }
        if (batchCharge && !batchCharge.refusal && billedValidations < toValidate) {
          await batchCharge.refund(toValidate - billedValidations);
        }

        const elapsed = Date.now() - startTime;

        return JSON.stringify({
          success: true,
          domain,
          organization,
          email_pattern: pattern,
          contacts: topContacts,
          total_found: emails.length,
          validated_count: validatedCount,
          elapsed_ms: elapsed,
          source: 'hunter.io',
        });
      } catch (error) {
        console.error('Contact discovery error:', error);
        return JSON.stringify({
          success: false,
          error: error instanceof Error ? error.message : 'Contact discovery failed',
        });
      }
    },
    {
      name: 'contact_discovery',
      description: 'Find email addresses for a company domain or a specific person. Can search all contacts at a domain, or find a specific person\'s email by name. Falls back to Apollo.io if Hunter.io has low confidence. Validates all discovered emails with ZeroBounce.',
      schema: z.object({
        domain: z.string().optional().describe('Company website domain (e.g., "paradyz.com")'),
        roles: z.array(z.string()).optional().describe('Priority roles to find in domain search (e.g., ["export", "sales", "director"])'),
        first_name: z.string().optional().describe('First name of the specific person to find'),
        last_name: z.string().optional().describe('Last name of the specific person to find'),
        full_name: z.string().optional().describe('Full name of the person (alternative to first_name + last_name)'),
        company_name: z.string().optional().describe('Company name (used when domain is not available)'),
      }),
    }
  );
};

/**
 * B2B Research Tool: Email Validation
 * Uses ZeroBounce API to validate email addresses on demand
 */
export const createEmailValidateTool = (userId: string, onProgress?: (status: string) => void) => {
  return tool(
    async ({ email, emails }) => {
      const _blocked = await b2bAffordabilityGate(userId, 5, 'email_validate');
      if (_blocked) return _blocked;
      try {
        const emailsToValidate = emails || (email ? [email] : []);
        if (emailsToValidate.length === 0) {
          return JSON.stringify({ success: false, error: 'No email(s) provided' });
        }

        // Cap at 10 to avoid excessive API usage
        const capped = emailsToValidate.slice(0, 10);
        const startTime = Date.now();

        const ZEROBOUNCE_API_KEY = Deno.env.get('ZEROBOUNCE_API_KEY');
        if (!ZEROBOUNCE_API_KEY) {
          return JSON.stringify({
            success: false,
            error: 'ZEROBOUNCE_API_KEY not configured. Please add it to Supabase secrets.',
          });
        }

        onProgress?.(`Validating ${capped.length} email(s)...`);

        const charge = await chargeFirst(userId, 'zerobounce-validate', 'email_validate', capped.length, { email_count: capped.length });
        if (charge.refusal) return charge.refusal;

        const results = [];
        for (const addr of capped) {
          const validation = await validateEmailWithZeroBounce(addr);
          results.push({
            email: addr,
            ...validation,
          });
        }

        const elapsed = Date.now() - startTime;
        const validCount = results.filter((r) => r.status === 'valid').length;
        const invalidCount = results.filter((r) => r.status === 'invalid').length;

        const unbilled = results.filter((r) => !r.validated).length;
        if (unbilled > 0) await charge.refund(unbilled);

        return JSON.stringify({
          success: true,
          results,
          total: results.length,
          valid_count: validCount,
          invalid_count: invalidCount,
          elapsed_ms: elapsed,
        });
      } catch (error) {
        console.error('Email validation error:', error);
        return JSON.stringify({
          success: false,
          error: error instanceof Error ? error.message : 'Email validation failed',
        });
      }
    },
    {
      name: 'email_validate',
      description: 'Validate email addresses using ZeroBounce. Returns detailed status: valid, invalid, catch-all, spamtrap, abuse, do_not_mail, or unknown. Use this to verify emails before outreach.',
      schema: z.object({
        email: z.string().optional().describe('Single email address to validate'),
        emails: z.array(z.string()).optional().describe('Array of email addresses to validate (max 10)'),
      }),
    }
  );
};

/**
 * B2B Research Tool: Save to CRM
 * Saves researched company and contacts to the CRM database
 */
export const createSaveToCRMTool = (userId: string, workspaceId: string, onProgress?: (status: string) => void, onChunk?: B2BChunkSink) => {
  return tool(
    async ({ company, contacts, confirm, _workflow_run_id }) => {
      const emitter = _workflow_run_id ? createWorkflowEmitter({ onChunk, definition_id: 'b2b-research', run_id: _workflow_run_id }) : null;
      emitter?.step({ step_id: STEPS.B2B_RESEARCH[5], status: 'running', status_line: `Saving ${company?.name || 'company'} to CRM…` });
      try {
        const startTime = Date.now();

        // WHICH SIDE OF THE TRADE (#334 defect 1, #473): stated by the caller, else derived from the
        // company type the search recorded, else supplier. A pinned role filed every factory found
        // as a customer, which hides its Products tab and puts it in A/R views.
        const companyType: B2BCompanyType | null = company.company_type && company.company_type !== 'other'
          ? company.company_type
          : null;
        const partyRole: 'supplier' | 'customer' | 'both' = company.role
          ?? (companyType ? B2B_COMPANY_TYPE_PARTY_ROLE[companyType] : null)
          ?? 'supplier';
        const isManufacturer = company.is_manufacturer ?? companyType === 'manufacturer';
        const roleLabel = partyRole === 'both' ? 'supplier and customer' : partyRole;

        // Send progress update
        // HUMAN-IN-THE-LOOP GATE (invariant #9). Writing a party into the CRM is a durable,
        // outward-facing change to the customer's own records, and the agent reaches this tool off
        // its OWN research — the companies and the contact names come from a web search it just
        // ran, not from anything the user typed. On 2026-08-19 a single sentence produced two
        // companies and three named people in the live CRM with no approval step anywhere.
        if (confirm !== true) {
          const contactLine = contacts?.length
            ? ` and ${contacts.length} contact${contacts.length === 1 ? '' : 's'} (${contacts.map((c: any) => c.name).filter(Boolean).slice(0, 3).join(', ')})`
            : '';
          onChunk?.({
            type: 'action_confirmation',
            tool: 'save_to_crm',
            input: { company, contacts, confirm: true },
            title: `Save ${company.name} to your CRM?`,
            // The ROLE is on the card because it is the half the operator is most likely to want
            // changed, and it is the half that decides which lists the row shows up in.
            summary: `Adds ${company.name}${company.website ? ` (${company.website})` : ''} as a ${roleLabel}`
              + `${companyType ? ` (${companyType.replace(/_/g, ' ')})` : isManufacturer ? ' (manufacturer)' : ''}${contactLine} to your CRM.`
              + `${contacts?.length ? ' Check the contact names and emails: they came from web research.' : ''}`,
            toolkit_id: 'crm',
            timestamp: Date.now(),
          });
          return JSON.stringify({
            success: true,
            awaiting_confirmation: true,
            message: 'Waiting for the user to approve saving this company. Do not retry and do not '
              + 'save anything else — they will approve or decline on the card.',
          });
        }

        onProgress?.(`Saving ${company.name} to CRM...`);

        // Dedupe on the SAME folded key crm-api uses (#366 BU-3), because this is a second
        // create path and it was skipping the first one's guarantee.
        {
          const probeFailed = (why: string) => JSON.stringify({
            success: false,
            error: `Could not check whether "${company.name}" is already in the CRM (${why}). `
              + `Nothing was saved — say so rather than retrying, since a duplicate is expensive to unpick.`,
          });
          const alreadyExists = (row: { id: string; name: string }, matchedOn: 'domain' | 'name') => {
            emitter?.step({ step_id: STEPS.B2B_RESEARCH[5], status: 'done', status_line: `${row.name} is already in the CRM` });
            return JSON.stringify({
              success: true,
              already_existed: true,
              matched_on: matchedOn,
              company_id: row.id,
              company_name: row.name,
              message: `"${row.name}" is already in this workspace's CRM (matched on ${matchedOn}) — nothing was `
                + `created. Tell the user it already exists and offer to open or update it; do NOT save it again.`,
            });
          };

          // DOMAIN FIRST (#334 defect 2). `name_fold` alone misses the duplicate that matters most
          // in a discovery sweep: one factory spelled two ways — "Ceramika Paradyż", "Paradyz
          // S.A.", "PARADYŻ Sp. z o.o." — is one company with one website, and the next sweep will
          // spell it the other way. The fold survives case and accents; it does not survive a legal
          // suffix appearing or a transliteration changing.
          const wantDomain = domainFromUrl(company.website);
          if (wantDomain) {
            const { data: candidates, error: domainError } = await supabase
              .from('crm_companies')
              .select('id, name, website')
              .eq('workspace_id', workspaceId)
              .ilike('website', `%${escapeLike(wantDomain)}%`)
              .limit(50);
            if (domainError) return probeFailed(domainError.message);
            const hit = (candidates ?? []).find((c: any) => domainFromUrl(c.website) === wantDomain);
            if (hit) return alreadyExists(hit, 'domain');
          }

          const { data: existing, error: dupError } = await supabase
            .from('crm_companies')
            .select('id, name')
            .eq('workspace_id', workspaceId)
            .eq('name_fold', foldForSearch(company.name))
            .limit(1)
            .maybeSingle();
          if (dupError) return probeFailed(dupError.message);
          if (existing) return alreadyExists(existing, 'name');
        }

        // First, create or update the company. workspace_id is stamped server-side
        // from the authenticated context (CLAUDE.md invariant 1 — never body-supplied;
        // crm_companies.workspace_id is NOT NULL, so omitting it also fails the insert).
        const { data: companyData, error: companyError } = await supabase
          .from('crm_companies')
          .insert({
            workspace_id: workspaceId,
            name: company.name,
            website: company.website,
            email: company.email,
            phone: company.phone,
            industry: company.industry,
            employee_count: company.employee_count,
            address: company.address,
            city: company.city,
            country: company.country,
            linkedin: company.linkedin,
            description: company.description,
            // Explicit, and derived from `partyRole` rather than pinned — see the note above the
            // declaration. All three flags are written on every insert so the row never inherits a
            // column default nobody chose.
            is_supplier: partyRole === 'supplier' || partyRole === 'both',
            is_customer: partyRole === 'customer' || partyRole === 'both',
            is_manufacturer: isManufacturer === true,
            created_by: userId,
          })
          .select('id')
          .single();

        if (companyError) {
          console.error('Error creating company:', companyError);
          return JSON.stringify({
            success: false,
            error: `Failed to create company: ${companyError.message}`,
          });
        }

        const companyId = companyData.id;
        const contactIds: string[] = [];

        // Persist initial research notes as a crm_notes timeline entry on the new
        // company. Skip when empty so we don't seed a blank entry.
        if (company.notes && String(company.notes).trim()) {
          const { error: noteErr } = await supabase.from('crm_notes').insert({
            workspace_id: workspaceId,
            target_kind: 'company',
            target_id: companyId,
            body: String(company.notes).trim(),
            created_by: userId,
          });
          if (noteErr) console.warn(`Failed to save company research notes: ${noteErr.message}`);
        }

        // Create contacts and link them to the company
        if (contacts && contacts.length > 0) {
          for (const contact of contacts) {
            // The contact half of the duplicate guard (#334 defect 2). The company probe above
            // returns early on a hit, so a fresh company cannot collect a duplicate link — but the
            // same PERSON legitimately reaches this tool twice: once from a supplier sweep, once
            // from a customer one, and the second pass would mint a second `crm_contacts` row for
            // an address we already hold.
            let existingContactId: string | null = null;
            if (contact.email) {
              const { data: priorContact, error: contactDupError } = await supabase
                .from('crm_contacts')
                .select('id')
                .eq('workspace_id', workspaceId)
                .ilike('email', escapeLike(String(contact.email).trim()))
                .limit(1)
                .maybeSingle();
              // A failed probe SKIPS the contact rather than falling through to the insert — same
              // reason the company probe does not fall through. One missing contact is recoverable;
              // a duplicated person with half the history on each row is not.
              if (contactDupError) {
                console.warn(`Contact duplicate probe failed for ${contact.email}: ${contactDupError.message}`);
                continue;
              }
              existingContactId = priorContact?.id ?? null;
            }

            if (existingContactId) {
              contactIds.push(existingContactId);
              await supabase
                .from('crm_company_contacts')
                .upsert({
                  company_id: companyId,
                  contact_id: existingContactId,
                  is_primary: contact.is_primary || false,
                  notes: `Linked via B2B Research Agent`,
                }, { onConflict: 'company_id,contact_id', ignoreDuplicates: true });
              // Research fills a title the CRM lacks; it never overwrites one a person put there.
              if (contact.position) {
                const { data: prior } = await supabase
                  .from('crm_contacts').select('position').eq('id', existingContactId).single();
                if (!String(prior?.position ?? '').trim()) {
                  await supabase.from('crm_contacts')
                    .update({ position: contact.position }).eq('id', existingContactId);
                }
              }
              continue;
            }

            // Create the contact
            const { data: contactData, error: contactError } = await supabase
              .from('crm_contacts')
              .insert({
                workspace_id: workspaceId,
                name: contact.name,
                email: contact.email,
                phone: contact.phone,
                mobile: contact.mobile,
                position: contact.position,
                department: contact.department,
                linkedin: contact.linkedin,
                company: company.name,
                country: company.country,
                city: company.city,
                lead_source: 'B2B Research Agent',
                status: 'new',  // Using correct column name
                created_by: userId,
              })
              .select('id')
              .single();

            if (contactError) {
              console.error('Error creating contact:', contactError);
              continue;
            }

            contactIds.push(contactData.id);

            // Initial research notes for the contact → crm_notes timeline entry
            if (contact.notes && String(contact.notes).trim()) {
              const { error: noteErr } = await supabase.from('crm_notes').insert({
                workspace_id: workspaceId,
                target_kind: 'contact',
                target_id: contactData.id,
                body: String(contact.notes).trim(),
                created_by: userId,
              });
              if (noteErr) console.warn(`Failed to save contact research notes: ${noteErr.message}`);
            }

            // Link contact to company
            await supabase
              .from('crm_company_contacts')
              .insert({
                company_id: companyId,
                contact_id: contactData.id,
                is_primary: contact.is_primary || false,
                notes: `Added via B2B Research Agent`,
              });
          }
        }

        const elapsed = Date.now() - startTime;

        emitter?.step({
          step_id: STEPS.B2B_RESEARCH[5],
          status: 'done',
          status_line: `Saved ${company.name} (${contactIds.length} contact${contactIds.length === 1 ? '' : 's'})`,
          output: { company_id: companyId, contacts_created: contactIds.length },
        });
        emitter?.finished({ status: 'done', summary: `Saved "${company.name}" + ${contactIds.length} contact${contactIds.length === 1 ? '' : 's'} to CRM.` });

        return JSON.stringify({
          success: true,
          _workflow_run_id,
          company_id: companyId,
          contact_ids: contactIds,
          company_name: company.name,
          contacts_created: contactIds.length,
          elapsed_ms: elapsed,
        });
      } catch (error) {
        console.error('Save to CRM error:', error);
        emitter?.step({ step_id: STEPS.B2B_RESEARCH[5], status: 'failed', error_message: error instanceof Error ? error.message : 'Failed to save to CRM' });
        return JSON.stringify({
          success: false,
          error: error instanceof Error ? error.message : 'Failed to save to CRM',
        });
      }
    },
    {
      name: 'save_to_crm',
      description: 'Save a researched company and its contacts to the CRM database. Use this after the user '
        + 'confirms they want to save a company. ONLY `company.name` is required — every other field is '
        + 'optional. Enrichment and contact discovery are enhancements, NOT prerequisites: if either is '
        + 'unavailable or returns nothing, save what you have and say which fields are missing. Never abandon '
        + 'a save the user asked for because an enrichment provider is down. '
        + 'Pass `company.company_type` straight from b2b_company_search; it decides the default role.',
      schema: z.object({
        company: z.object({
          name: z.string().describe('Company Name'),
          website: z.string().optional().describe('Company website URL'),
          email: z.string().optional().describe('Company email'),
          phone: z.string().optional().describe('Company Phone'),
          industry: z.string().optional().describe('Industry'),
          employee_count: z.string().optional().describe('Employee count range'),
          address: z.string().optional().describe('Street address'),
          city: z.string().optional().describe('City'),
          country: z.string().optional().describe('Country'),
          linkedin: z.string().optional().describe('LinkedIn URL'),
          description: z.string().optional().describe('Company description'),
          notes: z.string().optional().describe('Additional notes'),
          role: z.enum(['supplier', 'customer', 'both']).optional().describe(
            'Which side of the trade this party is on. Omit it to derive it from `company_type`: a '
            + 'manufacturer, distributor, importer/exporter or stock trader is a "supplier"; a retailer/showroom '
            + 'or contractor/installer is a "customer". Pass it only to override — "both" when they are '
            + 'genuinely each. This decides which lists the company appears in and whether its Products tab '
            + 'is shown, so do not guess.',
          ),
          company_type: z.enum(B2B_RECORDED_COMPANY_TYPES).optional().describe(
            'The `company_type` b2b_company_search recorded for this row — pass it straight through.',
          ),
          is_manufacturer: z.boolean().optional().describe(
            'True when this party actually produces goods. Derived from `company_type` when omitted.',
          ),
        }).describe('Company information to save'),
        contacts: z.array(z.object({
          name: z.string().describe('Contact full name'),
          email: z.string().optional().describe('Contact Email'),
          phone: z.string().optional().describe('Contact phone'),
          mobile: z.string().optional().describe('Contact mobile'),
          position: z.string().optional().describe('Job position/title'),
          department: z.string().optional().describe('Department'),
          linkedin: z.string().optional().describe('LinkedIn profile URL'),
          notes: z.string().optional().describe('Notes about the contact'),
          is_primary: z.boolean().optional().describe('Is this the primary contact'),
        })).optional().describe('Contacts to save and link to the company'),
        confirm: z.boolean().optional().describe('Leave unset. The tool previews and asks the user to approve; the Approve button re-invokes it with confirm:true.'),
        _workflow_run_id: z.string().optional().describe('Workflow run_id from `[workflow:b2b-research/save:<run_id>]` prefix.'),
      }),
    }
  );
};

/** B2B Research Tool: Validation lane (issue #394) */
export const createB2BResearchValidateTool = (
  userId: string,
  workspaceId: string | null,
  onProgress?: (status: string) => void,
) => {
  return tool(
    async ({ validation_id }: { validation_id: string }) => {
      try {
        const { data: row, error: loadErr } = await supabase
          .from('research_validations')
          .select('id, workspace_id, query, incumbent_provider, incumbent_model, incumbent_results, challenger_error')
          .eq('id', validation_id)
          .single();

        if (loadErr || !row) {
          return JSON.stringify({
            success: false,
            error: `No recorded research run with id ${validation_id}. Run b2b_company_search first and pass the validation_id it returns.`,
          });
        }
        // Tenancy: this is a service-role client, so the row's workspace must be
        // checked against the caller's rather than trusted (invariant 1).
        if (!workspaceId || row.workspace_id !== workspaceId) {
          return JSON.stringify({ success: false, error: `No recorded research run with id ${validation_id}.` });
        }

        const q = (row.query ?? {}) as {
          country?: string; region?: string; category?: string; limit?: number; company_types?: string[]; keywords?: string[];
        };
        const incumbent = (row.incumbent_results ?? []) as CompanyRecord[];

        onProgress?.(`Running the challenger over the same query (${q.category ?? 'category'})…`);

        // The SAME rendered request the incumbent ran, from the same rows; a run recorded before
        // #473 carries no company_types and was a manufacturer search.
        const { query: prompt, systemPrompt } = await renderCompanySearch(
          supabase,
          await loadVocabulary(supabase, 'sourcing_markets'),
          {
            category: q.category ?? '',
            country: q.country,
            region: q.region,
            limit: q.limit ?? 8,
            company_types: normaliseCompanyTypes(q.company_types),
            keywords: normaliseKeywords(q.keywords),
          },
          { structured: true },
        );

        let challengerRows: CompanyRecord[] = [];
        let challengerError: string | null = null;
        let challengerMs: number | null = null;
        let challengerModel: string | null = null;

        const VALIDATE_RESERVE = 50;
        const reserve = await reserveCredits(supabase, userId, workspaceId, VALIDATE_RESERVE, 'b2b_research_validate');
        if (!reserve.ok) return JSON.stringify({ success: false, error: reserve.message });
        let challengerCredits = 0;

        const t0 = Date.now();
        try {
          const out = await researchWithQwen<{ companies: CompanyRecord[] }>({
            system: systemPrompt,
            prompt,
            fn: {
              name: RECORD_COMPANIES_TOOL.name,
              description: RECORD_COMPANIES_TOOL.description,
              parameters: RECORD_COMPANIES_TOOL.input_schema,
            },
            task: 'b2b_research_validation_challenger',
            userId,
            workspaceId: workspaceId ?? undefined,
          });
          challengerRows = Array.isArray(out.data?.companies) ? out.data.companies : [];
          challengerModel = out.model;
          challengerMs = Date.now() - t0;
          const price = await resolveTokenPrice(supabase, out.model);
          if (price) {
            const { input, output } = tokenCostParts(price, out.inputTokens, out.outputTokens);
            challengerCredits = Math.round((input + output) * price.markup * 100 * 100) / 100;
          } else {
            console.warn(`[b2b] no ai_model_pricing row for ${out.model} — not charging for an unpriced call`);
          }
        } catch (e) {
          // Recorded, not swallowed. An absent challenger must never read as a
          // challenger that searched and found nothing.
          challengerError = e instanceof Error ? e.message : String(e);
          challengerMs = Date.now() - t0;
        } finally {
          await settleCredits(supabase, userId, workspaceId, VALIDATE_RESERVE, challengerCredits, 'b2b_research_validate', { validation_id });
        }

        onProgress?.('Checking which domains actually resolve…');
        const comparison = await compareResearchRuns(incumbent, challengerRows, {
          challengerRan: challengerError === null,
        });

        await supabase
          .from('research_validations')
          .update({
            challenger_provider: 'qwencloud',
            challenger_model: challengerModel,
            challenger_results: challengerRows,
            challenger_ms: challengerMs,
            challenger_error: challengerError,
            comparison,
          })
          .eq('id', validation_id);

        return JSON.stringify({
          success: true,
          validation_id,
          query: q,
          challenger_ran: challengerError === null,
          challenger_error: challengerError,
          comparison,
          challenger_count: challengerRows.length,
          challenger_shown: Math.min(challengerRows.length, 8),
          challenger_results: challengerRows.slice(0, 8).map((r) => ({
            name: r.company_name,
            domain: r.domain ?? r.website ?? null,
            type: r.company_type ?? null,
            has_type_evidence: !!r.type_evidence,
          })),
        });
      } catch (error) {
        console.error('b2b_research_validate error:', error);
        return JSON.stringify({
          success: false,
          error: error instanceof Error ? error.message : 'validation failed',
        });
      }
    },
    {
      name: 'b2b_research_validate',
      description:
        'Second-opinion check on a B2B company search that already ran. Pass the `validation_id` '
        + 'returned by b2b_company_search; this re-runs the SAME query on a different provider '
        + '(QwenCloud, with its own web search) and reports what each found, what only one found, and '
        + 'crucially how many of the domains actually resolve. It does NOT pick a winner and does not '
        + 'save anything to CRM — it is evidence for a person. Use it when the user asks to validate, '
        + 'double-check or second-source a research result, or wants to know what we might be missing.',
      schema: z.object({
        validation_id: z.string().describe('The `validation_id` returned by a prior b2b_company_search call.'),
      }),
    }
  );
};
